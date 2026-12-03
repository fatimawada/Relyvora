import { NextRequest, NextResponse } from 'next/server';
import { consumeStepUpGrant, verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { isLiveMode } from '@/lib/paymentsMode';
import { isLiveLaunchReady } from '@/lib/launchGates';
import { normalizeWhatsappPhone } from '@/lib/whatsapp';
import { hashPhoneSignal } from '@/lib/riskEngine';
import {
  recordSecurityAuditEvent,
  sendSecurityNotificationEmail,
} from '@/lib/securityAudit';

/**
 * POST /api/vendor/security/account-contact
 *
 * Protected server-side endpoint for:
 *   1. `type: 'email_change'`: Registered email address update (strictly bound to `{ newEmail }`).
 *   2. `type: 'phone_change'`: Registered seller WhatsApp/phone update (strictly bound to `{ newPhoneNumber }`).
 *
 * Security controls:
 * - Enforces active confirmed seller session (non-recovery, non-revoked, AAL2 if MFA enrolled).
 * - Requires fresh single-use action+target-bound step-up verification (`consumeStepUpGrant`).
 * - Fails closed (`503 SECURITY_STORAGE_UNAVAILABLE`) if durable security storage is unavailable.
 * - Logs append-only security audit event and sends security notification email.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: true,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const changeType = String(body?.type || '').trim();
    const stepUpToken =
      request.headers.get('x-relyvora-step-up') ||
      (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);

    if (changeType !== 'email_change' && changeType !== 'phone_change') {
      return NextResponse.json(
        { success: false, error: "type must be 'email_change' or 'phone_change'." },
        { status: 400 }
      );
    }

    const adminDb = getServiceSupabase();
    const rl = await checkSharedRateLimit(
      `u:${session.user.id}:contact_change`,
      5,
      15 * 60 * 1000,
      adminDb
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many contact update attempts. Wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    if (changeType === 'email_change') {
      const newEmail = String(body?.newEmail || '').trim().toLowerCase();
      if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
        return NextResponse.json(
          { success: false, code: 'INVALID_EMAIL', error: 'Enter a valid new email address.' },
          { status: 400 }
        );
      }
      if (newEmail === session.user.email) {
        return NextResponse.json(
          { success: false, error: 'New email address must be different from your current email.' },
          { status: 400 }
        );
      }

      const stepUp = await consumeStepUpGrant({
        token: stepUpToken,
        userId: session.user.id,
        sessionId: session.user.sessionId,
        expectedAction: 'email_change',
        expectedTargetParams: { newEmail },
        requireAal2: isLiveMode() || isLiveLaunchReady() || session.user.mfaEnrolled,
        supabaseClient: adminDb,
      });

      if (!stepUp.valid) {
        await recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'STEP_UP_DENIED',
          status: 'DENIED',
          ipAddress: ip,
          userAgent,
          metadata: { action: 'email_change', reason: stepUp.code },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          { success: false, code: stepUp.code || 'STEP_UP_REQUIRED', error: stepUp.error },
          { status: stepUp.statusCode || 403 }
        );
      }

      // Initiate secure email change via Supabase Auth (requires confirmation of new email)
      const { error: updErr } = await adminDb.auth.admin.updateUserById(session.user.id, {
        email: newEmail,
        email_confirm: false,
      });

      if (updErr) {
        return NextResponse.json(
          { success: false, error: 'Could not initiate email change. Ensure the email is not already in use.' },
          { status: 400 }
        );
      }

      await Promise.all([
        recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'EMAIL_CHANGE_REQUESTED',
          status: 'SUCCESS',
          ipAddress: ip,
          userAgent,
          metadata: { action: 'email_change' },
          supabaseClient: adminDb,
        }),
        sendSecurityNotificationEmail({
          toEmail: session.user.email,
          subject: 'Email address change requested on your Relyvora account',
          heading: 'Registered email change initiated',
          bodyParagraph:
            'A request was submitted to change the registered email address on your Relyvora seller account. Verification is required before the change completes.',
        }),
      ]);

      return NextResponse.json({
        success: true,
        message: 'Email change initiated. Check your email inbox to confirm the update.',
      });
    }

    // changeType === 'phone_change'
    const normalizedPhone = normalizeWhatsappPhone(body?.newPhoneNumber);
    if (!normalizedPhone) {
      return NextResponse.json(
        { success: false, code: 'INVALID_PHONE', error: 'Enter a valid Nigerian WhatsApp/phone number.' },
        { status: 400 }
      );
    }

    const stepUp = await consumeStepUpGrant({
      token: stepUpToken,
      userId: session.user.id,
      sessionId: session.user.sessionId,
      expectedAction: 'phone_change',
      expectedTargetParams: { newPhoneNumber: normalizedPhone },
      requireAal2: isLiveMode() || isLiveLaunchReady() || session.user.mfaEnrolled,
      supabaseClient: adminDb,
    });

    if (!stepUp.valid) {
      await recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor?.id || null,
        actorRole: 'SELLER',
        eventType: 'STEP_UP_DENIED',
        status: 'DENIED',
        ipAddress: ip,
        userAgent,
        metadata: { action: 'phone_change', reason: stepUp.code },
        supabaseClient: adminDb,
      });
      return NextResponse.json(
        { success: false, code: stepUp.code || 'STEP_UP_REQUIRED', error: stepUp.error },
        { status: stepUp.statusCode || 403 }
      );
    }

    if (!session.vendor?.id) {
      return NextResponse.json(
        { success: false, error: 'Complete seller onboarding before updating your business WhatsApp number.' },
        { status: 404 }
      );
    }

    const phoneHash = hashPhoneSignal(normalizedPhone);
    const { error: phoneErr } = await adminDb
      .from('vendors')
      .update({
        phone_number: normalizedPhone,
        phone_hash: phoneHash,
        phone_verified: false,
      })
      .eq('id', session.vendor.id)
      .eq('user_id', session.user.id);

    if (phoneErr) {
      return NextResponse.json(
        { success: false, error: 'Unable to update registered WhatsApp number right now.' },
        { status: 500 }
      );
    }

    await Promise.all([
      recordSecurityAuditEvent({
        userId: session.user.id,
        vendorId: session.vendor.id,
        actorRole: 'SELLER',
        eventType: 'PHONE_CHANGE_REQUESTED',
        status: 'SUCCESS',
        ipAddress: ip,
        userAgent,
        metadata: { action: 'phone_change', phoneVerifiedReset: true },
        supabaseClient: adminDb,
      }),
      sendSecurityNotificationEmail({
        toEmail: session.user.email,
        subject: 'Registered WhatsApp number changed on your Relyvora account',
        heading: 'Business WhatsApp number updated',
        bodyParagraph:
          'Your registered Relyvora seller WhatsApp number was updated after fresh security verification. Re-verify your WhatsApp number before receiving automated notifications.',
      }),
    ]);

    return NextResponse.json({
      success: true,
      phoneNumber: normalizedPhone,
      phoneVerified: false,
      message: 'Registered WhatsApp number updated.',
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to update account contact details right now.' },
      { status: 500 }
    );
  }
}
