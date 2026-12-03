import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { consumeStepUpGrant, verifySellerSecuritySession } from '@/lib/stepUpAuth';
import { extractRequestBearerToken, createRequestSsrClient } from '@/lib/vendorAuth';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { getClientIp, checkSharedRateLimit } from '@/lib/rateLimit';
import { isLiveMode } from '@/lib/paymentsMode';
import { isLiveLaunchReady } from '@/lib/launchGates';
import {
  recordSecurityAuditEvent,
  sendSecurityNotificationEmail,
} from '@/lib/securityAudit';
import { sendSystemAlert } from '@/lib/alerts';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * POST /api/vendor/security/mfa
 *
 * Server-verified MFA audit, protected factor removal (strictly AAL2 step-up gated),
 * and controlled support-assisted lost-device recovery request (never email-only bypass).
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent');

  try {
    const session = await verifySellerSecuritySession(request, {
      requireAal2IfMfaEnrolled: false,
    });
    if (!session.authorized || !session.user) {
      return NextResponse.json(
        { success: false, code: session.code || 'UNAUTHORIZED', error: session.error },
        { status: session.statusCode }
      );
    }

    const body = await request.json().catch(() => null);
    const action = String(body?.action || '').trim();
    const adminDb = getServiceSupabase();

    if (action === 'audit_enrolled') {
      if (!session.user.mfaEnrolled) {
        return NextResponse.json(
          { success: false, error: 'No verified authenticator factor found on account.' },
          { status: 400 }
        );
      }

      // Stamp server-only anti-downgrade latch (`app_metadata.mfa_required = true`) so direct native
      // Supabase `DELETE /auth/v1/factors/:id` calls can never downgrade this seller's MFA requirement.
      await adminDb.auth.admin
        .updateUserById(session.user.id, {
          app_metadata: {
            ...session.user.appMetadata,
            mfa_required: true,
            mfa_enrolled_at: new Date().toISOString(),
          },
        })
        .catch(() => {});

      await Promise.all([
        recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_ENROLLED',
          status: 'SUCCESS',
          ipAddress: ip,
          userAgent,
          metadata: { factorCount: session.user.verifiedFactors.length, mfaRequiredLatched: true },
          supabaseClient: adminDb,
        }),
        sendSecurityNotificationEmail({
          toEmail: session.user.email,
          subject: 'Authenticator app two-factor authentication enabled',
          heading: 'Two-factor authentication is now active',
          bodyParagraph:
            'An authenticator app was added to your Relyvora seller account. Future sign-ins and sensitive security changes will require a 6-digit code from your authenticator app.',
        }),
      ]);

      return NextResponse.json({ success: true, mfaRequiredLatched: true });
    }

    if (action === 'remove_factor' || action === 'replace_factor') {
      const factorId = String(body?.factorId || '').trim();
      const stepUpToken =
        request.headers.get('x-relyvora-step-up') ||
        (typeof body?.stepUpToken === 'string' ? body.stepUpToken : null);
      const expectedStepUpAction = action === 'replace_factor' ? 'mfa_replace' : 'mfa_remove';

      if (!factorId) {
        return NextResponse.json(
          { success: false, error: 'factorId is required.' },
          { status: 400 }
        );
      }

      const stepUp = await consumeStepUpGrant({
        token: stepUpToken,
        userId: session.user.id,
        sessionId: session.user.sessionId,
        expectedAction: expectedStepUpAction,
        expectedTargetParams: { factorId },
        requireAal2: true,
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
          metadata: { action: expectedStepUpAction, reason: stepUp.code },
          supabaseClient: adminDb,
        });
        return NextResponse.json(
          { success: false, code: stepUp.code || 'STEP_UP_REQUIRED', error: stepUp.error },
          { status: stepUp.statusCode || 403 }
        );
      }

      const bearerToken = extractRequestBearerToken(request);
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
      const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
      const userClient = bearerToken
        ? createClient(supabaseUrl, supabaseAnonKey, {
            global: { headers: { Authorization: `Bearer ${bearerToken}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : createRequestSsrClient(request);

      const unenrollRes = await userClient.auth.mfa.unenroll({ factorId });
      if (unenrollRes.error) {
        return NextResponse.json(
          { success: false, error: 'Could not remove authenticator factor. Please try again.' },
          { status: 400 }
        );
      }

      // Preserve `mfa_required = true` latch in live mode or when replacing an authenticator
      // so financial operations remain gated until a replacement authenticator is enrolled.
      const keepMfaRequired =
        action === 'replace_factor' || isLiveMode() || isLiveLaunchReady();
      if (!keepMfaRequired && session.user.verifiedFactors.length <= 1) {
        await adminDb.auth.admin
          .updateUserById(session.user.id, {
            app_metadata: {
              ...session.user.appMetadata,
              mfa_required: false,
            },
          })
          .catch(() => {});
      }

      await Promise.all([
        recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_REMOVED',
          status: 'SUCCESS',
          ipAddress: ip,
          userAgent,
          metadata: {
            factorIdPrefix: factorId.slice(0, 8),
            mode: action,
            mfaRequiredRetained: keepMfaRequired,
          },
          supabaseClient: adminDb,
        }),
        sendSecurityNotificationEmail({
          toEmail: session.user.email,
          subject: 'Authenticator app removed from your Relyvora account',
          heading: 'Two-factor authentication factor removed',
          bodyParagraph:
            'An authenticator app factor was removed from your Relyvora seller account. Live financial actions require an active authenticator app.',
        }),
      ]);

      return NextResponse.json({ success: true, mfaRequiredRetained: keepMfaRequired });
    }

    if (action === 'request_recovery') {
      const rl = await checkSharedRateLimit(
        `u:${session.user.id}:mfa_recovery`,
        3,
        60 * 60 * 1000,
        adminDb
      );
      if (!rl.allowed) {
        return NextResponse.json(
          { success: false, code: 'RATE_LIMITED', error: 'A recovery request was already logged recently. Check your email or contact support@relyvora.com.' },
          { status: 429 }
        );
      }

      const reason = String(body?.reason || 'Lost access to authenticator device').trim().slice(0, 240);

      await Promise.all([
        recordSecurityAuditEvent({
          userId: session.user.id,
          vendorId: session.vendor?.id || null,
          actorRole: 'SELLER',
          eventType: 'MFA_RECOVERY_REQUESTED',
          status: 'SUCCESS',
          ipAddress: ip,
          userAgent,
          metadata: { reason },
          supabaseClient: adminDb,
        }),
        sendSystemAlert({
          type: 'SECURITY_LOCKOUT',
          severity: 'WARNING',
          title: 'Seller Support-Assisted MFA Recovery Requested',
          vendorHandle: session.vendor?.storeName || undefined,
          details: {
            userId: session.user.id,
            vendorId: session.vendor?.id || null,
            reason,
            policy: 'Manual identity & bank-ownership verification required before any MFA reset. Email-only reset is strictly prohibited.',
          },
        }),
        sendSecurityNotificationEmail({
          toEmail: session.user.email,
          subject: 'Relyvora authenticator recovery request received',
          heading: 'Support-assisted authenticator recovery requested',
          bodyParagraph:
            'We recorded your request for support-assisted authenticator app recovery. For your security, Relyvora never disables two-factor authentication through email alone. Our security team will contact you to complete identity verification before resetting your authenticator.',
          actionNote:
            'If you did not submit this request, change your password immediately and email support@relyvora.com.',
        }),
      ]);

      return NextResponse.json({
        success: true,
        message:
          'Recovery request logged. Our security team will verify your identity before any authenticator reset. Email-only MFA resets are never permitted.',
      });
    }

    return NextResponse.json(
      { success: false, error: 'Unsupported MFA action.' },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Unable to process MFA security request right now.' },
      { status: 500 }
    );
  }
}
