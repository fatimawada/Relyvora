import { NextRequest, NextResponse } from 'next/server';
import { verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { fetchRecentSecurityActivity } from '@/lib/securityAudit';

/**
 * GET /api/vendor/security/overview
 *
 * Returns authoritative backend security posture for the authenticated seller's
 * Account Security settings panel. Never fabricates device/location data and never
 * exposes TOTP secrets, QR URIs, or session tokens.
 */
export async function GET(request: NextRequest) {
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

    const recentActivity = await fetchRecentSecurityActivity(session.user.id, 12);

    return NextResponse.json({
      success: true,
      security: {
        email: session.user.email,
        emailConfirmed: Boolean(session.user.emailConfirmedAt),
        passwordConfigured: session.user.passwordConfigured,
        passwordUpdatedAt: session.user.passwordUpdatedAt,
        mfa: {
          enrolled: session.user.mfaEnrolled,
          currentAal: session.user.currentAal,
          nextAal: session.user.nextAal,
          factors: session.user.verifiedFactors,
        },
        session: {
          sessionIdSuffix: session.user.sessionId.slice(-8),
          issuedAt: session.user.sessionIssuedAt
            ? new Date(session.user.sessionIssuedAt * 1000).toISOString()
            : null,
          expiresAt: session.user.sessionExpiresAt
            ? new Date(session.user.sessionExpiresAt * 1000).toISOString()
            : null,
          inactivityTimeoutMinutes: 60,
          maxSessionDays: 7,
        },
        notifications: {
          passwordChangeAlerts: true,
          mfaChangeAlerts: true,
          settlementChangeAlerts: true,
        },
        recentActivity,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load security overview.' },
      { status: 500 }
    );
  }
}
