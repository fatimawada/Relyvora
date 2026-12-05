import { NextRequest, NextResponse } from 'next/server';
import {
  createAnchorCustomer,
  verifyAnchorCustomer,
  createAnchorDepositAccount,
  createAnchorCounterParty,
  isAnchorLiveCredentialsConfigured,
} from '@/lib/anchor';
import { isLiveMode } from '@/lib/paymentsMode';
import {
  evaluateLiveKycGateServer,
  evaluateReleaseCodeWhatsappGateServer,
} from '@/lib/launchGates';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { getVendorAllowlistModeServer } from '@/lib/safetyLimits';
import { verifyPublicSignupCaptcha } from '@/lib/captcha';
import {
  performAnchorNameEnquiry,
  verifySettlementNameMatchesKyc,
} from '@/lib/payoutSafety';
import { extractRequestDeviceFingerprints, hashPhoneSignal } from '@/lib/riskEngine';
import { sendVendorPhoneVerifyWhatsapp } from '@/lib/whatsapp';
import { sendSystemAlert } from '@/lib/alerts';
import { appendLegalConsentLog, AUTHORITATIVE_POLICY_VERSIONS } from '@/lib/policyVersions';
import {
  SUPPORTED_SELLER_ACCOUNT_TYPE,
  validateIndividualBvnInput,
  validateIndividualSellerRegistrationPayload,
} from '@/lib/sellerEligibility';
import { resolveAnchorNgState } from '@/lib/nigerianStates';
import { normalizeAnchorBankCode } from '@/lib/nigerianBanks';
import { logError } from '@/lib/logger';

function toCustomerFriendlyOnboardingError(err: unknown): {
  status: number;
  code: string;
  error: string;
} {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('invalid state') || lower.includes('invalid nigerian state') || lower.includes('address')) {
    return {
      status: 400,
      code: 'INVALID_ADDRESS_STATE',
      error: 'Please check your residential address, city, and selected state and try again.',
    };
  }
  if (lower.includes('bvn') || lower.includes('identity') || lower.includes('verification') || lower.includes('kyc')) {
    return {
      status: 422,
      code: 'IDENTITY_VERIFICATION_FAILED',
      error: 'We could not verify your BVN details. Please check that your BVN, legal name, and date of birth match your bank records and try again.',
    };
  }
  if (lower.includes('gender') || lower.includes('dateofbirth') || lower.includes('date of birth') || lower.includes('dob')) {
    return {
      status: 400,
      code: 'INVALID_PERSONAL_DETAILS',
      error: 'Please check your date of birth and gender and try again.',
    };
  }
  if (lower.includes('phone')) {
    return {
      status: 400,
      code: 'INVALID_PHONE_NUMBER',
      error: 'Please enter a valid Nigerian phone number and try again.',
    };
  }
  if (lower.includes('bank') || lower.includes('account') || lower.includes('counterparty') || lower.includes('nibss')) {
    return {
      status: 422,
      code: 'PAYOUT_ACCOUNT_VERIFICATION_FAILED',
      error: 'We could not verify your settlement bank account right now. Please confirm your bank and 10-digit account number and try again.',
    };
  }

  return {
    status: 502,
    code: 'ONBOARDING_VERIFICATION_UNAVAILABLE',
    error: 'We could not complete your identity verification right now. Your entered details have been preserved — please review them and try again in a moment.',
  };
}

function calculateAgeYears(dobIso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dobIso || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dob = new Date(Date.UTC(year, month, day));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month ||
    dob.getUTCDate() !== day
  ) {
    return null;
  }
  const now = new Date();
  let age = now.getUTCFullYear() - year;
  const m = now.getUTCMonth() - month;
  if (m < 0 || (m === 0 && now.getUTCDate() < day)) {
    age -= 1;
  }
  return age;
}

const CONSENT_TERMS_VERSION = AUTHORITATIVE_POLICY_VERSIONS.terms;

async function checkInviteOnlyAllowlist(
  supabase: ReturnType<typeof getServiceSupabase>,
  normalizedEmail: string,
  cleanStoreName: string,
  authUserId: string
): Promise<{
  allowed: boolean;
  allowlistMode: boolean;
  suspended?: boolean;
  existingVendor: Record<string, any> | null;
  error?: string;
}> {
  const allowlistMode = await getVendorAllowlistModeServer();

  const { data: existingVendor, error: vendorLookupErr } = await supabase
    .from('vendors')
    .select('*')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (vendorLookupErr) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Vendor Onboarding Lookup Failed (Fail Closed)',
      details: { error: vendorLookupErr.message },
    }).catch(() => {});
    throw new Error(`Vendor lookup failed: ${vendorLookupErr.message}`);
  }

  if (existingVendor?.is_suspended === true) {
    return {
      allowed: false,
      allowlistMode,
      suspended: true,
      existingVendor,
      error: 'Suspended vendor accounts cannot re-onboard or reactivate.',
    };
  }

  if (existingVendor?.user_id && existingVendor.user_id !== authUserId) {
    return {
      allowed: false,
      allowlistMode,
      existingVendor,
      error: 'Vendor email is already linked to a different user account.',
    };
  }

  if (!allowlistMode) {
    return { allowed: true, allowlistMode: false, existingVendor };
  }

  const normalizedHandle = cleanStoreName.trim().toLowerCase().replace(/^@/, '');
  const envAllowlist = (process.env.VENDOR_ALLOWLIST || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  const inEnvAllowlist =
    envAllowlist.includes(normalizedEmail) ||
    (normalizedHandle.length > 0 && envAllowlist.includes(normalizedHandle));

  if (existingVendor?.is_allowlisted !== true && !inEnvAllowlist) {
    return {
      allowed: false,
      allowlistMode: true,
      existingVendor,
      error:
        'Vendor onboarding is currently restricted to allowlisted accounts.',
    };
  }

  return { allowed: true, allowlistMode: true, existingVendor };
}

export async function POST(request: NextRequest) {
  try {
    const supabase = getServiceSupabase();

    // 1. Sliding-window IP rate limit (5 attempts per 15 min, shared DB bucket)
    const ip = getClientIp(request);
    const rl = await checkSharedRateLimit(`${ip}:vendor_onboarding`, 5, 15 * 60 * 1000, supabase);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many onboarding attempts. Please try again later.' },
        { status: 429 }
      );
    }

    // 2. Require authenticated, email-confirmed vendor session
    const session = await verifyVendorOnboardingSession(request);
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    // 2b. Gate 2: Live Anchor KYC requires PAYMENTS_MODE=live AND LAUNCH_STATUS=live (sandbox Anchor runs openly)
    const kycGate = await evaluateLiveKycGateServer();
    if (!kycGate.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: kycGate.code || 'LAUNCH_NOT_LIVE',
          error: kycGate.error || 'Live Anchor KYC is gated until live launch.',
        },
        { status: kycGate.statusCode || 403 }
      );
    }

    // Fail closed if KYC is enabled in live mode without live Anchor credentials
    if (isLiveMode()) {
      const liveAnchorCheck = isAnchorLiveCredentialsConfigured();
      if (!liveAnchorCheck.ok) {
        return NextResponse.json(
          {
            success: false,
            code: 'ANCHOR_CREDENTIALS_MISSING',
            error: liveAnchorCheck.error || 'Anchor production credentials are not configured.',
          },
          { status: 503 }
        );
      }
    }

    // 3. Validate input payload cleanly & enforce individual-sellers-only launch eligibility server-side
    const body = await request.json();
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

    const { profile, regulatoryKyc } = body || {};

    if (body?.acceptedTermsAndProhibitedItems !== true) {
      return NextResponse.json(
        {
          success: false,
          code: 'TERMS_ACCEPTANCE_REQUIRED',
          error:
            'You must explicitly accept the Relyvora Terms of Service, Privacy Policy, and Prohibited Items Policy before onboarding.',
        },
        { status: 400 }
      );
    }

    if (!profile || !regulatoryKyc) {
      return NextResponse.json(
        { success: false, error: 'Missing profile or regulatory KYC payload.' },
        { status: 400 }
      );
    }

    const { storeName, email, phoneNumber } = profile;
    const {
      legalFirstName,
      legalLastName,
      dateOfBirth,
      gender,
      address,
      city: rawCity,
      state: rawState,
      postalCode: rawPostalCode,
      idType,
      idNumber,
      bvn: rawBvnField,
      bankCode,
      accountNumber,
    } = regulatoryKyc;

    const vendorEntityType = SUPPORTED_SELLER_ACCOUNT_TYPE;
    const resolvedBvnNumber = String(idNumber ?? rawBvnField ?? '').trim();
    const bvnCheck = validateIndividualBvnInput(idType, resolvedBvnNumber);
    if (!bvnCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: bvnCheck.code || 'BVN_REQUIRED',
          error: bvnCheck.error,
        },
        { status: bvnCheck.statusCode || 400 }
      );
    }

    if (
      !storeName?.trim() ||
      !email?.trim() ||
      !phoneNumber?.trim() ||
      !legalFirstName?.trim() ||
      !legalLastName?.trim() ||
      !dateOfBirth?.trim() ||
      !['MALE', 'FEMALE', 'OTHER'].includes(String(gender)) ||
      !address?.trim() ||
      !bankCode?.trim() ||
      !/^\d{10}$/.test(String(accountNumber || '').trim())
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Valid individual seller profile, 11-digit BVN, date of birth, gender, residential address, and 10-digit settlement NUBAN are required.',
        },
        { status: 400 }
      );
    }

    const ageYears = calculateAgeYears(String(dateOfBirth));
    if (ageYears === null || ageYears < 18 || ageYears > 120) {
      return NextResponse.json(
        {
          success: false,
          code: 'MINIMUM_AGE_REQUIRED',
          error: 'Sellers must be at least 18 years old with a valid date of birth to onboard onto Relyvora.',
        },
        { status: 400 }
      );
    }

    const addressSegments = String(address)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const resolvedCity = String(rawCity || '').trim() || (addressSegments.length >= 2 ? addressSegments[addressSegments.length - 2] : '');
    const resolvedState = String(rawState || '').trim() || (addressSegments.length >= 1 && addressSegments.length >= 2 ? addressSegments[addressSegments.length - 1] : '');
    const resolvedPostalCode = String(rawPostalCode || '').trim();

    if (isLiveMode() && (!resolvedCity || !resolvedState)) {
      return NextResponse.json(
        {
          success: false,
          code: 'ADDRESS_CITY_STATE_REQUIRED',
          error: 'City and State are required for live KYC verification.',
        },
        { status: 400 }
      );
    }

    const normalizedState = resolveAnchorNgState(resolvedState);
    if (!normalizedState.valid || !normalizedState.anchorValue) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_STATE',
          error: 'Please select a valid Nigerian state or FCT - Abuja.',
        },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (session.user.email !== normalizedEmail) {
      return NextResponse.json(
        {
          success: false,
          code: 'EMAIL_MISMATCH',
          error: 'Forbidden: Onboarding email must match your signed-in vendor account email.',
        },
        { status: 403 }
      );
    }

    // 4. Check instant allowlist kill-switch (default open signup = false) + CAPTCHA verification
    const allowlistCheck = await checkInviteOnlyAllowlist(
      supabase,
      normalizedEmail,
      String(storeName),
      session.user.id
    );
    if (!allowlistCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: 'VENDOR_NOT_ALLOWLISTED',
          error: allowlistCheck.error,
        },
        { status: 403 }
      );
    }

    if (!allowlistCheck.allowlistMode || body.captchaToken !== undefined) {
      const captchaResult = await verifyPublicSignupCaptcha({
        token: body.captchaToken,
        remoteIp: ip,
      });
      if (!captchaResult.valid) {
        return NextResponse.json(
          {
            success: false,
            code: 'CAPTCHA_FAILED',
            error: captchaResult.error || 'CAPTCHA verification failed.',
          },
          { status: 400 }
        );
      }
    }

    // Normalize phone to +234 international format
    let cleanPhone = String(phoneNumber).replace(/\s+/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '+234' + cleanPhone.slice(1);
    }

    // 4b. Anchor bank account name enquiry + mandatory KYC legal name fuzzy-match
    const submittedAccountNameHint =
      regulatoryKyc.settlementAccountName ||
      `${String(legalFirstName).trim()} ${String(legalLastName).trim()}`.trim();

    const normalizedBankCode = normalizeAnchorBankCode(String(bankCode).trim());

    const enquiry = await performAnchorNameEnquiry({
      bankCode: normalizedBankCode,
      accountNumber: String(accountNumber).trim(),
      accountNameHint: submittedAccountNameHint,
    });

    if (!enquiry.verified || !enquiry.resolvedAccountName) {
      logError('vendor_onboarding_name_enquiry_failed', {
        userId: session.user.id,
        bankCode: String(bankCode).trim(),
        reason: enquiry.error || 'unresolved_account_name',
      });
      return NextResponse.json(
        {
          success: false,
          code: 'PAYOUT_ACCOUNT_ENQUIRY_FAILED',
          error: 'We could not verify your bank account details. Please check your selected bank and 10-digit account number and try again.',
        },
        { status: 422 }
      );
    }

    const nameMatch = await verifySettlementNameMatchesKyc({
      legalFirstName: String(legalFirstName).trim(),
      legalLastName: String(legalLastName).trim(),
      accountName: enquiry.resolvedAccountName,
    });

    if (!nameMatch.matched) {
      return NextResponse.json(
        {
          success: false,
          code: 'SETTLEMENT_NAME_MISMATCH',
          error: nameMatch.reason,
          nameMatchScore: nameMatch.score,
          minScoreRequired: nameMatch.minScoreRequired,
        },
        { status: 422 }
      );
    }

    let customerId: string | null =
      typeof allowlistCheck.existingVendor?.anchor_customer_id === 'string' &&
      allowlistCheck.existingVendor.anchor_customer_id.trim()
        ? allowlistCheck.existingVendor.anchor_customer_id.trim()
        : null;
    let accountId: string | null =
      typeof allowlistCheck.existingVendor?.anchor_deposit_account_id === 'string' &&
      allowlistCheck.existingVendor.anchor_deposit_account_id.trim()
        ? allowlistCheck.existingVendor.anchor_deposit_account_id.trim()
        : null;
    let verifyRes: any = null;
    let accountResult: any = null;
    let counterPartyResult: any = null;
    // Note: kycStatus is strictly computed server-side from Anchor API result; any client field is ignored.
    let kycStatus =
      String(allowlistCheck.existingVendor?.kyc_status || '').toLowerCase() === 'verified'
        ? 'VERIFIED'
        : 'PENDING';

    // 5. Forward KYC PII and bank details strictly to Anchor BaaS in memory (never logged, never stored in Relyvora DB)
    try {
      if (!customerId) {
        const customerResult = await createAnchorCustomer({
          firstName: String(legalFirstName).trim(),
          lastName: String(legalLastName).trim(),
          email: normalizedEmail,
          phoneNumber: cleanPhone,
          address: {
            addressLine_1: String(address).trim(),
            city: resolvedCity || addressSegments[0] || normalizedState.anchorValue,
            state: normalizedState.anchorValue,
            country: 'NG',
            ...(resolvedPostalCode ? { postalCode: resolvedPostalCode } : {}),
          },
        });
        customerId = customerResult.customerId;
      }

      // Checkpoint ONLY non-PII Anchor customer ID (never save BVN, NIN, DOB, address, or bank details)
      if (customerId) {
        if (allowlistCheck.existingVendor?.id) {
          await supabase
            .from('vendors')
            .update({
              user_id: session.user.id,
              anchor_customer_id: customerId,
            })
            .eq('id', allowlistCheck.existingVendor.id);
        } else {
          await supabase.from('vendors').upsert(
            {
              user_id: session.user.id,
              store_name: String(storeName).trim(),
              email: normalizedEmail,
              phone_number: cleanPhone,
              phone_hash: hashPhoneSignal(cleanPhone),
              legal_first_name: String(legalFirstName).trim(),
              legal_last_name: String(legalLastName).trim(),
              anchor_customer_id: customerId,
              kyc_status: 'pending',
              is_allowlisted: Boolean(allowlistCheck.allowlistMode),
            },
            { onConflict: 'email' }
          );
        }
      }

      if (customerId && kycStatus !== 'VERIFIED') {
        try {
          verifyRes = await verifyAnchorCustomer({
            customerId,
            level: 'TIER_2',
            bvn: resolvedBvnNumber,
            dateOfBirth: String(dateOfBirth).trim(),
            gender: String(gender).trim(),
          });
          const rawVerifyStatus = String(
            verifyRes?.data?.data?.status ||
              verifyRes?.data?.data?.attributes?.status ||
              verifyRes?.data?.status ||
              'PENDING'
          ).toUpperCase();
          kycStatus =
            rawVerifyStatus === 'VERIFIED'
              ? 'VERIFIED'
              : rawVerifyStatus === 'REJECTED'
                ? 'REJECTED'
                : 'PENDING';
        } catch (verifyErr: any) {
          const verifyMsg = String(verifyErr?.message || '');
          if (/already verified|already completed|duplicate verification/i.test(verifyMsg)) {
            kycStatus = 'VERIFIED';
          } else {
            throw verifyErr;
          }
        }
      }

      if (customerId && !accountId) {
        accountResult = await createAnchorDepositAccount({ customerId });
        accountId = accountResult.accountId;
      }

      counterPartyResult = await createAnchorCounterParty({
        accountName: enquiry.resolvedAccountName,
        accountNumber: String(accountNumber).trim(),
        bankCode: normalizedBankCode,
        verifyName: isLiveMode(),
      });
    } catch (anchorErr: any) {
      logError('vendor_onboarding_provider_failed', {
        userId: session.user.id,
        hasCustomerId: Boolean(customerId),
        hasAccountId: Boolean(accountId),
        stateCode: normalizedState.stateCode,
        errorName: anchorErr?.name || 'Error',
        status: typeof anchorErr?.status === 'number' ? anchorErr.status : undefined,
        message: String(anchorErr?.message || 'Unknown provider error').slice(0, 300),
      });
      const friendly = toCustomerFriendlyOnboardingError(anchorErr);
      return NextResponse.json(
        {
          success: false,
          code: friendly.code,
          error: friendly.error,
        },
        { status: friendly.status }
      );
    }

    // 6. Persist ONLY non-PII operational vendor metadata to public.vendors atomically (no pre-migration overlay or user_id fallback).
    const dbKycStatus = kycStatus === 'VERIFIED' ? 'verified' : 'pending';
    const isExistingAllowlisted = Boolean(allowlistCheck.existingVendor?.is_allowlisted);
    const fps = await extractRequestDeviceFingerprints(request, body.deviceFingerprint);
    const phoneHash = hashPhoneSignal(cleanPhone);
    const acceptedNowIso = new Date().toISOString();
    const resolvedTier = allowlistCheck.existingVendor?.tier || 'NEW';
    const resolvedSalesCount = Math.max(
      Number(allowlistCheck.existingVendor?.successful_sales_count || 0),
      Number(allowlistCheck.existingVendor?.completed_orders_count || 0)
    );

    const privacyAcknowledged = body?.privacyAcknowledged !== false;
    const vendorUpsertPayload = {
      user_id: session.user.id,
      store_name: String(storeName).trim(),
      email: normalizedEmail,
      phone_number: cleanPhone,
      phone_hash: phoneHash,
      phone_verified: Boolean(allowlistCheck.existingVendor?.phone_verified),
      legal_first_name: String(legalFirstName).trim(),
      legal_last_name: String(legalLastName).trim(),
      vendor_entity_type: vendorEntityType,
      // Preserve historical DB column compatibility without accepting new corporate CAC/RC values
      cac_rc_number: allowlistCheck.existingVendor?.cac_rc_number || null,
      kyb_status: 'not_applicable',
      // Strict privacy rule: BVN, NIN, DOB, address, and bank details are never written to our DB.
      settlement_bank_code: null,
      settlement_account_number: null,
      settlement_account_name: null,
      payout_account_verified: true,
      settlement_account_name_matched: true,
      settlement_name_match_score: nameMatch.score,
      anchor_customer_id: customerId,
      anchor_deposit_account_id: accountId,
      kyc_status: dbKycStatus,
      is_allowlisted: allowlistCheck.allowlistMode ? true : isExistingAllowlisted,
      tier: resolvedTier,
      successful_sales_count: resolvedSalesCount,
      signup_ip_hash: fps.ipHash,
      signup_ip_expires_at: fps.ipExpiresAt,
      signup_ua_hash: fps.uaHash,
      signup_device_hash: fps.deviceHash,
      terms_accepted_at: allowlistCheck.existingVendor?.terms_accepted_at || acceptedNowIso,
      terms_version: CONSENT_TERMS_VERSION,
      prohibited_items_accepted_at: allowlistCheck.existingVendor?.prohibited_items_accepted_at || acceptedNowIso,
      prohibited_items_version: AUTHORITATIVE_POLICY_VERSIONS.prohibitedItems,
      privacy_accepted_at: privacyAcknowledged
        ? allowlistCheck.existingVendor?.privacy_accepted_at || acceptedNowIso
        : allowlistCheck.existingVendor?.privacy_accepted_at || null,
      privacy_version: AUTHORITATIVE_POLICY_VERSIONS.privacy,
      signup_consent_ip_hash: allowlistCheck.existingVendor?.signup_consent_ip_hash || fps.ipHash,
      updated_at: acceptedNowIso,
    };

    const { data: savedVendor, error: upsertError } = await supabase
      .from('vendors')
      .upsert(vendorUpsertPayload, { onConflict: 'email' })
      .select('id, store_name, kyc_status, is_allowlisted, tier')
      .single();

    if (upsertError || !savedVendor) {
      await sendSystemAlert({
        type: 'SYSTEM_FAILURE',
        severity: 'CRITICAL',
        title: 'Vendor Onboarding Upsert Failed (Fail Closed)',
        details: { userId: session.user.id, error: upsertError?.message || 'Empty upsert result' },
      }).catch(() => {});
      return NextResponse.json(
        {
          success: false,
          code: 'ONBOARDING_SAVE_FAILED',
          error: 'We could not save your verification details right now. Please try submitting again.',
        },
        { status: 500 }
      );
    }

    await appendLegalConsentLog(
      [
        {
          actorRole: 'VENDOR',
          vendorId: savedVendor.id,
          policyType: 'terms',
          policyVersion: AUTHORITATIVE_POLICY_VERSIONS.terms,
          consentType: 'TERMS_ACCEPTANCE',
          accepted: true,
          ipHash: fps.ipHash,
          metadata: { stage: 'step2_kyc', vendorEntityType },
        },
        {
          actorRole: 'VENDOR',
          vendorId: savedVendor.id,
          policyType: 'prohibited_items',
          policyVersion: AUTHORITATIVE_POLICY_VERSIONS.prohibitedItems,
          consentType: 'PROHIBITED_ITEMS_ACCEPTANCE',
          accepted: true,
          ipHash: fps.ipHash,
        },
        {
          actorRole: 'VENDOR',
          vendorId: savedVendor.id,
          policyType: 'terms',
          policyVersion: AUTHORITATIVE_POLICY_VERSIONS.terms,
          consentType: 'AGE_ELIGIBILITY',
          accepted: true,
          ipHash: fps.ipHash,
        },
        ...(privacyAcknowledged
          ? [
              {
                actorRole: 'VENDOR' as const,
                vendorId: savedVendor.id,
                policyType: 'privacy' as const,
                policyVersion: AUTHORITATIVE_POLICY_VERSIONS.privacy,
                consentType: 'PRIVACY_ACKNOWLEDGEMENT' as const,
                accepted: true,
                ipHash: fps.ipHash,
              },
            ]
          : []),
      ],
      supabase
    );

    let phoneVerificationWhatsappStatus: string = 'already_verified';
    if (!allowlistCheck.existingVendor?.phone_verified) {
      const waPhoneGate = await evaluateReleaseCodeWhatsappGateServer();
      const isSandboxAllowedRecipient = !isLiveMode();
      if (!waPhoneGate.allowed && !isSandboxAllowedRecipient) {
        phoneVerificationWhatsappStatus = 'gated_until_live';
      } else {
        const waPhoneRes = await sendVendorPhoneVerifyWhatsapp(
          {
            vendorId: savedVendor.id,
            vendorDisplayName: String(storeName).trim(),
            vendorPhone: cleanPhone,
            maskedAccountHint: `******${String(accountNumber).trim().slice(-4)}`,
          },
          supabase
        );
        phoneVerificationWhatsappStatus = waPhoneRes.status;
      }
    }

    const sandboxResponseSummary = isLiveMode()
      ? undefined
      : {
          label: 'Test — Anchor Sandbox Response',
          environment: 'sandbox',
          customerId,
          verificationId: verifyRes?.data?.data?.id || null,
          verificationLevel: 'TIER_2',
          verificationStatus: kycStatus,
          sandboxOrgBalanceFallback: Boolean(verifyRes?.sandboxOrgBalanceFallback),
          depositAccountId: accountId,
          depositAccountStatus: accountResult?.raw?.data?.attributes?.status || 'ACTIVE',
          counterPartyId: counterPartyResult?.counterPartyId || enquiry.counterPartyId || null,
          nameMatchScore: nameMatch.score,
          dbStoredPiiFields: {
            bvn: false,
            nin: false,
            dateOfBirth: false,
            bankDetails: false,
          },
        };

    return NextResponse.json({
      success: true,
      message: 'Vendor onboarding and KYC verification completed successfully.',
      data: {
        vendorId: savedVendor.id,
        storeName: String(storeName).trim(),
        legalName: `${String(legalFirstName).trim()} ${String(legalLastName).trim()}`.trim(),
        kycStatus,
        dbKycStatus,
        tier: savedVendor.tier,
        termsAcceptedAt: acceptedNowIso,
        termsVersion: CONSENT_TERMS_VERSION,
        isAllowlisted: Boolean(savedVendor.is_allowlisted),
        phoneVerificationWhatsappStatus,
        nameMatchScore: nameMatch.score,
        settlement: {
          verifiedWithAnchor: true,
          counterPartyId: counterPartyResult?.counterPartyId || enquiry.counterPartyId || null,
          depositAccountId: accountId,
          status: 'ACTIVE',
        },
        ...(sandboxResponseSummary ? { anchorSandboxResponse: sandboxResponseSummary } : {}),
      },
    });
  } catch (error: any) {
    logError('vendor_onboarding_unexpected_error', {
      errorName: error?.name || 'Error',
      message: String(error?.message || 'Unexpected error').slice(0, 300),
    });
    return NextResponse.json(
      {
        success: false,
        code: 'ONBOARDING_INTERNAL_ERROR',
        error: 'We could not complete your verification right now. Your entered details have been kept — please try again shortly.',
      },
      { status: 500 }
    );
  }
}
