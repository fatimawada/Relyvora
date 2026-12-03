import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { verifyAdminSession } from '@/lib/adminAuth';
import { getClientIp } from '@/lib/rateLimit';
import { sendSystemAlert } from '@/lib/alerts';
import { logAndAlertAdminAction, validateAdminTypedConfirmation } from '@/lib/adminSafety';
import {
  recordDisputeAndDemoteIfNeeded,
  recordVendorComplianceStrike,
} from '@/lib/vendorTiers';
import { resolveVerifiedRefundDestination } from '@/lib/refundDestination';
import {
  createAnchorCounterParty,
  getAnchorFboAccountId,
  getAnchorRevenueAccountId,
} from '@/lib/anchor';
import { executeWithDurableTransferIntent } from '@/lib/transferIntents';
import { sendDisputeOpenedOrUpdatedWhatsapp } from '@/lib/whatsapp';
import { buildAdminDisputeStepUpTargetParams, consumeStepUpGrant } from '@/lib/stepUpAuth';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

export async function POST(request: NextRequest) {
  try {
    // 1. Phase G2.5 Admin Authentication (@supabase/ssr session, confirmed email, app_metadata.role='admin', ADMIN_USER_IDS, AAL2 MFA)
    const auth = await verifyAdminSession(request);
    if (!auth.authorized || !auth.user?.id) {
      return NextResponse.json(
        {
          success: false,
          error: auth.error || 'Unauthorized admin access',
          code: auth.code,
          aal: auth.aal,
          mfaEnrolled: auth.mfaEnrolled,
          enrollmentUrl: auth.enrollmentUrl || '/admin/security',
        },
        { status: auth.statusCode }
      );
    }

    const verifiedAdminEmail = auth.user.email;
    const clientIp = getClientIp(request);

    const body = await request.json();
    const {
      transactionId,
      scenarioId,
      resolutionNotes = '',
      overrideReason,
      overrideConfirmed = false,
      overrideBuyerRefund,
      overrideVendorPayout,
      refundClassification,
      typedConfirmation,
    } = body;

    if (!transactionId || scenarioId === undefined) {
      return NextResponse.json(
        { success: false, error: 'transactionId and scenarioId are required.' },
        { status: 400 }
      );
    }

    const scenarioNum = Number(scenarioId);
    if (isNaN(scenarioNum) || scenarioNum < 1 || scenarioNum > 8) {
      return NextResponse.json(
        { success: false, error: 'scenarioId must be an integer between 1 and 8.' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    // 1b. Mandatory fresh AAL2 step-up verification bound to ALL material financial parameters
    //     (transactionId, scenarioId, overrideConfirmed, overrideBuyerRefund, overrideVendorPayout, refundClassification)
    //     Typed confirmation + session age NEVER substitute for fresh single-use AAL2 step-up.
    const adminStepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);
    const adminStepUp = await consumeStepUpGrant({
      token: adminStepUpToken,
      userId: auth.user.id,
      sessionId: auth.user.sessionId || `uid:${auth.user.id}`,
      expectedAction: 'admin_dispute_resolve',
      expectedTargetParams: buildAdminDisputeStepUpTargetParams({
        transactionId: String(transactionId),
        scenarioId: scenarioNum,
        overrideConfirmed: Boolean(overrideConfirmed),
        overrideBuyerRefund,
        overrideVendorPayout,
        refundClassification,
      }),
      requireAal2: true,
      supabaseClient: supabase,
    });
    if (!adminStepUp.valid) {
      await recordSecurityAuditEvent({
        userId: auth.user.id,
        actorRole: 'ADMIN',
        eventType: 'STEP_UP_DENIED',
        status: 'DENIED',
        ipAddress: clientIp,
        userAgent: request.headers.get('user-agent'),
        metadata: { action: 'admin_dispute_resolve', reason: adminStepUp.code },
        supabaseClient: supabase,
      });
      return NextResponse.json(
        {
          success: false,
          code: adminStepUp.code || 'STEP_UP_REQUIRED',
          error:
            adminStepUp.error ||
            'Fresh authenticator-app (AAL2) step-up verification is required before executing dispute settlement.',
        },
        { status: adminStepUp.statusCode || 403 }
      );
    }

    // 2. PHASE 1: PREPARE DISPUTE RESOLUTION (Atomic Postgres RPC)
    const { data: prepResult, error: prepError } = await supabase.rpc('rpc_admin_prepare_dispute_resolution', {
      p_transaction_id: transactionId,
      p_scenario_number: scenarioNum,
      p_admin_email: verifiedAdminEmail,
      p_resolution_notes: (resolutionNotes || '').trim(),
      p_override_reason: overrideReason ? overrideReason.trim() : null,
      p_override_confirmed: Boolean(overrideConfirmed),
      p_override_buyer_refund: overrideBuyerRefund !== undefined && overrideBuyerRefund !== null ? Number(overrideBuyerRefund) : null,
      p_override_vendor_payout: overrideVendorPayout !== undefined && overrideVendorPayout !== null ? Number(overrideVendorPayout) : null,
      p_refund_classification: refundClassification ? String(refundClassification).trim() : null,
    });

    if (prepError) {
      console.error('RPC rpc_admin_prepare_dispute_resolution error:', prepError);
      return NextResponse.json({ success: false, error: prepError.message }, { status: 500 });
    }

    if (!prepResult?.success) {
      return NextResponse.json(
        {
          success: false,
          error: prepResult?.message || prepResult?.error || 'Failed to prepare dispute resolution',
          code: prepResult?.error,
          currentStatus: prepResult?.current_status,
        },
        { status: 400 }
      );
    }

    const {
      buyer_refund_amount: buyerAmt,
      vendor_payout_amount: vendorAmt,
      relyvora_fee: feeAmt,
      resolution_action: resolutionAction,
      refund_classification: resolvedClassification,
      scenario_name: scenarioName,
      refund_destination_account: refundDestAcc,
      refund_destination_bank: refundDestBank,
      existing_refund_transfer_id: existingRefundId,
      existing_payout_transfer_id: existingPayoutId,
      existing_fee_transfer_id: existingFeeId,
    } = prepResult;

    const confirmAction =
      resolutionAction === 'FULL_REFUND_BUYER' ||
      resolutionAction === 'FULL_REFUND_INCL_FEE' ||
      resolutionAction === 'FULL_REFUND' ||
      resolutionAction === 'REFUND'
        ? 'REFUND'
        : resolutionAction === 'FULL_PAYOUT_VENDOR' || resolutionAction === 'FULL_RELEASE' || resolutionAction === 'RELEASE'
          ? 'RELEASE'
          : 'SPLIT';

    const totalSettlementNgn = Number(buyerAmt || 0) + Number(vendorAmt || 0);
    const confirmCheck = await validateAdminTypedConfirmation({
      action: confirmAction,
      transactionId,
      amountNgn: totalSettlementNgn,
      typedConfirmation,
    });

    if (!confirmCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          code: 'TYPED_CONFIRMATION_REQUIRED',
          expectedPhrase: confirmCheck.expectedPhrase,
          error: confirmCheck.error,
        },
        { status: 400 }
      );
    }

    // 3. Enforce verified refund destination before initiating any buyer refund leg
    let refundTransferId = existingRefundId || null;
    let payoutTransferId = existingPayoutId || null;
    let feeTransferId = existingFeeId || null;
    const isLive = process.env.PAYMENTS_MODE === 'live';
    const fboAccountId = getAnchorFboAccountId();
    const revenueAccountId = getAnchorRevenueAccountId();

    const { data: currentTxLegs } = await supabase
      .from('transactions')
      .select('refund_transfer_status, transfer_status, fee_transfer_status')
      .eq('id', transactionId)
      .maybeSingle();

    const pendingConfirmationLegs: string[] = [];
    const refundAlreadyCompleted = Boolean(refundTransferId) && currentTxLegs?.refund_transfer_status === 'COMPLETED';
    const payoutAlreadyCompleted = Boolean(payoutTransferId) && currentTxLegs?.transfer_status === 'COMPLETED';
    const feeAlreadyCompleted = Boolean(feeTransferId) && currentTxLegs?.fee_transfer_status === 'COMPLETED';

    if (buyerAmt > 0 && !refundAlreadyCompleted) {
      const { data: txForRefund } = await supabase
        .from('transactions')
        .select('*')
        .eq('id', transactionId)
        .single();

      const resolvedDest = await resolveVerifiedRefundDestination(
        txForRefund || {
          id: transactionId,
          refund_destination_account: refundDestAcc,
          refund_destination_bank: refundDestBank,
        },
        supabase
      );

      if (!resolvedDest.verified || !resolvedDest.accountNumber || !resolvedDest.bankCode) {
        return NextResponse.json(
          {
            success: false,
            code: 'REFUND_DESTINATION_UNVERIFIED',
            error:
              'Verified buyer refund destination is missing. Ask the buyer to submit and OTP-verify their Nigerian NUBAN on /order/' +
              transactionId +
              ' before executing any refund.',
          },
          { status: 422 }
        );
      }

      const buyerIdempotencyKey = `dispute_refund_${transactionId}`;
      let buyerCounterPartyId = 'sandbox_buyer_cp';
      if (isLive) {
        try {
          const cpResult = await createAnchorCounterParty({
            bankCode: resolvedDest.bankCode,
            accountNumber: resolvedDest.accountNumber,
            accountName: resolvedDest.accountName || 'Verified Buyer',
            verifyName: false,
          });
          buyerCounterPartyId = cpResult.counterPartyId;
        } catch (cpErr: any) {
          return NextResponse.json({
            success: false,
            status: 'RESOLVING',
            error: `Buyer refund counterparty registration failed: ${cpErr?.message || 'Anchor error'}. Transaction remains in RESOLVING state.`,
            completedLegs: { refund: false, payout: Boolean(payoutTransferId), fee: Boolean(feeTransferId) },
          }, { status: 502 });
        }
      }

      const refundExec = await executeWithDurableTransferIntent({
        transactionId,
        legType: 'DISPUTE_REFUND',
        reference: buyerIdempotencyKey,
        sourceAccountId: fboAccountId,
        destinationAccountId: buyerCounterPartyId,
        counterPartyId: buyerCounterPartyId,
        amountKobo: Math.round(buyerAmt * 100),
        isLive,
        reason: `Relyvora Dispute Refund (${transactionId.substring(0, 8)})`,
        transferKind: 'NIP',
        sandboxPrefix: 'sandbox_refund',
        supabaseClient: supabase,
      });

      if (refundExec.transferId && refundExec.intentStatus === 'ACCEPTED_PENDING') {
        refundTransferId = refundExec.transferId;
        pendingConfirmationLegs.push('refund');
        await supabase
          .from('transactions')
          .update({
            refund_transfer_id: refundTransferId,
            refund_transfer_status: 'ACCEPTED_PENDING',
          })
          .eq('id', transactionId);
      } else if (!refundExec.success || refundExec.intentStatus !== 'COMPLETED' || !refundExec.transferId) {
        return NextResponse.json({
          success: false,
          status: 'RESOLVING',
          transferStatus: refundExec.intentStatus,
          error: `Buyer refund transfer ${refundExec.intentStatus}: ${refundExec.error || 'Anchor transfer error'}. Transaction remains in RESOLVING state.`,
          completedLegs: { refund: false, payout: payoutAlreadyCompleted, fee: feeAlreadyCompleted },
        }, { status: 502 });
      } else {
        refundTransferId = refundExec.transferId;

        const { error: rfUpdErr } = await supabase
          .from('transactions')
          .update({
            refund_transfer_id: refundTransferId,
            refund_transfer_status: refundExec.intentStatus,
          })
          .eq('id', transactionId);
        if (rfUpdErr) {
          return NextResponse.json(
            { success: false, error: `Failed saving refund transfer reference: ${rfUpdErr.message}` },
            { status: 500 }
          );
        }
      }
    }

    // 3b. Execute Vendor Payout Leg (if vendorAmt > 0 and not already COMPLETED)
    // CRITICAL SAFETY: NEVER substitute RELYVORA_REVENUE_ACCOUNT_ID for a missing seller payout account!
    if (vendorAmt > 0 && !payoutAlreadyCompleted) {
      const vendorIdempotencyKey = `dispute_payout_${transactionId}`;
      const { data: txWithVendor, error: vFetchErr } = await supabase
        .from('transactions')
        .select('vendor_id, vendor_handle, vendors(anchor_deposit_account_id)')
        .eq('id', transactionId)
        .single();

      if (vFetchErr) {
        return NextResponse.json({
          success: false,
          status: 'RESOLVING',
          error: `Vendor deposit lookup failed: ${vFetchErr.message}. Settlement obligation remains preserved in RESOLVING.`,
        }, { status: 500 });
      }

      const rawVendorDepositAcc = (txWithVendor?.vendors as any)?.anchor_deposit_account_id;
      const vendorDepositAcc =
        typeof rawVendorDepositAcc === 'string' && rawVendorDepositAcc.trim()
          ? rawVendorDepositAcc.trim()
          : null;

      if (!vendorDepositAcc || vendorDepositAcc === revenueAccountId) {
        await sendSystemAlert({
          type: 'PAYOUT_FAILURE',
          severity: 'CRITICAL',
          title: 'Missing Seller Settlement Account During Dispute Resolution (Transfer Blocked)',
          transactionId,
          vendorHandle: txWithVendor?.vendor_handle,
          details: {
            vendorId: txWithVendor?.vendor_id,
            vendorAmt,
            reason: 'Seller anchor_deposit_account_id is missing or invalid; never substituted with revenue account.',
          },
        }).catch(() => {});

        return NextResponse.json({
          success: false,
          code: 'VENDOR_PAYOUT_ACCOUNT_MISSING',
          status: 'RESOLVING',
          error: 'Seller verified settlement destination account is missing. Settlement obligation is preserved in RESOLVING and requires authorised resolution.',
          completedLegs: { refund: Boolean(refundTransferId), payout: false, fee: Boolean(feeTransferId) },
        }, { status: 422 });
      }

      const payoutExec = await executeWithDurableTransferIntent({
        transactionId,
        legType: 'DISPUTE_PAYOUT',
        reference: vendorIdempotencyKey,
        sourceAccountId: fboAccountId,
        destinationAccountId: vendorDepositAcc,
        amountKobo: Math.round(vendorAmt * 100),
        isLive,
        reason: `Relyvora Dispute Settlement (${transactionId.substring(0, 8)})`,
        transferKind: 'BOOK',
        sandboxPrefix: 'sandbox_payout',
        supabaseClient: supabase,
      });

      if (payoutExec.transferId && payoutExec.intentStatus === 'ACCEPTED_PENDING') {
        payoutTransferId = payoutExec.transferId;
        pendingConfirmationLegs.push('payout');
        await supabase
          .from('transactions')
          .update({
            payout_transfer_id: payoutTransferId,
            transfer_status: 'ACCEPTED_PENDING',
          })
          .eq('id', transactionId);
      } else if (!payoutExec.success || payoutExec.intentStatus !== 'COMPLETED' || !payoutExec.transferId) {
        return NextResponse.json({
          success: false,
          status: 'RESOLVING',
          transferStatus: payoutExec.intentStatus,
          error: `Vendor payout transfer ${payoutExec.intentStatus}: ${payoutExec.error || 'Anchor transfer error'}. Transaction remains in RESOLVING state.`,
          completedLegs: {
            refund: buyerAmt <= 0 || refundAlreadyCompleted || (!pendingConfirmationLegs.includes('refund') && Boolean(refundTransferId)),
            payout: false,
            fee: feeAlreadyCompleted,
          },
        }, { status: 502 });
      } else {
        payoutTransferId = payoutExec.transferId;

        const { error: poUpdErr } = await supabase
          .from('transactions')
          .update({
            payout_transfer_id: payoutTransferId,
            transfer_status: payoutExec.intentStatus,
          })
          .eq('id', transactionId);
        if (poUpdErr) {
          return NextResponse.json(
            { success: false, error: `Failed saving payout transfer reference: ${poUpdErr.message}` },
            { status: 500 }
          );
        }
      }
    }

    // 3c. Execute Retained Protection Fee Leg (if feeAmt > 0 and not already COMPLETED)
    if (feeAmt > 0 && !feeAlreadyCompleted) {
      const feeIdempotencyKey = `dispute_fee_${transactionId}`;
      const feeExec = await executeWithDurableTransferIntent({
        transactionId,
        legType: 'DISPUTE_FEE',
        reference: feeIdempotencyKey,
        sourceAccountId: fboAccountId,
        destinationAccountId: revenueAccountId,
        amountKobo: Math.round(feeAmt * 100),
        isLive,
        reason: `Relyvora Retained Fee (${transactionId.substring(0, 8)})`,
        transferKind: 'BOOK',
        sandboxPrefix: 'sandbox_fee',
        supabaseClient: supabase,
      });

      if (feeExec.transferId && feeExec.intentStatus === 'ACCEPTED_PENDING') {
        feeTransferId = feeExec.transferId;
        pendingConfirmationLegs.push('fee');
        await supabase
          .from('transactions')
          .update({
            anchor_fee_transfer_id: feeTransferId,
            fee_transfer_status: 'ACCEPTED_PENDING',
          })
          .eq('id', transactionId);
      } else if (!feeExec.success || feeExec.intentStatus !== 'COMPLETED' || !feeExec.transferId) {
        return NextResponse.json({
          success: false,
          status: 'RESOLVING',
          transferStatus: feeExec.intentStatus,
          error: `Platform fee transfer ${feeExec.intentStatus}: ${feeExec.error || 'Anchor transfer error'}. Transaction remains in RESOLVING state.`,
          completedLegs: {
            refund: buyerAmt <= 0 || Boolean(refundTransferId),
            payout: vendorAmt <= 0 || Boolean(payoutTransferId),
            fee: false,
          },
        }, { status: 502 });
      } else {
        feeTransferId = feeExec.transferId;

        const { error: feeUpdErr } = await supabase
          .from('transactions')
          .update({
            anchor_fee_transfer_id: feeTransferId,
            fee_transfer_status: feeExec.intentStatus,
            retained_fee_transferred: true,
          })
          .eq('id', transactionId);
        if (feeUpdErr) {
          return NextResponse.json(
            { success: false, error: `Failed saving fee transfer reference: ${feeUpdErr.message}` },
            { status: 500 }
          );
        }
      }
    }

    if (pendingConfirmationLegs.length > 0) {
      return NextResponse.json(
        {
          success: false,
          pendingConfirmation: true,
          status: 'RESOLVING',
          pendingLegs: pendingConfirmationLegs,
          refundTransferId,
          payoutTransferId,
          feeTransferId,
          message:
            'One or more resolution transfers were accepted by Anchor in PENDING state. Transaction remains in RESOLVING until confirmed COMPLETED.',
        },
        { status: 202 }
      );
    }

    // 4. PHASE 3: FINALIZE DISPUTE RESOLUTION (Atomic Postgres RPC)
    const { data: finalResult, error: finalError } = await supabase.rpc('rpc_admin_finalize_dispute_resolution', {
      p_transaction_id: transactionId,
      p_scenario_number: scenarioNum,
      p_scenario_name: scenarioName,
      p_resolution_action: resolutionAction,
      p_buyer_refund_amount: buyerAmt,
      p_vendor_payout_amount: vendorAmt,
      p_relyvora_fee: feeAmt,
      p_anchor_refund_transfer_id: refundTransferId,
      p_anchor_payout_transfer_id: payoutTransferId,
      p_admin_email: verifiedAdminEmail,
      p_resolution_notes: (resolutionNotes || '').trim(),
      p_override_reason: overrideReason || null,
      p_override_confirmed: Boolean(overrideConfirmed),
      p_ip_address: clientIp,
      p_anchor_fee_transfer_id: feeTransferId,
    });

    if (finalError) {
      console.error('RPC rpc_admin_finalize_dispute_resolution error:', finalError);
      return NextResponse.json({ success: false, error: finalError.message }, { status: 500 });
    }

    if (!finalResult?.success) {
      return NextResponse.json({
        success: false,
        error: finalResult?.message || 'Failed to finalize dispute resolution',
      }, { status: 400 });
    }

    // 5. Alert, audit log, vendor dispute demotion, and Scenario 6 compliance strike
    sendSystemAlert({
      type: 'NEW_DISPUTE',
      severity: 'WARNING',
      title: `Dispute Resolved: Scenario ${scenarioNum} (${scenarioName})`,
      transactionId,
      details: {
        resolutionAction,
        buyerRefundAmount: buyerAmt,
        vendorPayoutAmount: vendorAmt,
        platformFee: feeAmt,
        refundTransferId,
        payoutTransferId,
        resolvedBy: verifiedAdminEmail,
        notes: resolutionNotes,
      },
    }).catch(() => {});

    await logAndAlertAdminAction({
      adminEmail: verifiedAdminEmail,
      action: `DISPUTE_FINALIZE_${resolutionAction}`,
      targetType: 'transaction',
      targetId: transactionId,
      ipAddress: clientIp,
      alertTitle: `Admin Resolved Dispute: Scenario ${scenarioNum} (${scenarioName})`,
      severity: totalSettlementNgn >= 1_000_000 ? 'CRITICAL' : 'WARNING',
      skipAuditInsert: true,
      metadata: {
        scenarioNumber: scenarioNum,
        scenarioName,
        resolutionAction,
        buyerRefundAmount: buyerAmt,
        vendorPayoutAmount: vendorAmt,
        relyvoraFee: feeAmt,
        refundTransferId,
        payoutTransferId,
        notes: resolutionNotes,
      },
      supabaseClient: supabase,
    }).catch(() => {});

    const { data: resolvedTxMeta } = await supabase
      .from('transactions')
      .select('vendor_id, vendor_handle, item_name, buyer_phone')
      .eq('id', transactionId)
      .maybeSingle();

    await recordDisputeAndDemoteIfNeeded({
      vendorId: resolvedTxMeta?.vendor_id,
      transactionId,
      reason: `Dispute resolved: Scenario ${scenarioNum} (${scenarioName})`,
      supabaseClient: supabase,
    }).catch(() => {});

    let complianceStrikeResult = null;
    if (scenarioNum === 6 && (resolutionAction === 'FULL_REFUND_BUYER' || resolutionAction === 'FULL_REFUND_INCL_FEE') && resolvedTxMeta?.vendor_id) {
      complianceStrikeResult = await recordVendorComplianceStrike({
        vendorId: resolvedTxMeta.vendor_id,
        transactionId,
        reason: 'Scenario 6: Vendor Failure to Deliver resolved with buyer refund',
        adminEmail: verifiedAdminEmail,
        ipAddress: clientIp,
        supabaseClient: supabase,
      }).catch(() => null);
    }

    // Notify both parties (Phase D Customer Communication) via approved template/ops channels
    if (resolvedTxMeta?.buyer_phone) {
      await sendDisputeOpenedOrUpdatedWhatsapp(
        {
          transactionId,
          recipientPhone: resolvedTxMeta.buyer_phone,
          itemName: resolvedTxMeta.item_name || 'Protected Order',
          updateSummary: `Dispute resolved (${resolvedClassification || resolutionAction})`,
          deadlineText: `Resolved (${resolvedClassification || resolutionAction})`,
          vendorId: resolvedTxMeta.vendor_id || null,
          vendorHandle: resolvedTxMeta.vendor_handle || null,
        },
        supabase
      ).catch(() => {});
    }
    if (resolvedTxMeta?.vendor_id) {
      const { data: vRec } = await supabase
        .from('vendors')
        .select('phone_number')
        .eq('id', resolvedTxMeta.vendor_id)
        .maybeSingle();
      if (vRec?.phone_number) {
        await sendDisputeOpenedOrUpdatedWhatsapp(
          {
            transactionId,
            recipientPhone: vRec.phone_number,
            itemName: resolvedTxMeta.item_name || 'Protected Order',
            updateSummary: `Dispute resolved (${resolvedClassification || resolutionAction})`,
            deadlineText: `Resolved (${resolvedClassification || resolutionAction})`,
            vendorId: resolvedTxMeta.vendor_id,
            vendorHandle: resolvedTxMeta.vendor_handle || null,
          },
          supabase
        ).catch(() => {});
      }
    }

    return NextResponse.json({
      success: true,
      transactionId,
      resolutionId: finalResult.resolution_id,
      status: finalResult.status,
      refundClassification: resolvedClassification || null,
      distribution: {
        buyerRefundAmount: buyerAmt,
        vendorPayoutAmount: vendorAmt,
        relyvoraFee: feeAmt,
      },
      transfers: {
        refundTransferId,
        payoutTransferId,
        feeTransferId,
      },
      ...(complianceStrikeResult ? { complianceStrikeResult } : {}),
      message: `Dispute successfully settled and finalized under Scenario ${scenarioNum}: ${scenarioName}.`,
    });
  } catch (err: any) {
    console.error('Unhandled error in dispute resolution route:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
