import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { validateIndividualSellerRegistrationPayload } from '@/lib/sellerEligibility';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

const NIGERIAN_PHONE_REGEX = /^(?:\+234|0)[789][01]\d{8}$/;

/**
 * POST /api/vendor/auth/signup
 *
 * Authoritative server-validated new seller registration with email + password.
 * Enforces password policy (min 15 chars, <= 72 UTF-8 bytes, compromised-password blocklist)
 * server-side before invoking Supabase Auth signUp, which hashes the password natively and
 * sends the 6-digit Confirm Signup verification code without auto-verifying email.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const body = await request.json().catch(() => null);
    const eligibilityCheck = validateIndividualSellerRegistrationPayload(body);
    if (!eligibilityCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: eligibilityCheck.code || 'CORPORATE_ONBOARDING_UNAVAILABLE',
          error: eligibilityCheck.error,
        },
        { status: eligibilityCheck.statusCode || 403 }
      );
    }

    const storeName = String(body?.storeName || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();
    const phoneNumber = String(body?.phoneNumber || '').trim();
    const password = typeof body?.password === 'string' ? body.password : '';
    const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';
    const acceptedTerms = Boolean(body?.acceptedTerms);
    const captchaToken = typeof body?.captchaToken === 'string' ? body.captchaToken.trim() : '';

    if (storeName.length < 2 || storeName.length > 80) {
      return NextResponse.json(
        { success: false, error: 'Store name must be between 2 and 80 characters.' },
        { status: 400 }
      );
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Enter a valid email address.' },
        { status: 400 }
      );
    }

    if (!NIGERIAN_PHONE_REGEX.test(phoneNumber)) {
      return NextResponse.json(
        { success: false, error: 'Enter a valid Nigerian WhatsApp number (e.g. 0803 123 4567).' },
        { status: 400 }
      );
    }

    if (!acceptedTerms) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please accept the Terms of Service, Privacy Policy, and Prohibited Items Policy and confirm you are 18+.',
        },
        { status: 400 }
      );
    }

    const policy = evaluatePasswordPolicy(password, { email, storeName });
    if (!policy.valid) {
      return NextResponse.json(
        {
          success: false,
          code: 'WEAK_PASSWORD',
          error: policy.errors[0] || 'Password does not meet security requirements.',
          errors: policy.errors,
        },
        { status: 400 }
      );
    }

    if (password !== confirmPassword) {
      return NextResponse.json(
        { success: false, code: 'PASSWORD_MISMATCH', error: 'Password confirmation does not match.' },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const [ipRl, emailRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:vendor_signup`, 8, 15 * 60 * 1000, adminDb),
      checkSharedRateLimit(`signup:${email}`, 5, 15 * 60 * 1000, adminDb),
    ]);
    if (!ipRl.allowed || !emailRl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many signup attempts. Please wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await authClient.auth.signUp({
      email,
      password,
      options: {
        ...(captchaToken ? { captchaToken } : {}),
        data: {
          store_name: storeName,
          phone_number: phoneNumber,
        },
      },
    });

    if (error) {
      const errMsg = String(error.message || '');
      if (/captcha/i.test(errMsg)) {
        return NextResponse.json(
          { success: false, code: 'CAPTCHA_FAILED', error: 'Security verification failed. Please complete the check and try again.' },
          { status: 400 }
        );
      }
      if (/rate limit|only request this after/i.test(errMsg)) {
        return NextResponse.json(
          { success: false, code: 'RATE_LIMITED', error: 'Please wait 60 seconds before requesting another verification code.' },
          { status: 429 }
        );
      }
      if (/already registered|already exists/i.test(errMsg)) {
        // Anti-enumeration: do not disclose whether this email already has an account
        await recordSecurityAuditEvent({
          actorRole: 'ANONYMOUS',
          eventType: 'AUTH_SIGNUP_INITIATED',
          status: 'DENIED',
          ipAddress: ip,
          userAgent,
          metadata: { reason: 'existing_email_neutralized' },
          supabaseClient: adminDb,
        });
        return NextResponse.json({
          success: true,
          verificationRequired: true,
          message: `If ${email} is eligible for a new Relyvora account, a six-digit verification code has been sent. Check your inbox and spam folder. If you already have an account, sign in or reset your password.`,
        });
      }
      return NextResponse.json(
        { success: false, error: 'Could not start account registration. Please try again.' },
        { status: 400 }
      );
    }

    const isNewUnconfirmedUser = Boolean(
      data?.user?.id && Array.isArray(data.user.identities) && data.user.identities.length > 0
    );

    // Mark password_configured=true in server-only app_metadata without confirming email!
    if (isNewUnconfirmedUser && data?.user?.id) {
      const existingAppMeta =
        data.user.app_metadata && typeof data.user.app_metadata === 'object'
          ? data.user.app_metadata
          : {};
      await adminDb.auth.admin
        .updateUserById(String(data.user.id), {
          app_metadata: {
            ...existingAppMeta,
            password_configured: true,
            password_updated_at: new Date().toISOString(),
          },
        })
        .catch(() => {});

      await recordSecurityAuditEvent({
        userId: String(data.user.id),
        actorRole: 'SELLER',
        eventType: 'AUTH_SIGNUP_INITIATED',
        status: 'SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: { emailConfirmed: false },
        supabaseClient: adminDb,
      });
    } else {
      // Supabase returns an obfuscated user with empty identities[] when an already-confirmed
      // account attempts re-registration (GoTrue intentionally sends no email).
      // Record this in security_audit_log for diagnostics while keeping the HTTP response neutral.
      await recordSecurityAuditEvent({
        actorRole: 'ANONYMOUS',
        eventType: 'AUTH_SIGNUP_INITIATED',
        status: 'DENIED',
        ipAddress: ip,
        userAgent,
        metadata: { reason: 'existing_confirmed_email_neutralized' },
        supabaseClient: adminDb,
      });
    }

    return NextResponse.json({
      success: true,
      verificationRequired: true,
      message: `If ${email} is eligible for a new Relyvora account, a six-digit verification code has been sent. Check your inbox and spam folder. If you already have an account, sign in or reset your password.`,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to register account right now. Please try again.' },
      { status: 500 }
    );
  }
}
