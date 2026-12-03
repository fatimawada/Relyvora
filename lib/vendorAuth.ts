/**
 * Server-Side Supabase SSR Session & Vendor Onboarding Authentication Helpers
 *
 * Reads authenticated user sessions strictly via @supabase/ssr cookies or verified Bearer JWT,
 * requiring email confirmation before granting access.
 */

import { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

export type VendorAuthErrorCode =
  | 'UNAUTHORIZED'
  | 'EMAIL_NOT_CONFIRMED'
  | 'EMAIL_MISMATCH'
  | 'VENDOR_NOT_ALLOWLISTED'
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
    aal?: 'aal1' | 'aal2';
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

/**
 * Verifies an authenticated, email-confirmed Supabase user for vendor onboarding.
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

  // Enforce AAL2 whenever verified TOTP MFA is enrolled (blocks password or legacy OTP AAL1 bypass!)
  const verifiedTotpFactors = Array.isArray(user.factors)
    ? user.factors.filter((f: any) => f.factor_type === 'totp' && f.status === 'verified')
    : [];
  let mfaEnrolled = verifiedTotpFactors.length > 0;
  let currentAal: 'aal1' | 'aal2' = 'aal1';

  let jwtToken = bearerToken;
  if (!jwtToken && ssrClient.auth?.getSession) {
    try {
      const sessRes = await ssrClient.auth.getSession();
      jwtToken = sessRes?.data?.session?.access_token || null;
    } catch {
      jwtToken = null;
    }
  }
  if (jwtToken && typeof jwtToken === 'string') {
    const parts = jwtToken.split('.');
    if (parts.length === 3) {
      try {
        const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
        if (payload?.aal === 'aal2') {
          currentAal = 'aal2';
          mfaEnrolled = true;
        }
      } catch {
        // ignore malformed token payload
      }
    }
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
      aal: currentAal,
    },
  };
}
