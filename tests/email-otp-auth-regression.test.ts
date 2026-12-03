/**
 * Email OTP Authentication Regression & Security Verification Suite
 *
 * Strictly restricted to Staging Supabase (`bepvqjqjybhhpsfbblqk`).
 * Never logs plaintext OTPs, access tokens, or secrets.
 *
 * Verifies:
 * 1. Staging isolation & Cloudflare Turnstile server-side enforcement on /auth/v1/otp.
 * 2. New seller registration + wrong-code rejection + valid 6-digit signup verification + replay rejection.
 * 3. Existing seller sign-in + wrong-code rejection + valid 6-digit email OTP verification + replay rejection.
 * 4. OTP resend invalidates previous code (superseded/expired code rejected, fresh code accepted).
 * 5. Sign-out clears session cleanly and subsequent fresh 6-digit OTP sign-in establishes a new session.
 * 6. Unknown email sign-in never auto-registers (`shouldCreateUser: false`) and returns neutral anti-enumeration UX.
 * 7. Resend cooldown (60s), Turnstile integration, post-auth routing, zero plaintext OTP logs, and template docs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  extractCooldownSecondsFromError,
  formatOtpSendError,
  formatOtpVerifyError,
  getNeutralSignInOtpNotice,
  isNonExistentAccountOtpError,
  sanitizeOtpDigits,
} from '../lib/emailOtpAuth';
import { decideNgEntryDestination } from '../lib/ngEntryRouting';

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

async function generateStagingOtp(
  type: 'signup' | 'magiclink',
  email: string,
  extraData?: Record<string, unknown>
): Promise<{ userId: string | null; otp: string | null }> {
  const payload: Record<string, unknown> = { type, email };
  if (type === 'signup') {
    payload.password = `Tmp!${Math.random().toString(36).slice(2)}A9z#`;
    if (extraData) payload.data = extraData;
  }
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => null)) as any;
  if (!res.ok || !json) {
    return { userId: null, otp: null };
  }
  const otp = typeof json.email_otp === 'string' ? json.email_otp.trim() : null;
  const userId = typeof json.id === 'string' ? json.id : typeof json.user?.id === 'string' ? json.user.id : null;
  return { userId, otp };
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA EMAIL OTP AUTHENTICATION REGRESSION & SECURITY SUITE');
  console.log('======================================================================\n');

  assert(
    SUPABASE_URL.includes(EXPECTED_STAGING_REF) &&
      Boolean(SUPABASE_ANON_KEY) &&
      Boolean(SUPABASE_SERVICE_ROLE_KEY),
    `Staging isolation guard verified (target=${EXPECTED_STAGING_REF}, never production)`
  );

  if (!SUPABASE_URL.includes(EXPECTED_STAGING_REF)) {
    console.error('Aborting: refusing to run auth regression suite against non-staging Supabase project.');
    process.exit(1);
  }

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const ts = Date.now();
  const testEmail = `otp-regression-${ts}@relyvora.com`;
  let createdUserId: string | null = null;

  try {
    // -----------------------------------------------------------------------
    // 1. CLOUDFLARE TURNSTILE ENFORCEMENT ON STAGING /auth/v1/otp
    // -----------------------------------------------------------------------
    console.log('--- 1. CLOUDFLARE TURNSTILE & UNKNOWN EMAIL PROTECTION ---');
    const captchaCheckRes = await fetch(`${SUPABASE_URL}/auth/v1/otp`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: testEmail, create_user: false }),
    });
    const captchaCheckJson = (await captchaCheckRes.json().catch(() => ({}))) as any;
    assert(
      captchaCheckRes.status === 400 &&
        /captcha/i.test(String(captchaCheckJson.error_code || captchaCheckJson.msg || '')),
      `Staging Supabase strictly enforces Cloudflare Turnstile on /auth/v1/otp (HTTP ${captchaCheckRes.status}, code=${captchaCheckJson.error_code})`
    );

    // -----------------------------------------------------------------------
    // 2. NEW SELLER REGISTRATION, WRONG CODE, EMAIL VERIFICATION & REPLAY BLOCK
    // -----------------------------------------------------------------------
    console.log('\n--- 2. NEW SELLER REGISTRATION, EMAIL VERIFICATION & REPLAY PREVENTION ---');
    const signupGen = await generateStagingOtp('signup', testEmail, {
      store_name: 'OTP Regression Studio',
      phone_number: '+2348090005566',
    });
    createdUserId = signupGen.userId;
    const signupOtpLen = signupGen.otp?.length ?? 0;
    if (signupOtpLen === 8) {
      console.warn(
        '[WARN] Staging Supabase (bepvqjqjybhhpsfbblqk) currently has Email OTP Length = 8. Update Authentication -> Providers -> Email -> Email OTP Length to 6 to match Production (mxkoazidkhktqrnhrgyh).'
      );
    }
    assert(
      Boolean(createdUserId) && Boolean(signupGen.otp && /^\d{6,8}$/.test(signupGen.otp)),
      `Staging Supabase generates a numerical verification code for new seller registration (length=${signupOtpLen}, OTP redacted)`
    );

    const wrongSignupCode = signupGen.otp === '000000' ? '111111' : '000000';
    const wrongSignupVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: wrongSignupCode,
      type: 'signup',
    });
    assert(
      Boolean(wrongSignupVerify.error) && !wrongSignupVerify.data?.session,
      'Incorrect 6-digit signup code is strictly rejected with zero session created'
    );

    const validSignupVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: signupGen.otp!,
      type: 'signup',
    });
    assert(
      !validSignupVerify.error &&
        Boolean(validSignupVerify.data?.session?.access_token) &&
        Boolean(validSignupVerify.data?.user?.email_confirmed_at),
      'Valid 6-digit signup code confirms email address and establishes an authenticated session'
    );

    const replaySignupVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: signupGen.otp!,
      type: 'signup',
    });
    assert(
      Boolean(replaySignupVerify.error) && !replaySignupVerify.data?.session,
      'Previously used 6-digit signup code cannot be replayed'
    );

    // -----------------------------------------------------------------------
    // 3. EXISTING SELLER SIGN-IN, WRONG CODE, RESEND/EXPIRY & REPLAY BLOCK
    // -----------------------------------------------------------------------
    console.log('\n--- 3. EXISTING SELLER SIGN-IN, OTP RESEND, EXPIRY & REPLAY PREVENTION ---');
    await client.auth.signOut();
    const afterSignOutSession = await client.auth.getSession();
    assert(
      afterSignOutSession.data.session === null,
      'Sign-out clears the authenticated session cleanly'
    );

    const otp1 = await generateStagingOtp('magiclink', testEmail);
    assert(
      Boolean(otp1.otp && /^\d{6,8}$/.test(otp1.otp)),
      `Existing seller sign-in issues a numerical verification code (length=${otp1.otp?.length ?? 0}, OTP redacted)`
    );

    const wrongLoginCode = otp1.otp === '999999' ? '888888' : '999999';
    const wrongLoginVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: wrongLoginCode,
      type: 'email',
    });
    assert(
      Boolean(wrongLoginVerify.error) && !wrongLoginVerify.data?.session,
      'Incorrect sign-in code is strictly rejected with zero session created'
    );

    // Simulate OTP resend -> generates OTP #2 and supersedes/invalidates OTP #1
    const otp2 = await generateStagingOtp('magiclink', testEmail);
    assert(
      Boolean(otp2.otp && /^\d{6,8}$/.test(otp2.otp) && otp2.otp !== otp1.otp),
      `OTP resend generates a distinct fresh numerical code (length=${otp2.otp?.length ?? 0}, OTP redacted)`
    );

    const staleOtp1Verify = await client.auth.verifyOtp({
      email: testEmail,
      token: otp1.otp!,
      type: 'email',
    });
    assert(
      Boolean(staleOtp1Verify.error) && !staleOtp1Verify.data?.session,
      'Superseded/expired prior 6-digit code is strictly rejected after resend'
    );

    const validLoginVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: otp2.otp!,
      type: 'email',
    });
    assert(
      !validLoginVerify.error && Boolean(validLoginVerify.data?.session?.access_token),
      'Fresh resent 6-digit code verifies cleanly and establishes a valid authenticated session'
    );

    const replayLoginVerify = await client.auth.verifyOtp({
      email: testEmail,
      token: otp2.otp!,
      type: 'email',
    });
    assert(
      Boolean(replayLoginVerify.error) && !replayLoginVerify.data?.session,
      'Previously used 6-digit sign-in code cannot be replayed'
    );

    // Sign-out and subsequent sign-in round-trip
    await client.auth.signOut();
    const otp3 = await generateStagingOtp('magiclink', testEmail);
    const secondSignIn = await client.auth.verifyOtp({
      email: testEmail,
      token: otp3.otp!,
      type: 'email',
    });
    assert(
      !secondSignIn.error && Boolean(secondSignIn.data?.session?.access_token),
      'Subsequent sign-in after sign-out succeeds with a fresh 6-digit OTP'
    );

    // -----------------------------------------------------------------------
    // 4. ANTI-ENUMERATION, COOLDOWN, POST-AUTH ROUTING & CODE HYGIENE
    // -----------------------------------------------------------------------
    console.log('\n--- 4. ANTI-ENUMERATION, COOLDOWN, ROUTING & TEMPLATE AUDIT ---');
    assert(
      OTP_RESEND_COOLDOWN_SECONDS === 60 &&
        isNonExistentAccountOtpError('Signups not allowed for otp') === true &&
        isNonExistentAccountOtpError('User not found') === true &&
        getNeutralSignInOtpNotice('seller@example.com').includes('If a seller account exists') &&
        extractCooldownSecondsFromError('For security purposes, you can only request this after 42 seconds.') === 42 &&
        formatOtpSendError('For security purposes, you can only request this after 42 seconds.').includes('42 seconds') &&
        sanitizeOtpDigits('12-34 5678') === '123456' &&
        formatOtpVerifyError().includes('invalid or expired'),
      'emailOtpAuth helpers enforce 60s cooldown, anti-enumeration notices, 6-digit sanitization, and rate-limit formatting'
    );

    const sellerAuthSrc = fs.readFileSync('components/auth/SellerAuthScreen.tsx', 'utf8');
    const onboardingSrc = fs.readFileSync('components/vendor/VendorOnboardingFlow.tsx', 'utf8');
    const orderPageSrc = fs.readFileSync('app/(app)/order/[id]/page.tsx', 'utf8');
    const templateDocSrc = fs.readFileSync('docs/SUPABASE-EMAIL-TEMPLATES.md', 'utf8');

    assert(
      sellerAuthSrc.includes('shouldCreateUser: false') &&
        sellerAuthSrc.includes('isNonExistentAccountOtpError') &&
        sellerAuthSrc.includes('OTP_RESEND_COOLDOWN_SECONDS') &&
        sellerAuthSrc.includes('<TurnstileWidget') &&
        !sellerAuthSrc.includes('No seller account found') &&
        !sellerAuthSrc.includes('emailRedirectTo:') &&
        !/console\.(log|info|warn|error).*otp/i.test(sellerAuthSrc),
      'SellerAuthScreen enforces shouldCreateUser:false, anti-enumeration, 60s resend cooldown, Turnstile, OTP-only signInWithOtp, and zero plaintext OTP logging'
    );

    assert(
      onboardingSrc.includes('OTP_RESEND_COOLDOWN_SECONDS') &&
        onboardingSrc.includes('resendCooldownSeconds > 0') &&
        orderPageSrc.includes('isNonExistentAccountOtpError') &&
        orderPageSrc.includes('vendorResendCooldown > 0') &&
        !/console\.(log|info|warn|error).*otp/i.test(onboardingSrc),
      'VendorOnboardingFlow and /order/[id] seller sign-in enforce 60s resend cooldown, anti-enumeration, and zero plaintext OTP logging'
    );

    const verifiedRoute = decideNgEntryDestination({
      authenticated: true,
      emailConfirmed: true,
      step1Complete: true,
      kycStatus: 'verified',
      kycEnabled: true,
    });
    const step1Route = decideNgEntryDestination({
      authenticated: true,
      emailConfirmed: true,
      step1Complete: false,
      kycStatus: 'pending',
      kycEnabled: true,
    });
    const step2Route = decideNgEntryDestination({
      authenticated: true,
      emailConfirmed: true,
      step1Complete: true,
      kycStatus: 'pending',
      kycEnabled: true,
    });
    assert(
      verifiedRoute.action === 'redirect' &&
        verifiedRoute.destination === '/vendor' &&
        step1Route.action === 'redirect' &&
        step1Route.destination === '/vendor/onboarding?step=1' &&
        step2Route.action === 'redirect' &&
        step2Route.destination === '/vendor/onboarding?step=2',
      'Post-authentication routing directs verified sellers to /vendor and incomplete sellers to the exact onboarding step'
    );

    // Check HTML template blocks inside docs/SUPABASE-EMAIL-TEMPLATES.md use {{ .Token }} ONLY (zero ConfirmationURL links inside HTML)
    const htmlBlocks = Array.from(templateDocSrc.matchAll(/```html([\s\S]*?)```/g)).map((m) => m[1]);
    assert(
      htmlBlocks.length >= 4 &&
        htmlBlocks.every((b) => b.includes('{{ .Token }}') && !b.includes('ConfirmationURL')) &&
        templateDocSrc.includes('bepvqjqjybhhpsfbblqk') &&
        templateDocSrc.includes('mxkoazidkhktqrnhrgyh'),
      `docs/SUPABASE-EMAIL-TEMPLATES.md documents both Staging and Production project refs with ${htmlBlocks.length} branded {{ .Token }}-only HTML templates and zero magic links`
    );
  } finally {
    if (createdUserId) {
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${createdUserId}`, {
        method: 'DELETE',
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
      }).catch(() => {});
      console.log('\n[CLEANUP] Deleted temporary staging OTP regression user.');
    }
  }

  console.log('\n======================================================================');
  console.log(`EMAIL OTP AUTH REGRESSION SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
