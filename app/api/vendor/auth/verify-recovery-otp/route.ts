import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { FRESH_AUTH_MAX_AGE_SECONDS, extractSessionIdFromJwt } from '@/lib/stepUpAuth';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * POST /api/vendor/auth/verify-recovery-otp
 *
 * Verifies a 6-digit password recovery OTP (`type: 'recovery'`) server-side and stamps
 * `app_metadata.recovery_session_id` + `recovery_session_expires_at` (10-minute TTL).
 *
 * Why server-side stamping is mandatory:
 * Supabase GoTrue issues `amr: [{"method": "otp"}]` identically for both ordinary email OTP
 * and password recovery OTP. Stamping the verified recovery session ID into `app_metadata`
 * strictly isolates recovery sessions so they:
 *   1. CANNOT access vendor financial/order endpoints (`403 RECOVERY_SESSION_RESTRICTED`), and
 *   2. ARE strictly required to complete `/api/vendor/security/password` (`mode: 'recovery_reset'`),
 *      blocking ordinary email OTP sessions from calling `recovery_reset`.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const body = await request.json().catch(() => null);
    const email = String(body?.email || '').trim().toLowerCase();
    const token = String(body?.token || '').replace(/\D/g, '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || token.length !== 6) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_OTP',
          error: 'Enter your email address and the six-digit recovery code sent to your inbox.',
        },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const [ipRl, emailRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:recovery_otp_verify`, 10, 15 * 60 * 1000, adminDb),
      checkSharedRateLimit(`e:${email}:recovery_otp_verify`, 6, 15 * 60 * 1000, adminDb),
    ]);
    if (!ipRl.allowed || !emailRl.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: 'RATE_LIMITED',
          error: 'Too many recovery verification attempts. Wait a few minutes and request a new code.',
        },
        { status: 429 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const verifyRes = await authClient.auth.verifyOtp({
      email,
      token,
      type: 'recovery',
    });

    if (verifyRes.error || !verifyRes.data?.session?.access_token || !verifyRes.data?.user?.id) {
      await recordSecurityAuditEvent({
        actorRole: 'ANONYMOUS',
        eventType: 'AUTH_PASSWORD_RECOVERY_REQUESTED',
        status: 'FAILED',
        ipAddress: ip,
        userAgent,
        metadata: { reason: 'invalid_or_expired_recovery_otp' },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_OTP',
          error: 'That recovery code is invalid or expired. Request a fresh six-digit code and try again.',
        },
        { status: 400 }
      );
    }

    const verifiedUser = verifyRes.data.user;
    const verifiedSession = verifyRes.data.session;
    const sessionId = extractSessionIdFromJwt(verifiedSession.access_token, verifiedUser.id);
    const expiresAtIso = new Date(Date.now() + FRESH_AUTH_MAX_AGE_SECONDS * 1000).toISOString();
    const existingAppMeta =
      verifiedUser.app_metadata && typeof verifiedUser.app_metadata === 'object'
        ? verifiedUser.app_metadata
        : {};

    const { error: stampErr } = await adminDb.auth.admin.updateUserById(verifiedUser.id, {
      app_metadata: {
        ...existingAppMeta,
        recovery_session_id: sessionId,
        recovery_session_expires_at: expiresAtIso,
      },
    });

    if (stampErr) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unable to establish isolated recovery session right now. Please try again.',
        },
        { status: 503 }
      );
    }

    await recordSecurityAuditEvent({
      userId: verifiedUser.id,
      actorRole: 'SELLER',
      eventType: 'AUTH_PASSWORD_RECOVERY_REQUESTED',
      status: 'SUCCESS',
      ipAddress: ip,
      userAgent,
      metadata: { isolatedRecoverySession: true },
      supabaseClient: adminDb,
    });

    return NextResponse.json({
      success: true,
      recoverySessionExpiresAt: expiresAtIso,
      session: {
        access_token: verifiedSession.access_token,
        refresh_token: verifiedSession.refresh_token,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to verify recovery code right now. Please try again.' },
      { status: 500 }
    );
  }
}
