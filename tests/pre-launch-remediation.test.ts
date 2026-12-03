/**
 * Relyvora Pre-Launch Legal, Financial, Security & Operational Remediation Test Suite
 *
 * Covers the remediation deliverables across Phases A–H without modifying live production
 * or executing real financial transfers.
 */

import fs from 'fs';
import crypto from 'crypto';
import nextConfig from '../next.config.mjs';
import { NextRequest } from 'next/server';

import {
  getAnchorFboAccountId,
  getAnchorRevenueAccountId,
  isAnchorLiveCredentialsConfigured,
} from '../lib/anchor';
import { executeWithDurableTransferIntent } from '../lib/transferIntents';
import { deriveAccurateTransactionDisplay } from '../lib/transactionStatus';
import { calculatePricing } from '../lib/pricing';
import {
  DISPUTE_SCENARIOS,
  calculateBusinessHoursDeadline,
  getScenarioById,
} from '../lib/disputeScenarios';
import { computeVendorEffectiveTierLimits } from '../lib/safetyLimits';
import { hashRateLimitKey } from '../lib/rateLimit';
import { hashWhatsappPhone } from '../lib/whatsapp';
import { encryptRefundAccount, decryptRefundAccount, resolveVerifiedRefundDestination } from '../lib/refundDestination';
import { AUTHORITATIVE_POLICY_VERSIONS } from '../lib/policyVersions';
import { buildAdminDisputeStepUpTargetParams, issueStepUpGrant } from '../lib/stepUpAuth';

import { POST as createLinkPost } from '../app/api/escrow/create-link/route';
import { POST as consentPost } from '../app/api/escrow/[id]/consent/route';
import { POST as confirmPaymentPost } from '../app/api/escrow/confirm-payment/route';
import { POST as cancelPost } from '../app/api/escrow/cancel/route';
import { POST as reissuePost } from '../app/api/escrow/reissue-code/route';
import { POST as resolveDisputePost } from '../app/api/admin/disputes/resolve/route';
import { POST as waitlistPost } from '../app/api/vendor/waitlist/route';
import { POST as onboardingPost } from '../app/api/vendor/onboarding/route';
import { POST as complaintPost } from '../app/api/escrow/complaint/route';
import { POST as anchorWebhookPost } from '../app/api/webhooks/anchor/route';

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

type MockTableRow = Record<string, any>;

function createMockSupabase(initialTables?: Record<string, MockTableRow[]>, rpcImpl?: (fn: string, args: any) => any) {
  const db: Record<string, MockTableRow[]> = {
    vendors: [],
    transactions: [],
    transfer_intents: [],
    transaction_ledger: [],
    dispute_resolutions: [],
    admin_audit_log: [],
    legal_consent_log: [],
    webhook_events: [],
    deposits: [],
    system_settings: [
      { key: 'checkout_enabled', value: true },
      { key: 'payouts_enabled', value: true },
      { key: 'max_order_ngn', value: null },
      { key: 'max_daily_vendor_volume_ngn', value: null },
      { key: 'vendor_allowlist_mode', value: false },
      { key: 'kyc_enabled', value: true },
      { key: 'release_code_template_approved', value: true },
      { key: 'launch_status', value: 'live' },
      { key: 'tier1_order_limit_ngn', value: 2500000 },
      { key: 'tier_upgrade_threshold', value: 5 },
      {
        key: 'tier_config',
        value: {
          tiers: {
            NEW: { per_order_cap_ngn: 2500000, daily_volume_cap_ngn: 5000000 },
            ESTABLISHED: { per_order_cap_ngn: 10000000, daily_volume_cap_ngn: 20000000 },
            TRUSTED: { per_order_cap_ngn: null, daily_volume_cap_ngn: null },
          },
          promotion: { established_min_completed_orders: 5, established_min_days_since_first_order: 14, established_max_disputes: 0 },
        },
      },
      { key: 'refund_fee_rules_config', value: { policy_version: '2026-11-v1', retain_fee_on_dispute_refund: true, refund_fee_on_relyvora_error: true, refund_fee_on_vendor_cancel: true } },
      { key: 'delivery_window_config', value: { same_city_days: 3, interstate_days: 7, grace_days: 3, hard_max_days: 14, dispatch_deadline_days: 3, interstate_dispatch_deadline_days: 7, reminder_hours_before_expiry: 24 } },
      { key: 'dispatch_proof_config', value: { require_upload: true, require_courier_name: true, require_courier_phone: true, require_tracking_for_interstate: true } },
      { key: 'payout_safety_config', value: { name_match_min_score: 0.7, settlement_change_wait_hours: 48, require_whatsapp_confirm_on_bank_change: true } },
      { key: 'cooling_window_config', value: { hours_by_tier: { NEW: 2, ESTABLISHED: 0, TRUSTED: 0 }, high_value_cooling_hours: 2, notify_buyer_on_code_use: true } },
      { key: 'retention_and_storage_config', value: { evidence_retention_days: 180, ip_hash_retention_days: 90, whatsapp_message_log_retention_days: 180, max_image_bytes: 10485760, max_video_bytes: 26214400, signed_url_ttl_seconds: 300 } },
      { key: 'order_lifecycle_config', value: { payment_expiry_hours: 24, stuck_settlement_minutes: 15, refund_fee_on_vendor_cancel: true } },
      { key: 'risk_engine_config', value: { review_hold_threshold: 3, block_threshold: 6, amount_review_threshold_ngn: 500000, near_cap_ratio_min: 0.85, velocity_window_minutes: 60, velocity_max_orders: 5, repeat_pair_window_hours: 24, repeat_pair_max_orders: 3, spike_multiplier: 3, spike_min_baseline_ngn: 50000, ip_hash_retention_hours: 72, weights: {} } },
      { key: 'admin_safety_config', value: { session_max_age_minutes: 15, high_value_confirm_threshold_ngn: 500000, require_typed_confirmation: true, alert_on_every_admin_action: false } },
      { key: 'dispute_policy_config', value: { timezone: 'Africa/Lagos', start_hour: 8, end_hour: 20, work_days: [1, 2, 3, 4, 5], holidays: [] } },
    ],
    vendor_waitlist: [],
    order_evidence_files: [],
    rate_limit_buckets: [],
    whatsapp_message_log: [],
    risk_flags: [],
    ...(initialTables || {}),
  };

  function makeQuery(table: string) {
    const filters: Array<(row: MockTableRow) => boolean> = [];
    let pendingAction: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: any = null;
    let limitNum: number | null = null;
    let orderCol: string | null = null;
    let orderAsc = true;

    const run = async (): Promise<{ data: any; error: any; count?: number }> => {
      const rows = db[table] || (db[table] = []);
      if (pendingAction === 'insert') {
        const items = (Array.isArray(payload) ? payload : [payload]).map((r) => ({
          id: r.id || crypto.randomUUID(),
          created_at: r.created_at || new Date().toISOString(),
          ...r,
        }));
        rows.push(...items);
        return { data: items.length === 1 ? items[0] : items, error: null };
      }
      if (pendingAction === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const resultRows: MockTableRow[] = [];
        for (const item of items) {
          const existingIdx = rows.findIndex(
            (r) =>
              (item.reference && r.reference === item.reference) ||
              (item.email && r.email === item.email) ||
              (item.event_id && r.event_id === item.event_id) ||
              (item.id && r.id === item.id)
          );
          if (existingIdx >= 0) {
            rows[existingIdx] = { ...rows[existingIdx], ...item };
            resultRows.push(rows[existingIdx]);
          } else {
            const newRow = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
            rows.push(newRow);
            resultRows.push(newRow);
          }
        }
        return { data: resultRows.length === 1 ? resultRows[0] : resultRows, error: null };
      }

      let matched = rows.filter((r) => filters.every((fn) => fn(r)));

      if (pendingAction === 'update') {
        for (const r of matched) {
          Object.assign(r, payload);
        }
        return { data: matched, error: null };
      }

      if (pendingAction === 'delete') {
        db[table] = rows.filter((r) => !filters.every((fn) => fn(r)));
        return { data: matched, error: null };
      }

      if (orderCol) {
        matched = [...matched].sort((a, b) => {
          const av = a[orderCol!] ?? '';
          const bv = b[orderCol!] ?? '';
          return orderAsc ? (av > bv ? 1 : -1) : (av < bv ? 1 : -1);
        });
      }
      if (limitNum !== null) matched = matched.slice(0, limitNum);
      return { data: matched, error: null, count: matched.length };
    };

    const chain: any = {
      select() {
        return chain;
      },
      insert(data: any) {
        pendingAction = 'insert';
        payload = data;
        return chain;
      },
      upsert(data: any) {
        pendingAction = 'upsert';
        payload = data;
        return chain;
      },
      update(data: any) {
        pendingAction = 'update';
        payload = data;
        return chain;
      },
      delete() {
        pendingAction = 'delete';
        return chain;
      },
      eq(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return chain;
      },
      neq(col: string, val: any) {
        filters.push((r) => r[col] !== val);
        return chain;
      },
      in(col: string, vals: any[]) {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      lt(col: string, val: any) {
        filters.push((r) => r[col] < val);
        return chain;
      },
      gte(col: string, val: any) {
        filters.push((r) => r[col] >= val);
        return chain;
      },
      is(col: string, val: any) {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return chain;
      },
      not(col: string, op: string, val: any) {
        if (op === 'is' && val === null) filters.push((r) => r[col] != null);
        return chain;
      },
      or() {
        return chain;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return chain;
      },
      limit(n: number) {
        limitNum = n;
        return chain;
      },
      async maybeSingle() {
        const res = await run();
        const item = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
        return { data: item, error: res.error };
      },
      async single() {
        const res = await run();
        const item = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
        return { data: item, error: res.error };
      },
      then(onFulfilled: any, onRejected: any) {
        return run().then(onFulfilled, onRejected);
      },
    };
    return chain;
  }

  return {
    db,
    client: {
      from: (table: string) => makeQuery(table),
      auth: {
        admin: {
          async getUserById() {
            return { data: { user: { id: 'usr_vendor_1', email: 'seller@example.com', email_confirmed_at: new Date().toISOString(), user_metadata: {} } }, error: null };
          },
          async updateUserById() {
            return { data: {}, error: null };
          },
        },
        async getUser() {
          return { data: { user: { id: 'usr_vendor_1', email: 'seller@example.com', email_confirmed_at: new Date().toISOString() } }, error: null };
        },
      },
      async rpc(fn: string, args: any) {
        if (fn === 'rpc_check_rate_limit') {
          return { data: { allowed: true, remaining: 9, reset_at: new Date(Date.now() + 60000).toISOString() }, error: null };
        }
        if (rpcImpl) return rpcImpl(fn, args);
        return { data: null, error: null };
      },
    } as any,
  };
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA PRE-LAUNCH REMEDIATION & POLICY ALIGNMENT TEST SUITE');
  console.log('======================================================================\n');

  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://mock-project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key_remediation_123456';
    process.env.RELEASE_CODE_PEPPER = 'test_pepper_secret_for_remediation_suite';
    process.env.ADMIN_SESSION_SECRET = 'test_admin_secret_remediation_1234567890';
    process.env.PAYMENTS_MODE = 'sandbox';
    process.env.NEXT_PUBLIC_PAYMENTS_MODE = 'sandbox';

    // -----------------------------------------------------------------------
    // 1. ANCHOR ENV ISOLATION & CREDENTIAL FAIL-CLOSED CHECKS (Phase A)
    // -----------------------------------------------------------------------
    console.log('--- 1. ANCHOR ACCOUNT ISOLATION & LIVE CREDENTIAL GATES ---');
    process.env.PAYMENTS_MODE = 'live';
    delete process.env.ANCHOR_SECRET_KEY;
    delete process.env.ANCHOR_FBO_ACCOUNT_ID;
    delete process.env.ANCHOR_REVENUE_ACCOUNT_ID;
    assert(
      !isAnchorLiveCredentialsConfigured().ok,
      'isAnchorLiveCredentialsConfigured() returns ok:false when ANCHOR_FBO_ACCOUNT_ID / ANCHOR_REVENUE_ACCOUNT_ID / ANCHOR_SECRET_KEY are missing'
    );
    let fboThrew = false;
    try {
      getAnchorFboAccountId();
    } catch {
      fboThrew = true;
    }
    let revThrew = false;
    try {
      getAnchorRevenueAccountId();
    } catch {
      revThrew = true;
    }
    assert(
      fboThrew && revThrew,
      'getAnchorFboAccountId() & getAnchorRevenueAccountId() throw in live mode instead of falling back to hardcoded staging org IDs'
    );
    process.env.PAYMENTS_MODE = 'sandbox';
    assert(
      Boolean(getAnchorFboAccountId()) && Boolean(getAnchorRevenueAccountId()),
      'Sandbox mode resolves sandbox Anchor FBO and Revenue account IDs cleanly'
    );

    // -----------------------------------------------------------------------
    // 2. DURABLE TRANSFER INTENTS: AMBIGUOUS RETRY GUARD & PENDING/FAILED STATES (Phase A)
    // -----------------------------------------------------------------------
    console.log('\n--- 2. DURABLE TRANSFER INTENTS & STATUS POLLING BEFORE RETRY ---');
    let anchorPostCalls = 0;
    let anchorGetStatusCalls = 0;
    const mockDb = createMockSupabase();
    process.env.ANCHOR_SECRET_KEY = 'anc_live_mock_key_123';
    process.env.ANCHOR_BASE_URL = 'https://api.getanchor.co/api/v1';
    process.env.ANCHOR_WEBHOOK_SECRET = 'anc_wh_mock_123';
    process.env.ANCHOR_FBO_ACCOUNT_ID = 'fbo_live_1';
    process.env.ANCHOR_REVENUE_ACCOUNT_ID = 'rev_live_1';
    process.env.PAYMENTS_MODE = 'live';

    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/v1/transfers') && (!init?.method || init.method === 'GET')) {
        anchorGetStatusCalls++;
        return new Response(
          JSON.stringify({ data: { id: 'trf_existing_123', attributes: { status: 'PENDING' } } }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/api/v1/transfers') && init?.method === 'POST') {
        anchorPostCalls++;
        return new Response(
          JSON.stringify({ data: { id: 'trf_new_999', attributes: { status: 'COMPLETED' } } }),
          { status: 201 }
        );
      }
      return origFetch(url, init);
    }) as typeof fetch;

    mockDb.db.transfer_intents.push({
      id: 'ti_1',
      transaction_id: 'tx_1',
      leg_type: 'VENDOR_PAYOUT',
      reference: 'relyvora_tx_1_leg1_vendor',
      source_account_id: 'fbo_live_1',
      destination_account_id: 'vendor_acc_1',
      amount_kobo: 4500000,
      status: 'ACCEPTED_PENDING',
      anchor_transfer_id: 'trf_existing_123',
      provider_status: 'PENDING',
    });

    const dupGuardRes = await executeWithDurableTransferIntent({
      transactionId: 'tx_1',
      legType: 'VENDOR_PAYOUT',
      reference: 'relyvora_tx_1_leg1_vendor',
      transferKind: 'BOOK',
      sourceAccountId: 'fbo_live_1',
      destinationAccountId: 'vendor_acc_1',
      amountKobo: 4500000,
      isLive: true,
      reason: 'Escrow payout',
      supabaseClient: mockDb.client,
    });
    assert(
      !dupGuardRes.success &&
        dupGuardRes.intentStatus === 'ACCEPTED_PENDING' &&
        anchorGetStatusCalls === 1 &&
        anchorPostCalls === 0,
      'Durable transfer intent queries Anchor status and blocks duplicate transfer when prior leg is ACCEPTED_PENDING'
    );

    globalThis.fetch = origFetch;
    process.env.PAYMENTS_MODE = 'sandbox';

    // -----------------------------------------------------------------------
    // 3. ACCURATE TRANSACTION DISPLAY STATES (Phase B 5.3)
    // -----------------------------------------------------------------------
    console.log('\n--- 3. ACCURATE TRANSACTION STATUS DERIVATION ---');
    assert(
      deriveAccurateTransactionDisplay({ status: 'PARTIALLY_FUNDED' }).label === 'Payment Received (Partial)' &&
        deriveAccurateTransactionDisplay({ status: 'FUNDS_LOCKED' }).label === 'Payment Confirmed' &&
        deriveAccurateTransactionDisplay({ status: 'DISPATCHED' }).label === 'Order Dispatched' &&
        deriveAccurateTransactionDisplay({
          status: 'DISPATCHED',
          code_verified_at: new Date().toISOString(),
          payout_available_at: new Date(Date.now() + 3600_000).toISOString(),
        }).label === 'Delivery Confirmed — Cooling Period' &&
        deriveAccurateTransactionDisplay({ status: 'VENDOR_PAID', transfer_status: 'ACCEPTED_PENDING' }).label ===
          'Settlement Processing' &&
        deriveAccurateTransactionDisplay({ status: 'VENDOR_PAID', transfer_status: 'COMPLETED' }).stage ===
          'SELLER_PAID' &&
        deriveAccurateTransactionDisplay({ status: 'RELEASED', transfer_status: 'FAILED' }).stage ===
          'SETTLEMENT_FAILURE' &&
        deriveAccurateTransactionDisplay({ status: 'RESOLVING', resolution_action: 'FULL_REFUND_BUYER' }).stage ===
          'REFUND_PROCESSING',
      'Status derivation accurately distinguishes Partial, Confirmed, Dispatched, Cooling, Settlement Processing, Seller Paid, Refund Processing, and Failure'
    );

    // -----------------------------------------------------------------------
    // 4. BUSINESS-DAY MON-FRI WAT SLAS & FEE CALCULATION (Phase C & D)
    // -----------------------------------------------------------------------
    console.log('\n--- 4. MON-FRI WAT BUSINESS-DAY SLAS & NO-DOUBLE-CHARGING PRICING ---');
    const scenariosOk = DISPUTE_SCENARIOS.length === 8 && DISPUTE_SCENARIOS.every((s) => s.slaBusinessDays === 2);
    const sc5 = getScenarioById(5);
    // Friday 19:00 WAT + 2 business hours -> skips Sat & Sun (+ 2026-11-09 holiday!), settles Tuesday 09:00 WAT (08:00 UTC)
    const holidayDeadline = calculateBusinessHoursDeadline('2026-11-06T19:00:00+01:00', 2, {
      work_days: [1, 2, 3, 4, 5],
      holidays: ['2026-11-09'],
    });
    assert(
      scenariosOk &&
        Boolean(sc5 && sc5.policyResolution.includes('never an arbitrary 50/50 split')) &&
        holidayDeadline.toISOString().startsWith('2026-11-10T08:00'),
      'Mon-Fri WAT business-day SLA skips weekends & Nigerian public holidays; Scenario 5 has no arbitrary 50/50 rule'
    );

    const pSeparate = calculatePricing(45000, 3000);
    const pIncluded = calculatePricing(45000, 0);
    assert(
      pSeparate.itemPrice === 48000 &&
        pSeparate.deliveryFee === 3000 &&
        pSeparate.protectionFee === 1440 &&
        pSeparate.totalAmount === 49440 &&
        pIncluded.itemPrice === 45000 &&
        pIncluded.protectionFee === 1350 &&
        pIncluded.totalAmount === 46350,
      'Pricing calculator applies 3% (min ₦500) once to agreed order amount (including separate or bundled delivery without double charging)'
    );

    // -----------------------------------------------------------------------
    // 5. EXPLICIT CONSENT, AGE >= 18, PRE-CONSENT HOLD, CANCEL/REISSUE GUARD (Phase B/C/F)
    // -----------------------------------------------------------------------
    console.log('\n--- 5. EXPLICIT CONSENT, VIRTUAL ACCOUNT DEFERRAL & ESCROW INVARIANTS ---');
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const routeMock = createMockSupabase(
      {
        vendors: [
          {
            id: 'v_1',
            user_id: 'usr_vendor_1',
            store_name: '@GadgetStore',
            email: 'seller@example.com',
            kyc_status: 'verified',
            is_allowlisted: true,
            is_suspended: false,
            payout_account_verified: true,
            settlement_account_name_matched: true,
            anchor_deposit_account_id: 'anc_vendor_dep_1',
            tier: 'NEW',
            terms_version: '2026-11-v1',
          },
        ],
      },
      (fn: string, args: any) => {
        if (fn === 'rpc_process_webhook_deposit') {
          const tx = routeMock.db.transactions.find((t) => t.id === args.p_metadata_tx_id);
          if (!tx) return { data: { success: false, status: 'UNMATCHED' }, error: null };
          tx.amount_paid = args.p_amount_naira;
          tx.status = 'FUNDS_LOCKED';
          tx.anchor_deposit_id = args.p_event_id;
          return {
            data: {
              success: true,
              status: 'FUNDS_LOCKED',
              needs_code_issue: true,
              transaction_id: tx.id,
              vendor_id: tx.vendor_id,
              total_deposited: args.p_amount_naira,
              total_due: tx.total_amount,
              excess_amount: 0,
              sender_account_number: '0123456789',
              sender_bank_code: '058',
              sender_name: 'Buyer Test',
            },
            error: null,
          };
        }
        if (fn === 'rpc_admin_prepare_dispute_resolution') {
          if (args.p_scenario_number === 5 && args.p_override_buyer_refund == null && args.p_override_vendor_payout == null) {
            return {
              data: {
                success: false,
                error: 'EVIDENCE_BASED_SPLIT_REQUIRED',
                message: 'Scenario 5 requires evidence-backed override values.',
              },
              error: null,
            };
          }
          const tx = routeMock.db.transactions.find((t) => t.id === args.p_transaction_id);
          if (!tx) {
            return { data: { success: false, error: 'TRANSACTION_NOT_FOUND' }, error: null };
          }
          tx.status = 'RESOLVING';
          return {
            data: {
              success: true,
              transaction_id: tx.id,
              status: 'RESOLVING',
              scenario_number: args.p_scenario_number,
              scenario_name: 'Quality Mismatch',
              resolution_action: 'FULL_REFUND_BUYER',
              refund_classification: 'ORDER_REFUND_FEE_RETAINED',
              buyer_refund_amount: Number(tx.item_price) + Number(tx.delivery_fee || 0),
              vendor_payout_amount: 0,
              relyvora_fee: Number(tx.protection_fee),
              refund_destination_account: '0123456789',
              refund_destination_bank: '058',
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }
    );

    // Intercept Supabase REST + Auth HTTP calls used by getServiceSupabase()/verifyVendorSession inside routes
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('getanchor.co/api/v1/virtual-nubans')) {
        return new Response(
          JSON.stringify({
            data: {
              id: 'vnuban_mock_1',
              attributes: {
                accountNumber: '9000223344',
                bank: { name: 'Providus Bank' },
                accountName: 'Relyvora Escrow / @GadgetStore',
              },
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.startsWith(supabaseUrl)) {
        // Minimal Auth verify for vendor or admin JWT
        if (urlStr.includes('/auth/v1/user')) {
          const authHdr =
            (init?.headers as any)?.get?.('authorization') ||
            (init?.headers as any)?.authorization ||
            (init?.headers as any)?.Authorization ||
            '';
          if (String(authHdr).includes('admin')) {
            return new Response(
              JSON.stringify({
                id: 'usr_admin_1',
                email: 'ops@relyvora.com',
                email_confirmed_at: new Date().toISOString(),
                app_metadata: { role: 'admin' },
                aal: 'aal2',
                factors: [{ status: 'verified' }],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({ id: 'usr_vendor_1', email: 'seller@example.com', email_confirmed_at: new Date().toISOString() }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (urlStr.includes('/rest/v1/rpc/')) {
          const fnName = urlStr.split('/rest/v1/rpc/')[1].split('?')[0];
          const args = init?.body ? JSON.parse(String(init.body)) : {};
          const rpcRes = await routeMock.client.rpc(fnName, args);
          return new Response(JSON.stringify(rpcRes.data), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        // Generic PostgREST table adapter backed by routeMock.db
        const u = new URL(urlStr);
        const tbl = u.pathname.replace('/rest/v1/', '');
        const rows = routeMock.db[tbl] || (routeMock.db[tbl] = []);
        const method = (init?.method || 'GET').toUpperCase();
        const applyFilters = (list: MockTableRow[]) => {
          let res = [...list];
          u.searchParams.forEach((v, k) => {
            if (k === 'select' || k === 'order' || k === 'limit' || k === 'on_conflict') return;
            if (v.startsWith('eq.')) res = res.filter((r) => String(r[k]) === v.slice(3));
            else if (v.startsWith('in.(')) {
              const vals = v.slice(4, -1).split(',');
              res = res.filter((r) => vals.includes(String(r[k])));
            }
          });
          return res;
        };
        const acceptHeader =
          (init?.headers as any)?.get?.('accept') ||
          (init?.headers as any)?.get?.('Accept') ||
          (init?.headers as any)?.accept ||
          (init?.headers as any)?.Accept ||
          '';
        const wantsObject = String(acceptHeader).includes('application/vnd.pgrst.object+json');
        if (method === 'GET') {
          const matched = applyFilters(rows);
          if (wantsObject) {
            if (!matched.length) return new Response(JSON.stringify({ code: 'PGRST116' }), { status: 406 });
            return new Response(JSON.stringify(matched[0]), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          return new Response(JSON.stringify(matched), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (method === 'POST') {
          const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
          const list = Array.isArray(bodyObj) ? bodyObj : [bodyObj];
          const created = list.map((item) => {
            const existingIdx = item.email ? rows.findIndex((r) => r.email === item.email) : -1;
            if (existingIdx >= 0) {
              rows[existingIdx] = { ...rows[existingIdx], ...item };
              return rows[existingIdx];
            }
            const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
            rows.push(row);
            return row;
          });
          return new Response(JSON.stringify(wantsObject ? created[0] : created), { status: 201, headers: { 'content-type': 'application/json' } });
        }
        if (method === 'PATCH') {
          const patch = init?.body ? JSON.parse(String(init.body)) : {};
          const matched = applyFilters(rows);
          matched.forEach((r) => Object.assign(r, patch));
          return new Response(JSON.stringify(wantsObject ? matched[0] || null : matched), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (method === 'DELETE') {
          const matched = applyFilters(rows);
          const ids = new Set(matched);
          routeMock.db[tbl] = rows.filter((r) => !ids.has(r));
          return new Response(JSON.stringify(matched), { status: 200, headers: { 'content-type': 'application/json' } });
        }
      }
      return origFetch(url, init);
    }) as typeof fetch;

    // 5a. create-link duplicate delivery guard & deferred virtual account
    const createRes = await createLinkPost(
      new NextRequest('http://localhost/api/escrow/create-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({
          itemName: 'Wireless Headphones',
          itemPrice: 45000,
          deliveryFee: 2000,
          deliveryIncludedInPrice: true,
          deliveryType: 'same_city',
        }),
      })
    );
    const createJson = await createRes.json();
    const txId = createJson.transaction?.id;
    if (createRes.status !== 201) {
      console.error('DEBUG create-link failed:', createRes.status, createJson);
    }
    assert(
      createRes.status === 201 &&
        createJson.transaction.delivery_fee === 0 &&
        createJson.transaction.protection_fee === 1350 &&
        createJson.transaction.total_amount === 46350 &&
        createJson.transaction.virtual_account_number === null &&
        createJson.transaction.vendor_terms_version === AUTHORITATIVE_POLICY_VERSIONS.terms,
      'create-link honors deliveryIncludedInPrice duplicate guard, stamps vendor_terms_version, and defers VirtualNuban creation until consent'
    );

    // 5b. Unsolicited pre-consent deposit webhook sets review_hold
    process.env.ANCHOR_WEBHOOK_SECRET = 'whsec_test_remediation_123';
    const txRow = routeMock.db.transactions.find((t) => t.id === txId)!;
    txRow.virtual_account_number = '9000112233';
    const rawWhBody = JSON.stringify({
      id: 'evt_preconsent_1',
      event: 'transaction.credit',
      data: {
        id: 'evt_preconsent_1',
        attributes: {
          amount: 4635000,
          accountNumber: '9000112233',
          metadata: { transactionId: txId },
          sender: { accountNumber: '0123456789', bankCode: '058', accountName: 'Early Buyer' },
        },
      },
    });
    const whSig = crypto.createHmac('sha256', process.env.ANCHOR_WEBHOOK_SECRET).update(rawWhBody).digest('hex');
    const preWhRes = await anchorWebhookPost(
      new NextRequest('http://localhost/api/webhooks/anchor', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-anchor-signature': whSig },
        body: rawWhBody,
      })
    );
    const preWhJson = await preWhRes.json();
    const preConsentOk =
      preWhRes.status === 200 &&
      preWhJson.status === 'HELD_PRE_CONSENT' &&
      txRow.review_hold === true &&
      !txRow.release_code_hash &&
      String(txRow.review_hold_reason).includes('UNSOLICITED_PRE_CONSENT_DEPOSIT');
    if (!preConsentOk) {
      console.error('DEBUG preWh:', preWhRes.status, preWhJson, txRow);
    }
    assert(
      preConsentOk,
      'Unsolicited deposit prior to buyer consent activates UNSOLICITED_PRE_CONSENT_DEPOSIT security review hold without releasing code'
    );

    // 5c. Reject missing age or terms in /consent & /confirm-payment
    const tx2Id = '00000000-0000-4000-8000-000000000002';
    routeMock.db.transactions.push({
      id: tx2Id,
      vendor_id: 'v_1',
      vendor_handle: '@GadgetStore',
      item_name: 'Test Camera',
      item_price: 50000,
      delivery_fee: 0,
      protection_fee: 1500,
      total_amount: 51500,
      amount_paid: 0,
      status: 'AWAITING_PAYMENT',
      payments_mode: 'sandbox',
      buyer_phone_verified: false,
      whatsapp_blocked: false,
    });

    const badConfirmRes = await confirmPaymentPost(
      new NextRequest('http://localhost/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transactionId: tx2Id }),
      })
    );
    const noAgeConsentRes = await consentPost(
      new NextRequest(`http://localhost/api/escrow/${tx2Id}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ acceptedTerms: true, buyerAgeConfirmed: false, sandboxConfirmOrder: true }),
      }),
      { params: Promise.resolve({ id: tx2Id }) }
    );
    const validConsentRes = await consentPost(
      new NextRequest(`http://localhost/api/escrow/${tx2Id}/consent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ acceptedTerms: true, buyerAgeConfirmed: true, privacyAcknowledged: true, sandboxConfirmOrder: true }),
      }),
      { params: Promise.resolve({ id: tx2Id }) }
    );
    const validConsentJson = await validConsentRes.json();
    assert(
      badConfirmRes.status === 400 &&
        noAgeConsentRes.status === 400 &&
        validConsentRes.status === 200 &&
        validConsentJson.termsVersion === AUTHORITATIVE_POLICY_VERSIONS.terms &&
        Boolean(validConsentJson.virtual_account_number) &&
        routeMock.db.legal_consent_log.length >= 2,
      'Buyer /confirm-payment blocks pre-consent checkout; /consent requires explicit Terms + 18+ age, provisions VirtualNuban, and writes legal_consent_log'
    );

    // 5d. Cancel & reissue blocked after code_verified_at is set during cooling hold
    const tx3Id = '00000000-0000-4000-8000-000000000003';
    routeMock.db.transactions.push({
      id: tx3Id,
      vendor_id: 'v_1',
      vendor_handle: '@GadgetStore',
      item_name: 'Cooling Order',
      item_price: 20000,
      delivery_fee: 0,
      protection_fee: 600,
      total_amount: 20600,
      amount_paid: 20600,
      status: 'FUNDS_LOCKED',
      code_verified_at: new Date().toISOString(),
      payout_available_at: new Date(Date.now() + 3600_000).toISOString(),
    });
    const cancelAfterCodeRes = await cancelPost(
      new NextRequest('http://localhost/api/escrow/cancel', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({ transactionId: tx3Id, reason: 'Changed mind' }),
      })
    );
    const reissueAfterCodeRes = await reissuePost(
      new NextRequest('http://localhost/api/escrow/reissue-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({ transactionId: tx3Id }),
      })
    );
    assert(
      (cancelAfterCodeRes.status === 400 || cancelAfterCodeRes.status === 409) &&
        (reissueAfterCodeRes.status === 400 || reissueAfterCodeRes.status === 409 || reissueAfterCodeRes.status === 403 || reissueAfterCodeRes.status === 401),
      `Vendor cancellation (${cancelAfterCodeRes.status}) & code reissue (${reissueAfterCodeRes.status}) blocked once buyer release code is verified`
    );

    // -----------------------------------------------------------------------
    // 6. ADMIN DISPUTE RESOLUTION SAFETY: MISSING VENDOR ACCOUNT + SCENARIO 5 OVERRIDE
    // -----------------------------------------------------------------------
    console.log('\n--- 6. DISPUTE PAYOUT SAFETY, SCENARIO 5 & POST-SETTLEMENT COMPLAINT ---');
    const txDisputeId = '00000000-0000-4000-8000-000000000004';
    routeMock.db.vendors.push({
      id: 'v_no_acct',
      user_id: 'usr_v2',
      store_name: '@NoAcctShop',
      email: 'noacct@example.com',
      anchor_deposit_account_id: '', // intentionally empty
    });
    routeMock.db.transactions.push({
      id: txDisputeId,
      vendor_id: 'v_no_acct',
      vendor_handle: '@NoAcctShop',
      item_name: 'Damaged Phone',
      item_price: 100000,
      delivery_fee: 2000,
      protection_fee: 3060,
      total_amount: 105060,
      amount_paid: 105060,
      excess_amount: 0,
      status: 'DISPUTED',
      dispute_scenario: 2,
      refund_destination_account: '0123456789',
      refund_destination_bank: '058',
    });

    process.env.ADMIN_USER_IDS = 'usr_admin_1';
    const nowSec = Math.floor(Date.now() / 1000);
    const jwtPayloadB64 = Buffer.from(JSON.stringify({ sub: 'usr_admin_1', aal: 'aal2', session_id: 'admin-sess-1', iat: nowSec, auth_time: nowSec, exp: nowSec + 3600 })).toString('base64url');
    const adminJwt = `hdr.${jwtPayloadB64}.admin_sig`;

    // Calling /api/admin/disputes/resolve WITHOUT fresh AAL2 step-up MUST be blocked (403 STEP_UP_REQUIRED),
    // even with a valid AAL2 admin session and typed confirmation!
    const missingAdminStepUpRes = await resolveDisputePost(
      new NextRequest('http://localhost/api/admin/disputes/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminJwt}` },
        body: JSON.stringify({
          transactionId: txDisputeId,
          scenarioId: 5,
          scenarioNumber: 5,
          confirmed: true,
          typedConfirmation: `CONFIRM SPLIT ${txDisputeId.slice(0, 8).toUpperCase()} 102000`,
        }),
      })
    );
    const missingAdminStepUpJson = await missingAdminStepUpRes.json();
    assert(
      missingAdminStepUpRes.status === 403 && missingAdminStepUpJson.code === 'STEP_UP_REQUIRED',
      'POST /api/admin/disputes/resolve rejects requests lacking fresh AAL2 step-up grant (403 STEP_UP_REQUIRED)'
    );

    const origAdminStepUpFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/rest/v1/security_step_up_grants')) {
        return new Response(JSON.stringify([{ id: 'grant-1' }]), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/rest/v1/rpc/consume_security_step_up_grant')) {
        return new Response(
          JSON.stringify([{ consumed: true, aal: 'aal2', reason: 'CONSUMED' }]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return origAdminStepUpFetch(url, init);
    }) as typeof fetch;

    const sc5StepUp = await issueStepUpGrant({
      userId: 'usr_admin_1',
      sessionId: 'admin-sess-1',
      action: 'admin_dispute_resolve',
      targetParams: buildAdminDisputeStepUpTargetParams({
        transactionId: txDisputeId,
        scenarioId: 5,
      }),
      aal: 'aal2',
    });

    // Scenario 5 without override must be blocked (no automatic 50/50 split)
    const sc5NoOverrideRes = await resolveDisputePost(
      new NextRequest('http://localhost/api/admin/disputes/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminJwt}`,
          'x-relyvora-step-up': sc5StepUp.token,
        },
        body: JSON.stringify({
          transactionId: txDisputeId,
          scenarioId: 5,
          scenarioNumber: 5,
          confirmed: true,
          typedConfirmation: `CONFIRM SPLIT ${txDisputeId.slice(0, 8).toUpperCase()} 102000`,
        }),
      })
    );
    assert(
      sc5NoOverrideRes.status === 400,
      'Scenario 5 partial acceptance rejects arbitrary 50/50 split when evidence-backed amounts are omitted'
    );

    // Scenario 2 payout when vendor_anchor_deposit_account_id is missing MUST FAIL CLOSED (never fall back to revenue account!)
    routeMock.db.transactions[routeMock.db.transactions.length - 1].status = 'DISPUTED';
    const origPrepare = routeMock.client.rpc;
    const missingVendorAcctMock = createMockSupabase(
      {
        vendors: routeMock.db.vendors,
        transactions: routeMock.db.transactions,
      },
      async (fn: string, args: any) => {
        if (fn === 'rpc_admin_prepare_dispute_resolution') {
          return {
            data: {
              success: true,
              transaction_id: args.p_transaction_id,
              status: 'RESOLVING',
              scenario_number: 3,
              scenario_name: 'Hostage',
              resolution_action: 'FULL_PAYOUT_VENDOR',
              buyer_refund_amount: 0,
              vendor_payout_amount: 102000,
              relyvora_fee: 3060,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }
    );
    // Point mock transactions reference cleanly by re-running with vendor_anchor_deposit_account_id missing
    const txNoAcctId = '00000000-0000-4000-8000-000000000005';
    routeMock.db.transactions.push({
      id: txNoAcctId,
      vendor_id: 'v_no_acct',
      vendor_handle: '@NoAcctShop',
      item_name: 'Test Item',
      item_price: 100000,
      delivery_fee: 0,
      protection_fee: 3000,
      total_amount: 103000,
      amount_paid: 103000,
      excess_amount: 0,
      status: 'DISPUTED',
    });
    const origRpcFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/rest/v1/rpc/rpc_admin_prepare_dispute_resolution')) {
        return new Response(
          JSON.stringify({
            success: true,
            transaction_id: txNoAcctId,
            status: 'RESOLVING',
            scenario_number: 3,
            scenario_name: 'Item Taken',
            resolution_action: 'FULL_PAYOUT_VENDOR',
            buyer_refund_amount: 0,
            vendor_payout_amount: 100000,
            relyvora_fee: 3000,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return origRpcFetch(url, init);
    }) as typeof fetch;

    const sc3StepUp = await issueStepUpGrant({
      userId: 'usr_admin_1',
      sessionId: 'admin-sess-1',
      action: 'admin_dispute_resolve',
      targetParams: buildAdminDisputeStepUpTargetParams({
        transactionId: txNoAcctId,
        scenarioId: 3,
      }),
      aal: 'aal2',
    });

    const missingAcctRes = await resolveDisputePost(
      new NextRequest('http://localhost/api/admin/disputes/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminJwt}`,
          'x-relyvora-step-up': sc3StepUp.token,
        },
        body: JSON.stringify({
          transactionId: txNoAcctId,
          scenarioId: 3,
          scenarioNumber: 3,
          confirmed: true,
          typedConfirmation: `CONFIRM RELEASE ${txNoAcctId.slice(0, 8).toUpperCase()} 100000`,
        }),
      })
    );
    const missingAcctJson = await missingAcctRes.json();
    if (missingAcctRes.status !== 422) {
      console.error('DEBUG missingAcctRes:', missingAcctRes.status, missingAcctJson);
    }
    assert(
      missingAcctRes.status === 422 && missingAcctJson.code === 'VENDOR_PAYOUT_ACCOUNT_MISSING',
      'Dispute seller payout fails closed (422 VENDOR_PAYOUT_ACCOUNT_MISSING) instead of routing seller payout to Relyvora revenue account'
    );
    void missingVendorAcctMock;
    void origPrepare;

    // Post-settlement support complaint logs cleanly without reopening RELEASED status
    const settledTxId = '00000000-0000-4000-8000-000000000006';
    routeMock.db.transactions.push({
      id: settledTxId,
      vendor_id: 'v_1',
      vendor_handle: '@GadgetStore',
      item_name: 'Settled Watch',
      status: 'RELEASED',
    });
    const compRes = await complaintPost(
      new NextRequest('http://localhost/api/escrow/complaint', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({ transactionId: settledTxId, complaintDetails: 'Buyer requested late warranty follow-up after delivery settlement.' }),
      })
    );
    const compJson = await compRes.json();
    const settledRow = routeMock.db.transactions.find((t) => t.id === settledTxId)!;
    assert(
      compRes.status === 200 &&
        compJson.success === true &&
        settledRow.status === 'RELEASED' &&
        Boolean(settledRow.support_complaint_logged_at),
      'Post-settlement support complaint endpoint records complaint cleanly without altering RELEASED settlement status'
    );

    // -----------------------------------------------------------------------
    // 7. SELLER ONBOARDING WAITLIST CONSENT, AGE >= 18 & KYB GATING (Phase E & F)
    // -----------------------------------------------------------------------
    console.log('\n--- 7. SELLER WAITLIST CONSENT, AGE >= 18 & CORPORATE KYB GATE ---');
    const noTermsWaitlist = await waitlistPost(
      new NextRequest('http://localhost/api/vendor/waitlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({ storeName: 'Test Store', phoneNumber: '08011112233' }),
      })
    );
    const underageOnboard = await onboardingPost(
      new NextRequest('http://localhost/api/vendor/onboarding', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({
          acceptedTermsAndProhibitedItems: true,
          profile: { storeName: 'Young Seller', email: 'seller@example.com', phoneNumber: '08011112233' },
          regulatoryKyc: {
            vendorEntityType: 'individual',
            legalFirstName: 'Ada',
            legalLastName: 'Okafor',
            dateOfBirth: '2012-05-10',
            gender: 'FEMALE',
            address: '12 Allen Ave, Ikeja, Lagos',
            city: 'Ikeja',
            state: 'Lagos',
            idType: 'BVN',
            idNumber: '22233344455',
            bankCode: '058',
            accountNumber: '0123456789',
          },
        }),
      })
    );
    const underageJson = await underageOnboard.json();
    const corpKybRes = await onboardingPost(
      new NextRequest('http://localhost/api/vendor/onboarding', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer mock_vendor_jwt' },
        body: JSON.stringify({
          acceptedTermsAndProhibitedItems: true,
          profile: { storeName: 'Acme Ltd', email: 'seller@example.com', phoneNumber: '08011112233' },
          regulatoryKyc: {
            vendorEntityType: 'registered_business',
            legalFirstName: 'Ada',
            legalLastName: 'Okafor',
            dateOfBirth: '1994-05-10',
            gender: 'FEMALE',
            address: '12 Allen Ave, Ikeja, Lagos',
            city: 'Ikeja',
            state: 'Lagos',
            idType: 'BVN',
            idNumber: '22233344455',
            bankCode: '058',
            accountNumber: '0123456789',
          },
        }),
      })
    );
    const corpJson = await corpKybRes.json();
    assert(
      noTermsWaitlist.status === 400 &&
        underageOnboard.status === 400 &&
        underageJson.code === 'MINIMUM_AGE_REQUIRED' &&
        corpKybRes.status === 403 &&
        corpJson.code === 'CORPORATE_ONBOARDING_UNAVAILABLE',
      'Waitlist enforces Step 1 consent; /onboarding rejects under-18 DOB (400 MINIMUM_AGE_REQUIRED) and rejects registered corporate onboarding server-side (403 CORPORATE_ONBOARDING_UNAVAILABLE)'
    );

    // Tier limits bounded in live mode
    process.env.PAYMENTS_MODE = 'live';
    delete process.env.PROVIDER_APPROVED_MAX_ORDER_NGN;
    const boundedLive = computeVendorEffectiveTierLimits({
      tier: 'TRUSTED',
      capOverrideUnlimited: true,
      tierConfig: {
        tiers: {
          NEW: { per_order_cap_ngn: 2500000, daily_volume_cap_ngn: 5000000 },
          ESTABLISHED: { per_order_cap_ngn: 10000000, daily_volume_cap_ngn: 20000000 },
          TRUSTED: { per_order_cap_ngn: null, daily_volume_cap_ngn: null },
        },
        promotion: { established_min_completed_orders: 5, established_min_days_since_first_order: 14, established_max_disputes: 0 },
      },
      globalMaxOrderNgn: null,
      globalMaxDailyNgn: null,
    });
    process.env.PAYMENTS_MODE = 'sandbox';
    assert(
      boundedLive.perOrderCapNgn === 10000000 && boundedLive.dailyVolumeCapNgn === 20000000,
      'Live mode bounds TRUSTED & capOverrideUnlimited to ESTABLISHED ceilings when no PROVIDER_APPROVED_MAX_ORDER_NGN is set'
    );

    // -----------------------------------------------------------------------
    // 8. PRIVACY, CRYPTO, HEADERS & PUBLIC COPY HYGIENE (Phase G & H)
    // -----------------------------------------------------------------------
    console.log('\n--- 8. PRIVACY MINIMIZATION, HEADERS & PUBLIC COPY HYGIENE ---');
    const hashedRl = hashRateLimitKey('consent:tx_1:102.89.10.3');
    const enc = encryptRefundAccount({ bankCode: '058', accountNumber: '0123456789', accountName: 'Jane Doe' });
    const dec = decryptRefundAccount(enc);
    const maskedIgnored = await resolveVerifiedRefundDestination({
      id: 'tx_masked_check',
      refund_destination_account: '******6789',
      refund_destination_bank: '058',
    });
    const resolvedEnc = await resolveVerifiedRefundDestination({
      refund_destination_account: '******6789',
      refund_destination_bank: '058',
      refund_account_ciphertext: enc.ciphertext,
      refund_account_iv: enc.iv,
      refund_account_auth_tag: enc.authTag,
      refund_account_verified: true,
      refund_account_source: 'DEPOSIT_SENDER',
    });

    process.env.PAYMENTS_MODE = 'live';
    delete process.env.WHATSAPP_PHONE_PEPPER;
    delete process.env.RELEASE_CODE_PEPPER;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    let waPepperThrew = false;
    try {
      hashWhatsappPhone('+2348011112222');
    } catch {
      waPepperThrew = true;
    }
    process.env.PAYMENTS_MODE = 'sandbox';
    process.env.NEXT_PUBLIC_PAYMENTS_MODE = 'sandbox';
    process.env.RELEASE_CODE_PEPPER = 'test_pepper_secret_for_remediation_suite';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key_remediation_123456';

    const cfgResult = nextConfig();
    const headersList = typeof cfgResult.headers === 'function' ? await cfgResult.headers() : [];
    const headerKeys = new Set((headersList[0]?.headers || []).map((h: any) => h.key));

    const corpFaqSrc = fs.readFileSync('components/corporate/CorporateFAQ.tsx', 'utf8');
    const faqAccSrc = fs.readFileSync('components/faq/FAQAccordion.tsx', 'utf8');
    const marqueeSrc = fs.readFileSync('components/corporate/TrustMarquee.tsx', 'utf8');
    assert(
      !hashedRl.includes('102.89.10.3') &&
        dec?.accountNumber === '0123456789' &&
        !maskedIgnored.verified &&
        resolvedEnc.verified &&
        resolvedEnc.accountNumber === '0123456789' &&
        waPepperThrew &&
        headerKeys.has('Strict-Transport-Security') &&
        headerKeys.has('X-Frame-Options') &&
        headerKeys.has('X-Content-Type-Options') &&
        !corpFaqSrc.includes('within 2 hours') &&
        !corpFaqSrc.includes('6 to 12 hours') &&
        !faqAccSrc.includes('6 hours') &&
        !marqueeSrc.includes('100% Escrow Protection') &&
        !marqueeSrc.includes('Instant Settlement'),
      'IP keys hashed, AES-256-GCM refund decryption skips masked fallbacks, WhatsApp pepper fails closed in live, security headers present, and public copy aligns with policy'
    );
  } finally {
    globalThis.fetch = origFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in origEnv)) {
        delete process.env[key];
      }
    }
    for (const [k, v] of Object.entries(origEnv)) {
      if (v !== undefined) process.env[k] = v;
    }
  }

  console.log('\n======================================================================');
  console.log(`PRE-LAUNCH REMEDIATION TEST SUMMARY: ${passed}/${passed + failed} TESTS PASSED`);
  console.log('======================================================================');
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal remediation test error:', err);
  process.exit(1);
});
