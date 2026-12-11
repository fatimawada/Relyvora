import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { calculatePricing } from '@/lib/pricing';
import { getServerPaymentsMode } from '@/lib/paymentsMode';
import { evaluateLivePaymentGateServer, isLiveLaunchReady } from '@/lib/launchGates';
import { AUTHORITATIVE_POLICY_VERSIONS } from '@/lib/policyVersions';
import {
  getVendorAllowlistModeServer,
  validateOrderCreationServer,
} from '@/lib/safetyLimits';
import { getDeliveryAndLifecycleConfig } from '@/lib/orderLifecycle';
import { resolveVendorSessionForWrite } from '@/lib/orderAuth';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { sendSystemAlert } from '@/lib/alerts';
import {
  applyWhatsappVerificationRedaction,
  maskWhatsappNumber,
  normalizeWhatsappPhone,
  sendPaymentLinkWhatsappTemplate,
  WhatsappDeliveryStatus,
} from '@/lib/whatsapp';
import {
  evaluateOrderCreationRisk,
  extractRequestDeviceFingerprints,
  hashPhoneSignal,
  persistRiskEvaluation,
} from '@/lib/riskEngine';
import { validateEvidenceFileInput } from '@/lib/evidenceStorage';
import {
  MAX_PRODUCT_PHOTO_BYTES,
  MAX_PRODUCT_PHOTOS,
  sanitizeOrderAgreementInput,
  type StoredProductPhotoMeta,
} from '@/lib/orderAgreement';

export async function POST(request: NextRequest) {
  try {
    const supabase = getServiceSupabase();

    // 1. Strict Vendor Session Authentication (never trust client-supplied vendorHandle/vendorId alone)
    const vendorSession = await resolveVendorSessionForWrite(request, supabase);
    if (!vendorSession.authorized || !vendorSession.vendor) {
      return NextResponse.json(
        {
          success: false,
          code: vendorSession.code || 'UNAUTHORIZED',
          error: vendorSession.error || 'Vendor authentication required.',
        },
        { status: vendorSession.statusCode || 401 }
      );
    }

    const clientIp = getClientIp(request);
    const [ipRl, vendorRl] = await Promise.all([
      checkSharedRateLimit(`create_link_ip:${clientIp}`, 30, 15 * 60 * 1000, supabase),
      checkSharedRateLimit(`create_link_v:${vendorSession.vendor.id}`, 30, 15 * 60 * 1000, supabase),
    ]);
    if (!ipRl.allowed || !vendorRl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many order link creation attempts. Try again shortly.' },
        { status: 429 }
      );
    }

    // 1b. Option B Live Gate: requires PAYMENTS_MODE=live, LAUNCH_STATUS=live, verified KYC & approved release template
    const liveGate = await evaluateLivePaymentGateServer({
      vendor: vendorSession.vendor,
      supabaseClient: supabase,
    });
    if (!liveGate.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: liveGate.code || 'PAYMENTS_NOT_LIVE',
          error: liveGate.error || 'Payments open soon.',
        },
        { status: 403 }
      );
    }

    // 1c. Live Financial MFA Gate: live payment-link creation requires enrolled & verified TOTP MFA (AAL2)
    if (
      isLiveLaunchReady() &&
      (!vendorSession.user?.mfaEnrolled || vendorSession.user?.aal !== 'aal2')
    ) {
      return NextResponse.json(
        {
          success: false,
          code: 'MFA_ENROLLMENT_REQUIRED',
          error:
            'Enroll and verify an authenticator app in Account Security before creating live payment links.',
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const {
      itemName,
      itemPrice,
      deliveryFee = 0,
      deliveryIncludedInPrice = false,
      deliveryType = 'same_city',
      buyerPhone,
      buyerWhatsappConsent,
      buyerNotes,
      deviceFingerprint,
      productDescription,
      productCondition,
      productSpecifications,
      productPhotos,
    } = body || {};

    if (deliveryType !== 'same_city' && deliveryType !== 'interstate') {
      return NextResponse.json(
        { success: false, error: "deliveryType must be 'same_city' or 'interstate'." },
        { status: 400 }
      );
    }

    if (!itemName || typeof itemName !== 'string' || !itemName.trim()) {
      return NextResponse.json({ success: false, error: 'Item name is required.' }, { status: 400 });
    }

    const priceNum = Number(itemPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      return NextResponse.json({ success: false, error: 'Valid positive item price is required.' }, { status: 400 });
    }

    const rawDeliveryNum =
      deliveryFee === undefined || deliveryFee === null || deliveryFee === ''
        ? 0
        : Number(deliveryFee);
    if (!Number.isFinite(rawDeliveryNum) || rawDeliveryNum < 0) {
      return NextResponse.json({ success: false, error: 'Delivery fee must be zero or positive.' }, { status: 400 });
    }

    // Prevent duplicate charging when seller explicitly marked delivery as already included in agreed item price
    const isDeliveryIncluded = deliveryIncludedInPrice === true;
    const deliveryNum = isDeliveryIncluded ? 0 : rawDeliveryNum;

    // Server computes exact fee & total (never trust client protectionFee/totalAmount/status)
    const pricing = calculatePricing(priceNum, deliveryNum);
    const pricingSnapshot = {
      item_price: priceNum,
      delivery_fee: deliveryNum,
      delivery_included_in_price: isDeliveryIncluded,
      order_amount: priceNum + deliveryNum,
      protection_fee: pricing.protectionFee,
      total_amount: pricing.totalAmount,
      fee_rate: 0.03,
      minimum_fee: 500,
      fee_payer: 'buyer',
      currency: 'NGN',
      policy_version: AUTHORITATIVE_POLICY_VERSIONS.terms,
    };
    const normalizedBuyerPhone = normalizeWhatsappPhone(buyerPhone);
    const hasWhatsappConsent = buyerWhatsappConsent === true;
    const serverMode = getServerPaymentsMode();
    const authedVendor = vendorSession.vendor;
    const activeHandle = authedVendor.store_name.startsWith('@')
      ? authedVendor.store_name
      : `@${authedVendor.store_name}`;

    // Phase G1.5 + Open Signup Tier/KYC/Payout Account + Suspension Gates using authenticated vendor UUID
    const safetyCheck = await validateOrderCreationServer({
      vendorHandle: authedVendor.id,
      totalAmount: pricing.totalAmount,
    });

    if (!safetyCheck.allowed || !safetyCheck.vendor) {
      const statusCode = safetyCheck.code === 'CHECKOUT_DISABLED' ? 503 : 403;
      return NextResponse.json(
        { success: false, error: safetyCheck.error, code: safetyCheck.code },
        { status: statusCode }
      );
    }

    const creatorFps = await extractRequestDeviceFingerprints(request, deviceFingerprint);

    // Server-side Risk Engine evaluation at order creation
    const riskEval = await evaluateOrderCreationRisk({
      vendor: safetyCheck.vendor,
      totalAmount: pricing.totalAmount,
      buyerPhone: normalizedBuyerPhone || buyerPhone || null,
      creatorIpHash: creatorFps.ipHash,
      creatorUaHash: creatorFps.uaHash,
      creatorDeviceHash: creatorFps.deviceHash,
      supabaseClient: supabase,
    });

    if (riskEval.orderBlocked) {
      await persistRiskEvaluation({
        vendorId: safetyCheck.vendor.id,
        vendorHandle: activeHandle,
        evaluation: riskEval,
        metadata: { stage: 'create_link', totalAmount: pricing.totalAmount },
        supabaseClient: supabase,
      });

      return NextResponse.json(
        {
          success: false,
          code: 'ORDER_BLOCKED_RISK',
          error:
            riskEval.reason ||
            'Order creation blocked by automated risk controls.',
          riskScore: riskEval.score,
          signals: riskEval.signals,
        },
        { status: 403 }
      );
    }

    const txId = crypto.randomUUID();
    const now = new Date().toISOString();

    // Validate & upload optional product photographs (strictly isolated under product-photos/{txId}/)
    const cleanAgreement = sanitizeOrderAgreementInput({
      description: productDescription,
      condition: productCondition,
      specifications: productSpecifications,
    });

    const uploadedProductPhotos: StoredProductPhotoMeta[] = [];
    const allowedPhotoMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const rawPhotoList = Array.isArray(productPhotos) ? productPhotos : [];
    if (rawPhotoList.length > MAX_PRODUCT_PHOTOS) {
      return NextResponse.json(
        { success: false, error: `You can upload at most ${MAX_PRODUCT_PHOTOS} product photographs per order.` },
        { status: 400 }
      );
    }

    const cleanupUploadedPhotos = async () => {
      if (uploadedProductPhotos.length > 0) {
        await supabase.storage
          .from('relyvora-evidence')
          .remove(uploadedProductPhotos.map((p) => p.storagePath))
          .catch(() => {});
      }
    };

    for (let idx = 0; idx < rawPhotoList.length; idx++) {
      const p = rawPhotoList[idx];
      const mimeType = typeof p?.mimeType === 'string' ? p.mimeType.trim().toLowerCase() : '';
      const fileName = typeof p?.fileName === 'string' ? p.fileName.trim().slice(0, 120) : `product-${idx + 1}.jpg`;
      const b64 = typeof p?.base64Data === 'string' ? p.base64Data.replace(/^data:[^;]+;base64,/, '') : '';
      if (!allowedPhotoMimes.has(mimeType) || !b64) {
        await cleanupUploadedPhotos();
        return NextResponse.json(
          { success: false, error: 'Product photographs must be valid JPEG, PNG, or WebP images.' },
          { status: 400 }
        );
      }
      const buf = Buffer.from(b64, 'base64');
      if (buf.byteLength <= 0 || buf.byteLength > MAX_PRODUCT_PHOTO_BYTES) {
        await cleanupUploadedPhotos();
        return NextResponse.json(
          { success: false, error: 'Each product photograph must be 5MB or smaller.' },
          { status: 400 }
        );
      }
      const validation = await validateEvidenceFileInput({
        mimeType,
        fileSizeBytes: buf.byteLength,
        fileBuffer: buf,
        originalFilename: fileName,
        supabaseClient: supabase,
      });
      if (!validation.valid) {
        await cleanupUploadedPhotos();
        return NextResponse.json({ success: false, error: validation.error || 'Invalid product image.' }, { status: 400 });
      }
      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `product-photos/${txId}/${idx}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('relyvora-evidence')
        .upload(storagePath, buf, { contentType: mimeType, upsert: false });
      if (upErr) {
        await cleanupUploadedPhotos();
        return NextResponse.json(
          { success: false, error: 'Could not upload product photograph. Please try again.' },
          { status: 500 }
        );
      }
      uploadedProductPhotos.push({
        index: idx,
        filename: fileName,
        mimeType,
        sizeBytes: buf.byteLength,
        storagePath,
      });
    }

    const hasAgreementDetails =
      Boolean(cleanAgreement.description) ||
      Boolean(cleanAgreement.condition) ||
      cleanAgreement.specifications.length > 0 ||
      uploadedProductPhotos.length > 0;

    const finalPricingSnapshot = hasAgreementDetails
      ? {
          ...pricingSnapshot,
          order_agreement: {
            description: cleanAgreement.description,
            condition: cleanAgreement.condition,
            specifications: cleanAgreement.specifications,
            photos: uploadedProductPhotos,
            capturedAt: now,
          },
        }
      : pricingSnapshot;

    const lcConfig = await getDeliveryAndLifecycleConfig(supabase);
    const deliveryWindowDays =
      deliveryType === 'interstate'
        ? lcConfig.delivery.interstate_days
        : lcConfig.delivery.same_city_days;
    const paymentExpiryIso = new Date(
      Date.now() + lcConfig.lifecycle.payment_expiry_hours * 3600 * 1000
    ).toISOString();

    // Release codes are generated strictly AFTER payment confirmation (never at unpaid link creation)
    const hmacHash: string | null = null;
    const codeExpiresAt: string | null = null;

    // Collection Virtual NUBAN is activated only after buyer verification + explicit Terms acceptance (Phase F).
    const virtualNubanId: string | null = null;
    const virtualAccountNumber: string | null = null;
    const virtualBankName: string | null = null;
    const virtualAccountName: string | null = null;

    const { data, error } = await supabase
      .from('transactions')
      .insert([
        {
          id: txId,
          vendor_id: safetyCheck.vendor.id,
          item_name: itemName.trim(),
          item_price: priceNum,
          delivery_fee: deliveryNum,
          protection_fee: pricing.protectionFee,
          total_amount: pricing.totalAmount,
          pricing_snapshot: finalPricingSnapshot,
          vendor_terms_version: safetyCheck.vendor.terms_version || AUTHORITATIVE_POLICY_VERSIONS.terms,
          amount_paid: 0,
          excess_amount: 0,
          vendor_handle: activeHandle,
          buyer_phone: normalizedBuyerPhone || (buyerPhone || '').trim() || null,
          buyer_notes: (buyerNotes || '').trim() || null,
          buyer_whatsapp_consent: hasWhatsappConsent,
          buyer_phone_verified: false,
          buyer_phone_verified_at: null,
          whatsapp_delivery_status: 'not_sent',
          whatsapp_blocked: false,
          delivery_type: deliveryType,
          delivery_window_days: deliveryWindowDays,
          expires_at: paymentExpiryIso,
          status: 'AWAITING_PAYMENT',
          payments_mode: serverMode,
          virtual_nuban_id: virtualNubanId,
          virtual_account_number: virtualAccountNumber,
          virtual_bank_name: virtualBankName,
          virtual_account_name: virtualAccountName,
          release_code_hash: hmacHash,
          code_expires_at: codeExpiresAt,
          failed_code_attempts: 0,
          code_locked: false,
          created_at: now,
          updated_at: now,
        },
      ])
      .select(`
        id,
        created_at,
        updated_at,
        vendor_id,
        item_name,
        item_price,
        delivery_fee,
        protection_fee,
        total_amount,
        vendor_handle,
        status,
        payments_mode,
        virtual_nuban_id,
        virtual_account_number,
        virtual_bank_name,
        code_expires_at,
        delivery_type,
        delivery_window_days,
        expires_at
      `)
      .single();

    if (error || !data) {
      await cleanupUploadedPhotos();
      await sendSystemAlert({
        type: 'SYSTEM_FAILURE',
        severity: 'CRITICAL',
        title: 'Transaction Insert Failed in create-link (Fail Closed)',
        details: { error: error?.message || 'Empty insert result' },
      }).catch(() => {});
      return NextResponse.json(
        { success: false, error: error?.message || 'Transaction creation failed.' },
        { status: 500 }
      );
    }

    await persistRiskEvaluation({
      transactionId: txId,
      vendorId: safetyCheck.vendor.id,
      vendorHandle: activeHandle,
      evaluation: riskEval,
      extraTxPatch: {
        buyer_phone_hash: hashPhoneSignal(normalizedBuyerPhone || buyerPhone),
        creator_ip_hash: creatorFps.ipHash,
        creator_ip_expires_at: creatorFps.ipExpiresAt,
        creator_ua_hash: creatorFps.uaHash,
        creator_device_hash: creatorFps.deviceHash,
      },
      metadata: { stage: 'create_link', totalAmount: pricing.totalAmount, deliveryType },
      supabaseClient: supabase,
    });

    let whatsappStatus: WhatsappDeliveryStatus = 'not_sent';
    let whatsappMessageId: string | undefined;
    let whatsappError: string | undefined;

    const allowlistMode = await getVendorAllowlistModeServer();
    const isVerifiedAndEligible =
      safetyCheck.vendor.kyc_status === 'verified' &&
      safetyCheck.vendor.is_suspended !== true &&
      (!allowlistMode || safetyCheck.vendor.is_allowlisted === true);

    if (normalizedBuyerPhone && hasWhatsappConsent && isVerifiedAndEligible) {
      const waResult = await sendPaymentLinkWhatsappTemplate(
        {
          transactionId: txId,
          vendorId: safetyCheck.vendor.id,
          vendorDisplayName: safetyCheck.vendor.store_name || activeHandle,
          itemName: itemName.trim(),
          totalAmount: pricing.totalAmount,
          buyerPhone: normalizedBuyerPhone,
        },
        supabase
      );
      whatsappStatus = waResult.status;
      whatsappMessageId = waResult.messageId;
      whatsappError = waResult.error;
    }

    const { release_code_hash: _ignoredHash, ...safeData } = data as Record<string, any>;
    const sanitizedTx = applyWhatsappVerificationRedaction({
      ...safeData,
      buyer_whatsapp_consent: hasWhatsappConsent,
      buyer_phone_verified: false,
      buyer_phone_verified_at: null,
      whatsapp_delivery_status: whatsappStatus,
      whatsapp_message_id: whatsappMessageId || null,
      whatsapp_blocked: false,
      has_buyer_phone: Boolean(normalizedBuyerPhone),
      buyer_phone_masked: normalizedBuyerPhone ? maskWhatsappNumber(normalizedBuyerPhone) : null,
      risk_score: riskEval.score,
      review_hold: riskEval.reviewHold,
      review_hold_reason: riskEval.reason,
      order_blocked: false,
      risk_signals: riskEval.signals,
    });

    return NextResponse.json({
      success: true,
      transaction: sanitizedTx,
      whatsapp_delivery_status: whatsappStatus,
      ...(whatsappError ? { whatsapp_error: whatsappError } : {}),
    }, { status: 201 });
  } catch (err: any) {
    console.error('Unhandled error in create-link:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
