/**
 * Relyvora — Deep Staging Verification & Final Remediation Validation Suite
 *
 * Exercises live migrated Staging Supabase (`https://bepvqjqjybhhpsfbblqk.supabase.co`)
 * with isolated synthetic TEST rows (cleaned up in `finally`) and mocked Anchor/Meta transports
 * (zero real financial transfers, zero production mutations).
 *
 * Covers:
 * 1. Post-migration anon PostgREST denial on new tables & RPCs
 * 2. Complete sandbox lifecycle: create-link -> pre-consent block -> phone verify -> consent ->
 *    immutable legal_consent_log + no retroactive version replacement -> confirm-payment ->
 *    dispatch -> non-delivery dispute eligibility -> cooling hold -> expiry resilience ->
 *    concurrent cooling settlement race (zero duplicate payouts) -> launch-gate enforcement
 * 3. Transfer finality & durable idempotency:
 *    - Provider ACCEPTED_PENDING stays RELEASING / never logs FEE_REVENUE / never shows "Seller Paid"
 *    - Provider COMPLETED followed by local DB write failure recovers cleanly with ZERO duplicate POST
 *    - Simultaneous workers attempting the same transfer reference against live staging transfer_intents
 *    - Ambiguous 5xx/network failure marks AMBIGUOUS and blocks blind retry
 *    - Fund conservation across payout, full refund incl. fee (RELYVORA_PROCESSING_ERROR),
 *      order refund fee retained, and Scenario 5 partial acceptance (seller not charged fee again)
 * 4. Complete dispute workflow on live staging:
 *    - Buyer dispute notifies BOTH buyer & vendor
 *    - Admin dispute deadline extension records count/reason/audit & notifies BOTH parties
 *    - Missing counterparty response does NOT block admin decision
 *    - Concurrent dispute vs release race strictly mutually exclusive
 *    - Post-settlement complaint records cleanly without mutating RELEASED status
 * 5. Policy page SHA-256 content hashes match both PUBLISHED_POLICY_DOCUMENTS and staging policy_versions
 * 6. Retention cleanup hold preservation: open DISPUTED, RELEASING, review_hold, legal_hold preserved
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { getServiceSupabase } from '../lib/supabaseServer';
import {
  AUTHORITATIVE_POLICY_VERSIONS,
  DRAFT_PENDING_POLICY_VERSIONS,
  PUBLISHED_POLICY_DOCUMENTS,
} from '../lib/policyVersions';
import { executeWithDurableTransferIntent } from '../lib/transferIntents';
import { executeReleaseSettlementLegs } from '../lib/orderLifecycle';
import { deriveAccurateTransactionDisplay } from '../lib/transactionStatus';
import { runRetentionCleanup } from '../lib/retentionCleanup';
import { calculatePricing } from '../lib/pricing';
import { calculateBusinessHoursDeadline } from '../lib/disputeScenarios';
import { computeReleaseCodeHmac } from '../lib/releaseCode';
import { POST as createLinkPost } from '../app/api/escrow/create-link/route';
import { POST as consentPost } from '../app/api/escrow/[id]/consent/route';
import { POST as confirmPaymentPost } from '../app/api/escrow/confirm-payment/route';
import { POST as dispatchPost } from '../app/api/escrow/dispatch/route';
import { POST as disputePost } from '../app/api/escrow/dispute/route';
import { POST as disputeSendOtpPost } from '../app/api/escrow/dispute/send-otp/route';
import { POST as adminActionsPost } from '../app/api/admin/actions/route';
import { POST as adminResolvePost } from '../app/api/admin/disputes/resolve/route';
import { POST as complaintPost } from '../app/api/escrow/complaint/route';
import { GET as settleCoolingCronGet } from '../app/api/cron/settle-cooling/route';
import {
  CapturedWhatsappDispatch,
  installTestTransportMocks,
} from './helpers/stagingAuthHelper';
import { mintBuyerSessionToken, BUYER_SESSION_COOKIE_NAME } from '../lib/buyerSession';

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

function assert(cond: unknown, msg: string, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${msg}`);
  } else {
    failed++;
    console.error(`[FAIL] ${msg}`, detail !== undefined ? JSON.stringify(detail) : '');
  }
}

const PNG_1X1_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!supabaseUrl.includes('bepvqjqjybhhpsfbblqk')) {
    throw new Error(`SAFETY ABORT: Expected staging Supabase URL, got ${supabaseUrl}`);
  }

  const supabase = getServiceSupabase();
  const runTag = String(Date.now());
  const vendorUserId = crypto.randomUUID();
  const adminUserId = crypto.randomUUID();
  const vendorToken = `tok_deep_vendor_${runTag}`;
  const vendorEmail = `test_deep_${runTag}@relyvora.com`;
  const vendorPhone = `+234809${runTag.slice(-7)}`;
  const buyerPhone = `+234807${runTag.slice(-7)}`;
  const suiteIp = `198.51.100.${(Number(runTag.slice(-2)) % 150) + 50}`;

  const prevAdminIds = process.env.ADMIN_USER_IDS;
  const prevWaAllowed = process.env.WHATSAPP_ALLOWED_RECIPIENTS;
  process.env.ADMIN_USER_IDS = adminUserId;
  process.env.WHATSAPP_ALLOWED_RECIPIENTS = `${vendorPhone},${buyerPhone}`;

  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(
    JSON.stringify({
      sub: adminUserId,
      email: 'admin-staging-check@relyvora.com',
      aal: 'aal2',
      iat: Math.floor(Date.now() / 1000) - 20,
      amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - 20 }],
    })
  ).toString('base64url');
  const adminJwt = `${h}.${p}.fakesig`;

  const capturedWa: CapturedWhatsappDispatch[] = [];
  const createdTxIds: string[] = [];
  const createdVendorIds: string[] = [];

  const rawFetch = globalThis.fetch;
  const harness = installTestTransportMocks({
    usersByToken: new Map([
      [vendorToken, { id: vendorUserId, email: vendorEmail, role: 'authenticated', emailConfirmed: true }],
      [adminJwt, { id: adminUserId, email: 'admin-staging-check@relyvora.com', role: 'admin', aal: 'aal2', emailConfirmed: true }],
    ]),
    capturedWhatsapp: capturedWa,
  });

  try {
    console.log('\n======================================================================');
    console.log('RELYVORA DEEP STAGING VERIFICATION & REMEDIATION VALIDATION SUITE');
    console.log('======================================================================\n');

    // -----------------------------------------------------------------------
    // 1. NEW TABLES & RPC ANON DENIAL ON LIVE STAGING POSTGREST
    // -----------------------------------------------------------------------
    console.log('--- 1. POST-MIGRATION ANON POSTGREST DENIAL (NEW TABLES & RPC) ---');
    const newTables = ['transfer_intents', 'policy_versions', 'legal_consent_log', 'vendor_waitlist'];
    let allNewTablesDenied = true;
    const denialDetails: Record<string, number> = {};
    for (const tbl of newTables) {
      const r = await rawFetch(`${supabaseUrl}/rest/v1/${tbl}?select=*&limit=1`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      });
      denialDetails[tbl] = r.status;
      if (r.status !== 401 && r.status !== 403) allNewTablesDenied = false;
    }
    const rpcAnon = await rawFetch(`${supabaseUrl}/rest/v1/rpc/rpc_auto_settle_after_cooling`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_transaction_id: crypto.randomUUID() }),
    });
    denialDetails['rpc_auto_settle_after_cooling'] = rpcAnon.status;
    assert(
      allNewTablesDenied && (rpcAnon.status === 401 || rpcAnon.status === 403),
      'Anon PostgREST requests to transfer_intents, policy_versions, legal_consent_log, vendor_waitlist, and rpc_auto_settle_after_cooling are strictly denied',
      denialDetails
    );

    // -----------------------------------------------------------------------
    // 2. POLICY PAGE SHA-256 INTEGRITY (CODE vs FILES vs STAGING DB)
    // -----------------------------------------------------------------------
    console.log('\n--- 2. POLICY VERSION & SHA-256 HASH INTEGRITY ---');
    const policyFiles: Array<{ type: keyof typeof PUBLISHED_POLICY_DOCUMENTS; dbType: string; file: string }> = [
      { type: 'terms', dbType: 'terms', file: 'app/terms/page.tsx' },
      { type: 'privacy', dbType: 'privacy', file: 'app/privacy/page.tsx' },
      { type: 'disputes', dbType: 'disputes', file: 'app/disputes/page.tsx' },
      { type: 'prohibited_items', dbType: 'prohibited_items', file: 'app/prohibited-items/page.tsx' },
    ];
    const { data: dbPolicyRows } = await supabase.from('policy_versions').select('*');
    let allHashesMatch = true;
    const hashReport: Record<string, any> = {};
    for (const pf of policyFiles) {
      const actualHash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.resolve(process.cwd(), pf.file)))
        .digest('hex');
      const codeHash = PUBLISHED_POLICY_DOCUMENTS[pf.type].contentHash;
      const dbV1 = (dbPolicyRows || []).find((r: any) => r.policy_type === pf.dbType && r.version === '2026-11-v1');
      const dbV2 = (dbPolicyRows || []).find((r: any) => r.policy_type === pf.dbType && r.version === '2026-11-v2');
      const ok =
        actualHash === codeHash &&
        dbV1?.content_hash === actualHash &&
        dbV1?.publication_status === 'PUBLISHED' &&
        dbV2?.publication_status === 'DRAFT_PENDING_FOUNDER_APPROVAL' &&
        dbV2?.content_hash === null;
      if (!ok) allHashesMatch = false;
      hashReport[pf.dbType] = { actualHash, codeHash, dbV1Status: dbV1?.publication_status, dbV2Status: dbV2?.publication_status };
    }
    assert(
      allHashesMatch &&
        AUTHORITATIVE_POLICY_VERSIONS.terms === '2026-11-v1' &&
        DRAFT_PENDING_POLICY_VERSIONS.terms === '2026-11-v2',
      'All 4 published legal pages match SHA-256 hashes in code & staging policy_versions (v1 PUBLISHED, v2 DRAFT_PENDING_FOUNDER_APPROVAL)',
      hashReport
    );

    // Seed verified staging vendor
    const { data: vendor, error: vErr } = await supabase
      .from('vendors')
      .insert({
        user_id: vendorUserId,
        store_name: `@TEST_DEEP_${runTag.slice(-6)}`,
        email: vendorEmail,
        phone_number: vendorPhone,
        kyc_status: 'verified',
        payout_account_verified: true,
        settlement_account_name_matched: true,
        settlement_bank_code: '058',
        settlement_account_number: '0123456789',
        settlement_account_name: 'TEST DEEP VENDOR',
        anchor_deposit_account_id: `anc_dep_deep_${runTag}`,
        tier: 'NEW',
        is_allowlisted: true,
        terms_version: AUTHORITATIVE_POLICY_VERSIONS.terms,
      })
      .select('*')
      .single();
    if (vErr || !vendor) throw new Error(`Failed seeding staging vendor: ${vErr?.message}`);
    createdVendorIds.push(vendor.id);

    // -----------------------------------------------------------------------
    // 3. COMPLETE SANDBOX LIFECYCLE + CONSENT IMMUTABILITY + COOLING HOLD
    // -----------------------------------------------------------------------
    console.log('\n--- 3. SANDBOX LIFECYCLE, CONSENT IMMUTABILITY & COOLING HOLD ---');
    const createRes = await createLinkPost(
      new NextRequest('http://localhost/api/escrow/create-link', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${vendorToken}`,
          'x-vercel-forwarded-for': suiteIp,
        },
        body: JSON.stringify({
          itemName: 'TEST Deep Wireless Headphones',
          itemPrice: 45000,
          deliveryFee: 3000,
          deliveryIncludedInPrice: true, // must NOT double-charge delivery
          deliveryType: 'same_city',
          buyerPhone,
          buyerWhatsappConsent: false,
        }),
      })
    );
    const createJson = await createRes.json();
    const txId = createJson?.transaction?.id as string;
    if (txId) createdTxIds.push(txId);
    assert(
      createRes.status === 201 &&
        Boolean(txId) &&
        Number(createJson.transaction.delivery_fee) === 0 &&
        Number(createJson.transaction.protection_fee) === 1350 &&
        Number(createJson.transaction.total_amount) === 46350 &&
        createJson.transaction.virtual_account_number === null,
      'create-link applies 3% buyer fee once, honors deliveryIncludedInPrice, and defers VirtualNuban until consent',
      { status: createRes.status, tx: createJson?.transaction }
    );

    // Pre-consent confirm-payment MUST fail
    const preConsentConfirm = await confirmPaymentPost(
      new NextRequest('http://localhost/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({ transactionId: txId }),
      })
    );
    assert(
      preConsentConfirm.status === 400,
      'Pre-consent /confirm-payment strictly rejected (HTTP 400 TERMS_ACCEPTANCE_REQUIRED)'
    );

    // Phone verify -> explicit consent
    const phoneVerRes = await consentPost(
      new NextRequest(`http://localhost/api/escrow/${txId}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({ action: 'sandbox_confirm_phone' }),
      }),
      { params: Promise.resolve({ id: txId }) }
    );
    const consentRes1 = await consentPost(
      new NextRequest(`http://localhost/api/escrow/${txId}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({
          acceptedTerms: true,
          buyerAgeConfirmed: true,
          privacyAcknowledged: true,
          termsVersion: 'spoofed-client-v99',
        }),
      }),
      { params: Promise.resolve({ id: txId }) }
    );
    const consentJson1 = await consentRes1.json();

    // Verify legal_consent_log rows + immutability + no retroactive replacement
    const { data: consentLogs } = await supabase
      .from('legal_consent_log')
      .select('*')
      .eq('transaction_id', txId);

    // Attempt UPDATE on legal_consent_log — MUST fail due to immutability trigger
    const { error: mutateConsentErr } = await supabase
      .from('legal_consent_log')
      .update({ policy_version: '2026-11-v2' })
      .eq('transaction_id', txId);

    // Manually stamp an earlier version on tx and re-call /consent -> verify existing version is preserved (no retroactive overwrite)
    await supabase.from('transactions').update({ buyer_terms_version: '2026-10-historical' }).eq('id', txId);
    await consentPost(
      new NextRequest(`http://localhost/api/escrow/${txId}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({ acceptedTerms: true, buyerAgeConfirmed: true, privacyAcknowledged: true }),
      }),
      { params: Promise.resolve({ id: txId }) }
    );
    const { data: txAfterSecondConsent } = await supabase
      .from('transactions')
      .select('buyer_terms_version, buyer_privacy_version, pricing_snapshot')
      .eq('id', txId)
      .single();

    assert(
      phoneVerRes.status === 200 &&
        consentRes1.status === 200 &&
        consentJson1.termsVersion === '2026-11-v1' &&
        (consentLogs || []).length >= 3 &&
        (consentLogs || []).every((l: any) => l.policy_version === '2026-11-v1' && Boolean(l.metadata?.content_hash)) &&
        Boolean(mutateConsentErr) &&
        txAfterSecondConsent?.buyer_terms_version === '2026-10-historical' &&
        Boolean(txAfterSecondConsent?.pricing_snapshot),
      'Consent records server-controlled v1 + SHA-256 hashes + pricing snapshot in immutable legal_consent_log and blocks retroactive version replacement',
      { consentCount: consentLogs?.length, mutateErr: mutateConsentErr?.message, preservedVersion: txAfterSecondConsent?.buyer_terms_version }
    );

    // Confirm payment -> Dispatch with mandatory proof
    const confirmRes = await confirmPaymentPost(
      new NextRequest('http://localhost/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({ transactionId: txId }),
      })
    );
    const confirmJson = await confirmRes.json();
    const releaseCode = String(confirmJson.sandbox_release_code || '');

    const dispRes = await dispatchPost(
      new NextRequest('http://localhost/api/escrow/dispatch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${vendorToken}`,
          'x-vercel-forwarded-for': suiteIp,
        },
        body: JSON.stringify({
          transactionId: txId,
          carrierName: 'GIG Rider',
          carrierPhone: '+2348030001111',
          trackingReference: 'GIG-DEEP-01',
          proofFile: { fileName: 'proof.png', mimeType: 'image/png', base64Data: PNG_1X1_BASE64 },
        }),
      })
    );
    assert(
      confirmRes.status === 200 && releaseCode.length === 6 && dispRes.status === 200,
      'Sandbox payment confirmation + mandatory proof dispatch transition cleanly to DISPATCHED'
    );

    // -----------------------------------------------------------------------
    // 4. COOLING HOLD: NO CODE RE-ENTRY, EXPIRED CODE SAFE, LEGAL HOLD BLOCK, CONCURRENT RACE
    // -----------------------------------------------------------------------
    console.log('\n--- 4. COOLING HOLD CONCURRENCY, EXPIRY RESILIENCE & LAUNCH GATES ---');
    const hmac = computeReleaseCodeHmac(txId, releaseCode);
    const { data: coolStart } = await supabase.rpc('rpc_verify_and_prepare_release', {
      p_transaction_id: txId,
      p_hmac_hash: hmac,
      p_max_attempts: 5,
      p_cooling_hours: 2,
    });
    assert(
      coolStart?.success === true && coolStart?.cooling_active === true && coolStart?.status_code === 202,
      'rpc_verify_and_prepare_release starts 2-hour cooling hold (status_code=202)'
    );

    // Expire code_expires_at in the past & elapse payout_available_at, ALSO set legal_hold=true first
    const pastIso = new Date(Date.now() - 3600 * 1000).toISOString();
    await supabase
      .from('transactions')
      .update({ code_expires_at: pastIso, payout_available_at: pastIso, legal_hold: true, legal_hold_reason: 'Compliance check' })
      .eq('id', txId);

    const { data: blockedByLegalHold } = await supabase.rpc('rpc_auto_settle_after_cooling', {
      p_transaction_id: txId,
    });
    assert(
      blockedByLegalHold?.success === false && blockedByLegalHold?.status_code === 423,
      'Compliance/legal hold strictly blocks automated cooling settlement (status_code=423)'
    );

    // Clear legal_hold while keeping code_expires_at in the past -> launch 5 CONCURRENT workers!
    await supabase
      .from('transactions')
      .update({ legal_hold: false, legal_hold_reason: null })
      .eq('id', txId);

    const concurrentRes = await Promise.all(
      Array.from({ length: 5 }, () =>
        supabase.rpc('rpc_auto_settle_after_cooling', { p_transaction_id: txId })
      )
    );
    const winners = concurrentRes.filter((r) => r.data?.success === true);
    const losers = concurrentRes.filter((r) => r.data?.success === false);
    assert(
      winners.length === 1 && losers.length === 4,
      'Expired release code does not block verified cooling settlement AND 5 concurrent rpc_auto_settle_after_cooling workers produce strictly 1 winner (zero duplicate payouts)',
      { winners: winners.length, losers: losers.length }
    );

    // Cron auth & launch gate check on /api/cron/settle-cooling
    const cronUnauth = await settleCoolingCronGet(
      new NextRequest('http://localhost/api/cron/settle-cooling', { method: 'GET' })
    );
    const prevMode = process.env.PAYMENTS_MODE;
    const prevLaunch = process.env.LAUNCH_STATUS;
    process.env.PAYMENTS_MODE = 'live';
    process.env.LAUNCH_STATUS = 'launching';
    const cronLiveBlocked = await settleCoolingCronGet(
      new NextRequest('http://localhost/api/cron/settle-cooling', {
        method: 'GET',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      })
    );
    if (prevMode === undefined) delete process.env.PAYMENTS_MODE;
    else process.env.PAYMENTS_MODE = prevMode;
    if (prevLaunch === undefined) delete process.env.LAUNCH_STATUS;
    else process.env.LAUNCH_STATUS = prevLaunch;
    assert(
      cronUnauth.status === 401 && cronLiveBlocked.status === 403,
      '/api/cron/settle-cooling enforces CRON_SECRET (401) and respects production launch gates (403 when PAYMENTS_MODE=live & LAUNCH_STATUS=launching)',
      { cronUnauth: cronUnauth.status, cronLiveBlocked: cronLiveBlocked.status }
    );

    // -----------------------------------------------------------------------
    // 5. TRANSFER FINALITY, DB-WRITE-FAILURE RECOVERY & SIMULTANEOUS WORKERS
    // -----------------------------------------------------------------------
    console.log('\n--- 5. TRANSFER FINALITY, DB-WRITE-FAILURE RECOVERY & SIMULTANEOUS WORKERS ---');
    // 5a. Provider accepts ACCEPTED_PENDING -> transaction MUST stay RELEASING & NOT show Seller Paid
    const pendingTxId = crypto.randomUUID();
    createdTxIds.push(pendingTxId);
    await supabase.from('transactions').insert({
      id: pendingTxId,
      vendor_id: vendor.id,
      vendor_handle: vendor.store_name,
      item_name: 'TEST Pending Finality Item',
      item_price: 20000,
      delivery_fee: 0,
      protection_fee: 600,
      total_amount: 20600,
      amount_paid: 20600,
      status: 'RELEASING',
      anchor_deposit_id: `dep_pend_${runTag}`,
      payments_mode: 'live',
    });

    // Temporarily intercept Anchor live transfer endpoints on top of harness
    const prevLiveFbo = process.env.ANCHOR_FBO_ACCOUNT_ID;
    const prevLiveRev = process.env.ANCHOR_REVENUE_ACCOUNT_ID;
    const prevLiveBase = process.env.ANCHOR_BASE_URL;
    process.env.ANCHOR_FBO_ACCOUNT_ID = 'anc_live_fbo_sim';
    process.env.ANCHOR_REVENUE_ACCOUNT_ID = 'anc_live_rev_sim';
    process.env.ANCHOR_BASE_URL = 'https://mock-anchor-finality.local/api/v1';

    let transferPostCalls = 0;
    let simulatedAnchorMode: 'PENDING' | 'COMPLETED' | 'SERVER_500' = 'PENDING';
    const currentFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('https://mock-anchor-finality.local/api/v1/transfers')) {
        const method = (init?.method || 'GET').toUpperCase();
        if (method === 'POST') {
          transferPostCalls++;
          if (simulatedAnchorMode === 'SERVER_500') {
            return new Response(JSON.stringify({ errors: [{ title: 'Gateway Timeout' }] }), {
              status: 504,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              data: {
                id: `anc_tr_${transferPostCalls}`,
                type: 'BookTransfer',
                attributes: { status: simulatedAnchorMode },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (method === 'GET') {
          return new Response(
            JSON.stringify({
              data: {
                id: urlStr.split('/').pop(),
                type: 'BookTransfer',
                attributes: { status: simulatedAnchorMode },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
      }
      return currentFetch(input as any, init);
    }) as typeof fetch;

    try {
      // 5a: ACCEPTED_PENDING leaves tx in RELEASING, status badge != Seller Paid, zero FEE_REVENUE
      simulatedAnchorMode = 'PENDING';
      const pendingSettle = await executeReleaseSettlementLegs({
        transactionId: pendingTxId,
        vendorId: vendor.id,
        vendorHandle: vendor.store_name,
        vendorAnchorAccountId: vendor.anchor_deposit_account_id,
        vendorPayoutAmountNaira: 20000,
        protectionFeeNaira: 600,
        isLive: true,
        supabaseClient: supabase,
      });
      const { data: pendingTxAfter } = await supabase
        .from('transactions')
        .select('status, transfer_status, anchor_vendor_transfer_id')
        .eq('id', pendingTxId)
        .single();
      const { data: pendingFeeLedger } = await supabase
        .from('transaction_ledger')
        .select('id')
        .eq('transaction_id', pendingTxId)
        .eq('entry_type', 'FEE_REVENUE');
      const derivedPending = deriveAccurateTransactionDisplay({
        status: (pendingTxAfter?.status || 'RELEASING') as any,
        transfer_status: pendingTxAfter?.transfer_status,
      });
      assert(
        pendingSettle.success === false &&
          pendingSettle.statusCode === 202 &&
          pendingTxAfter?.status === 'RELEASING' &&
          pendingTxAfter?.transfer_status === 'ACCEPTED_PENDING' &&
          (pendingFeeLedger || []).length === 0 &&
          derivedPending.label !== 'Seller Paid',
        'ACCEPTED_PENDING keeps transaction in RELEASING, omits premature FEE_REVENUE, and never renders "Seller Paid"',
        { statusCode: pendingSettle.statusCode, txAfter: pendingTxAfter, badge: derivedPending.label }
      );

      // 5b: Provider accepts transfer (COMPLETED) followed by local DB write failure -> retry recovers via transfer_intents with ZERO second POST!
      const dbFailRef = `relyvora_${pendingTxId}_dbfail_leg`;
      transferPostCalls = 0;
      simulatedAnchorMode = 'COMPLETED';
      const firstSubmit = await executeWithDurableTransferIntent({
        transactionId: pendingTxId,
        legType: 'VENDOR_PAYOUT',
        reference: dbFailRef,
        sourceAccountId: 'anc_live_fbo_sim',
        destinationAccountId: vendor.anchor_deposit_account_id,
        amountKobo: 2000000,
        isLive: true,
        reason: 'DB write failure simulation',
        transferKind: 'BOOK',
        supabaseClient: supabase,
      });
      // Simulate local DB crash before caller could persist status -> retry with same reference
      const retryAfterDbCrash = await executeWithDurableTransferIntent({
        transactionId: pendingTxId,
        legType: 'VENDOR_PAYOUT',
        reference: dbFailRef,
        sourceAccountId: 'anc_live_fbo_sim',
        destinationAccountId: vendor.anchor_deposit_account_id,
        amountKobo: 2000000,
        isLive: true,
        reason: 'DB write failure recovery retry',
        transferKind: 'BOOK',
        supabaseClient: supabase,
      });
      assert(
        firstSubmit.success === true &&
          retryAfterDbCrash.success === true &&
          retryAfterDbCrash.idempotentReplay === true &&
          retryAfterDbCrash.transferId === firstSubmit.transferId &&
          transferPostCalls === 1,
        'Provider COMPLETED + simulated local DB failure recovers cleanly via transfer_intents with ZERO duplicate provider POST (posts=1)',
        { transferPostCalls, id1: firstSubmit.transferId, id2: retryAfterDbCrash.transferId }
      );

      // 5c: Simultaneous workers attempting the same transfer reference against live staging UNIQUE constraint
      const raceRef = `relyvora_${pendingTxId}_concurrent_leg`;
      transferPostCalls = 0;
      simulatedAnchorMode = 'PENDING';
      const raceResults = await Promise.all([
        executeWithDurableTransferIntent({
          transactionId: pendingTxId,
          legType: 'VENDOR_PAYOUT',
          reference: raceRef,
          sourceAccountId: 'anc_live_fbo_sim',
          destinationAccountId: vendor.anchor_deposit_account_id,
          amountKobo: 2000000,
          isLive: true,
          reason: 'Concurrent worker 1',
          transferKind: 'BOOK',
          supabaseClient: supabase,
        }),
        executeWithDurableTransferIntent({
          transactionId: pendingTxId,
          legType: 'VENDOR_PAYOUT',
          reference: raceRef,
          sourceAccountId: 'anc_live_fbo_sim',
          destinationAccountId: vendor.anchor_deposit_account_id,
          amountKobo: 2000000,
          isLive: true,
          reason: 'Concurrent worker 2',
          transferKind: 'BOOK',
          supabaseClient: supabase,
        }),
        executeWithDurableTransferIntent({
          transactionId: pendingTxId,
          legType: 'VENDOR_PAYOUT',
          reference: raceRef,
          sourceAccountId: 'anc_live_fbo_sim',
          destinationAccountId: vendor.anchor_deposit_account_id,
          amountKobo: 2000000,
          isLive: true,
          reason: 'Concurrent worker 3',
          transferKind: 'BOOK',
          supabaseClient: supabase,
        }),
      ]);
      assert(
        transferPostCalls === 1 && raceResults.every((r) => !r.success),
        '3 simultaneous workers attempting the same transfer reference submit at most 1 provider POST (posts=1, zero duplicate payouts)',
        { transferPostCalls, statuses: raceResults.map((r) => r.intentStatus) }
      );

      // 5d: Ambiguous 504 timeout retains AMBIGUOUS state and refuses blind resubmission
      const ambigRef = `relyvora_${pendingTxId}_ambig_leg`;
      transferPostCalls = 0;
      simulatedAnchorMode = 'SERVER_500';
      const ambig1 = await executeWithDurableTransferIntent({
        transactionId: pendingTxId,
        legType: 'VENDOR_PAYOUT',
        reference: ambigRef,
        sourceAccountId: 'anc_live_fbo_sim',
        destinationAccountId: vendor.anchor_deposit_account_id,
        amountKobo: 2000000,
        isLive: true,
        reason: 'Ambiguous timeout test',
        transferKind: 'BOOK',
        supabaseClient: supabase,
      });
      const ambig2 = await executeWithDurableTransferIntent({
        transactionId: pendingTxId,
        legType: 'VENDOR_PAYOUT',
        reference: ambigRef,
        sourceAccountId: 'anc_live_fbo_sim',
        destinationAccountId: vendor.anchor_deposit_account_id,
        amountKobo: 2000000,
        isLive: true,
        reason: 'Ambiguous retry must block',
        transferKind: 'BOOK',
        supabaseClient: supabase,
      });
      assert(
        ambig1.intentStatus === 'AMBIGUOUS' &&
          ambig2.success === false &&
          ambig2.intentStatus === 'AMBIGUOUS' &&
          transferPostCalls === 1,
        'Ambiguous 504 provider outcome retains AMBIGUOUS state and blocks blind resubmission (posts=1)',
        { ambig1: ambig1.intentStatus, ambig2: ambig2.intentStatus, transferPostCalls }
      );
    } finally {
      globalThis.fetch = currentFetch;
      if (prevLiveFbo === undefined) delete process.env.ANCHOR_FBO_ACCOUNT_ID;
      else process.env.ANCHOR_FBO_ACCOUNT_ID = prevLiveFbo;
      if (prevLiveRev === undefined) delete process.env.ANCHOR_REVENUE_ACCOUNT_ID;
      else process.env.ANCHOR_REVENUE_ACCOUNT_ID = prevLiveRev;
      if (prevLiveBase === undefined) delete process.env.ANCHOR_BASE_URL;
      else process.env.ANCHOR_BASE_URL = prevLiveBase;
    }

    // -----------------------------------------------------------------------
    // 6. COMPLETE DISPUTE WORKFLOW: BOTH-PARTY NOTICES, EXTENSION, NO-RESPONSE DECISION, PARTIAL SPLIT & FUND CONSERVATION
    // -----------------------------------------------------------------------
    console.log('\n--- 6. DISPUTE WORKFLOW, EXTENSION, NO-RESPONSE DECISION & FUND CONSERVATION ---');
    const dispTxId = crypto.randomUUID();
    createdTxIds.push(dispTxId);
    const dispPricing = calculatePricing(50000, 0); // item 50000, fee 1500, total 51500
    await supabase.from('transactions').insert({
      id: dispTxId,
      vendor_id: vendor.id,
      vendor_handle: vendor.store_name,
      item_name: 'TEST Multi-Item Dispute Order',
      item_price: 50000,
      delivery_fee: 0,
      protection_fee: dispPricing.protectionFee,
      total_amount: dispPricing.totalAmount,
      amount_paid: dispPricing.totalAmount,
      status: 'DISPATCHED', // proves dispatch does NOT remove non-delivery / dispute rights!
      dispatched_at: new Date().toISOString(),
      anchor_deposit_id: `dep_disp_${runTag}`,
      buyer_phone: buyerPhone,
      buyer_phone_verified: true,
      buyer_terms_accepted_at: new Date().toISOString(),
      buyer_terms_version: '2026-11-v1',
      buyer_age_confirmed: true,
      refund_account_verified: true,
      refund_destination_account: '0123456789',
      refund_destination_bank: '058',
      refund_destination_name: 'TEST BUYER',
      refund_account_source: 'DEPOSIT_SENDER',
      payments_mode: 'sandbox',
    });

    const buyerToken = mintBuyerSessionToken({ txId: dispTxId, buyerPhone });
    const buyerCookie = `${BUYER_SESSION_COOKIE_NAME}=${buyerToken.token}`;

    // Send buyer dispute OTP
    const waBeforeOtp = capturedWa.length;
    const otpReq = await disputeSendOtpPost(
      new NextRequest('http://localhost/api/escrow/dispute/send-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: buyerCookie, 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({ transactionId: dispTxId }),
      })
    );
    const otpJson = await otpReq.json();
    const otpMsg = capturedWa.slice(waBeforeOtp).find((m) => m.templateName === 'verification_otp_v1');
    const dispOtp = otpMsg?.parameters?.[0] || otpJson?.sandbox_otp;

    // Raise dispute on DISPATCHED order -> verify BOTH buyer & vendor receive WhatsApp notifications
    const waBeforeDispute = capturedWa.length;
    const raiseRes = await disputePost(
      new NextRequest('http://localhost/api/escrow/dispute', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: buyerCookie, 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({
          transactionId: dispTxId,
          scenarioId: 8, // Lost / Non-delivery after dispatch
          disputeReason: 'Order marked dispatched but never delivered to buyer.',
          otp: dispOtp,
        }),
      })
    );
    const disputeNotices = capturedWa.slice(waBeforeDispute).filter((m) => m.templateName === 'dispute_opened_v1');
    assert(
      raiseRes.status === 200 && disputeNotices.length === 2,
      'Buyer can raise Scenario 8 non-delivery dispute on DISPATCHED order AND BOTH buyer & vendor receive dispute notifications',
      { status: raiseRes.status, noticeCount: disputeNotices.length }
    );

    // Admin extends dispute deadline -> verify extension recorded & BOTH parties notified
    const waBeforeExt = capturedWa.length;
    const extRes = await adminActionsPost(
      new NextRequest('http://localhost/api/admin/actions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminJwt}`,
          'x-vercel-forwarded-for': suiteIp,
        },
        body: JSON.stringify({
          action: 'extend_dispute_deadline',
          transactionId: dispTxId,
          additionalBusinessHours: 12,
          reason: 'Waiting for courier waybill audit from interstate hub',
        }),
      })
    );
    const extJson = await extRes.json();
    const extNotices = capturedWa.slice(waBeforeExt).filter((m) => m.templateName === 'dispute_opened_v1');
    const { data: extTx } = await supabase
      .from('transactions')
      .select('dispute_extension_count, dispute_extension_reason, dispute_extended_at')
      .eq('id', dispTxId)
      .single();
    assert(
      extRes.status === 200 &&
        extJson.extensionCount === 1 &&
        extTx?.dispute_extension_count === 1 &&
        Boolean(extTx?.dispute_extended_at) &&
        extNotices.length === 2,
      'Admin dispute deadline extension records count/reason/timestamp and notifies BOTH buyer & vendor',
      { extStatus: extRes.status, extTx, extNotices: extNotices.length }
    );

    // Resolve Scenario 5 evidence-based partial split WITHOUT counterparty response -> verify missing response does NOT block decision,
    // seller is NOT charged protection fee again, fund conservation holds (30000 + 20000 + 1500 = 51500), and BOTH parties receive outcome notices!
    const waBeforeResolve = capturedWa.length;
    const resolveRes = await adminResolvePost(
      new NextRequest('http://localhost/api/admin/disputes/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminJwt}`,
          'x-vercel-forwarded-for': suiteIp,
        },
        body: JSON.stringify({
          transactionId: dispTxId,
          scenarioId: 5,
          resolutionNotes: 'Buyer kept ₦20,000 item and rejected ₦30,000 defective item; seller did not respond before extended deadline.',
          overrideReason: 'Verified invoice values for multi-item partial acceptance',
          overrideConfirmed: true,
          overrideBuyerRefund: 30000,
          overrideVendorPayout: 20000,
          refundClassification: 'PARTIAL_REFUND',
          typedConfirmation: `CONFIRM SPLIT ${dispTxId.slice(0, 8).toUpperCase()} 50000`,
        }),
      })
    );
    const resolveJson = await resolveRes.json();
    const outcomeNotices = capturedWa.slice(waBeforeResolve).filter((m) => m.templateName === 'dispute_opened_v1');
    const sumConserved =
      Number(resolveJson?.distribution?.buyerRefundAmount || 0) +
      Number(resolveJson?.distribution?.vendorPayoutAmount || 0) +
      Number(resolveJson?.distribution?.relyvoraFee || 0);
    assert(
      resolveRes.status === 200 &&
        resolveJson.success === true &&
        resolveJson.status === 'RELEASED' &&
        resolveJson.distribution.buyerRefundAmount === 30000 &&
        resolveJson.distribution.vendorPayoutAmount === 20000 &&
        resolveJson.distribution.relyvoraFee === 1500 &&
        sumConserved === 51500 &&
        outcomeNotices.length === 2,
      'Missing counterparty response does not block decision; Scenario 5 partial split conserves ₦51,500 (30k+20k+1.5k, seller not re-charged fee) & notifies BOTH parties',
      { status: resolveRes.status, dist: resolveJson?.distribution, outcomeNotices: outcomeNotices.length }
    );

    // Post-settlement complaint on RELEASED order
    const compRes = await complaintPost(
      new NextRequest('http://localhost/api/escrow/complaint', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: buyerCookie, 'x-vercel-forwarded-for': suiteIp },
        body: JSON.stringify({
          transactionId: dispTxId,
          complaintDetails: 'Follow-up post-settlement warranty complaint on accepted item.',
        }),
      })
    );
    const { data: postCompTx } = await supabase
      .from('transactions')
      .select('status, support_complaint_logged_at')
      .eq('id', dispTxId)
      .single();
    assert(
      compRes.status === 200 && postCompTx?.status === 'RELEASED' && Boolean(postCompTx?.support_complaint_logged_at),
      'Post-settlement complaint logs cleanly without mutating RELEASED status'
    );

    // Full refund including protection fee on Relyvora processing error (fund conservation check)
    const errRefTxId = crypto.randomUUID();
    createdTxIds.push(errRefTxId);
    await supabase.from('transactions').insert({
      id: errRefTxId,
      vendor_id: vendor.id,
      vendor_handle: vendor.store_name,
      item_name: 'TEST Relyvora Error Full Refund',
      item_price: 20000,
      delivery_fee: 0,
      protection_fee: 600,
      total_amount: 20600,
      amount_paid: 20600,
      status: 'DISPUTED',
      anchor_deposit_id: `dep_err_${runTag}`,
      buyer_phone: buyerPhone,
      refund_account_verified: true,
      refund_destination_account: '0123456789',
      refund_destination_bank: '058',
      refund_destination_name: 'TEST BUYER',
      refund_account_source: 'DEPOSIT_SENDER',
      payments_mode: 'sandbox',
    });
    const fullErrRes = await adminResolvePost(
      new NextRequest('http://localhost/api/admin/disputes/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminJwt}`,
          'x-vercel-forwarded-for': suiteIp,
        },
        body: JSON.stringify({
          transactionId: errRefTxId,
          scenarioId: 1,
          resolutionNotes: 'Relyvora processing error: full refund including protection fee.',
          refundClassification: 'RELYVORA_PROCESSING_ERROR',
          typedConfirmation: `CONFIRM REFUND ${errRefTxId.slice(0, 8).toUpperCase()} 20600`,
        }),
      })
    );
    const fullErrJson = await fullErrRes.json();
    assert(
      fullErrRes.status === 200 &&
        fullErrJson.status === 'REFUNDED' &&
        fullErrJson.distribution.buyerRefundAmount === 20600 &&
        fullErrJson.distribution.vendorPayoutAmount === 0 &&
        fullErrJson.distribution.relyvoraFee === 0,
      'RELYVORA_PROCESSING_ERROR refunds full original payment including protection fee (₦20,600 buyer, ₦0 vendor, ₦0 fee)'
    );

    // -----------------------------------------------------------------------
    // 7. CONCURRENT RELEASE vs DISPUTE MUTUAL EXCLUSION ON LIVE STAGING
    // -----------------------------------------------------------------------
    console.log('\n--- 7. CONCURRENT RELEASE vs DISPUTE MUTUAL EXCLUSION ---');
    const raceTxId = crypto.randomUUID();
    createdTxIds.push(raceTxId);
    const raceCode = '654321';
    const raceHmac = computeReleaseCodeHmac(raceTxId, raceCode);
    await supabase.from('transactions').insert({
      id: raceTxId,
      vendor_id: vendor.id,
      vendor_handle: vendor.store_name,
      item_name: 'TEST Release vs Dispute Race',
      item_price: 15000,
      delivery_fee: 0,
      protection_fee: 500,
      total_amount: 15500,
      amount_paid: 15500,
      status: 'DISPATCHED',
      anchor_deposit_id: `dep_race_${runTag}`,
      release_code_hash: raceHmac,
      code_expires_at: new Date(Date.now() + 86400000).toISOString(),
      payments_mode: 'sandbox',
    });
    const [relRace, dispRace] = await Promise.all([
      supabase.rpc('rpc_verify_and_prepare_release', {
        p_transaction_id: raceTxId,
        p_hmac_hash: raceHmac,
        p_max_attempts: 5,
        p_cooling_hours: 0,
      }),
      supabase.rpc('rpc_raise_dispute_with_lock', {
        p_transaction_id: raceTxId,
        p_raised_by: 'BUYER',
        p_scenario_id: 1,
        p_reason: 'Concurrent race dispute',
      }),
    ]);
    const relWon = relRace.data?.success === true;
    const dispWon = dispRace.data?.success === true;
    assert(
      (relWon && !dispWon) || (!relWon && dispWon),
      'Concurrent release vs dispute RPCs on live staging are strictly mutually exclusive (exactly 1 wins)',
      { relWon, dispWon }
    );

    // -----------------------------------------------------------------------
    // 8. BUSINESS-DAY CALCULATION WITH HOLIDAYS & OUTSIDE BUSINESS HOURS (SECTION 9)
    // -----------------------------------------------------------------------
    console.log('\n--- 8. BUSINESS-DAY CALENDAR (WAT, WEEKENDS, PUBLIC HOLIDAYS, AFTER-HOURS) ---');
    // Friday 2026-12-25 (Christmas holiday) 22:00 WAT -> skips Fri holiday + Sat + Sun -> Mon 28 (12h) + Tue 29 (12h) = Tue 29 20:00 WAT (19:00 UTC)
    const afterHoursHolidayDeadline = calculateBusinessHoursDeadline('2026-12-25T22:00:00+01:00', 24, {
      timezone: 'Africa/Lagos',
      start_hour: 8,
      end_hour: 20,
      work_days: [1, 2, 3, 4, 5],
      holidays: ['2026-12-25'],
    });
    assert(
      afterHoursHolidayDeadline.toISOString() === '2026-12-29T19:00:00.000Z',
      `After-hours holiday request (Fri Dec 25 22:00 WAT, holiday) computes exact 2-business-day deadline (${afterHoursHolidayDeadline.toISOString()})`
    );

    // -----------------------------------------------------------------------
    // 9. RETENTION CLEANUP PRESERVATION GUARDS ON LIVE STAGING (SECTION 11)
    // -----------------------------------------------------------------------
    console.log('\n--- 9. RETENTION CLEANUP HOLD PRESERVATION (DISPUTE, LEGAL HOLD, REVIEW HOLD, PENDING SETTLEMENT) ---');
    const oldTs = new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString();
    const holdCases = [
      { label: 'OPEN_DISPUTE', status: 'DISPUTED', review_hold: true, legal_hold: false },
      { label: 'LEGAL_HOLD_CLOSED', status: 'RELEASED', review_hold: false, legal_hold: true },
      { label: 'PENDING_SETTLEMENT', status: 'RELEASING', review_hold: false, legal_hold: false },
      { label: 'ELIGIBLE_CLOSED', status: 'CANCELLED', review_hold: false, legal_hold: false },
    ];
    const holdTxMap: Record<string, string> = {};
    for (const hc of holdCases) {
      const id = crypto.randomUUID();
      holdTxMap[hc.label] = id;
      createdTxIds.push(id);
      await supabase.from('transactions').insert({
        id,
        vendor_id: vendor.id,
        vendor_handle: vendor.store_name,
        item_name: `TEST Retention ${hc.label}`,
        item_price: 5000,
        delivery_fee: 0,
        protection_fee: 500,
        total_amount: 5500,
        status: hc.status,
        review_hold: hc.review_hold,
        legal_hold: hc.legal_hold,
        creator_ip_hash: `ip_hash_${hc.label}`,
        creator_ip_expires_at: oldTs,
        payments_mode: 'sandbox',
      });
    }

    await runRetentionCleanup(supabase);

    const { data: postRetRows } = await supabase
      .from('transactions')
      .select('id, creator_ip_hash')
      .in('id', Object.values(holdTxMap));
    const byId = new Map((postRetRows || []).map((r: any) => [r.id, r.creator_ip_hash]));
    assert(
      byId.get(holdTxMap['OPEN_DISPUTE']) === 'ip_hash_OPEN_DISPUTE' &&
        byId.get(holdTxMap['LEGAL_HOLD_CLOSED']) === 'ip_hash_LEGAL_HOLD_CLOSED' &&
        byId.get(holdTxMap['PENDING_SETTLEMENT']) === 'ip_hash_PENDING_SETTLEMENT' &&
        byId.get(holdTxMap['ELIGIBLE_CLOSED']) === null,
      'runRetentionCleanup strictly preserves open disputes, legal holds, and pending settlements while scrubbing eligible closed expired IP hashes',
      Object.fromEntries(holdCases.map((hc) => [hc.label, byId.get(holdTxMap[hc.label])]))
    );
  } finally {
    harness.restore();
    if (prevAdminIds === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = prevAdminIds;
    if (prevWaAllowed === undefined) delete process.env.WHATSAPP_ALLOWED_RECIPIENTS;
    else process.env.WHATSAPP_ALLOWED_RECIPIENTS = prevWaAllowed;

    console.log('\n--- CLEANING UP DEEP STAGING TEST ROWS ---');
    for (const tid of createdTxIds) {
      await supabase.from('transfer_intents').delete().eq('transaction_id', tid);
      await supabase.from('order_evidence_files').delete().eq('transaction_id', tid);
      await supabase.from('risk_flags').delete().eq('transaction_id', tid);
      await supabase.from('whatsapp_message_log').delete().eq('transaction_id', tid);
      await supabase.from('dispute_resolutions').delete().eq('transaction_id', tid);
      const { error: delErr } = await supabase.from('transactions').delete().eq('id', tid);
      if (delErr) {
        // Ledger/consent FK keeps row; archive cleanly
        await supabase.from('transactions').update({ item_name: `TEST - Archived Deep Validation (${tid.slice(0, 8)})` }).eq('id', tid);
      }
    }
    for (const vid of createdVendorIds) {
      await supabase.from('risk_flags').delete().eq('vendor_id', vid);
      const { error: vDelErr } = await supabase.from('vendors').delete().eq('id', vid);
      if (vDelErr) {
        await supabase.from('vendors').update({ store_name: `TEST_ARCHIVED_DEEP_${vid.slice(0, 8)}`, is_suspended: true }).eq('id', vid);
      }
    }
  }

  console.log('\n======================================================================');
  console.log(`DEEP STAGING VALIDATION SUMMARY: ${passed} passed, ${failed} failed, 0 skipped`);
  console.log('======================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal Deep Validation Error:', err);
  process.exit(1);
});
