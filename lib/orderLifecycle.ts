/**
 * Order Lifecycle Automation, Expiry, Overdue Dispatch Detection, Stuck-Leg Recovery & Verified Refunds
 */

import { getServiceSupabase } from '@/lib/supabaseServer';
import { getHotSettings, requireHotSetting } from '@/lib/safetyLimits';
import {
  closeAnchorVirtualNuban,
  createAnchorCounterParty,
  getAnchorFboAccountId,
  getAnchorRevenueAccountId,
} from '@/lib/anchor';
import { executeWithDurableTransferIntent } from '@/lib/transferIntents';
import { evaluateLivePaymentGateServer } from '@/lib/launchGates';
import { SAFE_TRANSACTION_PUBLIC_COLUMNS } from '@/lib/transactionSelect';
import { recordCompletedOrderAndEvaluateTier } from '@/lib/vendorTiers';
import { sendSystemAlert } from '@/lib/alerts';
import { recordLedgerEntry } from '@/lib/ledger';
import { resolveVerifiedRefundDestination } from '@/lib/refundDestination';
import { sendDeliveryReminderWhatsapp } from '@/lib/whatsapp';
import { logError, logInfo, logWarn } from '@/lib/logger';

export async function updateTransactionStrict(
  txId: string,
  patch: Record<string, any>,
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<{ success: boolean; error?: string }> {
  const supabase = supabaseClient || getServiceSupabase();
  const { error } = await supabase.from('transactions').update(patch).eq('id', txId);

  if (error) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Transaction Database Update Failed (Fail Closed)',
      transactionId: txId,
      details: { error: error.message, fields: Object.keys(patch) },
    }).catch(() => {});
    return { success: false, error: error.message };
  }

  return { success: true };
}

export async function getDeliveryAndLifecycleConfig(_supabaseClient?: ReturnType<typeof getServiceSupabase>) {
  const settings = await getHotSettings();
  const delRaw = await requireHotSetting<Record<string, unknown>>(settings, 'delivery_window_config');
  const lcRaw = await requireHotSetting<Record<string, unknown>>(settings, 'order_lifecycle_config');
  const dispRaw = await requireHotSetting<Record<string, unknown>>(settings, 'dispatch_proof_config');
  const polRaw = await requireHotSetting<Record<string, unknown>>(settings, 'dispute_policy_config');

  if (!delRaw || !lcRaw || !dispRaw || !polRaw) {
    throw new Error('Required lifecycle/delivery/dispute configuration object is invalid in system_settings.');
  }

  return {
    delivery: {
      same_city_days: Number(delRaw.same_city_days),
      interstate_days: Number(delRaw.interstate_days),
      grace_days: Number(delRaw.grace_days),
      hard_max_days: Number(delRaw.hard_max_days),
      dispatch_deadline_days: Number(delRaw.dispatch_deadline_days),
      interstate_dispatch_deadline_days: Number(delRaw.interstate_dispatch_deadline_days ?? delRaw.interstate_days ?? 7),
      reminder_hours_before_expiry: Number(delRaw.reminder_hours_before_expiry),
    },
    lifecycle: {
      payment_expiry_hours: Number(lcRaw.payment_expiry_hours),
      stuck_settlement_minutes: Number(lcRaw.stuck_settlement_minutes),
      refund_fee_on_vendor_cancel: Boolean(lcRaw.refund_fee_on_vendor_cancel),
    },
    dispatchProof: {
      require_upload: Boolean(dispRaw.require_upload),
      require_courier_name: Boolean(dispRaw.require_courier_name),
      require_courier_phone: Boolean(dispRaw.require_courier_phone),
      require_tracking_for_interstate: Boolean(dispRaw.require_tracking_for_interstate),
    },
    disputePolicy: {
      timezone: String(polRaw.timezone || 'Africa/Lagos'),
      start_hour: Number(polRaw.start_hour),
      end_hour: Number(polRaw.end_hour),
      work_days: Array.isArray(polRaw.work_days) ? (polRaw.work_days as number[]) : [1, 2, 3, 4, 5],
      holidays: Array.isArray(polRaw.holidays) ? (polRaw.holidays as string[]) : [],
      buyer_report_business_days: Number(polRaw.buyer_report_business_days ?? 2),
      counterparty_response_business_days: Number(polRaw.counterparty_response_business_days ?? 2),
      acknowledgement_business_days: Number(polRaw.acknowledgement_business_days ?? 1),
      decision_target_business_days: Number(polRaw.decision_target_business_days ?? 5),
    },
  };
}

/**
 * Transitions unpaid AWAITING_PAYMENT orders past `expires_at` to EXPIRED and closes Virtual NUBANs.
 */
export async function expireUnpaidOrders(
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<{ expiredCount: number; processedIds: string[] }> {
  const supabase = supabaseClient || getServiceSupabase();
  const cfg = await getDeliveryAndLifecycleConfig(supabase);
  const now = new Date();
  const nowIso = now.toISOString();
  const fallbackCutoffIso = new Date(
    now.getTime() - cfg.lifecycle.payment_expiry_hours * 3600 * 1000
  ).toISOString();

  const { data: rows, error: selErr } = await supabase
    .from('transactions')
    .select('*')
    .eq('status', 'AWAITING_PAYMENT')
    .limit(100);

  if (selErr) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Unpaid Order Expiry Query Failed (Fail Closed)',
      details: { error: selErr.message },
    }).catch(() => {});
    throw new Error(`Failed querying AWAITING_PAYMENT orders for expiry: ${selErr.message}`);
  }

  const expiredIds: string[] = [];
  for (const tx of rows || []) {
    const effectiveExpiresAt = tx.expires_at
      ? new Date(tx.expires_at).getTime()
      : new Date(tx.created_at).getTime() + cfg.lifecycle.payment_expiry_hours * 3600 * 1000;

    if (effectiveExpiresAt > now.getTime() && (!tx.expires_at ? tx.created_at > fallbackCutoffIso : true)) {
      continue;
    }

    const closedRes = await closeAnchorVirtualNuban(tx.virtual_nuban_id);
    const upd = await updateTransactionStrict(
      tx.id,
      {
        status: 'EXPIRED',
        expired_at: nowIso,
        virtual_account_closed: closedRes.closed,
        updated_at: nowIso,
      },
      supabase
    );
    if (!upd.success) {
      throw new Error(`Failed updating EXPIRED status on transaction ${tx.id}: ${upd.error}`);
    }
    expiredIds.push(tx.id);
  }

  if (expiredIds.length > 0) {
    logInfo('UNPAID_ORDERS_EXPIRED', { expiredCount: expiredIds.length });
  }
  return { expiredCount: expiredIds.length, processedIds: expiredIds };
}

/**
 * Flags FUNDS_LOCKED orders that passed dispatch_deadline_at (Scenario 6 / admin review)
 * and sends 24-hour pre-expiry buyer WhatsApp reminders.
 */
export async function flagOverdueDispatchesAndSendReminders(
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<{ overdueFlagged: number; remindersSent: number }> {
  const supabase = supabaseClient || getServiceSupabase();
  const cfg = await getDeliveryAndLifecycleConfig(supabase);
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: activeRows, error: actErr } = await supabase
    .from('transactions')
    .select('*')
    .in('status', ['FUNDS_LOCKED', 'DISPATCHED'])
    .limit(150);

  if (actErr) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Overdue Dispatch Query Failed (Fail Closed)',
      details: { error: actErr.message },
    }).catch(() => {});
    throw new Error(`Failed querying active orders for dispatch check: ${actErr.message}`);
  }

  let overdueFlagged = 0;
  let remindersSent = 0;

  for (const tx of activeRows || []) {
    // 1. Overdue Dispatch Check (FUNDS_LOCKED only; 3 calendar days same-city, 7 calendar days interstate)
    if (tx.status === 'FUNDS_LOCKED' && tx.paid_at && !tx.review_hold) {
      const configuredDispatchDays =
        tx.delivery_type === 'interstate'
          ? cfg.delivery.interstate_dispatch_deadline_days
          : cfg.delivery.dispatch_deadline_days;
      const dispatchDeadlineMs = tx.dispatch_deadline_at
        ? new Date(tx.dispatch_deadline_at).getTime()
        : new Date(tx.paid_at).getTime() + configuredDispatchDays * 24 * 3600 * 1000;

      if (now.getTime() > dispatchDeadlineMs) {
        const flagUpd = await updateTransactionStrict(
          tx.id,
          {
            review_hold: true,
            review_hold_reason: `Overdue dispatch deadline (>${configuredDispatchDays} calendar days without proof of dispatch — referred for administrative review)`,
            dispute_scenario: 6,
            updated_at: nowIso,
          },
          supabase
        );
        if (!flagUpd.success) {
          throw new Error(`Failed flagging overdue dispatch for ${tx.id}: ${flagUpd.error}`);
        }
        overdueFlagged++;
        await sendSystemAlert({
          type: 'RISK_HOLD',
          severity: 'WARNING',
          title: 'Overdue Vendor Dispatch Flagged for Admin Review (Scenario 6)',
          transactionId: tx.id,
          vendorHandle: tx.vendor_handle,
          details: {
            paidAt: tx.paid_at,
            dispatchDeadlineAt: new Date(dispatchDeadlineMs).toISOString(),
            rule: 'Scenario 6: Vendor Failure to Deliver',
          },
        }).catch(() => {});
      }
    }

    // 2. Buyer 24-hour delivery reminder
    if (!tx.reminder_sent_at && tx.buyer_phone) {
      const deliveryDeadlineMs = tx.delivery_deadline_at
        ? new Date(tx.delivery_deadline_at).getTime()
        : tx.paid_at
        ? new Date(tx.paid_at).getTime() +
          (tx.delivery_type === 'interstate' ? cfg.delivery.interstate_days : cfg.delivery.same_city_days) *
            24 *
            3600 *
            1000
        : null;

      if (deliveryDeadlineMs) {
        const msRemaining = deliveryDeadlineMs - now.getTime();
        const reminderThresholdMs = cfg.delivery.reminder_hours_before_expiry * 3600 * 1000;
        if (msRemaining > 0 && msRemaining <= reminderThresholdMs) {
          const hoursLeft = Math.max(1, Math.round(msRemaining / (3600 * 1000)));
          const wa = await sendDeliveryReminderWhatsapp(
            {
              transactionId: tx.id,
              buyerPhone: tx.buyer_phone,
              itemName: tx.item_name || 'Escrow Order',
              vendorDisplayName: tx.vendor_handle || 'Relyvora Vendor',
              hoursLeftText: `${hoursLeft} hour(s)`,
              vendorId: tx.vendor_id,
            },
            supabase
          );
          if (wa.success) {
            remindersSent++;
            const remUpd = await updateTransactionStrict(
              tx.id,
              { reminder_sent_at: nowIso, updated_at: nowIso },
              supabase
            );
            if (!remUpd.success) {
              throw new Error(`Failed recording reminder_sent_at for ${tx.id}: ${remUpd.error}`);
            }
          }
        }
      }
    }
  }

  return { overdueFlagged, remindersSent };
}

/**
 * Shared Two-Leg Escrow Settlement Execution (Vendor Payout Leg 1 + Fee Revenue Leg 2)
 * Used by POST /api/escrow/release, POST /api/escrow/settle, cooling auto-settlement, and stuck-leg retry.
 */
export async function executeReleaseSettlementLegs(params: {
  transactionId: string;
  vendorId?: string | null;
  vendorHandle?: string | null;
  vendorAnchorAccountId?: string | null;
  vendorPayoutAmountNaira: number;
  protectionFeeNaira: number;
  isLive: boolean;
  preReleaseSalesCount?: number;
  existingVendorTransferId?: string | null;
  existingFeeTransferId?: string | null;
  existingStatus?: string;
  supabaseClient?: ReturnType<typeof getServiceSupabase>;
}): Promise<{
  success: boolean;
  statusCode: number;
  status: string;
  vendorTransferId?: string;
  feeTransferId?: string;
  transferStatus?: string;
  feeTransferStatus?: string;
  warning?: string;
  error?: string;
  transaction?: any;
}> {
  const supabase = params.supabaseClient || getServiceSupabase();
  const fboAccountId = getAnchorFboAccountId();
  const revenueAccountId = getAnchorRevenueAccountId();
  const leg1Ref = `relyvora_${params.transactionId}_leg1_vendor`;
  const leg2Ref = `relyvora_${params.transactionId}_leg2_fee`;

  let leg1TransferId = params.existingVendorTransferId || null;
  let leg1Status = 'COMPLETED';

  // LEG 1: Vendor Payout (only skipped once DB status moved to VENDOR_PAID or RELEASED)
  if (params.existingStatus !== 'VENDOR_PAID' && params.existingStatus !== 'RELEASED') {
    const vendorAcc = params.vendorAnchorAccountId?.trim() || null;
    if (params.isLive && (!vendorAcc || vendorAcc === revenueAccountId)) {
      await sendSystemAlert({
        type: 'PAYOUT_FAILURE',
        severity: 'CRITICAL',
        title: 'Vendor Deposit Account Missing During Release (Transfer Blocked)',
        transactionId: params.transactionId,
        vendorHandle: params.vendorHandle || undefined,
        details: { message: 'Missing/invalid anchor_deposit_account_id; never substituted with revenue account.' },
      }).catch(() => {});
      return {
        success: false,
        statusCode: 422,
        status: 'RELEASING',
        error: 'Vendor does not have a valid verified Anchor payout deposit account linked. Funds stay safely held.',
      };
    }

    const leg1Exec = await executeWithDurableTransferIntent({
      transactionId: params.transactionId,
      legType: 'VENDOR_PAYOUT',
      reference: leg1Ref,
      sourceAccountId: fboAccountId,
      destinationAccountId: vendorAcc || 'sandbox_vendor_deposit',
      amountKobo: Math.round(params.vendorPayoutAmountNaira * 100),
      isLive: params.isLive,
      reason: `Relyvora Payout: ${params.vendorHandle || 'Vendor'} (${params.transactionId.slice(0, 8)})`,
      transferKind: 'BOOK',
      sandboxPrefix: 'sandbox_vendor',
      supabaseClient: supabase,
    });

    if (leg1Exec.transferId && leg1Exec.intentStatus === 'ACCEPTED_PENDING') {
      await updateTransactionStrict(
        params.transactionId,
        {
          anchor_vendor_transfer_id: leg1Exec.transferId,
          transfer_status: 'ACCEPTED_PENDING',
          settlement_failure_reason: null,
        },
        supabase
      );
      return {
        success: false,
        statusCode: 202,
        status: 'RELEASING',
        vendorTransferId: leg1Exec.transferId,
        transferStatus: 'ACCEPTED_PENDING',
        warning: 'Vendor payout transfer accepted by provider (PENDING). Settlement finalization awaits provider confirmation.',
      };
    }

    if (!leg1Exec.success || leg1Exec.intentStatus !== 'COMPLETED' || !leg1Exec.transferId) {
      await updateTransactionStrict(
        params.transactionId,
        {
          ...(leg1Exec.transferId ? { anchor_vendor_transfer_id: leg1Exec.transferId } : {}),
          transfer_status: leg1Exec.intentStatus,
          settlement_failure_reason: leg1Exec.error || 'Leg 1 vendor payout transfer failed',
        },
        supabase
      );
      await sendSystemAlert({
        type: 'PAYOUT_FAILURE',
        severity: 'CRITICAL',
        title: `Anchor Settlement Leg 1 ${leg1Exec.intentStatus} (Vendor Payout)`,
        transactionId: params.transactionId,
        vendorHandle: params.vendorHandle || undefined,
        details: {
          errorMessage: leg1Exec.error,
          intentStatus: leg1Exec.intentStatus,
          amountNaira: params.vendorPayoutAmountNaira,
          reference: leg1Ref,
        },
      }).catch(() => {});
      return {
        success: false,
        statusCode: 502,
        status: 'RELEASING',
        vendorTransferId: leg1Exec.transferId,
        transferStatus: leg1Exec.intentStatus,
        error: `Vendor payout transfer ${leg1Exec.intentStatus}: ${leg1Exec.error || 'Anchor error'}`,
      };
    }

    leg1TransferId = leg1Exec.transferId;
    leg1Status = leg1Exec.intentStatus;

    const { error: step1Err } = await supabase.rpc('rpc_finalize_release_step', {
      p_transaction_id: params.transactionId,
      p_step: 'VENDOR_PAID',
      p_transfer_id: leg1TransferId,
      p_idempotency_key: leg1Ref,
    });
    if (step1Err) {
      return {
        success: false,
        statusCode: 500,
        status: 'RELEASING',
        vendorTransferId: leg1TransferId,
        error: `rpc_finalize_release_step VENDOR_PAID failed: ${step1Err.message}`,
      };
    }

    await updateTransactionStrict(
      params.transactionId,
      { transfer_status: leg1Status, settlement_failure_reason: null },
      supabase
    );
  }

  // LEG 2: Relyvora Protection Fee BookTransfer
  let leg2TransferId = params.existingFeeTransferId || null;
  let leg2Status = 'COMPLETED';
  let finalStepRes: any = null;

  if (params.existingStatus !== 'RELEASED') {
    const leg2Exec = await executeWithDurableTransferIntent({
      transactionId: params.transactionId,
      legType: 'PLATFORM_FEE',
      reference: leg2Ref,
      sourceAccountId: fboAccountId,
      destinationAccountId: revenueAccountId,
      amountKobo: Math.round(params.protectionFeeNaira * 100),
      isLive: params.isLive,
      reason: `Relyvora Protection Fee Collection (${params.transactionId.slice(0, 8)})`,
      transferKind: 'BOOK',
      sandboxPrefix: 'sandbox_fee',
      supabaseClient: supabase,
    });

    if (leg2Exec.transferId && leg2Exec.intentStatus === 'ACCEPTED_PENDING') {
      await updateTransactionStrict(
        params.transactionId,
        {
          anchor_fee_transfer_id: leg2Exec.transferId,
          fee_transfer_status: 'ACCEPTED_PENDING',
          settlement_failure_reason: null,
        },
        supabase
      );
      return {
        success: false,
        statusCode: 202,
        status: 'VENDOR_PAID',
        vendorTransferId: leg1TransferId || undefined,
        feeTransferId: leg2Exec.transferId,
        transferStatus: leg1Status,
        feeTransferStatus: 'ACCEPTED_PENDING',
        warning: 'Vendor payout completed; platform fee transfer accepted in PENDING state awaiting confirmation.',
      };
    }

    if (!leg2Exec.success || leg2Exec.intentStatus !== 'COMPLETED' || !leg2Exec.transferId) {
      await updateTransactionStrict(
        params.transactionId,
        {
          ...(leg2Exec.transferId ? { anchor_fee_transfer_id: leg2Exec.transferId } : {}),
          fee_transfer_status: leg2Exec.intentStatus,
          settlement_failure_reason: leg2Exec.error || 'Leg 2 fee revenue transfer failed',
        },
        supabase
      );
      await sendSystemAlert({
        type: 'PAYOUT_FAILURE',
        severity: 'CRITICAL',
        title: `Anchor Settlement Leg 2 ${leg2Exec.intentStatus} (Fee Revenue)`,
        transactionId: params.transactionId,
        vendorHandle: params.vendorHandle || undefined,
        details: {
          errorMessage: leg2Exec.error,
          intentStatus: leg2Exec.intentStatus,
          feeNaira: params.protectionFeeNaira,
          reference: leg2Ref,
          leg1VendorTransferId: leg1TransferId,
        },
      }).catch(() => {});

      return {
        success: true,
        statusCode: 200,
        status: 'VENDOR_PAID',
        vendorTransferId: leg1TransferId || undefined,
        feeTransferId: leg2Exec.transferId,
        transferStatus: leg1Status,
        feeTransferStatus: leg2Exec.intentStatus,
        warning: 'Vendor payout leg processed. Platform revenue leg pending retry.',
      };
    }

    leg2TransferId = leg2Exec.transferId;
    leg2Status = leg2Exec.intentStatus;

    const { data: step2Data, error: step2Err } = await supabase.rpc('rpc_finalize_release_step', {
      p_transaction_id: params.transactionId,
      p_step: 'RELEASED',
      p_transfer_id: leg2TransferId,
      p_idempotency_key: leg2Ref,
    });
    if (step2Err) {
      return {
        success: false,
        statusCode: 500,
        status: 'VENDOR_PAID',
        vendorTransferId: leg1TransferId || undefined,
        feeTransferId: leg2TransferId,
        error: `rpc_finalize_release_step RELEASED failed: ${step2Err.message}`,
      };
    }
    finalStepRes = step2Data;

    await updateTransactionStrict(
      params.transactionId,
      {
        fee_transfer_status: leg2Status,
        retained_fee_transferred: true,
        settlement_failure_reason: null,
      },
      supabase
    );
  }

  if (params.vendorId) {
    await recordCompletedOrderAndEvaluateTier({
      vendorId: params.vendorId,
      transactionId: params.transactionId,
      preReleaseSalesCount: params.preReleaseSalesCount,
      alreadyIncrementedInDb: Boolean(finalStepRes?.vendor_sales_incremented),
      supabaseClient: supabase,
    }).catch(() => {});
  }

  const { data: finalTx } = await supabase
    .from('transactions')
    .select(
      `${SAFE_TRANSACTION_PUBLIC_COLUMNS}, vendor_paid_at, anchor_vendor_transfer_id, anchor_fee_transfer_id, anchor_transfer_id, anchor_revenue_transfer_id, transfer_status, fee_transfer_status`
    )
    .eq('id', params.transactionId)
    .maybeSingle();

  return {
    success: true,
    statusCode: 200,
    status: finalTx?.status || 'RELEASED',
    vendorTransferId: leg1TransferId || undefined,
    feeTransferId: leg2TransferId || undefined,
    transferStatus: leg1Status,
    feeTransferStatus: leg2Status,
    transaction: finalTx || undefined,
  };
}

/**
 * Automatically continues eligible settlement once a cooling period (payout_available_at) has elapsed,
 * without requiring the buyer's 6-digit release code to be entered a second time.
 */
export async function settleEligibleCoolingOrders(
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<{ checked: number; settled: number; failed: number }> {
  const supabase = supabaseClient || getServiceSupabase();
  const nowIso = new Date().toISOString();
  const isLive = process.env.PAYMENTS_MODE === 'live';

  const { data: candidates, error: selErr } = await supabase
    .from('transactions')
    .select('id, vendor_id, vendor_handle')
    .in('status', ['FUNDS_LOCKED', 'DISPATCHED'])
    .not('code_verified_at', 'is', null)
    .lte('payout_available_at', nowIso)
    .eq('review_hold', false)
    .eq('order_blocked', false)
    .eq('legal_hold', false)
    .limit(50);

  if (selErr) {
    throw new Error(`Failed querying cooling-ready orders: ${selErr.message}`);
  }

  let checked = 0;
  let settled = 0;
  let failed = 0;

  for (const row of candidates || []) {
    checked++;
    const liveGate = await evaluateLivePaymentGateServer({
      vendorId: row.vendor_id,
      requireVendorKyc: Boolean(row.vendor_id),
      supabaseClient: supabase,
    });
    if (!liveGate.allowed) {
      failed++;
      logWarn('COOLING_SETTLE_GATE_BLOCKED', {
        transactionId: row.id,
        code: liveGate.code,
        error: liveGate.error,
      });
      continue;
    }

    const { data: prep, error: prepErr } = await supabase.rpc('rpc_auto_settle_after_cooling', {
      p_transaction_id: row.id,
    });
    if (prepErr || !prep?.success) {
      failed++;
      continue;
    }

    const res = await executeReleaseSettlementLegs({
      transactionId: row.id,
      vendorId: prep.vendor_id || row.vendor_id,
      vendorHandle: prep.vendor_handle || row.vendor_handle,
      vendorAnchorAccountId: prep.vendor_anchor_account_id,
      vendorPayoutAmountNaira: Number(prep.vendor_payout_amount),
      protectionFeeNaira: Number(prep.protection_fee) || 500,
      isLive,
      supabaseClient: supabase,
    });

    if (res.success && res.status === 'RELEASED') {
      settled++;
    } else {
      failed++;
    }
  }

  return { checked, settled, failed };
}

/**
 * Retries orders stuck in RELEASING or VENDOR_PAID beyond stuck_settlement_minutes using deterministic references
 * verified through transfer_intents before re-submission.
 */
export async function retryStuckSettlementLegs(
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<{ checked: number; recovered: number; failed: number }> {
  const supabase = supabaseClient || getServiceSupabase();
  const cfg = await getDeliveryAndLifecycleConfig(supabase);
  const cutoffIso = new Date(
    Date.now() - cfg.lifecycle.stuck_settlement_minutes * 60 * 1000
  ).toISOString();

  const { data: stuckRows, error: stuckErr } = await supabase
    .from('transactions')
    .select('*, vendors(id, anchor_deposit_account_id, kyc_status, is_suspended)')
    .in('status', ['RELEASING', 'VENDOR_PAID'])
    .lt('updated_at', cutoffIso)
    .limit(50);

  if (stuckErr) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Stuck Settlement Query Failed (Fail Closed)',
      details: { error: stuckErr.message },
    }).catch(() => {});
    throw new Error(`Failed querying stuck settlements: ${stuckErr.message}`);
  }

  let checked = 0;
  let recovered = 0;
  let failed = 0;
  const isLive = process.env.PAYMENTS_MODE === 'live';

  for (const tx of stuckRows || []) {
    checked++;
    try {
      const vendorMeta = tx.vendors as any;
      const liveGate = await evaluateLivePaymentGateServer({
        vendorId: tx.vendor_id,
        vendor: vendorMeta && typeof vendorMeta.kyc_status === 'string' ? vendorMeta : undefined,
        requireVendorKyc: Boolean(tx.vendor_id),
        supabaseClient: supabase,
      });
      if (!liveGate.allowed) {
        failed++;
        logWarn('STUCK_SETTLEMENT_GATE_BLOCKED', {
          transactionId: tx.id,
          code: liveGate.code,
          error: liveGate.error,
        });
        continue;
      }

      const vendorAcc = vendorMeta?.anchor_deposit_account_id;
      const total = Number(tx.total_amount) || 0;
      const feeAmt = Number(tx.protection_fee) || 500;
      const vendorAmt = Math.max(0, total - feeAmt);

      const res = await executeReleaseSettlementLegs({
        transactionId: tx.id,
        vendorId: tx.vendor_id,
        vendorHandle: tx.vendor_handle,
        vendorAnchorAccountId: vendorAcc,
        vendorPayoutAmountNaira: vendorAmt,
        protectionFeeNaira: feeAmt,
        isLive,
        existingVendorTransferId: tx.anchor_vendor_transfer_id,
        existingFeeTransferId: tx.anchor_fee_transfer_id,
        existingStatus: tx.status,
        supabaseClient: supabase,
      });

      if (res.success && res.status === 'RELEASED') {
        recovered++;
        await sendSystemAlert({
          type: 'STUCK_FUNDS',
          severity: 'WARNING',
          title: `Stuck Settlement Leg Recovered (${tx.id.slice(0, 8)})`,
          transactionId: tx.id,
          vendorHandle: tx.vendor_handle,
          details: {
            previousStatus: tx.status,
            vendorTransferId: res.vendorTransferId,
            feeTransferId: res.feeTransferId,
          },
        }).catch(() => {});
      } else {
        failed++;
      }
    } catch (err: any) {
      failed++;
      logError('STUCK_SETTLEMENT_RETRY_FAILED', { transactionId: tx.id, error: err?.message });
      await sendSystemAlert({
        type: 'PAYOUT_FAILURE',
        severity: 'CRITICAL',
        title: `Stuck Settlement Retry Failed (${tx.id.slice(0, 8)})`,
        transactionId: tx.id,
        vendorHandle: tx.vendor_handle,
        details: { status: tx.status, error: err?.message || 'Unknown transfer failure' },
      }).catch(() => {});
    }
  }

  return { checked, recovered, failed };
}

/**
 * Executes a verified buyer refund via Anchor NIP (or sandbox reference) for:
 * - Vendor cancellation after payment
 * - Late deposit on EXPIRED / CANCELLED order
 * - Partial deposit refund
 * - Excess overpayment refund
 * Strictly refuses unless resolveVerifiedRefundDestination(tx) returns verified=true.
 */
export async function executeBuyerOrderRefund(params: {
  tx: Record<string, any>;
  amountNgn: number;
  reasonTag: 'VENDOR_CANCEL_REFUND' | 'LATE_DEPOSIT_REFUND' | 'PARTIAL_DEPOSIT_REFUND' | 'EXCESS_DEPOSIT_REFUND';
  targetStatus?: 'REFUNDED' | null;
  referenceKey: string;
  adminEmail?: string;
  supabaseClient?: ReturnType<typeof getServiceSupabase>;
}): Promise<{ success: boolean; transferId?: string; statusCode: number; error?: string }> {
  const supabase = params.supabaseClient || getServiceSupabase();
  const amt = Number(params.amountNgn || 0);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { success: false, statusCode: 400, error: 'Refund amount must be greater than ₦0.' };
  }

  const dest = await resolveVerifiedRefundDestination(params.tx, supabase);
  if (!dest.verified || !dest.accountNumber || !dest.bankCode) {
    return {
      success: false,
      statusCode: 422,
      error:
        'Verified buyer refund destination missing. Buyer must confirm a Nigerian NUBAN via WhatsApp OTP before any refund transfer can execute.',
    };
  }

  const isLive = process.env.PAYMENTS_MODE === 'live';
  const fboAccountId = getAnchorFboAccountId();
  let buyerCounterPartyId = 'sandbox_buyer_cp';

  if (isLive) {
    try {
      const cp = await createAnchorCounterParty({
        bankCode: dest.bankCode,
        accountNumber: dest.accountNumber,
        accountName: dest.accountName || 'Verified Buyer',
        verifyName: false,
      });
      buyerCounterPartyId = cp.counterPartyId;
    } catch (err: any) {
      logWarn('BUYER_REFUND_COUNTERPARTY_FAILED', {
        transactionId: params.tx.id,
        reasonTag: params.reasonTag,
        error: err?.message,
      });
      return {
        success: false,
        statusCode: 502,
        error: err?.message || 'Anchor refund counterparty lookup failed.',
      };
    }
  }

  const refundExec = await executeWithDurableTransferIntent({
    transactionId: params.tx.id,
    legType: params.reasonTag === 'VENDOR_CANCEL_REFUND' ? 'CANCEL_REFUND' : 'BUYER_REFUND',
    reference: params.referenceKey,
    sourceAccountId: fboAccountId,
    destinationAccountId: buyerCounterPartyId,
    counterPartyId: buyerCounterPartyId,
    amountKobo: Math.round(amt * 100),
    isLive,
    reason: `Relyvora ${params.reasonTag} (${String(params.tx.id).slice(0, 8)})`,
    transferKind: 'NIP',
    sandboxPrefix: `sandbox_${params.reasonTag.toLowerCase()}`,
    supabaseClient: supabase,
  });

  if (refundExec.transferId && refundExec.intentStatus === 'ACCEPTED_PENDING') {
    const pendingPatch: Record<string, any> = {
      updated_at: new Date().toISOString(),
      refund_transfer_status: 'ACCEPTED_PENDING',
    };
    if (params.reasonTag === 'EXCESS_DEPOSIT_REFUND' || params.reasonTag === 'LATE_DEPOSIT_REFUND') {
      pendingPatch.excess_refund_amount = amt;
      pendingPatch.excess_refund_transfer_id = refundExec.transferId;
    } else {
      pendingPatch.refund_transfer_id = refundExec.transferId;
    }
    await updateTransactionStrict(params.tx.id, pendingPatch, supabase);
    return {
      success: false,
      statusCode: 202,
      transferId: refundExec.transferId,
      error: 'Buyer refund transfer accepted by provider (PENDING). Refund finalization awaits confirmation.',
    };
  }

  if (!refundExec.success || refundExec.intentStatus !== 'COMPLETED' || !refundExec.transferId) {
    await updateTransactionStrict(
      params.tx.id,
      {
        updated_at: new Date().toISOString(),
        refund_transfer_status: refundExec.intentStatus,
        ...(refundExec.transferId
          ? params.reasonTag === 'EXCESS_DEPOSIT_REFUND' || params.reasonTag === 'LATE_DEPOSIT_REFUND'
            ? { excess_refund_transfer_id: refundExec.transferId }
            : { refund_transfer_id: refundExec.transferId }
          : {}),
      },
      supabase
    );
    logWarn('BUYER_REFUND_TRANSFER_FAILED', {
      transactionId: params.tx.id,
      reasonTag: params.reasonTag,
      intentStatus: refundExec.intentStatus,
      error: refundExec.error,
    });
    return {
      success: false,
      statusCode: 502,
      error: refundExec.error || 'Anchor refund transfer failed.',
    };
  }
  const refundTransferId = refundExec.transferId;

  const nowIso = new Date().toISOString();
  const patch: Record<string, any> = {
    updated_at: nowIso,
    refund_transfer_status: refundExec.intentStatus,
  };
  if (params.reasonTag === 'EXCESS_DEPOSIT_REFUND' || params.reasonTag === 'LATE_DEPOSIT_REFUND') {
    patch.excess_refund_amount = amt;
    patch.excess_refund_transfer_id = refundTransferId;
    patch.review_hold = false;
    patch.review_hold_reason = null;
  } else {
    patch.refund_transfer_id = refundTransferId;
    patch.resolved_at = nowIso;
    patch.resolution_action = params.reasonTag;
  }
  if (params.targetStatus === 'REFUNDED') {
    patch.status = 'REFUNDED';
  }

  const upd = await updateTransactionStrict(params.tx.id, patch, supabase);
  if (!upd.success) {
    return {
      success: false,
      statusCode: 500,
      error: upd.error || 'Failed persisting buyer refund update to database.',
    };
  }

  await recordLedgerEntry({
    transactionId: params.tx.id,
    entryType: 'REFUND_BUYER',
    amount: amt,
    currency: 'NGN',
    fromAccount: 'Relyvora Escrow FBO',
    toAccount: `Verified Buyer (${dest.maskedAccount || '******'})`,
    anchorTransferId: refundTransferId,
    idempotencyKey: `ledger_${params.referenceKey}`,
    metadata: {
      reasonTag: params.reasonTag,
      source: dest.source,
      executedBy: params.adminEmail || 'system:lifecycle',
    },
  });

  await sendSystemAlert({
    type: 'ADMIN_ACTION',
    severity: 'WARNING',
    title: `Buyer Refund Executed (${params.reasonTag})`,
    transactionId: params.tx.id,
    vendorHandle: params.tx.vendor_handle,
    details: {
      amountNgn: amt,
      transferId: refundTransferId,
      destinationSource: dest.source,
      maskedAccount: dest.maskedAccount,
    },
  }).catch(() => {});

  return { success: true, statusCode: 200, transferId: refundTransferId };
}
