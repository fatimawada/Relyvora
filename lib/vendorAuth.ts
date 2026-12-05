/**
 * Server-Side Supabase SSR Session & Vendor Onboarding Authentication Helpers
 *
 * Reads authenticated user sessions strictly via @supabase/ssr cookies or verified Bearer JWT,
 * enforcing:
 * - Email confirmation
 * - `app_metadata.sessions_revoked_before` revocation watermark
 * - Recovery-session isolation (`app_metadata.recovery_session_id` blocked from vendor/financial endpoints)
 * - `app_metadata.mfa_required` anti-downgrade latch (blocks native GoTrue factor-deletion bypass)
 * - Mandatory AAL2 whenever TOTP MFA is enrolled
 */

import { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

export type VendorAuthErrorCode =
  | 'UNAUTHORIZED'
  | 'SESSION_REVOKED'
  | 'EMAIL_NOT_CONFIRMED'
  | 'EMAIL_MISMATCH'
  | 'VENDOR_NOT_ALLOWLISTED'
  | 'RECOVERY_SESSION_RESTRICTED'
  | 'MFA_ENROLLMENT_REQUIRED'
  | 'MFA_AAL2_REQUIRED';

export interface VendorSessionResult {
  authorized: boolean;
  statusCode: number;
  code?: VendorAuthErrorCode;
  error?: string;
  user?: {
    id: string;
    email: string;
    email_confirmed_at: string;
    mfaEnrolled?: boolean;
    mfaRequiredByPolicy?: boolean;
    aal?: 'aal1' | 'aal2';
    sessionId?: string;
  };
}

export function createRequestSsrClient(request: NextRequest) {
  const isStrictEnv =
    (process.env.PAYMENTS_MODE === 'live' || process.env.VERCEL_ENV === 'production') &&
    process.env.NEXT_PHASE !== 'phase-production-build';

  if (isStrictEnv && (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    throw new Error('CRITICAL CONFIGURATION ERROR: Supabase URL and Anon Key are required for vendor auth in live/production.');
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_ANON_KEY;

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll() {
        // No-op for read operations in route handlers
      },
    },
  });
}

export function extractRequestBearerToken(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.substring(7).trim();
    return token || null;
  }
  return null;
}

function decodeJwtPayloadSafe(token?: string | null): Record<string, any> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Verifies an authenticated, email-confirmed Supabase user for vendor operations.
 */
export async function verifyVendorOnboardingSession(
  request: NextRequest,
  supabaseOverride?: any
): Promise<VendorSessionResult> {
  const ssrClient = supabaseOverride || createRequestSsrClient(request);
  const bearerToken = extractRequestBearerToken(request);

  let user: any = null;
  try {
    const userRes = bearerToken
      ? await ssrClient.auth.getUser(bearerToken)
      : await ssrClient.auth.getUser();
    if (!userRes?.error && userRes?.data?.user) {
      user = userRes.data.user;
    }
  } catch {
    user = null;
  }

  if (!user || !user.id || !user.email) {
    return {
      authorized: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication required. Sign in with your verified Relyvora vendor account first.',
    };
  }

  if (!user.email_confirmed_at) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'EMAIL_NOT_CONFIRMED',
      error: 'Forbidden: Your email address must be confirmed before completing vendor onboarding.',
    };
  }

  let jwtToken = bearerToken;
  if (!jwtToken && ssrClient.auth?.getSession) {
    try {
      const sessRes = await ssrClient.auth.getSession();
      jwtToken = sessRes?.data?.session?.access_token || null;
    } catch {
      jwtToken = null;
    }
  }

  const payload = decodeJwtPayloadSafe(jwtToken);
  const appMetadata =
    user.app_metadata && typeof user.app_metadata === 'object' ? user.app_metadata : {};
  const sessionId =
    typeof payload?.session_id === 'string' && payload.session_id.trim()
      ? payload.session_id.trim()
      : `uid:${String(user.id)}`;
  const sessionIssuedAt = typeof payload?.iat === 'number' ? payload.iat : null;

  // 1. Server-enforced session revocation check
  const sessionsRevokedBefore = Number(appMetadata.sessions_revoked_before || 0);
  const exemptSessionId =
    typeof appMetadata.sessions_revoked_exempt_session_id === 'string' &&
    appMetadata.sessions_revoked_exempt_session_id.trim()
      ? appMetadata.sessions_revoked_exempt_session_id.trim()
      : null;
  const isExemptSession = Boolean(
    exemptSessionId && !sessionId.startsWith('uid:') && sessionId === exemptSessionId
  );
  if (
    sessionsRevokedBefore > 0 &&
    sessionIssuedAt !== null &&
    sessionIssuedAt < sessionsRevokedBefore &&
    !isExemptSession
  ) {
    return {
      authorized: false,
      statusCode: 401,
      code: 'SESSION_REVOKED',
      error: 'This session has been signed out. Please sign in again.',
    };
  }

  // 2. Recovery-session isolation: password recovery OTP sessions CANNOT access vendor/financial endpoints
  const recoverySessionId =
    typeof appMetadata.recovery_session_id === 'string' && appMetadata.recovery_session_id.trim()
      ? appMetadata.recovery_session_id.trim()
      : null;
  if (recoverySessionId && sessionId === recoverySessionId) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'RECOVERY_SESSION_RESTRICTED',
      error: 'Complete your password reset before accessing seller account or financial operations.',
    };
  }

  // 3. Enforce AAL2 whenever verified TOTP MFA is enrolled OR anti-downgrade latch is set
  const verifiedTotpFactors = Array.isArray(user.factors)
    ? user.factors.filter((f: any) => f.factor_type === 'totp' && f.status === 'verified')
    : [];
  let mfaEnrolled = verifiedTotpFactors.length > 0;
  let currentAal: 'aal1' | 'aal2' = 'aal1';

  if (payload?.aal === 'aal2') {
    currentAal = 'aal2';
    mfaEnrolled = true;
  }

  if (ssrClient.auth?.mfa?.getAuthenticatorAssuranceLevel) {
    try {
      const aalRes = await ssrClient.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalRes?.data?.currentLevel === 'aal2') {
        currentAal = 'aal2';
        mfaEnrolled = true;
      } else if (aalRes?.data?.nextLevel === 'aal2') {
        mfaEnrolled = true;
      }
    } catch {
      // ignore
    }
  }

  const mfaRequiredByPolicy = appMetadata.mfa_required === true;
  if (mfaRequiredByPolicy && !mfaEnrolled) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'MFA_ENROLLMENT_REQUIRED',
      error:
        'Two-factor authentication is required on this account. Re-enroll your authenticator app in Account Security before continuing.',
    };
  }

  if (mfaEnrolled && currentAal !== 'aal2') {
    return {
      authorized: false,
      statusCode: 403,
      code: 'MFA_AAL2_REQUIRED',
      error: 'Forbidden: Authenticator-app MFA verification (AAL2) is required before performing this action.',
    };
  }

  return {
    authorized: true,
    statusCode: 200,
    user: {
      id: String(user.id),
      email: String(user.email).trim().toLowerCase(),
      email_confirmed_at: String(user.email_confirmed_at),
      mfaEnrolled,
      mfaRequiredByPolicy,
      aal: currentAal,
      sessionId,
    },
  };
}
