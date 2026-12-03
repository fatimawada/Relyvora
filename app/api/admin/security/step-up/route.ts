import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyAdminSession } from '@/lib/adminAuth';
import { createRequestSsrClient, extractRequestBearerToken } from '@/lib/vendorAuth';
import {
  ADMIN_ONLY_SENSITIVE_ACTIONS,
  type SensitiveActionType,
  SecurityStorageUnavailableError,
  checkAndMarkTotpReplay,
  issueStepUpGrant,
} from '@/lib/stepUpAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * POST /api/admin/security/step-up
 *
 * Issues a short-lived (5-minute), single-use, AAL2-only, action+target-bound step-up
 * authorization grant for privileged administrative financial & security operations:
 * - Dispute resolution (`/api/admin/disputes/resolve`)
 * - Escrow unlock (`/api/admin/escrow/unlock`)
 * - Vendor tier & cap overrides (`/api/admin/vendors/tier`)
 * - Incident kill switches (`/api/admin/incident-switch`)
 * - Risk hold clearance (`/api/admin/risk-flags/clear`)
 * - Privileged admin actions (`/api/admin/actions`)
 *
 * Typed confirmation phrases and session-age checks NEVER substitute for this fresh
 * TOTP MFA challenge + atomic replay guard.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized || !auth.user?.id || !auth.user?.email) {
      return NextResponse.json(
        {
          success: false,
          code: auth.code || 'UNAUTHORIZED',
          error: auth.error || 'Unauthorized admin access',
          aal: auth.aal,
          mfaEnrolled: auth.mfaEnrolled,
          enrollmentUrl: auth.enrollmentUrl || '/admin/security',
        },
        { status: auth.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const action = String(body?.action || '').trim() as SensitiveActionType;
    const totpCode = String(body?.totpCode || '').replace(/\D/g, '').trim();
    const targetParams =
      body?.targetParams && typeof body.targetParams === 'object' ? body.targetParams : {};

    if (!ADMIN_ONLY_SENSITIVE_ACTIONS.has(action)) {
      return NextResponse.json(
        { success: false, code: 'INVALID_ACTION', error: 'Unsupported privileged admin action.' },
        { status: 400 }
      );
    }

    if (totpCode.length !== 6) {
      return NextResponse.json(
        { success: false, code: 'INVALID_TOTP', error: 'Enter a fresh 6-digit code from your admin authenticator app.' },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const [ipRl, adminRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:admin_step_up`, 12, 15 * 60 * 1000, adminDb),
      checkSharedRateLimit(`a:${auth.user.id}:admin_step_up`, 10, 15 * 60 * 1000, adminDb),
    ]);
    if (!ipRl.allowed || !adminRl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many admin verification attempts. Wait a few minutes and try again.' },
        { status: 429 }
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

    const factorsRes = await userClient.auth.mfa.listFactors();
    const verifiedTotp = (factorsRes.data?.totp || []).filter((f: any) => f.status === 'verified');
    const requestedFactorId = String(body?.factorId || '').trim();
    const targetFactor =
      verifiedTotp.find((f: any) => f.id === requestedFactorId) || verifiedTotp[0];

    if (!targetFactor) {
      return NextResponse.json(
        {
          success: false,
          code: 'MFA_NOT_ENROLLED',
          error: 'No verified admin TOTP authenticator factor found. Enroll at /admin/security.',
        },
        { status: 403 }
      );
    }

    const challengeRes = await userClient.auth.mfa.challenge({ factorId: targetFactor.id });
    if (challengeRes.error || !challengeRes.data?.id) {
      return NextResponse.json(
        { success: false, code: 'MFA_CHALLENGE_FAILED', error: 'Could not start admin TOTP verification.' },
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
        userId: auth.user.id,
        actorRole: 'ADMIN',
        eventType: 'MFA_CHALLENGE_FAILED',
        status: 'FAILED',
        ipAddress: ip,
        userAgent,
        metadata: { action },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        { success: false, code: 'INVALID_TOTP', error: 'Invalid or expired admin authenticator code.' },
        { status: 403 }
      );
    }

    // Atomic 90-second drift-safe replay check (fails closed on storage outage)
    const replayCheck = await checkAndMarkTotpReplay({
      userId: auth.user.id,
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
            'Security verification storage is temporarily unavailable. Privileged admin actions are paused.',
        },
        { status: 503 }
      );
    }

    if (replayCheck.replayed) {
      await recordSecurityAuditEvent({
        userId: auth.user.id,
        actorRole: 'ADMIN',
        eventType: 'MFA_CHALLENGE_FAILED',
        status: 'DENIED',
        ipAddress: ip,
        userAgent,
        metadata: { action, reason: 'admin_totp_replayed' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'TOTP_REPLAYED',
          error: 'That authenticator code was already used. Wait for the next 6-digit code.',
        },
        { status: 403 }
      );
    }

    const grant = await issueStepUpGrant({
      userId: auth.user.id,
      sessionId: auth.user.sessionId || `uid:${auth.user.id}`,
      action,
      targetParams,
      aal: 'aal2',
      supabaseClient: adminDb,
    });

    await recordSecurityAuditEvent({
      userId: auth.user.id,
      actorRole: 'ADMIN',
      eventType: 'STEP_UP_ISSUED',
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: { action, aal: 'aal2' },
      supabaseClient: adminDb,
    });

    return NextResponse.json({
      success: true,
      stepUpToken: grant.token,
      expiresAt: grant.expiresAt,
      ttlSeconds: grant.ttlSeconds,
      aal: 'aal2',
    });
  } catch (err: any) {
    if (err instanceof SecurityStorageUnavailableError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, error: 'Unable to complete admin step-up verification right now.' },
      { status: 500 }
    );
  }
}
