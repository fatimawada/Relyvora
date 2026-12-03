import { NextRequest, NextResponse } from 'next/server';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { sendSystemAlert } from '@/lib/alerts';
import { isAnchorLiveCredentialsConfigured } from '@/lib/anchor';
import { evaluateLiveKycGateServer, isLiveLaunchReady } from '@/lib/launchGates';
import { isLiveMode } from '@/lib/paymentsMode';
import {
  confirmSettlementAccountChange,
  requestSettlementAccountChange,
} from '@/lib/payoutSafety';
import { consumeStepUpGrant, verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { recordSecurityAuditEvent } from '@/lib/securityAudit';

/**
 * POST /api/vendor/settlement-account
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const session = await verifyVendorOnboardingSession(request);
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const kycGate = await evaluateLiveKycGateServer();
    if (!kycGate.allowed) {
      return NextResponse.json(
        { success: false, code: kycGate.code || 'LAUNCH_NOT_LIVE', error: kycGate.error || 'Live KYC is gated.' },
        { status: 403 }
      );
    }
    if (isLiveMode() && !isAnchorLiveCredentialsConfigured().ok) {
      return NextResponse.json(
        { success: false, code: 'ANCHOR_CREDENTIALS_MISSING', error: 'Anchor production credentials are missing.' },
        { status: 503 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const bankCode = String(body.bankCode || '').trim();
    const accountNumber = String(body.accountNumber || '').trim();
    const accountNameHint = body.accountName ? String(body.accountName).trim() : null;
    const stepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body.stepUpToken === 'string' ? body.stepUpToken : null);

    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Valid bankCode and 10-digit NUBAN accountNumber are required.',
        },
        { status: 400 }
      );
    }

    // Action-bound fresh step-up verification for settlement bank changes
    const securitySession = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
    });
    if (!securitySession.authorized || !securitySession.user) {
      return NextResponse.json(
        {
          success: false,
          code: securitySession.code || 'UNAUTHORIZED',
          error: securitySession.error,
        },
        { status: securitySession.statusCode }
      );
    }

    const requireStepUp =
      isLiveMode() ||
      securitySession.user.mfaEnrolled ||
      Boolean(stepUpToken) ||
      request.headers.get('x-relyvora-require-step-up') === '1';

    if (requireStepUp) {
      const stepUpResult = await consumeStepUpGrant({
        token: stepUpToken,
        userId: securitySession.user.id,
        sessionId: securitySession.user.sessionId,
        expectedAction: 'settlement_bank_change',
        expectedTargetParams: { bankCode, accountNumber },
        requireAal2: isLiveMode() || isLiveLaunchReady() || securitySession.user.mfaEnrolled,
      });

      if (!stepUpResult.valid) {
        await recordSecurityAuditEvent({
          userId: securitySession.user.id,
          vendorId: securitySession.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'SETTLEMENT_CHANGE_BLOCKED_UNAUTH',
          status: 'DENIED',
          ipAddress: ip,
          userAgent: request.headers.get('user-agent'),
          metadata: { reason: stepUpResult.code },
        });
        return NextResponse.json(
          {
            success: false,
            code: stepUpResult.code || 'STEP_UP_REQUIRED',
            error:
              stepUpResult.error ||
              'Fresh authenticator verification bound to this bank account change is required.',
          },
          { status: stepUpResult.statusCode || 403 }
        );
      }
    }

    const supabase = getServiceSupabase();
    const { data: vendor, error: vendorErr } = await supabase
      .from('vendors')
      .select('id, user_id, email, is_suspended')
      .eq('email', session.user.email.toLowerCase().trim())
      .maybeSingle();

    if (vendorErr) {
      await sendSystemAlert({
        type: 'SYSTEM_FAILURE',
        severity: 'CRITICAL',
        title: 'Settlement Account Vendor Query Failed (Fail Closed)',
        details: { userId: session.user.id, error: vendorErr.message },
      }).catch(() => {});
      return NextResponse.json({ success: false, error: `Vendor lookup failed: ${vendorErr.message}` }, { status: 500 });
    }

    if (!vendor) {
      return NextResponse.json(
        { success: false, error: 'Vendor onboarding record not found for current user.' },
        { status: 404 }
      );
    }

    if (vendor.user_id && vendor.user_id !== session.user.id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Vendor ownership mismatch.' },
        { status: 403 }
      );
    }

    if (vendor.is_suspended) {
      return NextResponse.json(
        { success: false, error: 'Suspended vendor accounts cannot change settlement bank details.' },
        { status: 403 }
      );
    }

    const [ipRl, vRl] = await Promise.all([
      checkSharedRateLimit(`${ip}:settlement_change`, 5, 15 * 60 * 1000, supabase),
      checkSharedRateLimit(`v:${vendor.id}:settlement_change`, 5, 15 * 60 * 1000, supabase),
    ]);
    if (!ipRl.allowed || !vRl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many settlement change attempts. Try again later.' },
        { status: 429 }
      );
    }

    const result = await requestSettlementAccountChange({
      vendorId: vendor.id,
      newBankCode: bankCode,
      newAccountNumber: accountNumber,
      newAccountNameHint: accountNameHint,
      actorEmail: session.user.email,
      ipAddress: ip,
      supabaseClient: supabase,
    });

    return NextResponse.json(result, { status: result.statusCode });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed initiating settlement change.' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/vendor/settlement-account
 * Confirms a staged settlement bank account change (e.g. from verified WhatsApp confirmation step)
 * and starts the configurable mandatory payout hold window (default 48h).
 */
export async function PUT(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const session = await verifyVendorOnboardingSession(request);
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const kycGate = await evaluateLiveKycGateServer();
    if (!kycGate.allowed) {
      return NextResponse.json(
        { success: false, code: kycGate.code || 'LAUNCH_NOT_LIVE', error: kycGate.error || 'Live KYC is gated.' },
        { status: 403 }
      );
    }
    if (isLiveMode() && !isAnchorLiveCredentialsConfigured().ok) {
      return NextResponse.json(
        { success: false, code: 'ANCHOR_CREDENTIALS_MISSING', error: 'Anchor production credentials are missing.' },
        { status: 503 }
      );
    }

    const supabase = getServiceSupabase();
    const { data: vendor } = await supabase
      .from('vendors')
      .select('id, user_id, email, pending_settlement_requested_at')
      .eq('email', session.user.email.toLowerCase().trim())
      .maybeSingle();

    if (!vendor) {
      return NextResponse.json(
        { success: false, error: 'Vendor account not found.' },
        { status: 404 }
      );
    }

    if (vendor.user_id && vendor.user_id !== session.user.id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Vendor ownership mismatch.' },
        { status: 403 }
      );
    }

    // Action-bound fresh step-up verification on settlement bank confirmation as well
    const body = await request.json().catch(() => ({}));
    const stepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);
    const securitySession = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
    });
    if (!securitySession.authorized || !securitySession.user) {
      return NextResponse.json(
        {
          success: false,
          code: securitySession.code || 'UNAUTHORIZED',
          error: securitySession.error,
        },
        { status: securitySession.statusCode }
      );
    }

    const requireStepUp =
      isLiveMode() ||
      securitySession.user.mfaEnrolled ||
      Boolean(stepUpToken) ||
      request.headers.get('x-relyvora-require-step-up') === '1';

    if (requireStepUp) {
      const stepUpResult = await consumeStepUpGrant({
        token: stepUpToken,
        userId: securitySession.user.id,
        sessionId: securitySession.user.sessionId,
        expectedAction: 'settlement_bank_confirm',
        expectedTargetParams: {
          vendorId: vendor.id,
          pendingRequestedAt: String(vendor.pending_settlement_requested_at || ''),
        },
        requireAal2: isLiveMode() || isLiveLaunchReady() || securitySession.user.mfaEnrolled,
        supabaseClient: supabase,
      });

      if (!stepUpResult.valid) {
        await recordSecurityAuditEvent({
          userId: securitySession.user.id,
          vendorId: vendor.id,
          actorRole: 'SELLER',
          eventType: 'SETTLEMENT_CHANGE_BLOCKED_UNAUTH',
          status: 'DENIED',
          ipAddress: ip,
          userAgent: request.headers.get('user-agent'),
          metadata: { stage: 'confirm', reason: stepUpResult.code },
          supabaseClient: supabase,
        });
        return NextResponse.json(
          {
            success: false,
            code: stepUpResult.code || 'STEP_UP_REQUIRED',
            error:
              stepUpResult.error ||
              'Fresh security verification is required before confirming settlement account changes.',
          },
          { status: stepUpResult.statusCode || 403 }
        );
      }
    }

    const result = await confirmSettlementAccountChange({
      vendorId: vendor.id,
      actorEmail: session.user.email,
      ipAddress: ip,
      supabaseClient: supabase,
    });

    return NextResponse.json(result, { status: result.statusCode });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed confirming settlement change.' },
      { status: 500 }
    );
  }
}
