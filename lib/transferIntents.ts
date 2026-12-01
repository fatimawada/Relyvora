/**
 * Durable Transfer Intent Registry & Idempotent Anchor Execution
 *
 * Phase A Safeguards:
 * - Persists intent BEFORE provider submission using one deterministic reference per financial leg.
 * - On ambiguous / retry execution, verifies existing provider transfer status (`GET /transfers/{id}`)
 *   before ever submitting again, avoiding duplicate payouts/refunds.
 * - Distinguishes `ACCEPTED_PENDING` vs `COMPLETED` vs `FAILED` vs `REVERSED`.
 */

import { getServiceSupabase } from '@/lib/supabaseServer';
import {
  AnchorApiError,
  executeAnchorBookTransfer,
  executeAnchorNipTransfer,
  getAnchorTransferStatus,
} from '@/lib/anchor';

export type TransferLegType =
  | 'VENDOR_PAYOUT'
  | 'PLATFORM_FEE'
  | 'BUYER_REFUND'
  | 'DISPUTE_REFUND'
  | 'DISPUTE_PAYOUT'
  | 'DISPUTE_FEE'
  | 'CANCEL_REFUND'
  | 'CANCEL_FEE_RETAINED';

export type TransferIntentStatus =
  | 'PENDING_SUBMISSION'
  | 'ACCEPTED_PENDING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REVERSED'
  | 'AMBIGUOUS';

export interface DurableTransferResult {
  success: boolean;
  transferId?: string;
  intentStatus: TransferIntentStatus;
  providerStatus: string;
  idempotentReplay?: boolean;
  error?: string;
}

export function normalizeProviderTransferStatus(rawStatus: string | undefined | null): TransferIntentStatus {
  const s = String(rawStatus || '').toUpperCase().trim();
  if (s === 'SUCCESS' || s === 'COMPLETED' || s === 'SETTLED') return 'COMPLETED';
  if (s === 'FAILED') return 'FAILED';
  if (s === 'REVERSED') return 'REVERSED';
  if (s === 'PENDING' || s === 'PROCESSING' || s === 'QUEUED') return 'ACCEPTED_PENDING';
  return 'AMBIGUOUS';
}

export async function executeWithDurableTransferIntent(params: {
  transactionId: string;
  legType: TransferLegType;
  reference: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountKobo: number;
  isLive: boolean;
  reason: string;
  counterPartyId?: string;
  transferKind: 'BOOK' | 'NIP';
  sandboxPrefix?: string;
  supabaseClient?: ReturnType<typeof getServiceSupabase>;
}): Promise<DurableTransferResult> {
  const supabase = params.supabaseClient || getServiceSupabase();
  const nowIso = new Date().toISOString();

  // 1. Check for existing intent for this durable reference
  let existingIntent: any = null;
  try {
    const { data } = await supabase
      .from('transfer_intents')
      .select('*')
      .eq('reference', params.reference)
      .maybeSingle();
    existingIntent = data;
  } catch {
    // Table may not exist on un-migrated local mocks; fail-safe continue
  }

  if (existingIntent) {
    if (existingIntent.status === 'COMPLETED' && existingIntent.anchor_transfer_id) {
      return {
        success: true,
        transferId: existingIntent.anchor_transfer_id,
        intentStatus: 'COMPLETED',
        providerStatus: existingIntent.provider_status || 'SUCCESS',
        idempotentReplay: true,
      };
    }

    if (existingIntent.status === 'ACCEPTED_PENDING' || existingIntent.status === 'AMBIGUOUS') {
      if (!existingIntent.anchor_transfer_id) {
        if (!params.isLive) {
          return {
            success: true,
            transferId: `${params.sandboxPrefix || 'sandbox_tr'}_${params.reference}`,
            intentStatus: 'COMPLETED',
            providerStatus: 'SUCCESS',
            idempotentReplay: true,
          };
        }
        return {
          success: false,
          intentStatus: existingIntent.status,
          providerStatus: existingIntent.provider_status || 'UNKNOWN',
          error:
            'Prior transfer submission ended without a confirmed provider transfer ID; manual verification is required before retry to avoid duplicate payout.',
        };
      }

      if (!params.isLive) {
        return {
          success: true,
          transferId: existingIntent.anchor_transfer_id,
          intentStatus: 'COMPLETED',
          providerStatus: 'SUCCESS',
          idempotentReplay: true,
        };
      }
      // Query Anchor before blindly retrying an ambiguous or pending transfer
      const verified = await getAnchorTransferStatus(existingIntent.anchor_transfer_id);
      if (verified.verified && verified.providerStatus === 'SUCCESS') {
        try {
          await supabase
            .from('transfer_intents')
            .update({ status: 'COMPLETED', provider_status: 'SUCCESS', updated_at: nowIso })
            .eq('id', existingIntent.id);
        } catch {
          // Non-blocking intent status update
        }
        return {
          success: true,
          transferId: existingIntent.anchor_transfer_id,
          intentStatus: 'COMPLETED',
          providerStatus: 'SUCCESS',
          idempotentReplay: true,
        };
      }
      if (verified.verified && verified.providerStatus === 'PENDING') {
        try {
          await supabase
            .from('transfer_intents')
            .update({ status: 'ACCEPTED_PENDING', provider_status: 'PENDING', updated_at: nowIso })
            .eq('id', existingIntent.id);
        } catch {
          // Non-blocking
        }
        return {
          success: false,
          transferId: existingIntent.anchor_transfer_id,
          intentStatus: 'ACCEPTED_PENDING',
          providerStatus: 'PENDING',
          idempotentReplay: true,
          error: 'Existing provider transfer is still pending confirmation; duplicate submission blocked.',
        };
      }
      if (!verified.verified || verified.providerStatus === 'UNKNOWN') {
        try {
          await supabase
            .from('transfer_intents')
            .update({ status: 'AMBIGUOUS', provider_status: 'UNKNOWN', updated_at: nowIso })
            .eq('id', existingIntent.id);
        } catch {
          // Non-blocking
        }
        return {
          success: false,
          transferId: existingIntent.anchor_transfer_id,
          intentStatus: 'AMBIGUOUS',
          providerStatus: 'UNKNOWN',
          error: `Provider transfer state is unconfirmed (${verified.error || 'UNKNOWN'}); manual verification required before retry.`,
        };
      }
      // FAILED or REVERSED: atomically re-claim intent row before retrying so two workers cannot retry simultaneously
      try {
        const { data: reclaimed, error: reclaimErr } = await supabase
          .from('transfer_intents')
          .update({ status: 'PENDING_SUBMISSION', updated_at: nowIso })
          .eq('id', existingIntent.id)
          .in('status', ['FAILED', 'REVERSED'])
          .select('id');
        if (reclaimErr || (Array.isArray(reclaimed) && reclaimed.length === 0)) {
          return {
            success: false,
            intentStatus: 'AMBIGUOUS',
            providerStatus: 'UNKNOWN',
            error: 'Concurrent retry already claimed this failed/reversed transfer intent; duplicate submission blocked.',
          };
        }
      } catch {
        if (params.isLive) {
          return {
            success: false,
            intentStatus: 'AMBIGUOUS',
            providerStatus: 'UNKNOWN',
            error: 'Could not atomically claim transfer intent for retry.',
          };
        }
      }
    }

    // If an intent exists without an anchor_transfer_id in PENDING_SUBMISSION in live mode, treat cautiously
    if (existingIntent.status === 'PENDING_SUBMISSION' && !existingIntent.anchor_transfer_id && params.isLive) {
      const ageMs = Date.now() - new Date(existingIntent.updated_at || existingIntent.created_at).getTime();
      if (ageMs < 2 * 60 * 1000) {
        return {
          success: false,
          intentStatus: 'AMBIGUOUS',
          providerStatus: 'UNKNOWN',
          error: 'Transfer submission already in flight for this reference.',
        };
      }
    }
  } else {
    // Persist transfer intent BEFORE calling provider (strictly fail closed on unique constraint race)
    let insertErr: { code?: string; message?: string } | null = null;
    try {
      const res = await supabase.from('transfer_intents').insert([
        {
          transaction_id: params.transactionId,
          leg_type: params.legType,
          reference: params.reference,
          source_account_id: params.sourceAccountId,
          destination_account_id: params.destinationAccountId,
          amount_kobo: Math.round(params.amountKobo),
          status: 'PENDING_SUBMISSION',
          created_at: nowIso,
          updated_at: nowIso,
        },
      ]);
      insertErr = res?.error || null;
    } catch (err: any) {
      insertErr = { message: err?.message || String(err) };
    }

    if (insertErr) {
      const isUniqueViolation =
        insertErr.code === '23505' ||
        /duplicate key|unique constraint/i.test(insertErr.message || '');
      if (isUniqueViolation) {
        return {
          success: false,
          intentStatus: 'AMBIGUOUS',
          providerStatus: 'UNKNOWN',
          error:
            'Concurrent worker already claimed this deterministic transfer reference; duplicate provider submission blocked.',
        };
      }
      if (params.isLive) {
        return {
          success: false,
          intentStatus: 'AMBIGUOUS',
          providerStatus: 'UNKNOWN',
          error: `Failed persisting durable transfer intent before live submission: ${insertErr.message || 'DB error'}`,
        };
      }
    }
  }

  // 2. Sandbox short-circuit if not live
  if (!params.isLive) {
    const sandboxId = `${params.sandboxPrefix || 'sandbox_tr'}_${params.reference}`;
    try {
      await supabase
        .from('transfer_intents')
        .update({
          status: 'COMPLETED',
          anchor_transfer_id: sandboxId,
          provider_status: 'SUCCESS',
          updated_at: new Date().toISOString(),
        })
        .eq('reference', params.reference);
    } catch {
      // Ignore mock errors
    }
    return {
      success: true,
      transferId: sandboxId,
      intentStatus: 'COMPLETED',
      providerStatus: 'SUCCESS',
    };
  }

  // 3. Submit to Anchor API
  try {
    const res =
      params.transferKind === 'NIP'
        ? await executeAnchorNipTransfer({
            sourceAccountId: params.sourceAccountId,
            counterPartyId: params.counterPartyId || params.destinationAccountId,
            amount: Math.round(params.amountKobo),
            reason: params.reason,
            reference: params.reference,
          })
        : await executeAnchorBookTransfer({
            sourceAccountId: params.sourceAccountId,
            destinationAccountId: params.destinationAccountId,
            amount: Math.round(params.amountKobo),
            reason: params.reason,
            reference: params.reference,
          });

    const mappedStatus = normalizeProviderTransferStatus(res.providerStatus);
    try {
      await supabase
        .from('transfer_intents')
        .update({
          status: mappedStatus,
          anchor_transfer_id: res.transferId,
          provider_status: res.providerStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('reference', params.reference);
    } catch {
      // Best-effort intent persistence
    }

    if (mappedStatus === 'COMPLETED') {
      return {
        success: true,
        transferId: res.transferId,
        intentStatus: 'COMPLETED',
        providerStatus: res.providerStatus,
      };
    }

    if (mappedStatus === 'ACCEPTED_PENDING') {
      return {
        success: false,
        transferId: res.transferId,
        intentStatus: 'ACCEPTED_PENDING',
        providerStatus: res.providerStatus,
        error: 'Provider accepted transfer in PENDING status; awaiting settlement confirmation.',
      };
    }

    return {
      success: false,
      transferId: res.transferId,
      intentStatus: mappedStatus,
      providerStatus: res.providerStatus,
      error: `Anchor transfer returned non-final status (${res.providerStatus || mappedStatus}).`,
    };
  } catch (err: any) {
    const msg = err?.message || 'Anchor transfer failed';
    const isExplicitClientRejection =
      err instanceof AnchorApiError && err.status >= 400 && err.status < 500;
    const failureStatus: TransferIntentStatus = isExplicitClientRejection ? 'FAILED' : 'AMBIGUOUS';
    const failureProviderStatus = isExplicitClientRejection ? 'FAILED' : 'UNKNOWN';

    try {
      await supabase
        .from('transfer_intents')
        .update({
          status: failureStatus,
          provider_status: failureProviderStatus,
          error_message: msg.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq('reference', params.reference);
    } catch {
      // Ignore
    }
    return {
      success: false,
      intentStatus: failureStatus,
      providerStatus: failureProviderStatus,
      error: msg,
    };
  }
}
