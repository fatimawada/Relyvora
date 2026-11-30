import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getServerPaymentsMode } from '@/lib/paymentsMode';
import { evaluateLivePaymentGateServer } from '@/lib/launchGates';
import { resolveOrderActor } from '@/lib/orderAuth';
import { executeReleaseSettlementLegs } from '@/lib/orderLifecycle';

/**
 * Cooling-Period Continuation Endpoint
 * Completes an already code-verified settlement once `payout_available_at` has elapsed,
 * without requiring the buyer's 6-digit release code to be re-entered.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { transactionId } = body || {};
    if (!transactionId || typeof transactionId !== 'string') {
      return NextResponse.json({ success: false, error: 'transactionId is required.' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { data: txMeta, error: txErr } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', transactionId)
      .maybeSingle();

    if (txErr) {
      return NextResponse.json({ success: false, error: txErr.message }, { status: 500 });
    }
    if (!txMeta) {
      return NextResponse.json({ success: false, error: 'Transaction not found.' }, { status: 404 });
    }

    const actor = await resolveOrderActor(request, txMeta, supabase);
    if (!actor.authenticated) {
      return NextResponse.json(
        { success: false, code: actor.code || 'AUTH_REQUIRED', error: actor.error || 'Authentication required.' },
        { status: actor.statusCode || 401 }
      );
    }

    const liveGate = await evaluateLivePaymentGateServer({
      vendorId: txMeta.vendor_id,
      supabaseClient: supabase,
    });
    if (!liveGate.allowed) {
      return NextResponse.json(
        { success: false, code: liveGate.code || 'PAYMENTS_NOT_LIVE', error: liveGate.error || 'Payments gated.' },
        { status: 403 }
      );
    }

    const { data: prep, error: prepErr } = await supabase.rpc('rpc_auto_settle_after_cooling', {
      p_transaction_id: transactionId,
    });

    if (prepErr || !prep) {
      return NextResponse.json({ success: false, error: prepErr?.message || 'Cooling settle RPC failed.' }, { status: 500 });
    }

    if (!prep.success) {
      return NextResponse.json(
        {
          success: false,
          coolingActive: Boolean(prep.cooling_active),
          payoutAvailableAt: prep.payout_available_at || null,
          error: prep.error || 'Order is not ready for cooling-period settlement.',
        },
        { status: Number(prep.status_code) || 400 }
      );
    }

    const res = await executeReleaseSettlementLegs({
      transactionId,
      vendorId: prep.vendor_id || txMeta.vendor_id,
      vendorHandle: prep.vendor_handle || txMeta.vendor_handle,
      vendorAnchorAccountId: prep.vendor_anchor_account_id,
      vendorPayoutAmountNaira: Number(prep.vendor_payout_amount),
      protectionFeeNaira: Number(prep.protection_fee) || 500,
      isLive: getServerPaymentsMode() === 'live',
      supabaseClient: supabase,
    });

    return NextResponse.json(res, { status: res.statusCode || 200 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Internal Server Error' }, { status: 500 });
  }
}
