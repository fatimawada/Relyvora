/**
 * Comprehensive verification suite for the Relyvora Product Experience Audit
 * & Transaction Journey Reorganisation (Phases A–C).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { resolveOrderPresentation } from '../lib/transactionPresentation';
import { parseActorScopeContext } from '../lib/orderAuth';
import {
  generateSupportTicketRef,
  hashSupportContact,
  maskSupportContact,
  VALID_SUPPORT_CATEGORIES,
  VALID_SUPPORT_STATUSES,
} from '../lib/supportTickets';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  };

  console.log('\n=== 1. Support Tickets SQL Migration & RLS Hardening (PGlite) ===');
  await test('SUPPORT-TICKETS-MIGRATION.sql executes idempotently with FORCE RLS and least-privilege grants', async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE public.transactions (id UUID PRIMARY KEY);
    `);

    const sql = readRepoFile('docs/SUPPORT-TICKETS-MIGRATION.sql');
    await db.exec(sql);
    // Idempotency check
    await db.exec(sql);

    const rlsRes = await db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('support_tickets', 'support_ticket_messages')
      ORDER BY relname;
    `);
    assert.equal(rlsRes.rows.length, 2, 'Both support tables must exist');
    for (const row of rlsRes.rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} must enable RLS`);
      assert.equal(row.relforcerowsecurity, true, `${row.relname} must FORCE RLS`);
    }

    const privRes = await db.query<{
      table_name: string;
      anon_sel: boolean;
      auth_sel: boolean;
      sr_sel: boolean;
      sr_ins: boolean;
      sr_upd: boolean;
      sr_del: boolean;
      sr_trunc: boolean;
    }>(`
      SELECT
        t AS table_name,
        has_table_privilege('anon', 'public.' || t, 'SELECT') AS anon_sel,
        has_table_privilege('authenticated', 'public.' || t, 'SELECT') AS auth_sel,
        has_table_privilege('service_role', 'public.' || t, 'SELECT') AS sr_sel,
        has_table_privilege('service_role', 'public.' || t, 'INSERT') AS sr_ins,
        has_table_privilege('service_role', 'public.' || t, 'UPDATE') AS sr_upd,
        has_table_privilege('service_role', 'public.' || t, 'DELETE') AS sr_del,
        has_table_privilege('service_role', 'public.' || t, 'TRUNCATE') AS sr_trunc
      FROM unnest(ARRAY['support_tickets', 'support_ticket_messages']) AS t;
    `);
    for (const row of privRes.rows) {
      assert.equal(row.anon_sel, false, `anon must have no SELECT on ${row.table_name}`);
      assert.equal(row.auth_sel, false, `authenticated must have no SELECT on ${row.table_name}`);
      assert.equal(row.sr_sel, true, `service_role must have SELECT on ${row.table_name}`);
      assert.equal(row.sr_ins, true, `service_role must have INSERT on ${row.table_name}`);
      if (row.table_name === 'support_tickets') {
        assert.equal(row.sr_upd, true, 'service_role must have UPDATE on support_tickets');
      } else {
        assert.equal(row.sr_upd, false, 'support_ticket_messages must be append-only (no UPDATE)');
      }
      assert.equal(row.sr_del, false, `service_role must NOT have DELETE on ${row.table_name}`);
      assert.equal(row.sr_trunc, false, `service_role must NOT have TRUNCATE on ${row.table_name}`);
    }
    await db.close();
  });

  console.log('\n=== 2. 16-State Role-Based Presentation Matrix ===');
  const ALL_TX_STATES = [
    { label: 'AWAITING_PAYMENT', tx: { status: 'AWAITING_PAYMENT' as const, excess_amount: 0 } },
    { label: 'PARTIALLY_FUNDED', tx: { status: 'PARTIALLY_FUNDED' as const, excess_amount: 0 } },
    { label: 'EXPIRED', tx: { status: 'EXPIRED' as const, excess_amount: 0 } },
    { label: 'FUNDS_LOCKED', tx: { status: 'FUNDS_LOCKED' as const, excess_amount: 0 } },
    { label: 'FUNDS_LOCKED_WITH_EXCESS', tx: { status: 'FUNDS_LOCKED' as const, excess_amount: 5000 } },
    { label: 'DISPATCHED', tx: { status: 'DISPATCHED' as const, excess_amount: 0 } },
    {
      label: 'DELIVERY_CONFIRMED_COOLING',
      tx: {
        status: 'DISPATCHED' as const,
        code_verified_at: new Date().toISOString(),
        payout_available_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        excess_amount: 0,
      },
    },
    { label: 'SETTLEMENT_PROCESSING', tx: { status: 'RELEASING' as const, excess_amount: 0 } },
    {
      label: 'SETTLEMENT_FAILURE',
      tx: { status: 'RELEASING' as const, transfer_status: 'FAILED' as const, excess_amount: 0 },
    },
    { label: 'RELEASED', tx: { status: 'RELEASED' as const, excess_amount: 0 } },
    { label: 'VENDOR_PAID', tx: { status: 'VENDOR_PAID' as const, excess_amount: 0 } },
    { label: 'DISPUTED', tx: { status: 'DISPUTED' as const, excess_amount: 0 } },
    { label: 'RESOLVING', tx: { status: 'RESOLVING' as const, excess_amount: 0 } },
    { label: 'REFUNDED', tx: { status: 'REFUNDED' as const, excess_amount: 0 } },
    {
      label: 'PARTIALLY_RESOLVED',
      tx: { status: 'REFUNDED' as const, resolution_action: 'SPLIT_50_50', excess_amount: 0 },
    },
    { label: 'CANCELLED', tx: { status: 'CANCELLED' as const, excess_amount: 0 } },
  ];

  await test('Every state resolves cleanly with non-empty guidance for both BUYER and VENDOR', () => {
    for (const { label, tx } of ALL_TX_STATES) {
      const buyer = resolveOrderPresentation(tx, 'BUYER');
      const seller = resolveOrderPresentation(tx, 'VENDOR');
      assert.ok(buyer.statusLabel.length > 0, `BUYER statusLabel missing for ${label}`);
      assert.ok(buyer.primaryHeading.length > 0, `BUYER primaryHeading missing for ${label}`);
      assert.ok(buyer.nextStepHint.length > 0, `BUYER nextStepHint missing for ${label}`);
      assert.ok(seller.statusLabel.length > 0, `VENDOR statusLabel missing for ${label}`);
      assert.ok(seller.primaryHeading.length > 0, `VENDOR primaryHeading missing for ${label}`);
      assert.ok(seller.nextStepHint.length > 0, `VENDOR nextStepHint missing for ${label}`);
      assert.equal(seller.showRefundDestinationPanel, false, `VENDOR must never see refund bank panel on ${label}`);
      assert.equal(seller.showReleaseCodeCard, false, `VENDOR must never see buyer release code card on ${label}`);
    }
  });

  await test('Refund destination panel is hidden on ordinary FUNDS_LOCKED/DISPATCHED and shown only when refund/dispute/excess applies', () => {
    assert.equal(resolveOrderPresentation({ status: 'FUNDS_LOCKED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'DISPATCHED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'RELEASED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);

    assert.equal(resolveOrderPresentation({ status: 'DISPUTED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, true);
    assert.equal(
      resolveOrderPresentation({ status: 'RESOLVING', resolution_action: 'FULL_REFUND_BUYER', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      true
    );
    assert.equal(
      resolveOrderPresentation({ status: 'RESOLVING', resolution_action: 'RELEASE_VENDOR', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      false
    );
    assert.equal(resolveOrderPresentation({ status: 'FUNDS_LOCKED', excess_amount: 5000 }, 'BUYER').showRefundDestinationPanel, true);
    assert.equal(
      resolveOrderPresentation({ status: 'CANCELLED', amount_paid: 10000, excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      true
    );
  });

  await test('Seller dispatch and release code submission appear strictly in their respective states', () => {
    const lockedSeller = resolveOrderPresentation({ status: 'FUNDS_LOCKED' }, 'VENDOR');
    assert.equal(lockedSeller.showDispatchForm, true);
    assert.equal(lockedSeller.showSellerReleaseForm, false);

    const dispatchedSeller = resolveOrderPresentation({ status: 'DISPATCHED' }, 'VENDOR');
    assert.equal(dispatchedSeller.showDispatchForm, false);
    assert.equal(dispatchedSeller.showSellerReleaseForm, true);

    const disputedSeller = resolveOrderPresentation({ status: 'DISPUTED' }, 'VENDOR');
    assert.equal(disputedSeller.showDispatchForm, false);
    assert.equal(disputedSeller.showSellerReleaseForm, false);
  });

  await test('Cooling hold guidance activates when code_verified_at and future payout_available_at are set', () => {
    const futureHold = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const cooling = resolveOrderPresentation(
      { status: 'DISPATCHED', code_verified_at: new Date().toISOString(), payout_available_at: futureHold },
      'VENDOR'
    );
    assert.equal(cooling.stateKey, 'COOLING_HOLD');
  });

  console.log('\n=== 3. Dual-Session Authorization & Support Helpers ===');
  await test('parseActorScopeContext narrows buyer/vendor scope safely', () => {
    assert.equal(parseActorScopeContext('buyer'), 'buyer');
    assert.equal(parseActorScopeContext('BUYER'), 'buyer');
    assert.equal(parseActorScopeContext('seller'), 'vendor');
    assert.equal(parseActorScopeContext('vendor'), 'vendor');
    assert.equal(parseActorScopeContext('admin'), 'any');
    assert.equal(parseActorScopeContext(undefined), 'any');
  });

  await test('Buyer-specific and dual-session routes use resolveBuyerPreferredOrderActor / parseActorScopeContext', () => {
    assert.match(readRepoFile('app/api/escrow/refund-destination/route.ts'), /resolveBuyerPreferredOrderActor/);
    assert.match(readRepoFile('app/api/escrow/dispute/send-otp/route.ts'), /resolveBuyerPreferredOrderActor/);
    assert.match(readRepoFile('app/api/escrow/reissue-code/route.ts'), /resolveBuyerPreferredOrderActor/);
    assert.match(readRepoFile('app/api/escrow/dispute/route.ts'), /parseActorScopeContext/);
    assert.match(readRepoFile('app/api/escrow/dispute/respond/route.ts'), /parseActorScopeContext/);
    assert.match(readRepoFile('app/api/escrow/evidence/upload/route.ts'), /parseActorScopeContext/);
    assert.match(readRepoFile('app/api/escrow/evidence/signed-url/route.ts'), /parseActorScopeContext/);
  });

  await test('Support ticket reference, contact hashing, and masking helpers work securely', () => {
    const ref = generateSupportTicketRef();
    assert.match(ref, /^SUP-\d{8}-[0-9A-F]{4}$/);
    const h1 = hashSupportContact('buyer@example.com');
    const h2 = hashSupportContact('  BUYER@example.com ');
    assert.equal(h1, h2);
    assert.equal(h1.length, 32);
    assert.equal(maskSupportContact('buyer@example.com'), 'bu***@example.com');
    assert.equal(maskSupportContact('+2348012345678'), '**********5678');
    assert.ok(VALID_SUPPORT_CATEGORIES.has('PAYMENT_HELP'));
    assert.ok(VALID_SUPPORT_STATUSES.has('AWAITING_CUSTOMER'));
  });

  console.log('\n=== 4. UI Navigation, Guided Dispute & Persistent Support Checks ===');
  await test('Navbar hides Home icon and Seller account dropdown on buyer /order/ routes', () => {
    const navbar = readRepoFile('components/Navbar.tsx');
    assert.match(navbar, /const isOrderRoute = pathname\.startsWith\('\/order\/'\)/);
    assert.match(navbar, /!isBuyerCheckoutRoute && !isOrderRoute/);
    assert.match(navbar, /: isOrderRoute \?/);
    assert.match(navbar, /Order tracking/);
  });

  await test('SellerWorkspaceShell provides all 7 unified seller navigation items', () => {
    const shell = readRepoFile('components/vendor/SellerWorkspaceShell.tsx');
    for (const label of ['Overview', 'Orders', 'Payment links', 'Settlements', 'Disputes', 'Settings', 'Help']) {
      assert.ok(shell.includes(label), `SellerWorkspaceShell missing nav item: ${label}`);
    }
  });

  await test('GuidedDisputeModal implements 5-step guided flow and OrderExperienceView uses it', () => {
    const modal = readRepoFile('components/orders/GuidedDisputeModal.tsx');
    assert.match(modal, /type DisputeStep = 'issue' \| 'details' \| 'review' \| 'verify' \| 'confirmed'/);
    assert.match(modal, /data-testid="guided-dispute-modal"/);

    const view = readRepoFile('components/orders/OrderExperienceView.tsx');
    assert.match(view, /GuidedDisputeModal/);
    assert.match(view, /data-testid="order-primary-guidance"/);
    assert.match(view, /presentation\.showRefundDestinationPanel/);
  });

  await test('BuyerSupportModal uses persistent /api/support/tickets, email fallback, and no AI assistant', () => {
    const supportModal = readRepoFile('components/common/BuyerSupportModal.tsx');
    assert.match(supportModal, /\/api\/support\/tickets/);
    assert.match(supportModal, /support@relyvora\.com/);
    assert.match(supportModal, /My tickets/);
    assert.match(supportModal, /New support request/);
    assert.doesNotMatch(supportModal, /\bAI assistant\b|\bchatbot\b|\bLLM\b/i);
  });

  await test('Admin Support Inbox enforces AAL2 and is linked from Admin Disputes', () => {
    const adminSupport = readRepoFile('app/(app)/admin/support/page.tsx');
    assert.match(adminSupport, /\/api\/admin\/support\/tickets/);
    assert.match(adminSupport, /AAL2/);
    const adminDisputes = readRepoFile('app/(app)/admin/disputes/page.tsx');
    assert.match(adminDisputes, /href="\/admin\/support"/);
  });

  console.log(`\nALL ${passed} PRODUCT EXPERIENCE REORGANISATION TESTS PASSED.\n`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
