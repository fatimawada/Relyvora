import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { extractRequestBearerToken, createRequestSsrClient } from '@/lib/vendorAuth';
import { getVendorGateSnapshotServer } from '@/lib/launchGates';
import { resolveWelcomeTourState } from '@/lib/welcomeTour';
import { decodeJwtPayload } from '@/lib/stepUpAuth';

function maskAccountNumber(accountNumber?: string | null): string | null {
  const digits = String(accountNumber || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `******${digits.slice(-4)}`;
}

/**
 * GET /api/vendor/status
 *
 * Returns current launch/feature gates (`kycEnabled`, `canCreateLinks`, `paymentsOpenStatus`)
 * plus, when authenticated, the vendor's non-PII onboarding status and first incomplete step.
 * Never exposes vendor lists or sensitive PII to logged-out callers.
 */
export async function GET(request: NextRequest) {
  try {
    const ssrClient = createRequestSsrClient(request);
    const bearerToken = extractRequestBearerToken(request);

    let authUser: any = null;
    try {
      const userRes = bearerToken
        ? await ssrClient.auth.getUser(bearerToken)
        : await ssrClient.auth.getUser();
      if (!userRes?.error && userRes?.data?.user?.email) {
        authUser = userRes.data.user;
      }
    } catch {
      authUser = null;
    }

    if (!authUser || !authUser.email_confirmed_at) {
      const publicGates = await getVendorGateSnapshotServer(null);
      return NextResponse.json({
        success: true,
        authenticated: false,
        gates: publicGates,
      });
    }

    const appMeta =
      authUser.app_metadata && typeof authUser.app_metadata === 'object'
        ? (authUser.app_metadata as Record<string, any>)
        : {};
    let activeJwt = bearerToken;
    if (!activeJwt && ssrClient.auth?.getSession) {
      try {
        const sessRes = await ssrClient.auth.getSession();
        activeJwt = sessRes?.data?.session?.access_token || null;
      } catch {
        activeJwt = null;
      }
    }
    const jwtPayload = decodeJwtPayload(activeJwt);
    const activeSessionId =
      typeof jwtPayload?.session_id === 'string' && jwtPayload.session_id.trim()
        ? jwtPayload.session_id.trim()
        : `uid:${String(authUser.id)}`;
    const sessionsRevokedBefore = Number(appMeta.sessions_revoked_before || 0);
    if (
      sessionsRevokedBefore > 0 &&
      typeof jwtPayload?.iat === 'number' &&
      jwtPayload.iat < sessionsRevokedBefore
    ) {
      const publicGates = await getVendorGateSnapshotServer(null);
      return NextResponse.json({
        success: true,
        authenticated: false,
        code: 'SESSION_REVOKED',
        gates: publicGates,
      });
    }

    const isRecoverySession = Boolean(
      typeof appMeta.recovery_session_id === 'string' &&
        appMeta.recovery_session_id.trim() &&
        activeSessionId === appMeta.recovery_session_id.trim()
    );

    const normalizedEmail = String(authUser.email).trim().toLowerCase();
    const meta = (authUser.user_metadata || {}) as Record<string, any>;
    const adminDb = getServiceSupabase();

    const { data: vendorRow } = isRecoverySession
      ? { data: null }
      : await adminDb
          .from('vendors')
          .select(
            'id, user_id, store_name, email, phone_number, phone_verified, kyc_status, payout_account_verified, settlement_account_name_matched, anchor_customer_id, anchor_deposit_account_id, is_allowlisted, is_suspended'
          )
          .or(`user_id.eq.${authUser.id},email.eq.${normalizedEmail}`)
          .limit(1)
          .maybeSingle();

    let waitlistRow: { id: string; status: string; store_name: string } | null = null;
    if (process.env.PAYMENTS_MODE === 'live') {
      try {
        const { data: wlData } = await adminDb
          .from('vendor_waitlist')
          .select('id, status, store_name')
          .eq('email', normalizedEmail)
          .maybeSingle();
        if (wlData) waitlistRow = wlData;
      } catch {
        // Waitlist table only used for live pre-launch when present
      }
    }

    const resolvedStoreName =
      String(vendorRow?.store_name || meta.store_name || waitlistRow?.store_name || '').trim() ||
      null;
    const resolvedPhone =
      String(vendorRow?.phone_number || meta.phone_number || '').trim() || null;

    const step1Complete = Boolean(resolvedStoreName && resolvedPhone);
    const kycVerified = vendorRow?.kyc_status === 'verified';
    const firstIncompleteStep: 1 | 2 | 'complete' = !step1Complete
      ? 1
      : kycVerified
        ? 'complete'
        : 2;

    const gates = await getVendorGateSnapshotServer(vendorRow || null);

    let existingTransactionCount = 0;
    if (vendorRow?.id) {
      try {
        const { count } = await adminDb
          .from('transactions')
          .select('id', { count: 'exact', head: true })
          .eq('vendor_id', vendorRow.id);
        existingTransactionCount = Number(count || 0);
      } catch {
        existingTransactionCount = 0;
      }
    }

    const welcomeTour = resolveWelcomeTourState({
      rawStatus: meta.welcome_tour_status,
      updatedAt: meta.welcome_tour_updated_at,
      existingTransactionCount,
    });

    let currentAal: 'aal1' | 'aal2' = jwtPayload?.aal === 'aal2' ? 'aal2' : 'aal1';
    let mfaEnrolled = Array.isArray(authUser.factors)
      ? authUser.factors.some((f: any) => f.factor_type === 'totp' && f.status === 'verified')
      : false;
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
        // fallback to JWT + user.factors
      }
    }
    const amrRaw = Array.isArray(jwtPayload?.amr) ? jwtPayload.amr : [];
    const amrMethods = amrRaw
      .map((entry: any) => (typeof entry === 'string' ? entry : entry?.method))
      .filter((m: any): m is string => typeof m === 'string');
    const passwordConfigured =
      appMeta.password_configured === true || amrMethods.includes('password');
    const mfaRequiredByPolicy = appMeta.mfa_required === true;

    return NextResponse.json({
      success: true,
      authenticated: true,
      isRecoverySession,
      user: {
        id: String(authUser.id),
        email: normalizedEmail,
        emailConfirmed: Boolean(authUser.email_confirmed_at),
        storeName: isRecoverySession ? null : resolvedStoreName,
        phoneNumber: isRecoverySession ? null : resolvedPhone,
      },
      vendor: vendorRow
        ? {
            id: vendorRow.id,
            storeName: vendorRow.store_name,
            email: vendorRow.email,
            phoneNumber: vendorRow.phone_number,
            phoneVerified: Boolean(vendorRow.phone_verified),
            kycStatus: vendorRow.kyc_status || 'pending',
            payoutAccountVerified: Boolean(vendorRow.payout_account_verified),
            settlementAccountNameMatched: Boolean(vendorRow.settlement_account_name_matched),
            anchorCustomerId: vendorRow.anchor_customer_id || null,
            anchorDepositAccountId: vendorRow.anchor_deposit_account_id || null,
            settlementAccountMasked: vendorRow.payout_account_verified
              ? 'Bank account linked'
              : null,
            settlementBankCode: null,
            isAllowlisted: Boolean(vendorRow.is_allowlisted),
            isSuspended: Boolean(vendorRow.is_suspended),
          }
        : null,
      waitlistRecorded: gates.paymentsMode === 'live' && Boolean(waitlistRow || (vendorRow && step1Complete)),
      firstIncompleteStep,
      welcomeTour,
      security: {
        passwordConfigured,
        passwordUpdatedAt:
          typeof appMeta.password_updated_at === 'string'
            ? appMeta.password_updated_at
            : null,
        mfaEnrolled,
        mfaRequiredByPolicy,
        isRecoverySession,
        currentAal,
        nextAal: mfaEnrolled || mfaRequiredByPolicy ? 'aal2' : 'aal1',
        mfaChallengeRequired: mfaEnrolled && currentAal !== 'aal2',
        needsPasswordMigration: !passwordConfigured,
      },
      gates,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to check vendor status.' },
      { status: 500 }
    );
  }
}
