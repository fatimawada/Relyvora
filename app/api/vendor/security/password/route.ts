import { NextRequest, NextResponse } from 'next/server';
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import {
  FRESH_AUTH_MAX_AGE_SECONDS,
  consumeStepUpGrant,
  resolveRequestAccessToken,
  revokeSellerSessionsStrict,
  verifySellerSecuritySession,
} from '@/lib/stepUpAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { isLiveMode } from '@/lib/paymentsMode';
import { isLiveLaunchReady } from '@/lib/launchGates';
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
 *    authentication, rejects already-migrated accounts with 409, and preserves exact user/vendor IDs).
 * 3. `recovery_reset`: Password recovery completion after 6-digit recovery OTP verified via
 *    `/api/vendor/auth/verify-recovery-otp` (strictly requires server-stamped `recovery_session_id`
 *    AND AAL2 if MFA is enrolled so password recovery can never bypass MFA and ordinary email OTP
 *    sessions cannot masquerade as recovery sessions).
 *
 * Revokes previously issued sessions via `app_metadata.sessions_revoked_before` and clears the
 * isolated recovery session marker upon completion.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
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

    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
      allowRecoverySession: mode === 'recovery_reset',
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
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
        requireAal2: isLiveMode() || isLiveLaunchReady() || session.user.mfaEnrolled,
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
          { status: stepUp.statusCode || 403 }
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
      // Strictly require a server-stamped, unexpired recovery session (blocks ordinary email OTP sessions!)
      if (!session.user.isRecoverySession) {
        return NextResponse.json(
          {
            success: false,
            code: 'RECOVERY_SESSION_REQUIRED',
            error: 'Complete 6-digit password recovery verification before resetting your password.',
          },
          { status: 403 }
        );
      }
      if (!session.user.recoverySessionValid) {
        return NextResponse.json(
          {
            success: false,
            code: 'RECOVERY_SESSION_EXPIRED',
            error: 'Your password recovery verification has expired. Request a new 6-digit recovery code.',
          },
          { status: 403 }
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
            code: 'RECOVERY_SESSION_EXPIRED',
            error: 'Your password recovery verification has expired. Request a new 6-digit recovery code.',
          },
          { status: 403 }
        );
      }
    }

    // Ensure verified session credential exists BEFORE mutating password so sibling/global revocation never gets skipped
    const sessionJwt = await resolveRequestAccessToken(request, session.accessToken);
    const auditEvent =
      mode === 'migration_setup'
        ? 'AUTH_PASSWORD_SET'
        : mode === 'recovery_reset'
          ? 'AUTH_PASSWORD_RECOVERY_COMPLETED'
          : 'AUTH_PASSWORD_CHANGED';

    if (!sessionJwt || typeof adminDb.auth?.admin?.signOut !== 'function') {
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: auditEvent,
        status: 'FAILED',
        ipAddress: ip,
        userAgent,
        metadata: { mode, reason: 'missing_session_token', otherSessionsRevoked: false },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'SESSION_REVOCATION_FAILED',
          error: 'Could not verify active session credential to revoke other sessions. Please sign in again.',
        },
        { status: 502 }
      );
    }

    const nowIso = new Date().toISOString();
    const nowUnixSec = Math.floor(Date.now() / 1000) + 1;
    const hasDistinctSessionId = !session.user.sessionId.startsWith('uid:');
    const signOutScope: 'others' | 'global' = mode === 'recovery_reset' ? 'global' : 'others';
    // For password change/recovery, revoke tokens issued prior to rotation (exempting current session on `change`)
    const nextAppMetadata: Record<string, any> = {
      ...session.user.appMetadata,
      password_configured: true,
      password_updated_at: nowIso,
      recovery_session_id: null,
      recovery_session_expires_at: null,
      ...(mode === 'change' || mode === 'recovery_reset'
        ? {
            sessions_revoked_before: nowUnixSec,
            sessions_revoked_exempt_session_id:
              mode === 'change' && hasDistinctSessionId ? session.user.sessionId : null,
          }
        : {}),
    };

    // Revoke active sessions via GoTrue Admin API BEFORE `updateUserById({ password })`, because
    // GoTrue itself wipes user sessions upon password mutation (`Auth session missing` if called after).
    const revocation = await revokeSellerSessionsStrict({
      request,
      session: {
        ...session,
        accessToken: sessionJwt,
        user: { ...session.user, appMetadata: nextAppMetadata },
      },
      scope: signOutScope,
      adminDb,
      skipWatermarkUpdate: true,
    });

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
          mode,
          otherSessionsRevoked: false,
          revocationWatermarkUpdated: false,
        },
        supabaseClient: adminDb,
      });

      return NextResponse.json(
        {
          success: false,
          code: 'SESSION_REVOCATION_FAILED',
          otherSessionsRevoked: false,
          error:
            'Active sessions could not be revoked cleanly, so password update was halted. Please try again or sign out of all devices.',
        },
        { status: 502 }
      );
    }

    const { error: updateErr } = await adminDb.auth.admin.updateUserById(session.user.id, {
      password: newPassword,
      app_metadata: nextAppMetadata,
    });

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: 'Could not update password. Ensure your password meets all requirements and try again.' },
        { status: 400 }
      );
    }

    await Promise.all([
      recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: auditEvent,
        status: 'SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: {
          mode,
          otherSessionsRevoked: true,
          revocationWatermarkUpdated: mode === 'change' || mode === 'recovery_reset',
        },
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
      requireFreshSignIn: mode === 'recovery_reset',
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to save password right now. Please try again.' },
      { status: 500 }
    );
  }
}
