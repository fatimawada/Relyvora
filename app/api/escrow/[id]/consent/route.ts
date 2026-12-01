import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { hashSignalWithSalt } from '@/lib/riskEngine';
import { updateTransactionStrict } from '@/lib/orderLifecycle';
import { evaluateLivePaymentGateServer } from '@/lib/launchGates';
import { isLiveMode } from '@/lib/paymentsMode';
import { createAnchorCollectionAccount, getAnchorFboAccountId } from '@/lib/anchor';
import { appendLegalConsentLog, AUTHORITATIVE_POLICY_VERSIONS } from '@/lib/policyVersions';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action : 'accept_terms';

    if (!id) {
      return NextResponse.json({ success: false, error: 'Order ID is required.' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const clientIp = getClientIp(request);

    const rl = await checkSharedRateLimit(`consent:${id}:${clientIp}`, 15, 15 * 60 * 1000, supabase);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Too many consent attempts.' }, { status: 429 });
    }

    const consentIpHash = hashSignalWithSalt(clientIp || 'unknown');
    const nowIso = new Date().toISOString();

    const { data: tx, error: txErr } = await supabase
      .from('transactions')
      .select(
        'id, vendor_id, vendor_handle, item_price, delivery_fee, protection_fee, total_amount, pricing_snapshot, whatsapp_blocked, buyer_phone_verified, virtual_nuban_id, virtual_account_number, virtual_bank_name, virtual_account_name, buyer_terms_accepted_at, buyer_terms_version, buyer_privacy_acknowledged_at, buyer_privacy_version'
      )
      .eq('id', id)
      .maybeSingle();

    if (txErr) {
      return NextResponse.json({ success: false, error: `Transaction lookup failed: ${txErr.message}` }, { status: 500 });
    }

    if (!tx) {
      return NextResponse.json({ success: false, error: 'Transaction not found.' }, { status: 404 });
    }

    const liveGate = await evaluateLivePaymentGateServer({
      vendorId: tx.vendor_id,
      supabaseClient: supabase,
    });
    if (!liveGate.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: liveGate.code || 'LAUNCH_NOT_LIVE',
          error: liveGate.error || 'Checkout gated.',
        },
        { status: 403 }
      );
    }

    // Separate sandbox phone verification so test mode NEVER auto-accepts Terms of Service on buyer's behalf
    if (action === 'sandbox_confirm_phone' || (body?.sandboxConfirmOrder === true && body?.acceptedTerms !== true)) {
      if (isLiveMode() || process.env.VERCEL_ENV === 'production') {
        return NextResponse.json(
          { success: false, error: 'Browser order confirmation override is disabled in live/production.' },
          { status: 403 }
        );
      }
      if (tx.whatsapp_blocked) {
        return NextResponse.json(
          { success: false, error: 'Order is blocked because recipient opted out on WhatsApp.' },
          { status: 403 }
        );
      }
      const updPhone = await updateTransactionStrict(
        id,
        {
          buyer_phone_verified: true,
          buyer_phone_verified_at: nowIso,
          updated_at: nowIso,
        },
        supabase
      );
      if (!updPhone.success) {
        return NextResponse.json({ success: false, error: updPhone.error || 'Failed to verify test phone.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        transactionId: id,
        buyerPhoneVerified: true,
        termsAccepted: Boolean(tx.buyer_terms_accepted_at),
      });
    }

    // Strict explicit acceptance — NEVER interpret undefined as true, NEVER trust client termsVersion
    const acceptedTerms = body?.acceptedTerms === true;
    const buyerAgeConfirmed = body?.buyerAgeConfirmed === true;
    const privacyAcknowledged = body?.privacyAcknowledged !== false; // Notice acknowledgement paired with contractual basis

    if (!acceptedTerms) {
      return NextResponse.json(
        {
          success: false,
          code: 'EXPLICIT_TERMS_REQUIRED',
          error: 'You must explicitly agree to the Terms of Service, Dispute Policy, and Prohibited Items Policy.',
        },
        { status: 400 }
      );
    }

    if (!buyerAgeConfirmed) {
      return NextResponse.json(
        {
          success: false,
          code: 'AGE_ELIGIBILITY_REQUIRED',
          error: 'You must confirm that you are at least 18 years old to proceed.',
        },
        { status: 400 }
      );
    }

    if (!tx.buyer_phone_verified && !(body?.sandboxConfirmOrder === true && !isLiveMode() && process.env.VERCEL_ENV !== 'production')) {
      return NextResponse.json(
        {
          success: false,
          code: 'BUYER_PHONE_VERIFICATION_REQUIRED',
          error: 'Verify this order via WhatsApp before accepting terms and activating payment details.',
        },
        { status: 403 }
      );
    }

    const authoritativeTermsVersion = AUTHORITATIVE_POLICY_VERSIONS.terms;
    const authoritativePrivacyVersion = AUTHORITATIVE_POLICY_VERSIONS.privacy;

    const pricingSnapshot = tx.pricing_snapshot || {
      item_price: Number(tx.item_price) || 0,
      delivery_fee: Number(tx.delivery_fee) || 0,
      order_amount: (Number(tx.item_price) || 0) + (Number(tx.delivery_fee) || 0),
      protection_fee: Number(tx.protection_fee) || 0,
      total_amount: Number(tx.total_amount) || 0,
      fee_rate: 0.03,
      minimum_fee: 500,
      fee_payer: 'buyer',
      currency: 'NGN',
      policy_version: authoritativeTermsVersion,
    };

    const effectiveTermsVersion = tx.buyer_terms_version || authoritativeTermsVersion;
    const effectivePrivacyVersion = tx.buyer_privacy_version || authoritativePrivacyVersion;

    const patch: Record<string, unknown> = {
      buyer_terms_accepted_at: tx.buyer_terms_accepted_at || nowIso,
      buyer_terms_version: effectiveTermsVersion,
      buyer_age_confirmed: true,
      buyer_privacy_acknowledged_at: tx.buyer_privacy_acknowledged_at || (privacyAcknowledged ? nowIso : null),
      buyer_privacy_version: effectivePrivacyVersion,
      buyer_consent_ip_hash: consentIpHash,
      pricing_snapshot: pricingSnapshot,
      updated_at: nowIso,
    };

    if (body?.sandboxConfirmOrder === true && !isLiveMode() && process.env.VERCEL_ENV !== 'production' && !tx.buyer_phone_verified) {
      if (tx.whatsapp_blocked) {
        return NextResponse.json(
          { success: false, error: 'Order is blocked because recipient opted out on WhatsApp.' },
          { status: 403 }
        );
      }
      patch.buyer_phone_verified = true;
      patch.buyer_phone_verified_at = nowIso;
    }

    // Activate / provision collection Virtual NUBAN ONLY after buyer verification + explicit Terms consent
    let virtualAccountNumber = tx.virtual_account_number || null;
    let virtualBankName = tx.virtual_bank_name || null;
    let virtualAccountName = tx.virtual_account_name || null;

    if (!virtualAccountNumber && (isLiveMode() || Boolean((process.env.ANCHOR_SECRET_KEY || '').trim()))) {
      try {
        const collection = await createAnchorCollectionAccount({
          settlementAccountId: getAnchorFboAccountId(),
          metadata: {
            transactionId: id,
            vendorHandle: tx.vendor_handle,
            totalAmount: tx.total_amount,
            termsVersion: authoritativeTermsVersion,
          },
        });
        patch.virtual_nuban_id = collection.virtualNubanId;
        patch.virtual_account_number = collection.accountNumber;
        patch.virtual_bank_name = collection.bankName;
        patch.virtual_account_name = collection.accountName;
        virtualAccountNumber = collection.accountNumber;
        virtualBankName = collection.bankName;
        virtualAccountName = collection.accountName;
      } catch (anchorErr: any) {
        if (isLiveMode()) {
          return NextResponse.json(
            { success: false, error: 'Failed to provision banking collection account: ' + anchorErr.message },
            { status: 502 }
          );
        }
      }
    }

    const upd = await updateTransactionStrict(id, patch, supabase);
    if (!upd.success) {
      return NextResponse.json(
        { success: false, error: upd.error || 'Failed to record terms acceptance.' },
        { status: 500 }
      );
    }

    await appendLegalConsentLog(
      [
        {
          actorRole: 'BUYER',
          transactionId: id,
          vendorId: tx.vendor_id,
          policyType: 'bundle',
          policyVersion: authoritativeTermsVersion,
          consentType: 'TERMS_ACCEPTANCE',
          accepted: true,
          pricingSnapshot,
          ipHash: consentIpHash,
        },
        {
          actorRole: 'BUYER',
          transactionId: id,
          vendorId: tx.vendor_id,
          policyType: 'terms',
          policyVersion: authoritativeTermsVersion,
          consentType: 'AGE_ELIGIBILITY',
          accepted: true,
          ipHash: consentIpHash,
        },
        ...(privacyAcknowledged
          ? [
              {
                actorRole: 'BUYER' as const,
                transactionId: id,
                vendorId: tx.vendor_id,
                policyType: 'privacy' as const,
                policyVersion: authoritativePrivacyVersion,
                consentType: 'PRIVACY_ACKNOWLEDGEMENT' as const,
                accepted: true,
                ipHash: consentIpHash,
              },
            ]
          : []),
      ],
      supabase
    );

    return NextResponse.json({
      success: true,
      transactionId: id,
      termsVersion: authoritativeTermsVersion,
      privacyVersion: authoritativePrivacyVersion,
      acceptedAt: patch.buyer_terms_accepted_at,
      virtual_account_number: virtualAccountNumber,
      virtual_bank_name: virtualBankName,
      virtual_account_name: virtualAccountName,
      pricing_snapshot: pricingSnapshot,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to record consent.' },
      { status: 500 }
    );
  }
}
