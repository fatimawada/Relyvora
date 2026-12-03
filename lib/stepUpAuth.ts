/**
 * Server-Side Seller Authentication, MFA Assurance (AAL2) & Action-Bound Step-Up Verification
 *
 * Security guarantees:
 * 1. Validates authenticated Supabase sessions server-side via @supabase/ssr cookies or Bearer JWT.
 * 2. Enforces email confirmation, account suspension checks, and server-verified AAL2 when MFA is enrolled.
 * 3. Never trusts client-side flags for MFA or step-up authorization.
 * 4. Issues short-lived (5-minute), single-use, cryptographically signed step-up grants bound to:
 *    - authenticated user ID
 *    - active Supabase session ID
 *    - specific sensitive action
 *    - canonical hash of target parameters (e.g., destination bankCode+accountNumber, newEmail, factorId)
 *    - server-verified AAL level
 * 5. Any mutation to action parameters invalidates the grant (STEP_UP_TARGET_MISMATCH).
 * 6. Consumes grants atomically to prevent replay attacks (DB-backed + process fallback).
 */

import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createRequestSsrClient, extractRequestBearerToken } from './vendorAuth';
import { getServiceSupabase } from './supabaseServer';

export const STEP_UP_TTL_SECONDS = 300; // 5 minutes
export const FRESH_AUTH_MAX_AGE_SECONDS = 600; // 10 minutes for migration/recovery setup

export type SensitiveActionType =
  | 'settlement_bank_change'
  | 'email_change'
  | 'phone_change'
  | 'password_change'
  | 'mfa_remove'
  | 'mfa_replace'
  | 'sensitive_export'
  | 'account_security_change'
  | 'admin_privileged_action';

export const ALLOWED_SENSITIVE_ACTIONS = new Set<SensitiveActionType>([
  'settlement_bank_change',
  'email_change',
  'phone_change',
  'password_change',
  'mfa_remove',
  'mfa_replace',
  'sensitive_export',
  'account_security_change',
  'admin_privileged_action',
]);

export interface SellerSecuritySession {
  authorized: boolean;
  statusCode: number;
  code?:
    | 'UNAUTHORIZED'
    | 'EMAIL_NOT_CONFIRMED'
    | 'ACCOUNT_SUSPENDED'
    | 'MFA_AAL2_REQUIRED';
  error?: string;
  user?: {
    id: string;
    email: string;
    emailConfirmedAt: string;
    appMetadata: Record<string, any>;
    userMetadata: Record<string, any>;
    passwordConfigured: boolean;
    passwordUpdatedAt: string | null;
    mfaEnrolled: boolean;
    verifiedFactors: Array<{
      id: string;
      friendlyName: string | null;
      status: string;
      createdAt: string | null;
    }>;
    currentAal: 'aal1' | 'aal2';
    nextAal: 'aal1' | 'aal2';
    sessionId: string;
    sessionIssuedAt: number | null;
    sessionExpiresAt: number | null;
    amrMethods: string[];
  };
  vendor?: {
    id: string;
    storeName: string;
    kycStatus: string;
    isSuspended: boolean;
  } | null;
}

// In-memory replay guard fallback when security_step_up_grants migration is pending in dev/test
const consumedGrantJtis = new Map<string, number>();
const consumedTotpDigests = new Map<string, number>();

function pruneConsumedGrantMemory() {
  const now = Date.now();
  for (const [jti, expMs] of consumedGrantJtis.entries()) {
    if (expMs < now) {
      consumedGrantJtis.delete(jti);
    }
  }
  for (const [digest, expMs] of consumedTotpDigests.entries()) {
    if (expMs < now) {
      consumedTotpDigests.delete(digest);
    }
  }
}

/**
 * Prevents TOTP code replay within the same RFC 6238 30-second window (plus skew)
 * across sensitive step-up verifications, using an HMAC-SHA256 digest (never plaintext TOTP).
 */
export async function checkAndMarkTotpReplay(params: {
  userId: string;
  factorId: string;
  totpCode: string;
  supabaseClient?: SupabaseClient;
}): Promise<{ replayed: boolean }> {
  pruneConsumedGrantMemory();
  const timeStep = Math.floor(Date.now() / 1000 / 30);
  const digest = crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(`totp_replay:${params.userId}:${params.factorId}:${timeStep}:${params.totpCode}`)
    .digest('hex');

  if (consumedTotpDigests.has(digest)) {
    return { replayed: true };
  }

  try {
    const db = params.supabaseClient || getServiceSupabase();
    const { data: existing } = await db
      .from('security_step_up_grants')
      .select('id')
      .eq('token_hash', `totp:${digest}`)
      .maybeSingle();

    if (existing) {
      consumedTotpDigests.set(digest, Date.now() + 90_000);
      return { replayed: true };
    }

    await db.from('security_step_up_grants').insert({
      token_hash: `totp:${digest}`,
      user_id: params.userId,
      session_id: 'totp_replay_guard',
      action: 'account_security_change',
      target_hash: digest,
      aal: 'aal2',
      expires_at: new Date(Date.now() + 90_000).toISOString(),
      consumed_at: new Date().toISOString(),
    });
  } catch {
    // Table pending migration; in-memory replay map below still blocks replay
  }

  consumedTotpDigests.set(digest, Date.now() + 90_000);
  return { replayed: false };
}

function getStepUpSigningSecret(): string {
  const secret =
    process.env.BUYER_SESSION_SECRET ||
    process.env.RELEASE_CODE_PEPPER ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    '';
  if (!secret) {
    if (process.env.VERCEL_ENV === 'production' || process.env.PAYMENTS_MODE === 'live') {
      throw new Error('CRITICAL: Step-up signing secret is not configured.');
    }
    return 'relyvora-local-sandbox-stepup-secret-only';
  }
  return secret;
}

export function decodeJwtPayload(token?: string | null): Record<string, any> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function canonicalizeTargetParams(params?: Record<string, unknown> | null): string {
  if (!params || typeof params !== 'object') return '{}';
  const keys = Object.keys(params).sort();
  const normalized: Record<string, string> = {};
  for (const key of keys) {
    const val = params[key];
    if (val === undefined || val === null) continue;
    normalized[key] = String(val).trim().toLowerCase();
  }
  return JSON.stringify(normalized);
}

export function computeTargetHash(
  action: SensitiveActionType,
  targetParams?: Record<string, unknown> | null
): string {
  const canonical = `${action}|${canonicalizeTargetParams(targetParams)}`;
  return crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(canonical)
    .digest('hex');
}

function computeTokenHash(token: string): string {
  return crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(`stepup_tok:${token}`)
    .digest('hex');
}

interface StepUpJwtPayload {
  jti: string;
  uid: string;
  sid: string;
  act: SensitiveActionType;
  tgt: string;
  aal: 'aal2' | 'aal1_reauth';
  iat: number;
  exp: number;
}

export async function issueStepUpGrant(params: {
  userId: string;
  sessionId: string;
  action: SensitiveActionType;
  targetParams?: Record<string, unknown> | null;
  aal: 'aal2' | 'aal1_reauth';
  ttlSeconds?: number;
  supabaseClient?: SupabaseClient;
}): Promise<{ token: string; expiresAt: string; ttlSeconds: number }> {
  const ttlSeconds = Math.min(Math.max(params.ttlSeconds ?? STEP_UP_TTL_SECONDS, 60), 600);
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + ttlSeconds;
  const jti = crypto.randomUUID();
  const targetHash = computeTargetHash(params.action, params.targetParams);

  const payload: StepUpJwtPayload = {
    jti,
    uid: params.userId,
    sid: params.sessionId,
    act: params.action,
    tgt: targetHash,
    aal: params.aal,
    iat: nowSec,
    exp: expSec,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  const token = `rvsu1.${payloadB64}.${sig}`;
  const expiresAtIso = new Date(expSec * 1000).toISOString();

  try {
    const db = params.supabaseClient || getServiceSupabase();
    await db.from('security_step_up_grants').insert({
      token_hash: computeTokenHash(token),
      user_id: params.userId,
      session_id: params.sessionId,
      action: params.action,
      target_hash: targetHash,
      aal: params.aal,
      expires_at: expiresAtIso,
    });
  } catch {
    // Table may be pending founder-approved migration; HMAC + memory replay protection remain active
  }

  return { token, expiresAt: expiresAtIso, ttlSeconds };
}

export interface ConsumeStepUpResult {
  valid: boolean;
  code?:
    | 'STEP_UP_REQUIRED'
    | 'STEP_UP_INVALID'
    | 'STEP_UP_EXPIRED'
    | 'STEP_UP_USER_MISMATCH'
    | 'STEP_UP_SESSION_MISMATCH'
    | 'STEP_UP_ACTION_MISMATCH'
    | 'STEP_UP_TARGET_MISMATCH'
    | 'STEP_UP_AAL2_REQUIRED'
    | 'STEP_UP_REPLAYED';
  error?: string;
  aal?: 'aal2' | 'aal1_reauth';
}

export async function consumeStepUpGrant(params: {
  token?: string | null;
  userId: string;
  sessionId: string;
  expectedAction: SensitiveActionType;
  expectedTargetParams?: Record<string, unknown> | null;
  requireAal2?: boolean;
  supabaseClient?: SupabaseClient;
}): Promise<ConsumeStepUpResult> {
  const rawToken = String(params.token || '').trim();
  if (!rawToken) {
    return {
      valid: false,
      code: 'STEP_UP_REQUIRED',
      error: 'Fresh security verification is required for this sensitive action.',
    };
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3 || parts[0] !== 'rvsu1') {
    return {
      valid: false,
      code: 'STEP_UP_INVALID',
      error: 'Invalid security verification token.',
    };
  }

  const [, payloadB64, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigA = Buffer.from(providedSig);
  const sigB = Buffer.from(expectedSig);
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return {
      valid: false,
      code: 'STEP_UP_INVALID',
      error: 'Security verification signature is invalid.',
    };
  }

  let payload: StepUpJwtPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return {
      valid: false,
      code: 'STEP_UP_INVALID',
      error: 'Malformed security verification payload.',
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    return {
      valid: false,
      code: 'STEP_UP_EXPIRED',
      error: 'Your fresh security verification has expired. Please verify again.',
    };
  }

  if (payload.uid !== params.userId) {
    return {
      valid: false,
      code: 'STEP_UP_USER_MISMATCH',
      error: 'Security verification does not belong to the authenticated account.',
    };
  }

  if (payload.sid !== params.sessionId) {
    return {
      valid: false,
      code: 'STEP_UP_SESSION_MISMATCH',
      error: 'Security verification is bound to a different session. Please verify again.',
    };
  }

  if (payload.act !== params.expectedAction) {
    return {
      valid: false,
      code: 'STEP_UP_ACTION_MISMATCH',
      error: 'Security verification was approved for a different action.',
    };
  }

  const expectedTargetHash = computeTargetHash(
    params.expectedAction,
    params.expectedTargetParams
  );
  if (payload.tgt !== expectedTargetHash) {
    return {
      valid: false,
      code: 'STEP_UP_TARGET_MISMATCH',
      error:
        'Action details changed after verification. Please complete fresh verification for the updated details.',
    };
  }

  if (params.requireAal2 && payload.aal !== 'aal2') {
    return {
      valid: false,
      code: 'STEP_UP_AAL2_REQUIRED',
      error: 'Authenticator-app MFA verification (AAL2) is required for this sensitive action.',
    };
  }

  // Atomic single-use replay prevention (DB first, process memory fallback)
  pruneConsumedGrantMemory();
  if (consumedGrantJtis.has(payload.jti)) {
    return {
      valid: false,
      code: 'STEP_UP_REPLAYED',
      error: 'This security verification has already been used. Please verify again.',
    };
  }

  try {
    const db = params.supabaseClient || getServiceSupabase();
    const tokenHash = computeTokenHash(rawToken);
    const { data: grantRow, error: lookupErr } = await db
      .from('security_step_up_grants')
      .select('id, consumed_at, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!lookupErr && grantRow) {
      if (grantRow.consumed_at) {
        return {
          valid: false,
          code: 'STEP_UP_REPLAYED',
          error: 'This security verification has already been used. Please verify again.',
        };
      }
      const { data: updated, error: updateErr } = await db
        .from('security_step_up_grants')
        .update({ consumed_at: new Date().toISOString() })
        .eq('id', grantRow.id)
        .is('consumed_at', null)
        .select('id')
        .maybeSingle();

      if (updateErr || !updated) {
        return {
          valid: false,
          code: 'STEP_UP_REPLAYED',
          error: 'This security verification has already been used. Please verify again.',
        };
      }
    }
  } catch {
    // Table may not be migrated yet; in-memory replay map below still prevents replay in-process
  }

  consumedGrantJtis.set(payload.jti, payload.exp * 1000 + 60_000);

  return {
    valid: true,
    aal: payload.aal,
  };
}

/**
 * Verifies the active seller session server-side, returning authoritative MFA status,
 * password configuration state, session ID, and suspension enforcement.
 */
export async function verifySellerSecuritySession(
  request: NextRequest,
  options?: {
    requireAal2IfMfaEnrolled?: boolean;
    allowSuspended?: boolean;
    supabaseOverride?: any;
  }
): Promise<SellerSecuritySession> {
  const ssrClient = options?.supabaseOverride || createRequestSsrClient(request);
  const bearerToken = extractRequestBearerToken(request);

  let authUser: any = null;
  try {
    const userRes = bearerToken
      ? await ssrClient.auth.getUser(bearerToken)
      : await ssrClient.auth.getUser();
    if (!userRes?.error && userRes?.data?.user?.id && userRes?.data?.user?.email) {
      authUser = userRes.data.user;
    }
  } catch {
    authUser = null;
  }

  if (!authUser) {
    return {
      authorized: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication required. Please sign in to continue.',
    };
  }

  if (!authUser.email_confirmed_at) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'EMAIL_NOT_CONFIRMED',
      error: 'Your email address must be verified before accessing this action.',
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

  const jwtPayload = decodeJwtPayload(jwtToken);
  let currentAal: 'aal1' | 'aal2' = jwtPayload?.aal === 'aal2' ? 'aal2' : 'aal1';

  const rawFactors = Array.isArray(authUser.factors) ? authUser.factors : [];
  let verifiedFactors = rawFactors
    .filter((f: any) => f.factor_type === 'totp' && f.status === 'verified')
    .map((f: any) => ({
      id: String(f.id),
      friendlyName: f.friendly_name ? String(f.friendly_name) : null,
      status: String(f.status),
      createdAt: f.created_at ? String(f.created_at) : null,
    }));

  if (ssrClient.auth?.mfa?.getAuthenticatorAssuranceLevel) {
    try {
      const aalRes = await ssrClient.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalRes?.data?.currentLevel === 'aal2') {
        currentAal = 'aal2';
      }
    } catch {
      // Fallback to verified JWT claim
    }
  }

  if (verifiedFactors.length === 0 && ssrClient.auth?.mfa?.listFactors) {
    try {
      const factorsRes = await ssrClient.auth.mfa.listFactors();
      const totpList = Array.isArray(factorsRes?.data?.totp) ? factorsRes.data.totp : [];
      verifiedFactors = totpList
        .filter((f: any) => f.status === 'verified')
        .map((f: any) => ({
          id: String(f.id),
          friendlyName: f.friendly_name ? String(f.friendly_name) : null,
          status: String(f.status),
          createdAt: f.created_at ? String(f.created_at) : null,
        }));
    } catch {
      // Fallback to user.factors
    }
  }

  const mfaEnrolled = verifiedFactors.length > 0 || currentAal === 'aal2';
  const nextAal: 'aal1' | 'aal2' = mfaEnrolled ? 'aal2' : 'aal1';

  const normalizedEmail = String(authUser.email).trim().toLowerCase();
  let vendorInfo: SellerSecuritySession['vendor'] = null;
  try {
    const adminDb = getServiceSupabase();
    const { data: vendorRow } = await adminDb
      .from('vendors')
      .select('id, store_name, kyc_status, is_suspended')
      .or(`user_id.eq.${authUser.id},email.eq.${normalizedEmail}`)
      .limit(1)
      .maybeSingle();

    if (vendorRow) {
      vendorInfo = {
        id: String(vendorRow.id),
        storeName: String(vendorRow.store_name || ''),
        kycStatus: String(vendorRow.kyc_status || 'pending'),
        isSuspended: Boolean(vendorRow.is_suspended),
      };
    }
  } catch {
    vendorInfo = null;
  }

  if (!options?.allowSuspended && vendorInfo?.isSuspended) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: 'This seller account is suspended. Contact support@relyvora.com.',
    };
  }

  if (options?.requireAal2IfMfaEnrolled && mfaEnrolled && currentAal !== 'aal2') {
    return {
      authorized: false,
      statusCode: 403,
      code: 'MFA_AAL2_REQUIRED',
      error: 'Authenticator-app MFA verification (AAL2) is required to continue.',
    };
  }

  const appMetadata =
    authUser.app_metadata && typeof authUser.app_metadata === 'object'
      ? authUser.app_metadata
      : {};
  const userMetadata =
    authUser.user_metadata && typeof authUser.user_metadata === 'object'
      ? authUser.user_metadata
      : {};

  const amrRaw = Array.isArray(jwtPayload?.amr) ? jwtPayload.amr : [];
  const amrMethods = amrRaw
    .map((entry: any) => (typeof entry === 'string' ? entry : entry?.method))
    .filter((m: any): m is string => typeof m === 'string');

  const sessionId =
    typeof jwtPayload?.session_id === 'string' && jwtPayload.session_id.trim()
      ? jwtPayload.session_id.trim()
      : `uid:${String(authUser.id)}`;

  const passwordConfigured =
    appMetadata.password_configured === true || amrMethods.includes('password');

  return {
    authorized: true,
    statusCode: 200,
    user: {
      id: String(authUser.id),
      email: normalizedEmail,
      emailConfirmedAt: String(authUser.email_confirmed_at),
      appMetadata,
      userMetadata,
      passwordConfigured,
      passwordUpdatedAt:
        typeof appMetadata.password_updated_at === 'string'
          ? appMetadata.password_updated_at
          : null,
      mfaEnrolled,
      verifiedFactors,
      currentAal,
      nextAal,
      sessionId,
      sessionIssuedAt: typeof jwtPayload?.iat === 'number' ? jwtPayload.iat : null,
      sessionExpiresAt: typeof jwtPayload?.exp === 'number' ? jwtPayload.exp : null,
      amrMethods,
    },
    vendor: vendorInfo,
  };
}
