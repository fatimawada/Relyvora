import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { checkAndMarkTotpReplay, verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { createRequestSsrClient, extractRequestBearerToken } from '@/lib/vendorAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * POST /api/vendor/security/mfa-verify
 *
 * Unified server-side MFA challenge + verify endpoint used for:
 * - Ordinary password sign-in MFA challenge (AAL1 -> AAL2)
 * - Recovery-session MFA challenge (so password recovery never bypasses MFA)
 * - Dashboard / Portal AAL2 assurance gate
 *
 * Enforces durable, cross-instance, atomic 90-second TOTP replay protection
 * (`consume_totp_replay_key`) BEFORE issuing the upgraded AAL2 session tokens,
 * and fails closed (`503 SECURITY_STORAGE_UNAVAILABLE`) if durable replay storage is down.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: false,
      allowRecoverySession: true,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const totpCode = String(body?.totpCode || body?.code || '').replace(/\D/g, '').trim();
    const requestedFactorId = String(body?.factorId || '').trim();
    const context = String(body?.context || 'sign_in_mfa').trim().slice(0, 48);

    if (totpCode.length !== 6) {
      return NextResponse.json(
        { success: false, code: 'INVALID_TOTP', error: 'Enter the 6-digit code from your authenticator app.' },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const [ipRl, userRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:mfa_verify`, 15, 15 * 60 * 1000, adminDb),
      checkSharedRateLimit(`u:${session.user.id}:mfa_verify`, 10, 15 * 60 * 1000, adminDb),
    ]);
    if (!ipRl.allowed || !userRl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many authenticator attempts. Wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    const targetFactor =
      session.user.verifiedFactors.find((f) => f.id === requestedFactorId) ||
      session.user.verifiedFactors[0];

    if (!targetFactor) {
      return NextResponse.json(
        { success: false, code: 'MFA_NOT_ENROLLED', error: 'No verified authenticator app is enrolled on this account.' },
        { status: 403 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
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
        metadata: { context, stage: 'challenge' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        { success: false, code: 'MFA_CHALLENGE_FAILED', error: 'Could not start authenticator verification. Please try again.' },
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
        metadata: { context, stage: 'verify' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        { success: false, code: 'INVALID_TOTP', error: 'That authenticator code is invalid or expired. Enter the current 6-digit code.' },
        { status: 403 }
      );
    }

    // Atomic cross-instance 90-second drift-safe replay protection (fails closed on storage outage)
    const replayCheck = await checkAndMarkTotpReplay({
      userId: session.user.id,
      factorId: targetFactor.id,
      totpCode,
      supabaseClient: adminDb,
    });

    if (replayCheck.storageUnavailable) {
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: 'MFA_CHALLENGE_FAILED',
        status: 'DENIED',
        ipAddress: ip,
        userAgent,
        metadata: { context, reason: 'security_storage_unavailable' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'SECURITY_STORAGE_UNAVAILABLE',
          error:
            replayCheck.error ||
            'Security verification storage is temporarily unavailable. Please try again shortly.',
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
        metadata: { context, reason: 'totp_code_replayed' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'TOTP_REPLAYED',
          error:
            'That authenticator code was already used. Wait a few seconds for the next 6-digit code in your authenticator app and try again.',
        },
        { status: 403 }
      );
    }

    await recordSecurityAuditEvent({
      userId: session.user.id,
      vendorId: session.vendor?.id || null,
      actorRole: 'SELLER',
      eventType: 'MFA_CHALLENGE_SUCCESS',
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: { context, isRecoverySession: session.user.isRecoverySession },
      supabaseClient: adminDb,
    });

    const upgradedAccessToken = (verifyRes.data as any)?.access_token || null;
    const upgradedRefreshToken = (verifyRes.data as any)?.refresh_token || null;

    return NextResponse.json({
      success: true,
      aal: 'aal2',
      ...(upgradedAccessToken && upgradedRefreshToken
        ? {
            session: {
              access_token: upgradedAccessToken,
              refresh_token: upgradedRefreshToken,
            },
          }
        : {}),
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to verify authenticator code right now.' },
      { status: 500 }
    );
  }
}
