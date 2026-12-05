/**
 * Relyvora Pre-Launch Password Authentication, TOTP MFA, Step-Up & Account Security Suite
 *
 * Strictly restricted to Staging Supabase (`bepvqjqjybhhpsfbblqk`) + PGlite.
 * Never logs plaintext passwords, OTPs, TOTP secrets, or JWTs.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { PGlite } from '@electric-sql/pglite';

import {
  PASSWORD_MAX_UTF8_BYTES,
  PASSWORD_MIN_LENGTH,
  evaluatePasswordPolicy,
} from '../lib/passwordPolicy';
import {
  SecurityStorageUnavailableError,
  checkAndMarkTotpReplay,
  consumeStepUpGrant,
  issueStepUpGrant,
  verifySellerSecuritySession,
} from '../lib/stepUpAuth';
import { sanitizeSecurityMetadata } from '../lib/securityAudit';
import { verifyVendorOnboardingSession } from '../lib/vendorAuth';
import { POST as signupPost } from '../app/api/vendor/auth/signup/route';
import { POST as passwordPost } from '../app/api/vendor/security/password/route';
import { POST as stepUpPost } from '../app/api/vendor/security/step-up/route';
import { POST as mfaPost } from '../app/api/vendor/security/mfa/route';
import { POST as sessionsPost } from '../app/api/vendor/security/sessions/route';
import { POST as settlementPost } from '../app/api/vendor/settlement-account/route';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const EXPECTED_STAGING_REF = 'bepvqjqjybhhpsfbblqk';
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
const SUPABASE_ANON_KEY = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string) {
  if (condition) {
    passed++;
    console.log(`[PASS] ${message}`);
  } else {
    failed++;
    console.error(`[FAIL] ${message}`);
  }
}

// RFC 4648 Base32 decode + RFC 6238 TOTP generator for real Staging MFA verification test
function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = alphabet.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function computeTotpCode(base32Secret: string, timeStepOffset = 0): string {
  const key = decodeBase32(base32Secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA PASSWORD AUTH, TOTP MFA, STEP-UP & RLS SECURITY SUITE');
  console.log('======================================================================\n');

  assert(
    SUPABASE_URL.includes(EXPECTED_STAGING_REF) &&
      Boolean(SUPABASE_ANON_KEY) &&
      Boolean(SUPABASE_SERVICE_ROLE_KEY),
    `Staging isolation guard verified (target=${EXPECTED_STAGING_REF}, never production)`
  );

  // -------------------------------------------------------------------------
  // 1. PASSWORD POLICY & AUTHORITATIVE SERVER VALIDATION
  // -------------------------------------------------------------------------
  console.log('--- 1. PASSWORD SECURITY POLICY & SERVER VALIDATION ---');
  const shortPw = evaluatePasswordPolicy('short123');
  const commonPw = evaluatePasswordPolicy('password12345678');
  const over72Ascii = evaluatePasswordPolicy('a'.repeat(73));
  const over72Unicode = evaluatePasswordPolicy('₦'.repeat(25)); // 25 * 3 = 75 UTF-8 bytes
  const validPassphrase = evaluatePasswordPolicy('mango harbor lagos breeze', {
    email: 'seller@relyvora.com',
    storeName: 'Kano Crafts',
  });

  assert(
    PASSWORD_MIN_LENGTH === 15 &&
      PASSWORD_MAX_UTF8_BYTES === 72 &&
      !shortPw.valid &&
      !commonPw.valid &&
      !over72Ascii.valid &&
      !over72Unicode.valid &&
      validPassphrase.valid &&
      validPassphrase.strength !== 'weak',
    'Password policy enforces 15-char min, 72 UTF-8 byte max (no silent truncation), rejects compromised/common passwords, and accepts lowercase passphrases without arbitrary symbol rules'
  );

  const weakSignupRes = await signupPost(
    new NextRequest('http://localhost:3000/api/vendor/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: 'Test Store',
        email: 'weak-pw-test@relyvora.com',
        phoneNumber: '08031234567',
        password: 'password12345678',
        confirmPassword: 'password12345678',
        acceptedTerms: true,
      }),
    })
  );
  const weakSignupJson = await weakSignupRes.json();
  assert(
    weakSignupRes.status === 400 && weakSignupJson.code === 'WEAK_PASSWORD',
    `POST /api/vendor/auth/signup authoritatively rejects compromised/weak passwords server-side (HTTP ${weakSignupRes.status}, code=${weakSignupJson.code})`
  );

  // -------------------------------------------------------------------------
  // 2. PGLITE MIGRATION, FORCE RLS & IMMUTABLE AUDIT LOG VERIFICATION
  // -------------------------------------------------------------------------
  console.log('\n--- 2. PGLITE MIGRATION, RLS LOCKDOWN & AUDIT LOG IMMUTABILITY ---');
  const pglite = new PGlite();
  await pglite.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
  `);
  const sql = fs.readFileSync('docs/AUTH-SECURITY-UPGRADE-MIGRATION.sql', 'utf8');
  await pglite.exec(sql);

  const rlsCheck = await pglite.query<{
    relname: string;
    relrowsecurity: boolean;
    relforcerowsecurity: boolean;
    anon_sel: boolean;
    auth_sel: boolean;
    svc_sel: boolean;
    svc_ins: boolean;
    svc_upd: boolean;
    svc_del: boolean;
    svc_trunc: boolean;
  }>(`
    SELECT
      c.relname,
      c.relrowsecurity,
      c.relforcerowsecurity,
      has_table_privilege('anon', c.oid, 'SELECT') AS anon_sel,
      has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_sel,
      has_table_privilege('service_role', c.oid, 'SELECT') AS svc_sel,
      has_table_privilege('service_role', c.oid, 'INSERT') AS svc_ins,
      has_table_privilege('service_role', c.oid, 'UPDATE') AS svc_upd,
      has_table_privilege('service_role', c.oid, 'DELETE') AS svc_del,
      has_table_privilege('service_role', c.oid, 'TRUNCATE') AS svc_trunc
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('security_step_up_grants', 'security_totp_replay_guard', 'security_audit_log')
    ORDER BY c.relname;
  `);

  const byName = Object.fromEntries(rlsCheck.rows.map((r) => [r.relname, r]));
  assert(
    rlsCheck.rows.length === 3 &&
      rlsCheck.rows.every(
        (r) =>
          r.relrowsecurity === true &&
          r.relforcerowsecurity === true &&
          r.anon_sel === false &&
          r.auth_sel === false &&
          r.svc_upd === false &&
          r.svc_del === false &&
          r.svc_trunc === false
      ) &&
      byName.security_audit_log?.svc_sel === true &&
      byName.security_audit_log?.svc_ins === true &&
      byName.security_step_up_grants?.svc_sel === false &&
      byName.security_step_up_grants?.svc_ins === true &&
      byName.security_totp_replay_guard?.svc_sel === false &&
      byName.security_totp_replay_guard?.svc_ins === false,
    'PGlite verifies FORCE RLS and least-privilege grants (audit_log=SELECT/INSERT, step_up_grants=INSERT only, totp_replay_guard=RPC only; zero UPDATE/DELETE/TRUNCATE)'
  );

  await pglite.exec(`
    INSERT INTO public.security_audit_log (actor_role, event_type, status)
    VALUES ('SELLER', 'AUTH_PASSWORD_CHANGED', 'SUCCESS');
  `);
  let immutableEnforced = false;
  try {
    await pglite.exec(`DELETE FROM public.security_audit_log;`);
  } catch (err: any) {
    immutableEnforced = /append-only/i.test(String(err?.message || ''));
  }
  assert(
    immutableEnforced,
    'security_audit_log append-only trigger blocks DELETE/UPDATE mutations'
  );

  const cleanMeta = sanitizeSecurityMetadata({
    action: 'mfa_remove',
    password: 'super-secret-password',
    totpSecret: 'JBSWY3DPEHPK3PXP',
    otpCode: '123456',
    accessToken: 'eyJ.secret.jwt',
    factorCount: 1,
  });
  assert(
    cleanMeta.action === 'mfa_remove' &&
      cleanMeta.factorCount === 1 &&
      !('password' in cleanMeta) &&
      !('totpSecret' in cleanMeta) &&
      !('otpCode' in cleanMeta) &&
      !('accessToken' in cleanMeta),
    'sanitizeSecurityMetadata strictly strips passwords, TOTP secrets, OTPs, and access tokens'
  );

  // -------------------------------------------------------------------------
  // 3. ACTION-BOUND STEP-UP TOKEN VERIFICATION, PARAMETER BINDING & REPLAY (REAL PGLITE RPCs)
  // -------------------------------------------------------------------------
  console.log('\n--- 3. ACTION-BOUND STEP-UP GRANTS, TARGET BINDING & REPLAY PROTECTION ---');
  const pgliteAdapter: any = {
    from(table: string) {
      return {
        async insert(row: Record<string, any>) {
          if (table === 'security_step_up_grants') {
            await pglite.query(
              `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
               VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::timestamptz)`,
              [row.token_hash, row.user_id, row.session_id, row.action, row.target_hash, row.aal, row.expires_at]
            );
          }
          return { data: [row], error: null };
        },
      };
    },
    async rpc(fn: string, args: Record<string, any>) {
      if (fn === 'consume_security_step_up_grant') {
        const res = await pglite.query(
          `SELECT * FROM public.consume_security_step_up_grant($1, $2::uuid, $3, $4, $5, $6)`,
          [
            args.p_token_hash,
            args.p_user_id,
            args.p_session_id,
            args.p_action,
            args.p_target_hash,
            Boolean(args.p_require_aal2),
          ]
        );
        return { data: res.rows, error: null };
      }
      if (fn === 'consume_totp_replay_key') {
        const res = await pglite.query(
          `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, $3, $4)`,
          [args.p_replay_key, args.p_user_id, args.p_factor_id, args.p_ttl_seconds ?? 90]
        );
        return { data: res.rows, error: null };
      }
      return { data: null, error: { message: `Unknown RPC ${fn}` } };
    },
  };

  const uidA = '11111111-1111-4111-8111-111111111111';
  const uidB = '22222222-2222-4222-8222-222222222222';
  const grant = await issueStepUpGrant({
    userId: uidA,
    sessionId: 'sess-111',
    action: 'settlement_bank_change',
    targetParams: { bankCode: '058', accountNumber: '0123456780' },
    aal: 'aal2',
    ttlSeconds: 300,
    supabaseClient: pgliteAdapter,
  });

  const wrongUserRes = await consumeStepUpGrant({
    token: grant.token,
    userId: uidB,
    sessionId: 'sess-111',
    expectedAction: 'settlement_bank_change',
    expectedTargetParams: { bankCode: '058', accountNumber: '0123456780' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });
  const wrongSessionRes = await consumeStepUpGrant({
    token: grant.token,
    userId: uidA,
    sessionId: 'sess-222',
    expectedAction: 'settlement_bank_change',
    expectedTargetParams: { bankCode: '058', accountNumber: '0123456780' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });
  const wrongTargetRes = await consumeStepUpGrant({
    token: grant.token,
    userId: uidA,
    sessionId: 'sess-111',
    expectedAction: 'settlement_bank_change',
    expectedTargetParams: { bankCode: '058', accountNumber: '9999999999' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });
  const validConsumeRes = await consumeStepUpGrant({
    token: grant.token,
    userId: uidA,
    sessionId: 'sess-111',
    expectedAction: 'settlement_bank_change',
    expectedTargetParams: { bankCode: '058', accountNumber: '0123456780' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });
  const replayConsumeRes = await consumeStepUpGrant({
    token: grant.token,
    userId: uidA,
    sessionId: 'sess-111',
    expectedAction: 'settlement_bank_change',
    expectedTargetParams: { bankCode: '058', accountNumber: '0123456780' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });

  assert(
    wrongUserRes.code === 'STEP_UP_USER_MISMATCH' &&
      wrongSessionRes.code === 'STEP_UP_SESSION_MISMATCH' &&
      wrongTargetRes.code === 'STEP_UP_TARGET_MISMATCH' &&
      validConsumeRes.valid === true &&
      replayConsumeRes.code === 'STEP_UP_REPLAYED',
    'Step-up grant enforces user, session, and destination parameter binding via atomic PGlite RPC, succeeds once, and strictly rejects replay'
  );

  const aal1Grant = await issueStepUpGrant({
    userId: uidA,
    sessionId: 'sess-111',
    action: 'mfa_remove',
    targetParams: { factorId: 'fac-1' },
    aal: 'aal1_reauth',
    ttlSeconds: 300,
    supabaseClient: pgliteAdapter,
  });
  const aal2RequiredRes = await consumeStepUpGrant({
    token: aal1Grant.token,
    userId: uidA,
    sessionId: 'sess-111',
    expectedAction: 'mfa_remove',
    expectedTargetParams: { factorId: 'fac-1' },
    requireAal2: true,
    supabaseClient: pgliteAdapter,
  });
  assert(
    aal2RequiredRes.code === 'STEP_UP_AAL2_REQUIRED',
    'Step-up grant with aal1_reauth is strictly rejected when AAL2 is required'
  );

  // -------------------------------------------------------------------------
  // 4. LIVE STAGING END-TO-END: OTP-ONLY MIGRATION, PASSWORD SIGN-IN, RECOVERY & TOTP MFA
  // -------------------------------------------------------------------------
  console.log('\n--- 4. LIVE STAGING E2E: MIGRATION, PASSWORD, RECOVERY & TOTP MFA ---');
  const ts = Date.now();
  const testEmail = `pw-mfa-test-${ts}@relyvora.com`;
  const initialPassphrase = `lagos mango harbor ${ts % 10000}`;
  const recoveredPassphrase = `abuja cedar river ${ts % 10000}`;
  let testUserId: string | null = null;

  const adminHeaders = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  };

  try {
    // 4a. Create existing OTP-only confirmed user (no password_configured in app_metadata)
    const createRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        email: testEmail,
        email_confirm: true,
        user_metadata: { store_name: 'Migration Test Studio', phone_number: '+2348091119900' },
      }),
    });
    const createdUser = (await createRes.json()) as any;
    testUserId = createdUser.id;
    assert(Boolean(testUserId), 'Created synthetic existing OTP-only seller on Staging');

    // Obtain fresh OTP session (simulating OTP-only account ownership verification)
    const genMig = await (
      await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ type: 'magiclink', email: testEmail }),
      })
    ).json();

    const sellerClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const otpSignIn = await sellerClient.auth.verifyOtp({
      email: testEmail,
      token: genMig.email_otp,
      type: 'email',
    });
    const migJwt = otpSignIn.data?.session?.access_token;
    assert(Boolean(migJwt), 'OTP-only seller verified ownership via fresh email OTP');

    // Call our authoritative POST /api/vendor/security/password (mode: migration_setup)
    const migRes = await passwordPost(
      new NextRequest('http://localhost:3000/api/vendor/security/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${migJwt}`,
        },
        body: JSON.stringify({
          mode: 'migration_setup',
          newPassword: initialPassphrase,
          confirmPassword: initialPassphrase,
        }),
      })
    );
    const migJson = await migRes.json();
    assert(
      migRes.status === 200 && migJson.success === true && migJson.passwordConfigured === true,
      'Existing OTP-only account migrated to password auth via POST /api/vendor/security/password'
    );

    // 4b. Verify Staging enforces Cloudflare Turnstile on direct password sign-in (credential stuffing protection)
    //     and confirm exact user.id + app_metadata.password_configured persisted cleanly!
    const directPwNoCaptcha = await sellerClient.auth.signInWithPassword({
      email: testEmail,
      password: initialPassphrase,
    });
    const adminUserAfterMig = (await (
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${testUserId}`, {
        method: 'GET',
        headers: adminHeaders,
      })
    ).json()) as any;
    assert(
      Boolean(directPwNoCaptcha.error) &&
        /captcha/i.test(String(directPwNoCaptcha.error?.message || '')) &&
        adminUserAfterMig?.id === testUserId &&
        adminUserAfterMig?.app_metadata?.password_configured === true,
      'Staging enforces Cloudflare Turnstile on signInWithPassword (blocks headless credential stuffing) and preserves exact user.id with app_metadata.password_configured=true'
    );

    // 4c. Password recovery (type: 'recovery') + replay block + server-side password update
    const genRec = await (
      await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ type: 'recovery', email: testEmail }),
      })
    ).json();
    const recVerify = await sellerClient.auth.verifyOtp({
      email: testEmail,
      token: genRec.email_otp,
      type: 'recovery',
    });
    const recReplay = await sellerClient.auth.verifyOtp({
      email: testEmail,
      token: genRec.email_otp,
      type: 'recovery',
    });
    const recAccessToken = recVerify.data?.session?.access_token!;
    const recJwtPayload = JSON.parse(
      Buffer.from(recAccessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    );
    // Unstamped session MUST be blocked from calling mode='recovery_reset' (blocks ordinary OTP misuse)
    const unstampedRecBlocked = await passwordPost(
      new NextRequest('http://localhost:3000/api/vendor/security/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${recAccessToken}`,
        },
        body: JSON.stringify({
          mode: 'recovery_reset',
          newPassword: recoveredPassphrase,
          confirmPassword: recoveredPassphrase,
        }),
      })
    );
    // Stamp server-side recovery_session_id (as /api/vendor/auth/verify-recovery-otp does)
    await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${testUserId}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        app_metadata: {
          password_configured: true,
          recovery_session_id: recJwtPayload.session_id,
          recovery_session_expires_at: new Date(Date.now() + 600_000).toISOString(),
        },
      }),
    });
    // Isolated recovery session MUST be blocked from seller financial endpoints!
    const recFinancialBlocked = await verifyVendorOnboardingSession(
      new NextRequest('http://localhost:3000/api/escrow/create-link', {
        method: 'POST',
        headers: { Authorization: `Bearer ${recAccessToken}` },
      })
    );
    const recResetRes = await passwordPost(
      new NextRequest('http://localhost:3000/api/vendor/security/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${recAccessToken}`,
        },
        body: JSON.stringify({
          mode: 'recovery_reset',
          newPassword: recoveredPassphrase,
          confirmPassword: recoveredPassphrase,
        }),
      })
    );
    const recResetJson = await recResetRes.json();
    assert(
      !recVerify.error &&
        Boolean(recReplay.error) &&
        unstampedRecBlocked.status === 403 &&
        recFinancialBlocked.statusCode === 403 &&
        recFinancialBlocked.code === 'RECOVERY_SESSION_RESTRICTED' &&
        recResetRes.status === 200 &&
        recResetJson.success === true &&
        recVerify.data?.user?.id === testUserId,
      'Password recovery isolates recovery session from financial writes (403 RECOVERY_SESSION_RESTRICTED), blocks unstamped OTP sessions, blocks OTP replay, and completes password reset preserving exact user.id'
    );

    // 4d. Live TOTP MFA Enrollment, Wrong TOTP Reject, Valid TOTP Upgrade to AAL2, and AAL1 Bypass Blocking!
    const genMfaSess = await (
      await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ type: 'magiclink', email: testEmail }),
      })
    ).json();
    const mfaClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await mfaClient.auth.verifyOtp({
      email: testEmail,
      token: genMfaSess.email_otp,
      type: 'email',
    });

    const enrollRes = await mfaClient.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Regression Test Authenticator',
    });
    const factorId = enrollRes.data?.id;
    const totpSecret = enrollRes.data?.totp?.secret;
    assert(
      !enrollRes.error && Boolean(factorId) && Boolean(totpSecret),
      'Enrolled real TOTP MFA factor on Staging Supabase (secret redacted)'
    );

    if (factorId && totpSecret) {
      // Wrong TOTP rejected
      const chalBad = await mfaClient.auth.mfa.challenge({ factorId });
      const badCode = computeTotpCode(totpSecret) === '000000' ? '111111' : '000000';
      const verBad = await mfaClient.auth.mfa.verify({
        factorId,
        challengeId: chalBad.data!.id,
        code: badCode,
      });
      assert(Boolean(verBad.error), 'Incorrect TOTP MFA code strictly rejected');

      // Valid TOTP upgrades session to AAL2
      const chalGood = await mfaClient.auth.mfa.challenge({ factorId });
      const validTotp = computeTotpCode(totpSecret);
      const verGood = await mfaClient.auth.mfa.verify({
        factorId,
        challengeId: chalGood.data!.id,
        code: validTotp,
      });
      const aalAfterMfa = await mfaClient.auth.mfa.getAuthenticatorAssuranceLevel();
      assert(
        !verGood.error && aalAfterMfa.data?.currentLevel === 'aal2',
        'Valid 6-digit TOTP verifies and upgrades session to AAL2'
      );

      // Verify BOTH:
      // (A) Migrated Staging DB: POST /api/vendor/security/step-up succeeds (HTTP 200) and blocks same-window TOTP replay (403 TOTP_REPLAYED)
      // (B) Unmigrated / unavailable security DB: POST /api/vendor/security/step-up & helpers strictly fail closed (HTTP 503 SECURITY_STORAGE_UNAVAILABLE)
      const aal2Session = (await mfaClient.auth.getSession()).data.session!;
    const aal2Jwt = aal2Session.access_token;
    const suiteTestIp = `198.51.100.${(Date.now() % 180) + 20}`;

      const stepUpMigratedOk = await stepUpPost(
        new NextRequest('http://localhost:3000/api/vendor/security/step-up', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal2Jwt}`,
            'x-vercel-forwarded-for': suiteTestIp,
          },
          body: JSON.stringify({
            action: 'password_change',
            targetParams: { scope: 'self_password' },
            method: 'totp',
            totpCode: validTotp,
            factorId,
          }),
        })
      );
      const stepUpMigratedJson = await stepUpMigratedOk.json();

      const stepUpTotpReplay = await stepUpPost(
        new NextRequest('http://localhost:3000/api/vendor/security/step-up', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal2Jwt}`,
            'x-vercel-forwarded-for': suiteTestIp,
          },
          body: JSON.stringify({
            action: 'password_change',
            targetParams: { scope: 'self_password' },
            method: 'totp',
            totpCode: validTotp,
            factorId,
          }),
        })
      );
      const stepUpReplayJson = await stepUpTotpReplay.json();
      assert(
        stepUpMigratedOk.status === 200 &&
          stepUpMigratedJson.success === true &&
          Boolean(stepUpMigratedJson.stepUpToken) &&
          stepUpTotpReplay.status === 403 &&
          stepUpReplayJson.code === 'TOTP_REPLAYED',
        'Migrated Staging step-up persists grant cleanly (HTTP 200) and blocks same-window TOTP replay (HTTP 403 TOTP_REPLAYED)'
      );

      // Simulate unmigrated/unavailable security DB during POST /api/vendor/security/step-up (preserve 503 fail-closed coverage!)
      const origFetchStepUp = globalThis.fetch;
      let stepUpUnavailableRes: Response | null = null;
      let stepUpUnavailableJson: any = {};
      try {
        globalThis.fetch = (async (input: any, init?: any) => {
          const urlStr = typeof input === 'string' ? input : input?.url || '';
          if (
            urlStr.includes('/rest/v1/rpc/consume_totp_replay_key') ||
            urlStr.includes('/rest/v1/security_step_up_grants')
          ) {
            return new Response(
              JSON.stringify({
                code: '42P01',
                message: 'relation "public.security_step_up_grants" does not exist',
              }),
              { status: 404, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return origFetchStepUp(input, init);
        }) as any;

        stepUpUnavailableRes = await stepUpPost(
          new NextRequest('http://localhost:3000/api/vendor/security/step-up', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${aal2Jwt}`,
              'x-vercel-forwarded-for': suiteTestIp,
            },
            body: JSON.stringify({
              action: 'password_change',
              targetParams: { scope: 'self_password' },
              method: 'totp',
              totpCode: validTotp,
              factorId,
            }),
          })
        );
        stepUpUnavailableJson = await stepUpUnavailableRes.json();
      } finally {
        globalThis.fetch = origFetchStepUp;
      }

      const unmigratedDbAdapter: any = {
        from: () => ({
          insert: async () => ({
            data: null,
            error: { code: '42P01', message: 'relation "security_step_up_grants" does not exist' },
          }),
        }),
        rpc: async () => ({
          data: null,
          error: { code: '42883', message: 'function does not exist' },
        }),
      };
      let issueThrown503 = false;
      try {
        await issueStepUpGrant({
          userId: String(testUserId),
          sessionId: 'sess-unmigrated-test',
          action: 'password_change',
          targetParams: { scope: 'self_password' },
          aal: 'aal2',
          supabaseClient: unmigratedDbAdapter,
        });
      } catch (e) {
        issueThrown503 = e instanceof SecurityStorageUnavailableError && e.statusCode === 503;
      }
      const replayStorageErr = await checkAndMarkTotpReplay({
        userId: String(testUserId),
        factorId,
        totpCode: '123456',
        supabaseClient: unmigratedDbAdapter,
      });

      assert(
        stepUpUnavailableRes?.status === 503 &&
          stepUpUnavailableJson.code === 'SECURITY_STORAGE_UNAVAILABLE' &&
          issueThrown503 &&
          replayStorageErr.storageUnavailable === true &&
          replayStorageErr.code === 'SECURITY_STORAGE_UNAVAILABLE',
        `Step-up endpoint & helpers strictly fail closed (HTTP 503, code=${stepUpUnavailableJson.code}) when durable security tables are unmigrated/unavailable`
      );

      // Now test AAL1 bypass blocking (fresh legacy OTP sign-in while MFA is enrolled yields AAL1!)
      const legacyOtpGen = await (
        await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ type: 'magiclink', email: testEmail }),
        })
      ).json();
      const freshAal1Client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const aal1SignIn = await freshAal1Client.auth.verifyOtp({
        email: testEmail,
        token: legacyOtpGen.email_otp,
        type: 'email',
      });
      const aal1Jwt = aal1SignIn.data?.session?.access_token!;

      // 1. Direct API vendor write session resolver blocks AAL1 JWT (blocks legacy OTP MFA bypass!)
      const writeBlocked = await verifyVendorOnboardingSession(
        new NextRequest('http://localhost:3000/api/escrow/create-link', {
          method: 'POST',
          headers: { Authorization: `Bearer ${aal1Jwt}` },
        })
      );
      // 2. Step-up endpoint blocks password-only method when MFA is enrolled!
      const stepUpPwBlocked = await stepUpPost(
        new NextRequest('http://localhost:3000/api/vendor/security/step-up', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal1Jwt}`,
            'x-vercel-forwarded-for': suiteTestIp,
          },
          body: JSON.stringify({
            action: 'password_change',
            method: 'password',
            password: recoveredPassphrase,
          }),
        })
      );
      // 3. MFA factor removal blocked without AAL2 step-up token!
      const mfaRemoveBlocked = await mfaPost(
        new NextRequest('http://localhost:3000/api/vendor/security/mfa', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal1Jwt}`,
          },
          body: JSON.stringify({
            action: 'remove_factor',
            factorId,
          }),
        })
      );
      // 4. Settlement bank change blocked without AAL2/step-up!
      const settlementBlocked = await settlementPost(
        new NextRequest('http://localhost:3000/api/vendor/settlement-account', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal1Jwt}`,
          },
          body: JSON.stringify({
            bankCode: '058',
            accountNumber: '0123456789',
          }),
        })
      );
      // 5. Recovery password reset blocked on AAL1 when MFA is enrolled (recovery never bypasses MFA!)
      const recoveryBypassBlocked = await passwordPost(
        new NextRequest('http://localhost:3000/api/vendor/security/password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aal1Jwt}`,
          },
          body: JSON.stringify({
            mode: 'recovery_reset',
            newPassword: 'another long passphrase here',
            confirmPassword: 'another long passphrase here',
          }),
        })
      );

      assert(
        !writeBlocked.authorized &&
          writeBlocked.statusCode === 403 &&
          writeBlocked.code === 'MFA_AAL2_REQUIRED' &&
          stepUpPwBlocked.status === 403 &&
          mfaRemoveBlocked.status === 403 &&
          settlementBlocked.status === 403 &&
          recoveryBypassBlocked.status === 403,
        'Direct API & legacy OTP AAL1 bypass attempts while MFA is enrolled are strictly blocked across vendor writes, step-up password fallback, MFA removal, settlement changes, and recovery password resets (all HTTP 403)'
      );

      // 4e. Cookie-only session revocation ('others' & 'global'), fail-closed 502 on signOut failure,
      //     and immediate rejection of revoked sibling credentials across Bearer and Cookie auth!
      const genSib = await (
        await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ type: 'magiclink', email: testEmail }),
        })
      ).json();
      const sibClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const sibSign = await sibClient.auth.verifyOtp({
        email: testEmail,
        token: genSib.email_otp,
        type: 'email',
      });
      const siblingSession = sibSign.data?.session!;

      // Build @supabase/ssr cookie for aal2Session WITHOUT sending Authorization: Bearer header!
      const projectRef = SUPABASE_URL.replace('https://', '').split('.')[0];
      const ssrCookieName = `sb-${projectRef}-auth-token`;
      const makeSsrCookieHeader = (sess: any) =>
        `${ssrCookieName}=base64-${Buffer.from(JSON.stringify(sess), 'utf8').toString('base64url')}`;

      // 1) Simulate GoTrue signOut failure -> MUST fail closed (HTTP 502 SESSION_REVOCATION_FAILED), NEVER return success=true!
      const origFetchRevoke = globalThis.fetch;
      let revokeFailRes: Response | null = null;
      let revokeFailJson: any = {};
      try {
        globalThis.fetch = (async (input: any, init?: any) => {
          const urlStr = typeof input === 'string' ? input : input?.url || '';
          if (urlStr.includes('/auth/v1/logout')) {
            return new Response(JSON.stringify({ msg: 'upstream auth outage' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return origFetchRevoke(input, init);
        }) as any;

        revokeFailRes = await sessionsPost(
          new NextRequest('http://localhost:3000/api/vendor/security/sessions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: makeSsrCookieHeader(aal2Session),
            },
            body: JSON.stringify({ scope: 'others' }),
          })
        );
        revokeFailJson = await revokeFailRes.json();
      } finally {
        globalThis.fetch = origFetchRevoke;
      }

      // Also verify POST /api/vendor/security/password fails closed (502) if revocation is skipped/failed (cookie session outage)
      let pwRevokeFailRes: Response | null = null;
      try {
        globalThis.fetch = (async (input: any, init?: any) => {
          const urlStr = typeof input === 'string' ? input : input?.url || '';
          if (urlStr.includes('/auth/v1/logout')) {
            return new Response(JSON.stringify({ msg: 'upstream auth outage' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return origFetchRevoke(input, init);
        }) as any;

        pwRevokeFailRes = await passwordPost(
          new NextRequest('http://localhost:3000/api/vendor/security/password', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: makeSsrCookieHeader(aal2Session),
              'x-relyvora-step-up': stepUpMigratedJson.stepUpToken,
            },
            body: JSON.stringify({
              mode: 'change',
              newPassword: 'yet another valid test passphrase',
              confirmPassword: 'yet another valid test passphrase',
            }),
          })
        );
      } finally {
        globalThis.fetch = origFetchRevoke;
      }

      // 2) Real cookie-only revocation ('others') against live Staging -> succeeds (200), keeps current session usable,
      //    revokes sibling refresh token on GoTrue, AND rejects sibling JWT immediately via watermark!
      const cookieOthersRes = await sessionsPost(
        new NextRequest('http://localhost:3000/api/vendor/security/sessions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: makeSsrCookieHeader(aal2Session),
          },
          body: JSON.stringify({ scope: 'others' }),
        })
      );
      const cookieOthersJson = await cookieOthersRes.json();

      const sibRefreshAfterOthers = await sibClient.auth.refreshSession({
        refresh_token: siblingSession?.refresh_token || '',
      });
      const sibSecurityAfterOthers = await verifySellerSecuritySession(
        new NextRequest('http://localhost:3000/api/vendor/security/overview', {
          headers: { Cookie: makeSsrCookieHeader(siblingSession) },
        }),
        { requireAal2IfMfaEnrolled: false }
      );
      const currentAfterOthers = await verifySellerSecuritySession(
        new NextRequest('http://localhost:3000/api/vendor/security/overview', {
          headers: { Cookie: makeSsrCookieHeader(aal2Session) },
        }),
        { requireAal2IfMfaEnrolled: false }
      );

      // 3) Real cookie-only password change ('change') -> succeeds (200), revokes sibling2 via GoTrue + watermark
      const genSib2 = await (
        await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ type: 'magiclink', email: testEmail }),
        })
      ).json();
      const sibClient2 = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const sibSession2 = (
        await sibClient2.auth.verifyOtp({
          email: testEmail,
          token: genSib2.email_otp,
          type: 'email',
        })
      ).data?.session!;
      const aal2JwtPayload = JSON.parse(
        Buffer.from(aal2Jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
      );
      const pwGrant2 = await issueStepUpGrant({
        userId: String(testUserId),
        sessionId: String(aal2JwtPayload.session_id),
        action: 'password_change',
        targetParams: { scope: 'self_password' },
        aal: 'aal2',
      });
      const cookiePwOkRes = await passwordPost(
        new NextRequest('http://localhost:3000/api/vendor/security/password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: makeSsrCookieHeader(aal2Session),
            'x-relyvora-step-up': pwGrant2.token,
          },
          body: JSON.stringify({
            mode: 'change',
            newPassword: 'yet another valid test passphrase',
            confirmPassword: 'yet another valid test passphrase',
          }),
        })
      );
      const cookiePwOkJson = await cookiePwOkRes.json();
      const sib2RefreshAfterPw = await sibClient2.auth.refreshSession({
        refresh_token: sibSession2?.refresh_token || '',
      });
      const sib2SecurityAfterPw = await verifySellerSecuritySession(
        new NextRequest('http://localhost:3000/api/vendor/security/overview', {
          headers: { Cookie: makeSsrCookieHeader(sibSession2) },
        }),
        { requireAal2IfMfaEnrolled: false }
      );

      // 4) Real cookie-only global revocation ('global'):
      //    - Verify AAL1 session cannot hijack /sessions while MFA is enrolled (403 MFA_AAL2_REQUIRED)
      //    - Verify AAL2 cookie session revokes current refresh token AND current JWT!
      const genGlob = await (
        await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ type: 'magiclink', email: testEmail }),
        })
      ).json();
      const globClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const globAal1 = (
        await globClient.auth.verifyOtp({
          email: testEmail,
          token: genGlob.email_otp,
          type: 'email',
        })
      ).data?.session!;

      const globAal1Blocked = await sessionsPost(
        new NextRequest('http://localhost:3000/api/vendor/security/sessions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: makeSsrCookieHeader(globAal1),
          },
          body: JSON.stringify({ scope: 'global' }),
        })
      );

      const chalGlob = await globClient.auth.mfa.challenge({ factorId });
      await globClient.auth.mfa.verify({
        factorId,
        challengeId: chalGlob.data!.id,
        code: computeTotpCode(totpSecret),
      });
      const globAal2 = (await globClient.auth.getSession()).data.session!;

      const cookieGlobalRes = await sessionsPost(
        new NextRequest('http://localhost:3000/api/vendor/security/sessions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: makeSsrCookieHeader(globAal2),
          },
          body: JSON.stringify({ scope: 'global' }),
        })
      );
      const curRefreshAfterGlobal = await globClient.auth.refreshSession({
        refresh_token: globAal2.refresh_token || '',
      });
      const currentAfterGlobal = await verifySellerSecuritySession(
        new NextRequest('http://localhost:3000/api/vendor/security/overview', {
          headers: { Cookie: makeSsrCookieHeader(globAal2) },
        }),
        { requireAal2IfMfaEnrolled: false }
      );

      assert(
        revokeFailRes?.status === 502 &&
          revokeFailJson.success === false &&
          revokeFailJson.code === 'SESSION_REVOCATION_FAILED' &&
          pwRevokeFailRes?.status === 502 &&
          cookieOthersRes.status === 200 &&
          cookieOthersJson.revoked === true &&
          Boolean(sibRefreshAfterOthers.error) &&
          !sibSecurityAfterOthers.authorized &&
          (sibSecurityAfterOthers.code === 'SESSION_REVOKED' ||
            sibSecurityAfterOthers.statusCode === 401) &&
          currentAfterOthers.authorized &&
          cookiePwOkRes.status === 200 &&
          cookiePwOkJson.success === true &&
          Boolean(sib2RefreshAfterPw.error) &&
          !sib2SecurityAfterPw.authorized &&
          globAal1Blocked.status === 403 &&
          cookieGlobalRes.status === 200 &&
          Boolean(curRefreshAfterGlobal.error) &&
          !currentAfterGlobal.authorized &&
          currentAfterGlobal.statusCode === 401,
        'Cookie-only session revocation revokes sibling/global credentials via GoTrue & watermark on both /sessions and /password, enforces AAL2 when MFA is enrolled, preserves current caller on others, and fails closed (502) when revocation fails'
      );
    }
  } finally {
    if (testUserId) {
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${testUserId}`, {
        method: 'DELETE',
        headers: adminHeaders,
      }).catch(() => {});
      console.log('\n[CLEANUP] Deleted temporary staging password/MFA test user.');
    }
  }

  console.log('\n======================================================================');
  console.log(`PASSWORD AUTH & MFA SECURITY SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
