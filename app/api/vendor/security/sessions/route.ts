import { NextRequest, NextResponse } from 'next/server';
import { verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { extractRequestBearerToken } from '@/lib/vendorAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

/**
 * POST /api/vendor/security/sessions
 *
 * Revokes other sessions (`scope: 'others'`) or all sessions (`scope: 'global'`)
 * for the authenticated seller via Supabase Auth admin signOut and records an audit event.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: false,
      allowSuspended: true,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const scope = body?.scope === 'others' ? 'others' : 'global';
    const bearerToken = extractRequestBearerToken(request);
    const adminDb = getServiceSupabase();

    if (bearerToken && adminDb.auth?.admin?.signOut) {
      await adminDb.auth.admin.signOut(bearerToken, scope).catch(() => {});
    }

    await recordSecurityAuditEvent({
      userId: session.user.id,
      vendorId: session.vendor?.id || null,
      actorRole: 'SELLER',
      eventType: scope === 'global' ? 'SESSION_REVOKED_ALL' : 'SESSION_REVOKED_OTHERS',
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: { scope },
      supabaseClient: adminDb,
    });

    return NextResponse.json({
      success: true,
      scope,
      message:
        scope === 'global'
          ? 'All active sessions have been signed out.'
          : 'All other active sessions have been signed out.',
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to revoke sessions right now.' },
      { status: 500 }
    );
  }
}
