/**
 * Server-Side Seller & Admin Authentication, MFA Assurance (AAL2) & Action-Bound Step-Up Verification
 *
 * Security guarantees:
 * 1. Validates authenticated Supabase sessions server-side via @supabase/ssr cookies or Bearer JWT.
 * 2. Enforces email confirmation, account suspension checks, `sessions_revoked_before` revocation,
 *    recovery-session isolation, `app_metadata.mfa_required` anti-downgrade latch, and AAL2 MFA.
 * 3. Never trusts client-side flags for MFA or step-up authorization.
 * 4. Issues short-lived (5-minute), single-use, cryptographically signed AND durably persisted
 *    step-up grants bound to:
 *    - authenticated user ID
 *    - active Supabase session ID
 *    - specific sensitive action
 *    - canonical hash of target parameters (e.g., bankCode+accountNumber, newEmail, factorId, transactionId)
 *    - server-verified AAL level
 * 5. Any mutation to action parameters invalidates the grant (`STEP_UP_TARGET_MISMATCH`).
 * 6. Consumes grants & TOTP replay keys atomically via Postgres `SECURITY DEFINER` RPCs
 *    (`consume_security_step_up_grant`, `consume_totp_replay_key`).
 * 7. FAILS CLOSED (`503 SECURITY_STORAGE_UNAVAILABLE`) whenever durable security storage is
 *    unavailable in deployed environments. Never silently downgrades to per-instance memory.
 */

import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createRequestSsrClient, extractRequestBearerToken } from './vendorAuth';
import { getServiceSupabase } from './supabaseServer';

export const STEP_UP_TTL_SECONDS = 300; // 5 minutes
export const FRESH_AUTH_MAX_AGE_SECONDS = 600; // 10 minutes for migration/recovery setup
export const TOTP_REPLAY_TTL_SECONDS = 90; // Covers -1, 0, +1 RFC 6238 30s clock-drift windows

export type SensitiveActionType =
  | 'settlement_bank_change'
  | 'settlement_bank_confirm'
  | 'email_change'
  | 'phone_change'
  | 'password_change'
  | 'mfa_remove'
  | 'mfa_replace'
  | 'account_security_change'
  | 'admin_dispute_resolve'
  | 'admin_escrow_unlock'
  | 'admin_vendor_tier'
  | 'admin_incident_switch'
  | 'admin_risk_flag_clear'
  | 'admin_privileged_action';

export const ALLOWED_SENSITIVE_ACTIONS = new Set<SensitiveActionType>([
  'settlement_bank_change',
  'settlement_bank_confirm',
  'email_change',
  'phone_change',
  'password_change',
  'mfa_remove',
  'mfa_replace',
  'account_security_change',
  'admin_dispute_resolve',
  'admin_escrow_unlock',
  'admin_vendor_tier',
  'admin_incident_switch',
  'admin_risk_flag_clear',
  'admin_privileged_action',
]);

export const ADMIN_ONLY_SENSITIVE_ACTIONS = new Set<SensitiveActionType>([
  'admin_dispute_resolve',
  'admin_escrow_unlock',
  'admin_vendor_tier',
  'admin_incident_switch',
  'admin_risk_flag_clear',
  'admin_privileged_action',
]);

export class SecurityStorageUnavailableError extends Error {
  readonly code = 'SECURITY_STORAGE_UNAVAILABLE';
  readonly statusCode = 503;

  constructor(message = 'Security verification storage is temporarily unavailable. Sensitive actions are paused until security storage is restored.') {
    super(message);
    this.name = 'SecurityStorageUnavailableError';
  }
}

/**
 * Returns true whenever the runtime is a deployed/hosted environment (Vercel preview/staging/prod,
 * production NODE_ENV, or live payments mode). In-memory test mocks are STRICTLY forbidden here.
 */
export function isHostedDeployment(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.VERCEL_URL ||
      process.env.PAYMENTS_MODE === 'live' ||
      process.env.NODE_ENV === 'production'
  );
}

/**
 * Strictly isolated local unit-test opt-in. Unreachable in any hosted/Vercel/production runtime.
 */
export function isIsolatedInMemoryTestMockAllowed(): boolean {
  if (isHostedDeployment()) {
    return false;
  }
  return process.env.RELYVORA_ALLOW_IN_MEMORY_STEPUP_TEST_MOCK === '1';
}

export interface SellerSecuritySession {
  authorized: boolean;
  statusCode: number;
  code?:
    | 'UNAUTHORIZED'
    | 'SESSION_REVOKED'
    | 'EMAIL_NOT_CONFIRMED'
    | 'ACCOUNT_SUSPENDED'
    | 'RECOVERY_SESSION_RESTRICTED'
    | 'MFA_ENROLLMENT_REQUIRED'
    | 'MFA_AAL2_REQUIRED';
  error?: string;
  accessToken?: string | null;
  user?: {
    id: string;
    email: string;
    emailConfirmedAt: string;
    appMetadata: Record<string, any>;
    userMetadata: Record<string, any>;
    passwordConfigured: boolean;
    passwordUpdatedAt: string | null;
    mfaEnrolled: boolean;
    mfaRequiredByPolicy: boolean;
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
    isRecoverySession: boolean;
    recoverySessionValid: boolean;
  };
  vendor?: {
    id: string;
    storeName: string;
    kycStatus: string;
    isSuspended: boolean;
  } | null;
}

// STRICTLY ISOLATED LOCAL UNIT-TEST MOCK STORE (never consulted in hosted environments)
interface TestMockGrantRow {
  tokenHash: string;
  userId: string;
  sessionId: string;
  action: SensitiveActionType;
  targetHash: string;
  aal: 'aal2' | 'aal1_reauth';
  expiresAtMs: number;
  consumedAtMs: number | null;
}

const isolatedTestGrants = new Map<string, TestMockGrantRow>();
const isolatedTestTotpKeys = new Map<string, number>();

export function resetIsolatedTestSecurityMemory(): void {
  isolatedTestGrants.clear();
  isolatedTestTotpKeys.clear();
}

function getStepUpSigningSecret(): string {
  // Stable cross-instance HMAC secret sourced strictly from shared server environment variables
  // (never generated ephemerally per serverless instance).
  const secret =
    process.env.STEP_UP_SIGNING_SECRET ||
    process.env.SECURITY_HMAC_SECRET ||
    process.env.BUYER_SESSION_SECRET ||
    process.env.RELEASE_CODE_PEPPER ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    '';
  if (!secret) {
    if (isHostedDeployment()) {
      throw new Error('CRITICAL: Step-up / TOTP replay signing secret is not configured.');
    }
    return 'relyvora-local-sandbox-stepup-secret-only';
  }
  return secret;
}

/**
 * Builds canonical target parameters for `admin_dispute_resolve` so refund amounts,
 * vendor payout overrides, and refund classification cannot be altered after step-up.
 */
export function buildAdminDisputeStepUpTargetParams(input: {
  transactionId: string;
  scenarioId: number | string;
  overrideConfirmed?: boolean;
  overrideBuyerRefund?: number | string | null;
  overrideVendorPayout?: number | string | null;
  refundClassification?: string | null;
}): Record<string, string> {
  const buyerOverride =
    input.overrideBuyerRefund !== undefined &&
    input.overrideBuyerRefund !== null &&
    String(input.overrideBuyerRefund).trim() !== ''
      ? String(Number(input.overrideBuyerRefund))
      : '';
  const vendorOverride =
    input.overrideVendorPayout !== undefined &&
    input.overrideVendorPayout !== null &&
    String(input.overrideVendorPayout).trim() !== ''
      ? String(Number(input.overrideVendorPayout))
      : '';
  return {
    transactionId: String(input.transactionId || '').trim(),
    scenarioId: String(Number(input.scenarioId)),
    overrideConfirmed: String(Boolean(input.overrideConfirmed)),
    overrideBuyerRefund: buyerOverride,
    overrideVendorPayout: vendorOverride,
    refundClassification: input.refundClassification
      ? String(input.refundClassification).trim()
      : '',
  };
}

/**
 * Builds canonical target parameters for `admin_privileged_action` covering every
 * material financial amount, destination phone, system setting value, or hold state.
 */
export function buildAdminActionStepUpTargetParams(
  payload: Record<string, unknown> | null | undefined
): Record<string, string> {
  const body = payload || {};
  const action = String(body.action || '').trim();
  const targetId = String(body.transactionId || body.vendorId || body.key || 'batch').trim();
  const base: Record<string, string> = { action, targetId };

  if (action === 'refund_excess_or_partial') {
    base.amountNgn =
      body.amountNgn !== undefined && body.amountNgn !== null && String(body.amountNgn).trim() !== ''
        ? String(Number(body.amountNgn))
        : '';
    base.reasonTag = String(body.reasonTag || 'EXCESS_DEPOSIT_REFUND').trim();
  } else if (action === 'change_buyer_phone') {
    base.newBuyerPhone = String(body.newBuyerPhone || '').replace(/\s+/g, '').trim();
  } else if (action === 'update_system_setting') {
    base.key = String(body.key || '').trim();
    base.valueJson = JSON.stringify(body.value ?? null);
  } else if (action === 'set_legal_hold') {
    base.legalHold = String(Boolean(body.legalHold));
  } else if (action === 'extend_dispute_deadline') {
    base.additionalBusinessHours = String(Number(body.additionalBusinessHours ?? 12));
    base.newDeadlineIso = body.newDeadlineIso ? String(body.newDeadlineIso).trim() : '';
  }

  return base;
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

export function extractSessionIdFromJwt(
  token: string | null | undefined,
  fallbackUserId: string
): string {
  const payload = decodeJwtPayload(token);
  if (typeof payload?.session_id === 'string' && payload.session_id.trim()) {
    return payload.session_id.trim();
  }
  return `uid:${fallbackUserId}`;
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

export function computeStepUpTokenHash(token: string): string {
  return crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(`stepup_tok:${token}`)
    .digest('hex');
}

/**
 * Computes a clock-drift-safe HMAC-SHA256 replay key for a TOTP code.
 * Keyed strictly on (userId, factorId, totpCode) — NOT 30s timeStep — and stored with
 * a 90-second TTL so the same 6-digit code cannot be replayed across -1/0/+1 RFC 6238
 * clock-drift boundaries or concurrent instances. Plaintext TOTP is never stored.
 */
export function computeTotpReplayKey(params: {
  userId: string;
  factorId: string;
  totpCode: string;
}): string {
  const cleanCode = String(params.totpCode || '').replace(/\D/g, '').trim();
  return crypto
    .createHmac('sha256', getStepUpSigningSecret())
    .update(`totp_replay_v2:${params.userId}:${params.factorId}:${cleanCode}`)
    .digest('hex');
}

export interface TotpReplayCheckResult {
  replayed: boolean;
  storageUnavailable?: boolean;
  code?: 'TOTP_REPLAYED' | 'SECURITY_STORAGE_UNAVAILABLE';
  error?: string;
}

/**
 * Atomically claims a TOTP code across all application instances via Postgres RPC
 * `consume_totp_replay_key` (90-second drift-safe window).
 * FAILS CLOSED with `storageUnavailable: true` (`503 SECURITY_STORAGE_UNAVAILABLE`)
 * if durable storage is unavailable in any deployed environment.
 */
export async function checkAndMarkTotpReplay(params: {
  userId: string;
  factorId: string;
  totpCode: string;
  ttlSeconds?: number;
  supabaseClient?: SupabaseClient;
}): Promise<TotpReplayCheckResult> {
  const ttlSeconds = Math.min(Math.max(params.ttlSeconds ?? TOTP_REPLAY_TTL_SECONDS, 30), 300);
  const replayKey = computeTotpReplayKey({
    userId: params.userId,
    factorId: params.factorId,
    totpCode: params.totpCode,
  });

  if (isIsolatedInMemoryTestMockAllowed() && !params.supabaseClient) {
    const now = Date.now();
    const existingExp = isolatedTestTotpKeys.get(replayKey);
    if (existingExp && existingExp > now) {
      return {
        replayed: true,
        code: 'TOTP_REPLAYED',
        error: 'That authenticator code was already used. Wait for the next 6-digit code in your authenticator app.',
      };
    }
    isolatedTestTotpKeys.set(replayKey, now + ttlSeconds * 1000);
    return { replayed: false };
  }

  try {
    const db = params.supabaseClient || getServiceSupabase();
    const { data, error } = await db.rpc('consume_totp_replay_key', {
      p_replay_key: replayKey,
      p_user_id: params.userId,
      p_factor_id: params.factorId,
      p_ttl_seconds: ttlSeconds,
    });

    if (error) {
      return {
        replayed: false,
        storageUnavailable: true,
        code: 'SECURITY_STORAGE_UNAVAILABLE',
        error: 'Security verification storage is temporarily unavailable. Please try again shortly.',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.accepted !== 'boolean') {
      return {
        replayed: false,
        storageUnavailable: true,
        code: 'SECURITY_STORAGE_UNAVAILABLE',
        error: 'Security verification storage returned an unexpected response.',
      };
    }

    if (!row.accepted) {
      return {
        replayed: true,
        code: 'TOTP_REPLAYED',
        error: 'That authenticator code was already used. Wait for the next 6-digit code in your authenticator app.',
      };
    }

    return { replayed: false };
  } catch {
    return {
      replayed: false,
      storageUnavailable: true,
      code: 'SECURITY_STORAGE_UNAVAILABLE',
      error: 'Security verification storage is temporarily unavailable. Please try again shortly.',
    };
  }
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

/**
 * Issues a cryptographically signed AND durably persisted single-use step-up grant.
 * FAILS CLOSED by throwing `SecurityStorageUnavailableError` if durable persistence fails.
 */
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
  const tokenHash = computeStepUpTokenHash(token);
  const expiresAtIso = new Date(expSec * 1000).toISOString();

  if (isIsolatedInMemoryTestMockAllowed() && !params.supabaseClient) {
    isolatedTestGrants.set(tokenHash, {
      tokenHash,
      userId: params.userId,
      sessionId: params.sessionId,
      action: params.action,
      targetHash,
      aal: params.aal,
      expiresAtMs: expSec * 1000,
      consumedAtMs: null,
    });
    return { token, expiresAt: expiresAtIso, ttlSeconds };
  }

  try {
    const db = params.supabaseClient || getServiceSupabase();
    const { error } = await db.from('security_step_up_grants').insert({
      token_hash: tokenHash,
      user_id: params.userId,
      session_id: params.sessionId,
      action: params.action,
      target_hash: targetHash,
      aal: params.aal,
      expires_at: expiresAtIso,
    });

    if (error) {
      throw new SecurityStorageUnavailableError();
    }
  } catch (err) {
    if (err instanceof SecurityStorageUnavailableError) {
      throw err;
    }
    throw new SecurityStorageUnavailableError();
  }

  return { token, expiresAt: expiresAtIso, ttlSeconds };
}

export interface ConsumeStepUpResult {
  valid: boolean;
  statusCode?: number;
  code?:
    | 'STEP_UP_REQUIRED'
    | 'STEP_UP_INVALID'
    | 'STEP_UP_EXPIRED'
    | 'STEP_UP_USER_MISMATCH'
    | 'STEP_UP_SESSION_MISMATCH'
    | 'STEP_UP_ACTION_MISMATCH'
    | 'STEP_UP_TARGET_MISMATCH'
    | 'STEP_UP_AAL2_REQUIRED'
    | 'STEP_UP_REPLAYED'
    | 'SECURITY_STORAGE_UNAVAILABLE';
  error?: string;
  aal?: 'aal2' | 'aal1_reauth';
}

/**
 * Verifies signature + claims AND atomically consumes the step-up grant in Postgres
 * via `consume_security_step_up_grant`.
 * FAILS CLOSED (`503 SECURITY_STORAGE_UNAVAILABLE`) if durable security storage is unreachable.
 */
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
      statusCode: 403,
      code: 'STEP_UP_REQUIRED',
      error: 'Fresh security verification is required for this sensitive action.',
    };
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3 || parts[0] !== 'rvsu1') {
    return {
      valid: false,
      statusCode: 403,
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
      statusCode: 403,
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
      statusCode: 403,
      code: 'STEP_UP_INVALID',
      error: 'Malformed security verification payload.',
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    return {
      valid: false,
      statusCode: 403,
      code: 'STEP_UP_EXPIRED',
      error: 'Your fresh security verification has expired. Please verify again.',
    };
  }

  if (payload.uid !== params.userId) {
    return {
      valid: false,
      statusCode: 403,
      code: 'STEP_UP_USER_MISMATCH',
      error: 'Security verification does not belong to the authenticated account.',
    };
  }

  if (payload.sid !== params.sessionId) {
    return {
      valid: false,
      statusCode: 403,
      code: 'STEP_UP_SESSION_MISMATCH',
      error: 'Security verification is bound to a different session. Please verify again.',
    };
  }

  if (payload.act !== params.expectedAction) {
    return {
      valid: false,
      statusCode: 403,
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
      statusCode: 403,
      code: 'STEP_UP_TARGET_MISMATCH',
      error:
        'Action details changed after verification. Please complete fresh verification for the updated details.',
    };
  }

  // Fail closed: require AAL2 by default unless caller explicitly authorizes pre-MFA aal1_reauth
  const requireAal2 = params.requireAal2 !== false;

  if (requireAal2 && payload.aal !== 'aal2') {
    return {
      valid: false,
      statusCode: 403,
      code: 'STEP_UP_AAL2_REQUIRED',
      error: 'Authenticator-app MFA verification (AAL2) is required for this sensitive action.',
    };
  }

  const tokenHash = computeStepUpTokenHash(rawToken);

  if (isIsolatedInMemoryTestMockAllowed() && !params.supabaseClient) {
    const row = isolatedTestGrants.get(tokenHash);
    if (!row) {
      return {
        valid: false,
        statusCode: 403,
        code: 'STEP_UP_INVALID',
        error: 'Security verification grant was not found. Please verify again.',
      };
    }
    if (row.consumedAtMs !== null) {
      return {
        valid: false,
        statusCode: 403,
        code: 'STEP_UP_REPLAYED',
        error: 'This security verification has already been used. Please verify again.',
      };
    }
    if (row.expiresAtMs <= Date.now()) {
      return {
        valid: false,
        statusCode: 403,
        code: 'STEP_UP_EXPIRED',
        error: 'Your fresh security verification has expired. Please verify again.',
      };
    }
    row.consumedAtMs = Date.now();
    return { valid: true, statusCode: 200, aal: row.aal };
  }

  try {
    const db = params.supabaseClient || getServiceSupabase();
    const { data, error } = await db.rpc('consume_security_step_up_grant', {
      p_token_hash: tokenHash,
      p_user_id: params.userId,
      p_session_id: params.sessionId,
      p_action: params.expectedAction,
      p_target_hash: expectedTargetHash,
      p_require_aal2: requireAal2,
    });

    if (error) {
      return {
        valid: false,
        statusCode: 503,
        code: 'SECURITY_STORAGE_UNAVAILABLE',
        error:
          'Security verification storage is temporarily unavailable. Sensitive actions are paused until security storage is restored.',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.consumed !== 'boolean') {
      return {
        valid: false,
        statusCode: 503,
        code: 'SECURITY_STORAGE_UNAVAILABLE',
        error: 'Security verification storage returned an unexpected response.',
      };
    }

    if (!row.consumed) {
      const reason = String(row.reason || 'INVALID');
      if (reason === 'REPLAYED') {
        return {
          valid: false,
          statusCode: 403,
          code: 'STEP_UP_REPLAYED',
          error: 'This security verification has already been used. Please verify again.',
        };
      }
      if (reason === 'EXPIRED') {
        return {
          valid: false,
          statusCode: 403,
          code: 'STEP_UP_EXPIRED',
          error: 'Your fresh security verification has expired. Please verify again.',
        };
      }
      if (reason === 'AAL2_REQUIRED') {
        return {
          valid: false,
          statusCode: 403,
          code: 'STEP_UP_AAL2_REQUIRED',
          error: 'Authenticator-app MFA verification (AAL2) is required for this sensitive action.',
        };
      }
      if (reason === 'TARGET_MISMATCH') {
        return {
          valid: false,
          statusCode: 403,
          code: 'STEP_UP_TARGET_MISMATCH',
          error: 'Action details changed after verification. Please verify again.',
        };
      }
      return {
        valid: false,
        statusCode: 403,
        code: 'STEP_UP_INVALID',
        error: 'Security verification grant is invalid or not registered. Please verify again.',
      };
    }

    return {
      valid: true,
      statusCode: 200,
      aal: row.aal === 'aal2' ? 'aal2' : 'aal1_reauth',
    };
  } catch {
    return {
      valid: false,
      statusCode: 503,
      code: 'SECURITY_STORAGE_UNAVAILABLE',
      error:
        'Security verification storage is temporarily unavailable. Sensitive actions are paused until security storage is restored.',
    };
  }
}

/**
 * Verifies the active seller session server-side, enforcing:
 * - Authoritative Supabase Auth session check (`getUser`)
 * - `app_metadata.sessions_revoked_before` revocation timestamp check
 * - Email confirmation & vendor suspension checks
 * - Recovery session isolation (`recovery_session_id`)
 * - Anti-downgrade MFA latch (`app_metadata.mfa_required`)
 * - Server-verified AAL2 when MFA is enrolled
 */
export async function verifySellerSecuritySession(
  request: NextRequest,
  options?: {
    requireAal2IfMfaEnrolled?: boolean;
    allowSuspended?: boolean;
    allowRecoverySession?: boolean;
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
  const appMetadata =
    authUser.app_metadata && typeof authUser.app_metadata === 'object'
      ? authUser.app_metadata
      : {};
  const userMetadata =
    authUser.user_metadata && typeof authUser.user_metadata === 'object'
      ? authUser.user_metadata
      : {};

  const sessionIssuedAt = typeof jwtPayload?.iat === 'number' ? jwtPayload.iat : null;
  const sessionExpiresAt = typeof jwtPayload?.exp === 'number' ? jwtPayload.exp : null;
  const sessionId =
    typeof jwtPayload?.session_id === 'string' && jwtPayload.session_id.trim()
      ? jwtPayload.session_id.trim()
      : `uid:${String(authUser.id)}`;

  // Server-enforced session revocation watermark (blocks previously issued JWTs immediately)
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
      error: 'Your session was signed out. Please sign in again.',
    };
  }

  // Recovery-session isolation: sessions created by verify-recovery-otp are strictly scoped to password reset
  const recoverySessionId =
    typeof appMetadata.recovery_session_id === 'string' && appMetadata.recovery_session_id.trim()
      ? appMetadata.recovery_session_id.trim()
      : null;
  const recoveryExpiresMs =
    typeof appMetadata.recovery_session_expires_at === 'string'
      ? Date.parse(appMetadata.recovery_session_expires_at)
      : 0;
  const isRecoverySession = Boolean(recoverySessionId && sessionId === recoverySessionId);
  const recoverySessionValid = Boolean(isRecoverySession && recoveryExpiresMs > Date.now());

  if (isRecoverySession && !options?.allowRecoverySession) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'RECOVERY_SESSION_RESTRICTED',
      error: 'Complete your password reset before accessing seller account or financial operations.',
    };
  }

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
  const mfaRequiredByPolicy = appMetadata.mfa_required === true;
  const nextAal: 'aal1' | 'aal2' = mfaEnrolled || mfaRequiredByPolicy ? 'aal2' : 'aal1';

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

  // Anti-downgrade MFA latch: prevents native GoTrue DELETE /auth/v1/factors/:id from stripping MFA posture
  if (options?.requireAal2IfMfaEnrolled && mfaRequiredByPolicy && !mfaEnrolled) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'MFA_ENROLLMENT_REQUIRED',
      error:
        'Two-factor authentication is required on this account. Re-enroll your authenticator app in Account Security before continuing.',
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

  const amrRaw = Array.isArray(jwtPayload?.amr) ? jwtPayload.amr : [];
  const amrMethods = amrRaw
    .map((entry: any) => (typeof entry === 'string' ? entry : entry?.method))
    .filter((m: any): m is string => typeof m === 'string');

  const passwordConfigured =
    appMetadata.password_configured === true || amrMethods.includes('password');

  return {
    authorized: true,
    statusCode: 200,
    accessToken: jwtToken || null,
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
      mfaRequiredByPolicy,
      verifiedFactors,
      currentAal,
      nextAal,
      sessionId,
      sessionIssuedAt,
      sessionExpiresAt,
      amrMethods,
      isRecoverySession,
      recoverySessionValid,
    },
    vendor: vendorInfo,
  };
}

export interface SessionRevocationResult {
  ok: boolean;
  revoked: boolean;
  watermarkStamped: boolean;
  error?: string;
}

/**
 * Resolves the caller's verified Supabase access token JWT from either
 * `Authorization: Bearer` headers or `@supabase/ssr` request cookies.
 */
export async function resolveRequestAccessToken(
  request: NextRequest,
  verifiedSessionToken?: string | null
): Promise<string | null> {
  const bearer = extractRequestBearerToken(request);
  if (bearer) return bearer;
  if (verifiedSessionToken) return verifiedSessionToken;
  try {
    const ssrClient = createRequestSsrClient(request);
    const { data } = await ssrClient.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Revokes sibling (`others`) or all (`global`) Supabase sessions fail-closed,
 * supporting both Bearer and `@supabase/ssr` cookie sessions and refusing
 * to report success if GoTrue signOut or watermark persistence fails.
 */
export async function revokeSellerSessionsStrict(params: {
  request: NextRequest;
  session: SellerSecuritySession;
  scope: 'others' | 'global';
  adminDb: SupabaseClient;
  skipWatermarkUpdate?: boolean;
}): Promise<SessionRevocationResult> {
  const user = params.session.user;
  if (!user) {
    return {
      ok: false,
      revoked: false,
      watermarkStamped: false,
      error: 'Missing authenticated user for session revocation.',
    };
  }

  const sessionJwt = await resolveRequestAccessToken(
    params.request,
    params.session.accessToken
  );
  if (!sessionJwt || typeof params.adminDb?.auth?.admin?.signOut !== 'function') {
    return {
      ok: false,
      revoked: false,
      watermarkStamped: false,
      error: 'Verified session credential is missing for server-side session revocation.',
    };
  }

  let watermarkStamped = false;
  const revokedAtSec = Math.floor(Date.now() / 1000) + 1;
  const hasDistinctSessionId = !user.sessionId.startsWith('uid:');

  if (!params.skipWatermarkUpdate && (params.scope === 'global' || hasDistinctSessionId)) {
    const nextMetadata: Record<string, any> = {
      ...user.appMetadata,
      sessions_revoked_before: revokedAtSec,
      sessions_revoked_exempt_session_id:
        params.scope === 'others' && hasDistinctSessionId ? user.sessionId : null,
      ...(params.scope === 'global'
        ? { recovery_session_id: null, recovery_session_expires_at: null }
        : {}),
    };

    try {
      const { error: wmErr } = await params.adminDb.auth.admin.updateUserById(user.id, {
        app_metadata: nextMetadata,
      });
      if (wmErr) {
        return {
          ok: false,
          revoked: false,
          watermarkStamped: false,
          error: wmErr.message || 'Failed to stamp session revocation watermark.',
        };
      }
      watermarkStamped = true;
    } catch (err: any) {
      return {
        ok: false,
        revoked: false,
        watermarkStamped: false,
        error: err?.message || 'Failed to stamp session revocation watermark.',
      };
    }
  }

  try {
    const signOutRes = await params.adminDb.auth.admin.signOut(sessionJwt, params.scope);
    if (signOutRes?.error) {
      return {
        ok: false,
        revoked: false,
        watermarkStamped,
        error: signOutRes.error.message || 'Supabase session revocation rejected the request.',
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      revoked: false,
      watermarkStamped,
      error: err?.message || 'Supabase session revocation threw an error.',
    };
  }

  return {
    ok: true,
    revoked: true,
    watermarkStamped,
  };
}
