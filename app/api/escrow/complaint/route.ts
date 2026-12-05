import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { parseActorScopeContext, resolveOrderActor } from '@/lib/orderAuth';
import { sendSystemAlert } from '@/lib/alerts';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';

/**
 * Post-Settlement Support Complaint Pathway (Phase D)
 * Records a support ticket/complaint after seller payout settlement is already completed.
 * IMPORTANT: Never reopens settled balances or promises reversal of completed seller payments.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { transactionId, complaintDetails } = body || {};

    if (!transactionId || typeof transactionId !== 'string') {
      return NextResponse.json({ success: false, error: 'transactionId is required.' }, { status: 400 });
    }
    const cleanNotes = String(complaintDetails || '').trim();
    if (cleanNotes.length < 10) {
      return NextResponse.json(
        { success: false, error: 'Please describe your post-settlement complaint in at least 10 characters.' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();
    const { data: tx, error: txErr } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', transactionId)
      .maybeSingle();

    if (txErr) {
      return NextResponse.json({ success: false, error: txErr.message }, { status: 500 });
    }
    if (!tx) {
      return NextResponse.json({ success: false, error: 'Transaction not found.' }, { status: 404 });
    }

    const scope = parseActorScopeContext(body?.actorContext || request.nextUrl.searchParams.get('context'));
    const actor = await resolveOrderActor(request, tx, supabase, { scope });
    if (!actor.authenticated || (actor.role !== 'BUYER' && actor.role !== 'VENDOR')) {
      return NextResponse.json(
        { success: false, error: 'Authenticated buyer or seller session required.' },
        { status: actor.statusCode || 401 }
      );
    }

    const clientIp = getClientIp(request);
    const rl = await checkSharedRateLimit(`complaint:${transactionId}:${actor.role}`, 5, 60 * 60 * 1000, supabase);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Too many complaint submissions. Please contact support@relyvora.com.' }, { status: 429 });
    }

    if (tx.status !== 'RELEASED' && tx.status !== 'VENDOR_PAID') {
      return NextResponse.json(
        {
          success: false,
          error: 'Post-settlement complaints apply only after settlement. Use the standard dispute flow while funds are held.',
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    // Never mutate `status` or reopen settled balances!
    const { error: updErr } = await supabase
      .from('transactions')
      .update({
        support_complaint_notes: `[${actor.role} @ ${nowIso}] ${cleanNotes.slice(0, 1500)}`,
        support_complaint_logged_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', transactionId);

    if (updErr) {
      return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
    }

    try {
      await supabase
        .from('admin_audit_log')
        .insert([
          {
            admin_email: `${actor.role.toLowerCase()}:complaint`,
            action: 'POST_SETTLEMENT_COMPLAINT_LOGGED',
            target_type: 'transaction',
            target_id: transactionId,
            metadata: {
              actorRole: actor.role,
              settledStatus: tx.status,
              notePreview: cleanNotes.slice(0, 240),
            },
          },
        ]);
    } catch {
      // Non-blocking audit insert
    }

    await sendSystemAlert({
      type: 'NEW_DISPUTE',
      severity: 'WARNING',
      title: `Post-Settlement Support Complaint Logged (${transactionId.slice(0, 8)})`,
      transactionId,
      vendorHandle: tx.vendor_handle,
      details: {
        actorRole: actor.role,
        settledStatus: tx.status,
        note: cleanNotes.slice(0, 500),
        policyNotice: 'Settled balances remain closed; support will review evidence and assist without guaranteeing reversal.',
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      transactionId,
      loggedAt: nowIso,
      message:
        'Your post-settlement complaint has been logged for support review. Settled funds are not automatically reversed, and you may submit supporting evidence or pursue applicable external consumer remedies.',
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Internal Server Error' }, { status: 500 });
  }
}
