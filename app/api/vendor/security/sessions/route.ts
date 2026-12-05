import { NextRequest, NextResponse } from 'next/server';
import {
  revokeSellerSessionsStrict,
  verifySellerSecuritySession,
} from '@/lib/stepUpAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

/**
 * POST /api/vendor/security/sessions
 *
 * Revokes other sessions (`scope: 'others'`) or all sessions (`scope: 'global'`)
 * for the authenticated seller via Supabase Auth admin signOut AND stamps
 * `app_metadata.sessions_revoked_before` so previously issued access tokens fail
 * closed immediately across all endpoints. Supports both `@supabase/ssr` cookie
 * sessions and Bearer JWTs, failing closed (502) if revocation fails or is skipped.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
      allowSuspended: true,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const scope: 'others' | 'global' = body?.scope === 'others' ? 'others' : 'global';
    const adminDb = getServiceSupabase();

    const revocation = await revokeSellerSessionsStrict({
      request,
      session,
      scope,
      adminDb,
    });

    const auditEvent = scope === 'global' ? 'SESSION_REVOKED_ALL' : 'SESSION_REVOKED_OTHERS';

    if (!revocation.ok) {
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: auditEvent,
        status: 'FAILED',
        ipAddress: ip,
        userAgent,
        metadata: {
          scope,
          revoked: false,
          watermarkStamped: revocation.watermarkStamped,
        },
        supabaseClient: adminDb,
      });

      return NextResponse.json(
        {
          success: false,
          code: 'SESSION_REVOCATION_FAILED',
          error: 'Could not revoke active sessions right now. Please try again.',
        },
        { status: 502 }
      );
    }

    await recordSecurityAuditEvent({
      userId: session.user.id,
      vendorId: session.vendor?.id || null,
      actorRole: 'SELLER',
      eventType: auditEvent,
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: {
        scope,
        revoked: true,
        watermarkStamped: revocation.watermarkStamped,
      },
      supabaseClient: adminDb,
    });

    return NextResponse.json({
      success: true,
      scope,
      revoked: true,
      message:
        scope === 'global'
          ? 'All active sessions have been signed out.'
          : 'All other active sessions have been signed out.',
    });
  } catch {
    return NextResponse.json(
      { success: false, code: 'SESSION_REVOCATION_FAILED', error: 'Unable to revoke sessions right now.' },
      { status: 500 }
    );
  }
}
