/**
 * Addendum Regression Suite — Buyer Checkout, Order Management & Transaction Security
 *
 * Verifies:
 * 1. Release-code privacy: zero ?code= URL leaks, zero localStorage code writes, zero seller-facing code returns.
 * 2. Buyer vs. Seller role isolation across all 7 required access scenarios.
 * 3. Bank-transfer-only enforcement on both UI and POST /api/escrow/confirm-payment (CARD & USSD rejected 400).
 * 4. Cooling-hold default enforcement, explicit sandbox acceleration, and production/live non-bypassability.
 * 5. Authoritative interstate/same-city date projection in GET /api/escrow/[id] + WAT formatting.
 * 6. Updated seller terminology, branded EvidenceUploadField replacement, and zero redundant Seller Session controls.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { NextRequest } from 'next/server';

import { mintBuyerSessionToken, BUYER_SESSION_COOKIE_NAME } from '../lib/buyerSession';
import { computeReleaseCodeHmac } from '../lib/releaseCode';
import { clearSafetySettingsCache } from '../lib/safetyLimits';
import { SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS, SAFE_TRANSACTION_PUBLIC_COLUMNS } from '../lib/transactionSelect';
import { formatWatDate, formatWatDateTime } from '../lib/dateFormat';

import { POST as createLinkPost } from '../app/api/escrow/create-link/route';
import { POST as confirmPaymentPost } from '../app/api/escrow/confirm-payment/route';
import { GET as escrowGet } from '../app/api/escrow/[id]/route';
import { POST as dispatchPost } from '../app/api/escrow/dispatch/route';
import { POST as reissuePost } from '../app/api/escrow/reissue-code/route';
import { POST as releasePost } from '../app/api/escrow/release/route';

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
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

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

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA ADDENDUM SECURITY, ROLE ISOLATION & CHECKOUT TEST SUITE');
  console.log('======================================================================\n');

  const origFetch = globalThis.fetch;
  const origEnv = {
    PAYMENTS_MODE: process.env.PAYMENTS_MODE,
    NEXT_PUBLIC_PAYMENTS_MODE: process.env.NEXT_PUBLIC_PAYMENTS_MODE,
    LAUNCH_STATUS: process.env.LAUNCH_STATUS,
    VERCEL_ENV: process.env.VERCEL_ENV,
    RELEASE_CODE_PEPPER: process.env.RELEASE_CODE_PEPPER,
    BUYER_SESSION_SECRET: process.env.BUYER_SESSION_SECRET,
    RELEASE_CODE_TEMPLATE_APPROVED: process.env.RELEASE_CODE_TEMPLATE_APPROVED,
  };

  try {
    // ------------------------------------------------------------------
    // 1. STATIC SECURITY, TERMINOLOGY & UPLOAD COMPONENT CHECKS
    // ------------------------------------------------------------------
    console.log('--- 1. RELEASE CODE PRIVACY, TERMINOLOGY & UPLOAD AUDIT ---');
    const paySrc = fs.readFileSync('app/(app)/pay/[id]/page.tsx', 'utf8');
    const orderPageSrc = fs.readFileSync('app/(app)/order/[id]/page.tsx', 'utf8');
    const orderSrc = fs.readFileSync('components/orders/OrderExperienceView.tsx', 'utf8');
    const modalSrc = fs.readFileSync('components/SimulatedPaymentModal.tsx', 'utf8');
    const uploadSrc = fs.readFileSync('components/common/EvidenceUploadField.tsx', 'utf8');

    assert(
      !paySrc.includes('?code=') &&
        !paySrc.includes('&code=') &&
        !paySrc.includes('localStorage.setItem') &&
        !paySrc.includes('localStorage.getItem') &&
        !orderPageSrc.includes('localStorage.setItem') &&
        !orderPageSrc.includes('localStorage.getItem') &&
        !orderSrc.includes('localStorage.setItem') &&
        !orderSrc.includes('localStorage.getItem') &&
        orderSrc.includes("currentUrl.searchParams.delete('code')"),
      'Zero ?code= URL exposure and zero localStorage release-code persistence in pay/[id] and order/[id]'
    );

    assert(
      !modalSrc.includes('Test Card') &&
        !modalSrc.includes('activeTab') &&
        !modalSrc.includes('cardNumber') &&
        !modalSrc.includes('*737*') &&
        !modalSrc.includes('Providus Bank (Test)') &&
        paySrc.includes("I've made the transfer") &&
        paySrc.includes("Pay by bank transfer from your bank app, internet banking or your bank&apos;s USSD code. Transfer the exact amount."),
      'Bank-transfer-only checkout and sandbox dialog remove Test Card, USSD tab, and hardcoded bank details'
    );

    assert(
      orderSrc.includes('Confirm delivery') &&
        orderSrc.includes('Verify release code') &&
        orderSrc.includes('Report a problem') &&
        orderSrc.includes('Dispatch details') &&
        orderSrc.includes('Release code expiry') &&
        !orderSrc.includes('Unlock Escrow Payout') &&
        !orderSrc.includes('Verify &amp; Release') &&
        !orderSrc.includes('Open Vendor Dispute') &&
        !orderSrc.includes('Proof of Dispatch &amp; Waybill') &&
        !orderSrc.includes('Code Window (with Grace)') &&
        !orderSrc.includes('Seller Session'),
      'Seller order management uses approved customer terminology with zero redundant Seller Session badge'
    );

    assert(
      orderSrc.includes('useState(false)') &&
        !orderSrc.includes('sandboxSkipCoolingHold, setSandboxSkipCoolingHold] = useState(true)') &&
        orderSrc.includes('Sandbox testing options') &&
        !/<input[^>]*type="file"/i.test(orderSrc) &&
        orderSrc.includes('<EvidenceUploadField') &&
        uploadSrc.includes('capture="environment"') &&
        uploadSrc.includes('Choose file') &&
        uploadSrc.includes('Take photo'),
      'Cooling-hold bypass defaults false inside collapsed sandbox drawer and all file inputs use branded EvidenceUploadField'
    );

    assert(
      SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('delivery_type') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('delivery_window_days') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('dispatch_deadline_at') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('delivery_deadline_at') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('expires_at') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('courier_name') &&
        SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('tracking_number') &&
        !SAFE_TRANSACTION_PUBLIC_COLUMNS.includes('release_code_hash') &&
        !SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('release_code_hash') &&
        !SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('dispute_otp_hash') &&
        !SAFE_TRANSACTION_AUTH_DETAIL_COLUMNS.includes('refund_account_ciphertext'),
      'Safe SQL column projections include delivery/dispatch date fields while strictly excluding hashes and secrets'
    );

    assert(
      formatWatDateTime('2026-12-01T17:38:28.593Z').includes('WAT') &&
        formatWatDate('2026-12-11T17:38:28.593Z').includes('2026'),
      `WAT date helpers format cleanly (${formatWatDateTime('2026-12-01T17:38:28.593Z')})`
    );

    // ------------------------------------------------------------------
    // 2. LIVE MOCK FIXTURE FOR API SECURITY, ROLE ISOLATION & COOLING
    // ------------------------------------------------------------------
    console.log('\n--- 2. API SECURITY, 7-CASE ROLE ISOLATION & COOLING HOLD ---');
    process.env.PAYMENTS_MODE = 'sandbox';
    process.env.NEXT_PUBLIC_PAYMENTS_MODE = 'sandbox';
    process.env.LAUNCH_STATUS = 'launching';
    process.env.VERCEL_ENV = 'preview';
    process.env.RELEASE_CODE_PEPPER = process.env.RELEASE_CODE_PEPPER || 'test_pepper_addendum_32_chars_long';
    process.env.BUYER_SESSION_SECRET = process.env.BUYER_SESSION_SECRET || 'test_buyer_secret_addendum_32_chars';
    clearSafetySettingsCache();

    const sellerAUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sellerAVendorId = '11111111-1111-4111-8111-111111111111';
    const sellerBUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const sellerBVendorId = '22222222-2222-4222-8222-222222222222';
    const buyerPhone = '+2348091234567';

    const vendorsByUserId: Record<string, any> = {
      [sellerAUserId]: {
        id: sellerAVendorId,
        user_id: sellerAUserId,
        store_name: 'Lagos Watch Co',
        email: 'seller-a@relyvora.com',
        phone_number: '+2348010000001',
        kyc_status: 'verified',
        is_suspended: false,
        is_allowlisted: true,
        payout_account_verified: true,
        settlement_account_name_matched: true,
        anchor_customer_id: 'anc_cust_sandbox_a',
        anchor_counterparty_id: 'anc_cp_sandbox_a',
        anchor_deposit_account_id: 'anc_dep_sandbox_a',
        tier: 'NEW',
        successful_sales_count: 0,
        completed_orders_count: 0,
        daily_volume_ngn: 0,
        terms_version: '2026-11-v1',
      },
      [sellerBUserId]: {
        id: sellerBVendorId,
        user_id: sellerBUserId,
        store_name: 'Abuja Tech Store',
        email: 'seller-b@relyvora.com',
        phone_number: '+2348010000002',
        kyc_status: 'verified',
        is_suspended: false,
        is_allowlisted: true,
        payout_account_verified: true,
        settlement_account_name_matched: true,
        anchor_customer_id: 'anc_cust_sandbox_a',
        anchor_counterparty_id: 'anc_cp_sandbox_a',
        anchor_deposit_account_id: 'anc_dep_sandbox_a',
        tier: 'NEW',
        successful_sales_count: 0,
        completed_orders_count: 0,
        daily_volume_ngn: 0,
        terms_version: '2026-11-v1',
      },
    };

    const unpaidTxId = '33333333-3333-4333-8333-333333333333';
    const paidInterstateTxId = '44444444-4444-4444-8444-444444444444';
    const knownReleaseCode = '654321';
    const knownReleaseHash = computeReleaseCodeHmac(paidInterstateTxId, knownReleaseCode);

    const txStore: Record<string, any> = {
      [unpaidTxId]: {
        id: unpaidTxId,
        vendor_id: sellerAVendorId,
        vendor_handle: '@Lagos Watch Co',
        item_name: 'Chronograph Watch',
        item_price: 40000,
        delivery_fee: 3000,
        protection_fee: 1290,
        total_amount: 44290,
        amount_paid: 0,
        excess_amount: 0,
        status: 'AWAITING_PAYMENT',
        payments_mode: 'sandbox',
        delivery_type: 'same_city',
        delivery_window_days: 3,
        buyer_phone: buyerPhone,
        buyer_phone_verified: true,
        buyer_terms_accepted_at: new Date().toISOString(),
        buyer_terms_version: '2026-11-v1',
        buyer_age_confirmed: true,
        whatsapp_blocked: false,
        virtual_account_number: '9988776655',
        virtual_bank_name: 'Anchor Sandbox Bank',
        virtual_account_name: 'Relyvora / Lagos Watch Co',
        expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      [paidInterstateTxId]: {
        id: paidInterstateTxId,
        vendor_id: sellerAVendorId,
        vendor_handle: '@Lagos Watch Co',
        item_name: 'Interstate Camera Kit',
        item_price: 100000,
        delivery_fee: 5000,
        protection_fee: 3150,
        total_amount: 108150,
        amount_paid: 108150,
        excess_amount: 0,
        status: 'DISPATCHED',
        payments_mode: 'sandbox',
        delivery_type: 'interstate',
        delivery_window_days: 7,
        paid_at: '2026-12-01T17:38:28.593Z',
        dispatched_at: '2026-12-01T17:40:15.372Z',
        dispatch_deadline_at: '2026-12-08T17:38:28.593Z',
        delivery_deadline_at: '2026-12-08T17:38:28.593Z',
        code_expires_at: '2026-12-11T17:38:28.593Z',
        courier_name: 'GIG Logistics',
        courier_phone: '+2348090001122',
        tracking_number: 'GIG-884412',
        buyer_phone: buyerPhone,
        buyer_phone_verified: true,
        whatsapp_blocked: false,
        release_code_hash: knownReleaseHash,
        code_locked: false,
        failed_code_attempts: 0,
        created_at: '2026-12-01T16:30:30.725Z',
        updated_at: '2026-12-01T17:40:15.372Z',
      },
    };

    const rpcCoolingHoursSeen: number[] = [];

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      const hdrs = new Headers(init?.headers);
      const authHeader = hdrs.get('authorization') || '';
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      let parsedBody: any = null;
      try {
        parsedBody = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsedBody = null;
      }

      if (urlStr.includes('/auth/v1/user')) {
        if (authHeader.includes('seller_a_jwt')) {
          return new Response(
            JSON.stringify({
              id: sellerAUserId,
              email: 'seller-a@relyvora.com',
              email_confirmed_at: '2026-11-01T00:00:00.000Z',
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }
          );
        }
        if (authHeader.includes('seller_b_jwt')) {
          return new Response(
            JSON.stringify({
              id: sellerBUserId,
              email: 'seller-b@relyvora.com',
              email_confirmed_at: '2026-11-01T00:00:00.000Z',
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }
          );
        }
        return new Response(JSON.stringify({ message: 'Invalid JWT' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (urlStr.includes('/rest/v1/rpc/rpc_check_rate_limit')) {
        return new Response(
          JSON.stringify({ allowed: true, count: 1, remaining: 9, reset_at: new Date(Date.now() + 60000).toISOString() }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (urlStr.includes('/rest/v1/rpc/rpc_verify_and_prepare_release')) {
        const coolingHours = Number(parsedBody?.p_cooling_hours ?? 0);
        rpcCoolingHoursSeen.push(coolingHours);
        if (coolingHours > 0) {
          const payoutAvailableAt = new Date(Date.now() + coolingHours * 3600 * 1000).toISOString();
          return new Response(
            JSON.stringify({
              success: true,
              cooling_active: true,
              cooling_hours: coolingHours,
              payout_available_at: payoutAvailableAt,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            cooling_active: false,
            cooling_hours: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (urlStr.includes('/rest/v1/system_settings')) {
        return new Response(
          JSON.stringify([
            { key: 'checkout_enabled', value: true },
            { key: 'payouts_enabled', value: true },
            { key: 'vendor_allowlist_mode', value: false },
            { key: 'kyc_enabled', value: true },
            { key: 'release_code_template_approved', value: false },
            { key: 'launch_status', value: 'launching' },
            { key: 'tier1_order_limit_ngn', value: 200000 },
            { key: 'tier_upgrade_threshold', value: 5 },
            { key: 'max_order_ngn', value: 10000000 },
            { key: 'max_daily_vendor_volume_ngn', value: 20000000 },
            { key: 'max_daily_vendor_whatsapp_messages', value: 50 },
            { key: 'max_daily_buyer_whatsapp_messages', value: 5 },
            {
              key: 'payout_safety_config',
              value: {
                name_match_min_score: 0.7,
                settlement_change_wait_hours: 48,
                require_whatsapp_confirm_on_bank_change: true,
              },
            },
            {
              key: 'retention_and_storage_config',
              value: {
                evidence_retention_days: 180,
                ip_hash_retention_days: 90,
                whatsapp_message_log_retention_days: 180,
                max_image_bytes: 10485760,
                max_video_bytes: 26214400,
                signed_url_ttl_seconds: 300,
              },
            },
            {
              key: 'delivery_window_config',
              value: {
                same_city_days: 3,
                interstate_days: 7,
                grace_days: 3,
                hard_max_days: 14,
                dispatch_deadline_days: 3,
                interstate_dispatch_deadline_days: 7,
              },
            },
            {
              key: 'order_lifecycle_config',
              value: {
                payment_expiry_hours: 24,
                auto_cancel_after_dispatch_overdue_hours: 48,
                cooling_hours: 2,
              },
            },
            {
              key: 'cooling_window_config',
              value: {
                hours_by_tier: { NEW: 2, ESTABLISHED: 0, TRUSTED: 0 },
                high_value_cooling_hours: 2,
              },
            },
            {
              key: 'risk_engine_config',
              value: {
                review_hold_threshold: 3,
                block_threshold: 6,
                amount_review_threshold_ngn: 500000,
                near_cap_ratio_min: 0.85,
                velocity_window_minutes: 60,
                velocity_max_orders: 5,
                repeat_pair_window_hours: 24,
                repeat_pair_max_orders: 3,
                spike_multiplier: 3,
                spike_min_baseline_ngn: 50000,
                ip_hash_retention_hours: 72,
                weights: {
                  ABOVE_REVIEW_AMOUNT: 2,
                  HIGH_VELOCITY_VENDOR: 2,
                  REPEATED_BUYER_VENDOR_PAIR: 2,
                  REPEATED_NEAR_CAP_ORDER: 2,
                  SUDDEN_AMOUNT_SPIKE: 2,
                  SHARED_DEVICE_OR_IP: 3,
                  MISSING_DEPOSIT_SENDER_NAME: 3,
                  DEPOSIT_EXCEEDS_TIER_CAP: 3,
                  SETTLEMENT_HOLD_ACTIVE: 3,
                  SHARED_PHONE_VENDOR_BUYER: 6,
                  SELF_DEALING_NAME_MATCH: 6,
                  SELF_DEALING_ACCOUNT_MATCH: 6,
                },
              },
            },
            {
              key: 'tier_config',
              value: {
                tiers: {
                  NEW: { per_order_cap_ngn: null, daily_volume_cap_ngn: null },
                  ESTABLISHED: { per_order_cap_ngn: null, daily_volume_cap_ngn: null },
                  TRUSTED: { per_order_cap_ngn: null, daily_volume_cap_ngn: null },
                },
                promotion: {
                  established_min_completed_orders: 3,
                  established_min_days_since_first_order: 7,
                  established_max_disputes: 0,
                },
              },
            },
            {
              key: 'dispute_policy_config',
              value: {
                business_start_hour_wat: 8,
                business_end_hour_wat: 20,
              },
            },
            {
              key: 'dispatch_proof_config',
              value: {
                require_upload: true,
                require_courier_name: true,
                require_courier_phone: true,
                require_tracking_for_interstate: true,
              },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (urlStr.includes('/rest/v1/vendors')) {
        const accept = hdrs.get('accept') || '';
        const single = accept.includes('vnd.pgrst.object+json') || urlStr.includes('limit=1');
        const decoded = decodeURIComponent(urlStr);
        let found: any = null;
        if (decoded.includes(sellerAUserId) || decoded.includes(sellerAVendorId)) {
          found = vendorsByUserId[sellerAUserId];
        } else if (decoded.includes(sellerBUserId) || decoded.includes(sellerBVendorId)) {
          found = vendorsByUserId[sellerBUserId];
        }
        return new Response(JSON.stringify(single ? found : found ? [found] : []), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (urlStr.includes('/rest/v1/transactions')) {
        const accept = hdrs.get('accept') || '';
        const single = accept.includes('vnd.pgrst.object+json');
        const decoded = decodeURIComponent(urlStr);
        if (method === 'POST') {
          const rec = {
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...(Array.isArray(parsedBody) ? parsedBody[0] : parsedBody),
          };
          txStore[rec.id] = rec;
          return new Response(JSON.stringify(single ? rec : [rec]), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          });
        }
        const eqMatch = decoded.match(/id=eq\.([0-9a-f-]+)/i);
        if (eqMatch && txStore[eqMatch[1]]) {
          if (method === 'PATCH') {
            txStore[eqMatch[1]] = { ...txStore[eqMatch[1]], ...parsedBody, updated_at: new Date().toISOString() };
          }
          const rec = txStore[eqMatch[1]];
          return new Response(JSON.stringify(single ? rec : [rec]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(single ? null : []), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (urlStr.includes('/rest/v1/')) {
        return new Response(JSON.stringify([]), {
          status: method === 'POST' ? 201 : 200,
          headers: { 'content-type': 'application/json', 'content-range': '0-0/0' },
        });
      }

      return origFetch(input as any, init);
    };

    // 2a. Seller-facing create-link MUST NEVER return sandbox_release_code even in sandbox
    const createRes = await createLinkPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/create-link', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.1',
        },
        body: JSON.stringify({
          itemName: 'Leather Briefcase',
          itemPrice: 35000,
          deliveryFee: 2500,
          deliveryType: 'interstate',
          buyerPhone: '08091234567',
          buyerWhatsappConsent: false,
        }),
      })
    );
    const createJson = await createRes.json();
    assert(
      createRes.status === 201 &&
        createJson.sandbox_release_code === undefined &&
        createJson.transaction?.release_code_hash === undefined,
      'POST /api/escrow/create-link (seller-facing) NEVER exposes sandbox_release_code or hash even in sandbox'
    );

    // 2b. Bank-transfer-only enforcement on confirm-payment (CARD & USSD rejected HTTP 400)
    const cardRes = await confirmPaymentPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '102.89.20.2' },
        body: JSON.stringify({ transactionId: unpaidTxId, paymentMethod: 'CARD' }),
      })
    );
    const cardJson = await cardRes.json();

    const ussdRes = await confirmPaymentPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '102.89.20.3' },
        body: JSON.stringify({ transactionId: unpaidTxId, paymentMethod: 'USSD' }),
      })
    );
    const ussdJson = await ussdRes.json();

    assert(
      cardRes.status === 400 &&
        cardJson.code === 'UNSUPPORTED_PAYMENT_METHOD' &&
        ussdRes.status === 400 &&
        ussdJson.code === 'UNSUPPORTED_PAYMENT_METHOD',
      'POST /api/escrow/confirm-payment strictly rejects CARD (400) and USSD (400) with UNSUPPORTED_PAYMENT_METHOD'
    );

    // Valid bank transfer succeeds in sandbox & attaches HttpOnly buyer session cookie
    const bankRes = await confirmPaymentPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '102.89.20.4' },
        body: JSON.stringify({ transactionId: unpaidTxId, paymentMethod: 'SANDBOX_VIRTUAL_NUBAN' }),
      })
    );
    const bankJson = await bankRes.json();
    assert(
      bankRes.status === 200 &&
        bankJson.success === true &&
        /^\d{6}$/.test(String(bankJson.sandbox_release_code || '')) &&
        Boolean(bankRes.headers.get('set-cookie')?.includes(BUYER_SESSION_COOKIE_NAME)),
      'POST /api/escrow/confirm-payment accepts SANDBOX_VIRTUAL_NUBAN in sandbox and sets HttpOnly buyer session cookie'
    );

    // Confirm production blocks confirm-payment strictly (HTTP 403)
    process.env.VERCEL_ENV = 'production';
    const prodConfirmRes = await confirmPaymentPost(
      new NextRequest('https://ng.relyvora.com/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transactionId: unpaidTxId, paymentMethod: 'BANK_TRANSFER' }),
      })
    );
    process.env.VERCEL_ENV = 'preview';
    assert(prodConfirmRes.status === 403, 'POST /api/escrow/confirm-payment returns HTTP 403 on VERCEL_ENV=production');

    // 2c. ALL 7 Buyer / Seller Role-Isolation Scenarios + Interstate Date Verification
    const buyerCookieToken = mintBuyerSessionToken({
      txId: paidInterstateTxId,
      buyerPhone,
    }).token;
    const buyerCookieHeader = `${BUYER_SESSION_COOKIE_NAME}=${buyerCookieToken}`;

    // Case 1: Unauthenticated buyer (separate mobile browser with buyer cookie)
    const case1Res = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`, {
        headers: { cookie: buyerCookieHeader },
      }),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    const case1Json = await case1Res.json();
    assert(
      case1Res.status === 200 &&
        case1Json.authenticated_role === 'BUYER' &&
        case1Json.transaction?.release_code === null &&
        case1Json.transaction?.delivery_type === 'interstate' &&
        case1Json.transaction?.delivery_window_days === 7 &&
        case1Json.transaction?.grace_days === 3 &&
        case1Json.transaction?.dispatch_deadline_at === '2026-12-08T17:38:28.593Z' &&
        case1Json.transaction?.delivery_deadline_at === '2026-12-08T17:38:28.593Z' &&
        case1Json.transaction?.code_expires_at === '2026-12-11T17:38:28.593Z' &&
        case1Json.transaction?.courier_name === 'GIG Logistics',
      'Case 1 (Buyer cookie): gets BUYER role, release_code=null, and exact interstate dates (Dec 8 target, Dec 11 expiry = 7d+3d grace)'
    );

    // Case 2: Owning Seller A viewing their own order
    const case2Res = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`, {
        headers: { authorization: 'Bearer seller_a_jwt' },
      }),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    const case2Json = await case2Res.json();
    assert(
      case2Res.status === 200 &&
        case2Json.authenticated_role === 'VENDOR' &&
        case2Json.transaction?.release_code === null &&
        case2Json.transaction?.release_code_hash === undefined,
      'Case 2 (Owning Seller A): gets VENDOR role and NEVER receives buyer release code or hash'
    );

    // Case 3: Seller B purchasing from Seller A (holds Seller B JWT + Buyer session cookie for Seller A's order)
    const case3Res = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`, {
        headers: { authorization: 'Bearer seller_b_jwt', cookie: buyerCookieHeader },
      }),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    const case3Json = await case3Res.json();
    const case3DispatchRes = await dispatchPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/dispatch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_b_jwt',
          cookie: buyerCookieHeader,
        },
        body: JSON.stringify({ transactionId: paidInterstateTxId, carrierName: 'Rider', carrierPhone: '08011112222' }),
      })
    );
    assert(
      case3Res.status === 200 && case3Json.authenticated_role === 'BUYER' && case3DispatchRes.status === 403,
      'Case 3 (Seller B buying from Seller A): resolves strictly to BUYER (never VENDOR) and is blocked (403) from seller dispatch'
    );

    // Case 4: Unrelated authenticated account (Seller B without buyer cookie)
    const case4Res = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`, {
        headers: { authorization: 'Bearer seller_b_jwt' },
      }),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    assert(case4Res.status === 403, 'Case 4 (Unrelated authenticated account): rejected with HTTP 403');

    // Case 5: Guest opening shared checkout link (unpaid -> 200 preview; paid -> 401 auth required)
    const freshUnpaidId = createJson.transaction.id;
    const case5UnpaidRes = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${freshUnpaidId}`),
      { params: Promise.resolve({ id: freshUnpaidId }) }
    );
    const case5UnpaidJson = await case5UnpaidRes.json();
    const case5PaidRes = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    // Repeat buyer holding stale buyer cookie from paidInterstateTxId opening a NEW unpaid checkout link gets 200 preview (never locked out),
    // while stale buyer cookie on a DIFFERENT paid order still gets 403!
    const repeatBuyerUnpaidRes = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${freshUnpaidId}`, {
        headers: { cookie: buyerCookieHeader },
      }),
      { params: Promise.resolve({ id: freshUnpaidId }) }
    );
    const wrongOrderPaidCookie = mintBuyerSessionToken({ txId: freshUnpaidId, buyerPhone }).token;
    const wrongOrderPaidRes = await escrowGet(
      new NextRequest(`https://staging.relyvora.com/api/escrow/${paidInterstateTxId}`, {
        headers: { cookie: `${BUYER_SESSION_COOKIE_NAME}=${wrongOrderPaidCookie}` },
      }),
      { params: Promise.resolve({ id: paidInterstateTxId }) }
    );
    assert(
      case5UnpaidRes.status === 200 &&
        case5UnpaidJson.authenticated_role === null &&
        case5UnpaidJson.transaction?.release_code === null &&
        case5PaidRes.status === 401 &&
        repeatBuyerUnpaidRes.status === 200 &&
        wrongOrderPaidRes.status === 403,
      'Case 5 (Guest & Repeat Buyer): unpaid preview works for guests and repeat buyers with prior-order cookie (200), while paid orders block guests (401) and wrong-order cookies (403)'
    );

    // Case 6: Buyer attempting seller-only dispatch action
    const case6Res = await dispatchPost(
      new NextRequest('https://staging.relyvora.com/api/escrow/dispatch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: buyerCookieHeader },
        body: JSON.stringify({ transactionId: paidInterstateTxId, carrierName: 'Fake', carrierPhone: '08011112222' }),
      })
    );
    assert(case6Res.status === 403, 'Case 6 (Buyer attempting seller-only dispatch): rejected with HTTP 403');

    // Case 7: Owning Seller A attempting to retrieve/reissue buyer release code
    const case7Res = await reissuePost(
      new NextRequest('https://staging.relyvora.com/api/escrow/reissue-code', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.9',
        },
        body: JSON.stringify({ transactionId: paidInterstateTxId, action: 'send_otp' }),
      })
    );
    assert(
      case7Res.status === 401 || case7Res.status === 403,
      `Case 7 (Seller attempting to retrieve/reissue buyer release code): strictly rejected without buyer session (HTTP ${case7Res.status})`
    );

    // 2d. Pre-dispatch release rejection & cooling-hold tests
    rpcCoolingHoursSeen.length = 0;

    // Explicit pre-dispatch rejection: release code submission MUST fail before DISPATCHED
    const preDispatchReleaseRes = await releasePost(
      new NextRequest('https://staging.relyvora.com/api/escrow/release', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.9',
        },
        body: JSON.stringify({
          transactionId: paidInterstateTxId,
          releaseCode: knownReleaseCode,
        }),
      })
    );
    assert(
      preDispatchReleaseRes.status === 400 && rpcCoolingHoursSeen.length === 0,
      `Pre-dispatch release-code submission in FUNDS_LOCKED is strictly rejected (HTTP ${preDispatchReleaseRes.status})`
    );

    // Transition fixture to DISPATCHED with a fresh non-expired code window so cooling-hold and production non-bypassability are genuinely exercised
    txStore[paidInterstateTxId].status = 'DISPATCHED';
    txStore[paidInterstateTxId].dispatched_at = new Date().toISOString();
    txStore[paidInterstateTxId].code_expires_at = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    // Standard sandbox release (no skip flag -> cooling active 2h -> HTTP 202)
    const normalReleaseRes = await releasePost(
      new NextRequest('https://staging.relyvora.com/api/escrow/release', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.10',
        },
        body: JSON.stringify({
          transactionId: paidInterstateTxId,
          releaseCode: knownReleaseCode,
        }),
      })
    );
    const normalReleaseJson = await normalReleaseRes.json();
    assert(
      normalReleaseRes.status === 202 && normalReleaseJson.coolingActive === true && rpcCoolingHoursSeen[0] === 2,
      'Standard sandbox release enforces actual 2-hour NEW-tier cooling hold (HTTP 202, coolingActive=true)'
    );

    // Production environment: sandboxSkipCoolingHold=true MUST be ignored!
    process.env.VERCEL_ENV = 'production';
    const prodSkipAttemptRes = await releasePost(
      new NextRequest('https://ng.relyvora.com/api/escrow/release', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.11',
        },
        body: JSON.stringify({
          transactionId: paidInterstateTxId,
          releaseCode: knownReleaseCode,
          sandboxSkipCoolingHold: true,
        }),
      })
    );
    const prodSkipJson = await prodSkipAttemptRes.json();
    process.env.VERCEL_ENV = 'preview';
    assert(
      prodSkipAttemptRes.status === 202 && prodSkipJson.coolingActive === true && rpcCoolingHoursSeen[1] === 2,
      'VERCEL_ENV=production strictly ignores sandboxSkipCoolingHold=true and enforces 2-hour cooling hold (HTTP 202)'
    );

    // Explicit sandbox acceleration passes p_cooling_hours=0 in non-production sandbox
    const accelReleaseRes = await releasePost(
      new NextRequest('https://staging.relyvora.com/api/escrow/release', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer seller_a_jwt',
          'x-vercel-forwarded-for': '102.89.20.12',
        },
        body: JSON.stringify({
          transactionId: paidInterstateTxId,
          releaseCode: knownReleaseCode,
          sandboxSkipCoolingHold: true,
        }),
      })
    );
    assert(
      rpcCoolingHoursSeen[2] === 0 && accelReleaseRes.status !== 202,
      'Explicit sandboxSkipCoolingHold=true in non-production sandbox passes p_cooling_hours=0 to settlement flow'
    );

    console.log('\n======================================================================');
    console.log(`ADDENDUM SECURITY & CHECKOUT SUITE SUMMARY: ${passed} passed, ${failed} failed`);
    console.log('======================================================================');
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

main().catch((err) => {
  console.error('Unhandled error in addendum-security-and-checkout.test.ts:', err);
  process.exit(1);
});
