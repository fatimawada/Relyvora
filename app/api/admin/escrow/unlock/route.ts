import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp } from '@/lib/rateLimit';
import { verifyAdminSession } from '@/lib/adminAuth';
import { logAndAlertAdminAction } from '@/lib/adminSafety';
import { consumeStepUpGrant } from '@/lib/stepUpAuth';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

export async function POST(request: NextRequest) {
  try {
    // Phase G2.5 Security: Verify Supabase Auth session & server-only ADMIN_EMAIL_ALLOWLIST
    const auth = await verifyAdminSession(request);
    if (!auth.authorized || !auth.user?.email) {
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

    const body = await request.json();
    const { transactionId, reason } = body;

    if (!transactionId || !reason) {
      return NextResponse.json(
        { success: false, error: 'transactionId and reason are required' },
        { status: 400 }
      );
    }

    const verifiedAdminEmail = auth.user.email;
    const clientIp = getClientIp(request);
    const supabase = getServiceSupabase();

    // Mandatory fresh AAL2 step-up bound to transactionId
    const adminStepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);
    const adminStepUp = await consumeStepUpGrant({
      token: adminStepUpToken,
      userId: auth.user.id,
      sessionId: auth.user.sessionId || `uid:${auth.user.id}`,
      expectedAction: 'admin_escrow_unlock',
      expectedTargetParams: { transactionId: String(transactionId) },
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
        metadata: { action: 'admin_escrow_unlock', reason: adminStepUp.code },
        supabaseClient: supabase,
      });
      return NextResponse.json(
        {
          success: false,
          code: adminStepUp.code || 'STEP_UP_REQUIRED',
          error:
            adminStepUp.error ||
            'Fresh authenticator-app (AAL2) step-up verification is required before unlocking escrow.',
        },
        { status: adminStepUp.statusCode || 403 }
      );
    }

    // Call atomic RPC rpc_admin_unlock_transaction which unlocks and inserts into admin_audit_log
    const { data: rpcResult, error: rpcErr } = await supabase.rpc('rpc_admin_unlock_transaction', {
      p_transaction_id: transactionId,
      p_admin_email: verifiedAdminEmail,
      p_reason: (reason || '').trim(),
      p_ip_address: clientIp,
    });

    if (rpcErr || !rpcResult?.success) {
      return NextResponse.json(
        { success: false, error: rpcErr?.message || rpcResult?.error || 'Failed to unlock transaction' },
        { status: 500 }
      );
    }

    await logAndAlertAdminAction({
      adminEmail: verifiedAdminEmail,
      action: 'ADMIN_ESCROW_UNLOCK',
      targetType: 'transaction',
      targetId: transactionId,
      ipAddress: clientIp,
      skipAuditInsert: true,
      alertTitle: 'Admin Unlocked Code-Locked Escrow Transaction',
      severity: 'WARNING',
      metadata: { reason: (reason || '').trim() },
      supabaseClient: supabase,
    });

    return NextResponse.json({ 
      success: true, 
      message: rpcResult.message,
      unlockedBy: verifiedAdminEmail
    });
  } catch (err: any) {
    console.error('Unhandled error in admin unlock route:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
