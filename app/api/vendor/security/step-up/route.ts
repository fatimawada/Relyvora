import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ADMIN_ONLY_SENSITIVE_ACTIONS,
  ALLOWED_SENSITIVE_ACTIONS,
  type SensitiveActionType,
  SecurityStorageUnavailableError,
  checkAndMarkTotpReplay,
  issueStepUpGrant,
  verifySellerSecuritySession,
} from '@/lib/stepUpAuth';
import { extractRequestBearerToken, createRequestSsrClient } from '@/lib/vendorAuth';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { isLiveMode } from '@/lib/paymentsMode';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * POST /api/vendor/security/step-up
 *
 * Verifies fresh authentication (fresh TOTP MFA code when MFA is enrolled, or fresh
 * password re-authentication for permitted pre-MFA operations) and issues a short-lived
 * (5-minute), single-use, user+session+action+target-bound step-up token.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: false,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const action = String(body?.action || '').trim() as SensitiveActionType;
    const method = String(body?.method || '').trim() as 'totp' | 'password';
    const targetParams =
      body?.targetParams && typeof body.targetParams === 'object' ? body.targetParams : {};

    if (!ALLOWED_SENSITIVE_ACTIONS.has(action) || ADMIN_ONLY_SENSITIVE_ACTIONS.has(action)) {
      return NextResponse.json(
        { success: false, code: 'INVALID_ACTION', error: 'Unsupported sensitive action.' },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const [ipRl, userRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:step_up`, 12, 15 * 60 * 1000, adminDb),
      checkSharedRateLimit(`u:${session.user.id}:step_up`, 8, 15 * 60 * 1000, adminDb),
    ]);
    if (!ipRl.allowed || !userRl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many verification attempts. Wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    // Rule 1: If TOTP MFA is enrolled, password alone can NEVER satisfy step-up verification!
    if (session.user.mfaEnrolled && method !== 'totp') {
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: 'STEP_UP_DENIED',
        status: 'DENIED',
        ipAddress: ip,
        userAgent,
        metadata: { action, reason: 'mfa_totp_required' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'MFA_AAL2_REQUIRED',
          error: 'Enter a fresh 6-digit code from your authenticator app to authorize this action.',
        },
        { status: 403 }
      );
    }

    // Rule 2: Removing/replacing MFA always requires verified TOTP MFA; live settlement bank changes require MFA enrolled
    if (
      (action === 'mfa_remove' ||
        action === 'mfa_replace' ||
        (action === 'settlement_bank_change' && isLiveMode())) &&
      !session.user.mfaEnrolled
    ) {
      return NextResponse.json(
        {
          success: false,
          code: 'MFA_ENROLLMENT_REQUIRED',
          error: 'Enroll an authenticator app in Account Security before performing this sensitive action.',
        },
        { status: 403 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

    let verifiedAal: 'aal2' | 'aal1_reauth' = 'aal1_reauth';

    if (method === 'totp') {
      const totpCode = String(body?.totpCode || '').replace(/\D/g, '').trim();
      const requestedFactorId = String(body?.factorId || '').trim();
      const targetFactor =
        session.user.verifiedFactors.find((f) => f.id === requestedFactorId) ||
        session.user.verifiedFactors[0];

      if (!targetFactor) {
        return NextResponse.json(
          { success: false, code: 'MFA_NOT_ENROLLED', error: 'No verified authenticator app is enrolled on this account.' },
          { status: 403 }
        );
      }

      if (totpCode.length !== 6) {
        return NextResponse.json(
          { success: false, code: 'INVALID_TOTP', error: 'Enter the 6-digit code from your authenticator app.' },
          { status: 400 }
        );
      }

      const bearerToken = extractRequestBearerToken(request);
      const userClient = bearerToken
        ? createClient(supabaseUrl, supabaseAnonKey, {
            global: { headers: { Authorization: `Bearer ${bearerToken}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : createRequestSsrClient(request);

      const challengeRes = await userClient.auth.mfa.challenge({ factorId: targetFactor.id });
      if (challengeRes.error || !challengeRes.data?.id) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_CHALLENGE_FAILED',
          status: 'FAILED',
          ipAddress: ip,
          userAgent,
          metadata: { action },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          { success: false, code: 'MFA_CHALLENGE_FAILED', error: 'Could not verify authenticator code. Please try again.' },
          { status: 403 }
        );
      }

      const verifyRes = await userClient.auth.mfa.verify({
        factorId: targetFactor.id,
        challengeId: challengeRes.data.id,
        code: totpCode,
      });

      if (verifyRes.error) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_CHALLENGE_FAILED',
          status: 'FAILED',
          ipAddress: ip,
          userAgent,
          metadata: { action },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          { success: false, code: 'INVALID_TOTP', error: 'That authenticator code is invalid or expired. Try the next code.' },
          { status: 403 }
        );
      }

      const replayCheck = await checkAndMarkTotpReplay({
        userId: session.user.id,
        factorId: targetFactor.id,
        totpCode,
        supabaseClient: adminDb,
      });
      if (replayCheck.storageUnavailable) {
        return NextResponse.json(
          {
            success: false,
            code: 'SECURITY_STORAGE_UNAVAILABLE',
            error:
              replayCheck.error ||
              'Security verification storage is temporarily unavailable. Sensitive actions are paused.',
          },
          { status: 503 }
        );
      }
      if (replayCheck.replayed) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_CHALLENGE_FAILED',
          status: 'DENIED',
          ipAddress: ip,
          userAgent,
          metadata: { action, reason: 'totp_code_replayed' },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          {
            success: false,
            code: 'TOTP_REPLAYED',
            error: 'That authenticator code was already used. Wait for the next 6-digit code in your authenticator app.',
          },
          { status: 403 }
        );
      }

      verifiedAal = 'aal2';
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: 'MFA_CHALLENGE_SUCCESS',
        status: 'SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: { action },
        supabaseClient: adminDb,
      });
    } else if (method === 'password') {
      const currentPassword = typeof body?.password === 'string' ? body.password : '';
      const captchaToken = typeof body?.captchaToken === 'string' ? body.captchaToken.trim() : '';
      if (!currentPassword) {
        return NextResponse.json(
          { success: false, code: 'PASSWORD_REQUIRED', error: 'Enter your current password to continue.' },
          { status: 400 }
        );
      }

      const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const signInRes = await verifyClient.auth.signInWithPassword({
        email: session.user.email,
        password: currentPassword,
        options: captchaToken ? { captchaToken } : undefined,
      });

      if (signInRes.error || !signInRes.data?.user || signInRes.data.user.id !== session.user.id) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'STEP_UP_DENIED',
          status: 'FAILED',
          ipAddress: ip,
          userAgent,
          metadata: { action, method: 'password' },
          supabaseClient: adminDb,
        });
        const isCaptcha = /captcha/i.test(String(signInRes.error?.message || ''));
        return NextResponse.json(
          {
            success: false,
            code: isCaptcha ? 'CAPTCHA_FAILED' : 'INVALID_CREDENTIALS',
            error: isCaptcha
              ? 'Security verification expired. Complete the check and try again.'
              : 'Current password is incorrect.',
          },
          { status: 403 }
        );
      }
      verifiedAal = 'aal1_reauth';
    } else {
      return NextResponse.json(
        { success: false, code: 'INVALID_METHOD', error: 'Choose authenticator verification or password re-authentication.' },
        { status: 400 }
      );
    }

    const grant = await issueStepUpGrant({
      userId: session.user.id,
      sessionId: session.user.sessionId,
      action,
      targetParams,
      aal: verifiedAal,
      supabaseClient: adminDb,
    });

    await recordSecurityAuditEvent({
      userId: session.user.id,
      vendorId: session.vendor?.id || null,
      actorRole: 'SELLER',
      eventType: 'STEP_UP_ISSUED',
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: { action, aal: verifiedAal },
      supabaseClient: adminDb,
    });

    return NextResponse.json({
      success: true,
      stepUpToken: grant.token,
      expiresAt: grant.expiresAt,
      ttlSeconds: grant.ttlSeconds,
      aal: verifiedAal,
    });
  } catch (err: any) {
    if (err instanceof SecurityStorageUnavailableError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, error: 'Unable to complete fresh security verification right now.' },
      { status: 500 }
    );
  }
}
