import { NextRequest, NextResponse } from 'next/server';
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import {
  FRESH_AUTH_MAX_AGE_SECONDS,
  consumeStepUpGrant,
  verifySellerSecuritySession,
} from '@/lib/stepUpAuth';
import { extractRequestBearerToken } from '@/lib/vendorAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import {
  recordSecurityAuditEvent,
  sendSecurityNotificationEmail,
} from '@/lib/securityAudit';

type PasswordUpdateMode = 'change' | 'migration_setup' | 'recovery_reset';

/**
 * POST /api/vendor/security/password
 *
 * Authoritative server-side password update for:
 * 1. `change`: Ordinary password change from Account Security (requires action-bound step-up grant).
 * 2. `migration_setup`: One-time password setup for existing OTP-only accounts (requires fresh
 *    authentication and preserves exact Supabase user ID, vendor record, KYC, and orders).
 * 3. `recovery_reset`: Password recovery completion after 6-digit recovery OTP (requires fresh
 *    authentication AND AAL2 if MFA is enrolled so password recovery can never bypass MFA).
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const mode = String(body?.mode || 'change').trim() as PasswordUpdateMode;
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';
    const stepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);

    if (!['change', 'migration_setup', 'recovery_reset'].includes(mode)) {
      return NextResponse.json(
        { success: false, error: 'Unsupported password update mode.' },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const rl = await checkSharedRateLimit(
      `u:${session.user.id}:password_update`,
      6,
      15 * 60 * 1000,
      adminDb
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many password change attempts. Wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    const policy = evaluatePasswordPolicy(newPassword, {
      email: session.user.email,
      storeName: session.vendor?.storeName || session.user.userMetadata?.store_name || null,
    });
    if (!policy.valid) {
      return NextResponse.json(
        {
          success: false,
          code: 'WEAK_PASSWORD',
          error: policy.errors[0] || 'Password does not meet security requirements.',
          errors: policy.errors,
        },
        { status: 400 }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { success: false, code: 'PASSWORD_MISMATCH', error: 'Password confirmation does not match.' },
        { status: 400 }
      );
    }

    // Mode-specific fresh authentication enforcement
    if (mode === 'change') {
      const stepUp = await consumeStepUpGrant({
        token: stepUpToken,
        userId: session.user.id,
        sessionId: session.user.sessionId,
        expectedAction: 'password_change',
        expectedTargetParams: { scope: 'self_password' },
        requireAal2: session.user.mfaEnrolled,
        supabaseClient: adminDb,
      });

      if (!stepUp.valid) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'STEP_UP_DENIED',
          status: 'DENIED',
          ipAddress: ip,
          userAgent,
          metadata: { action: 'password_change', reason: stepUp.code },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          { success: false, code: stepUp.code || 'STEP_UP_REQUIRED', error: stepUp.error },
          { status: 403 }
        );
      }
    } else if (mode === 'migration_setup') {
      if (session.user.passwordConfigured) {
        return NextResponse.json(
          {
            success: false,
            code: 'ALREADY_MIGRATED',
            error: 'A password is already configured on this account. Use Change password in Account Security.',
          },
          { status: 409 }
        );
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (
        session.user.sessionIssuedAt !== null &&
        nowSec - session.user.sessionIssuedAt > FRESH_AUTH_MAX_AGE_SECONDS
      ) {
        return NextResponse.json(
          {
            success: false,
            code: 'FRESH_AUTH_REQUIRED',
            error: 'Please sign in again with a fresh verification code before setting your password.',
          },
          { status: 403 }
        );
      }
    } else if (mode === 'recovery_reset') {
      const nowSec = Math.floor(Date.now() / 1000);
      if (
        session.user.sessionIssuedAt !== null &&
        nowSec - session.user.sessionIssuedAt > FRESH_AUTH_MAX_AGE_SECONDS
      ) {
        return NextResponse.json(
          {
            success: false,
            code: 'RECOVERY_SESSION_EXPIRED',
            error: 'Your password recovery verification has expired. Request a new 6-digit recovery code.',
          },
          { status: 403 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const { error: updateErr } = await adminDb.auth.admin.updateUserById(session.user.id, {
      password: newPassword,
      app_metadata: {
        ...session.user.appMetadata,
        password_configured: true,
        password_updated_at: nowIso,
      },
    });

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: 'Could not update password. Ensure your password meets all requirements and try again.' },
        { status: 400 }
      );
    }

    // Revoke other active sessions on password change/recovery
    const bearerToken = extractRequestBearerToken(request);
    if (bearerToken && adminDb.auth?.admin?.signOut) {
      await adminDb.auth.admin.signOut(bearerToken, 'others').catch(() => {});
    }

    const auditEvent =
      mode === 'migration_setup'
        ? 'AUTH_PASSWORD_SET'
        : mode === 'recovery_reset'
          ? 'AUTH_PASSWORD_RECOVERY_COMPLETED'
          : 'AUTH_PASSWORD_CHANGED';

    await Promise.all([
      recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: auditEvent,
        status: 'SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: { mode, otherSessionsRevoked: Boolean(bearerToken) },
        supabaseClient: adminDb,
      }),
      sendSecurityNotificationEmail({
        toEmail: session.user.email,
        subject:
          mode === 'migration_setup'
            ? 'Your Relyvora password is now set'
            : 'Your Relyvora password was changed',
        heading:
          mode === 'migration_setup'
            ? 'Password sign-in enabled on your account'
            : 'Your Relyvora password was changed',
        bodyParagraph:
          mode === 'migration_setup'
            ? 'You set up a password on your existing Relyvora seller account. Your seller profile, verification status, and order history remain unchanged.'
            : 'Your Relyvora seller account password was recently updated and other active sessions were signed out for your protection.',
      }),
    ]);

    return NextResponse.json({
      success: true,
      passwordConfigured: true,
      passwordUpdatedAt: nowIso,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to save password right now. Please try again.' },
      { status: 500 }
    );
  }
}
