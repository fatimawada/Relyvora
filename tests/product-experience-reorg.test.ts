/**
 * Comprehensive verification suite for Relyvora Product Experience Reorganisation,
 * 17-State Progressive Disclosure Matrix, Unconditional Buyer-Only Auth,
 * Hardened Support Ticket SQL Migration (PGlite), and Private Attachment Security.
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

  console.log('\n=== 1. Hardened Support Tickets SQL Migration (PGlite) ===');
  await test('SUPPORT-TICKETS-MIGRATION.sql executes transactionally & idempotently with FORCE RLS, triggers, RPC & constraints', async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE public.transactions (id UUID PRIMARY KEY);
      INSERT INTO public.transactions (id) VALUES ('11111111-1111-4111-8111-111111111111');
    `);

    const sql = readRepoFile('docs/SUPPORT-TICKETS-MIGRATION.sql');
    assert.match(sql, /^\s*--[\s\S]*BEGIN;/m, 'Migration must be wrapped in explicit BEGIN;');
    assert.match(sql, /COMMIT;\s*$/m, 'Migration must end with explicit COMMIT;');

    await db.exec(sql);
    // Idempotency & schema compatibility check on repeat execution
    await db.exec(sql);

    // 1. FORCE RLS
    const rlsRes = await db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('support_tickets', 'support_ticket_messages')
      ORDER BY relname;
    `);
    assert.equal(rlsRes.rows.length, 2);
    for (const row of rlsRes.rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} must enable RLS`);
      assert.equal(row.relforcerowsecurity, true, `${row.relname} must FORCE RLS`);
    }

    // 2. Least-privilege table grants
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
      assert.equal(row.anon_sel, false, `anon denied on ${row.table_name}`);
      assert.equal(row.auth_sel, false, `authenticated denied on ${row.table_name}`);
      assert.equal(row.sr_sel, true);
      // support_tickets creation is exclusively via rpc_create_support_ticket (no direct INSERT on support_tickets)
      assert.equal(row.sr_ins, row.table_name === 'support_ticket_messages');
      assert.equal(row.sr_upd, row.table_name === 'support_tickets');
      assert.equal(row.sr_del, false, `no DELETE on ${row.table_name}`);
      assert.equal(row.sr_trunc, false, `no TRUNCATE on ${row.table_name}`);
    }

    // 3. Atomic RPC creation + duplicate idempotency protection
    const create1 = await db.query<{ id: string; ticket_ref: string; deduplicated: boolean }>(`
      SELECT * FROM public.rpc_create_support_ticket(
        'SUP-20261210-ABCD',
        'idem-key-0001',
        'BUYER',
        NULL,
        '0123456789abcdef0123456789abcdef',
        '******1234',
        '11111111-1111-4111-8111-111111111111',
        'DELIVERY_TRACKING',
        'Courier scan question',
        'Buyer',
        'When will courier tracking update for my package?',
        'support/SUP-20261210-ABCD/proof.png',
        'proof.png',
        'image/png',
        1024
      );
    `);
    assert.equal(create1.rows.length, 1);
    assert.equal(create1.rows[0].deduplicated, false);
    const ticketId = create1.rows[0].id;

    // Repeat with same idempotency key -> deduplicated
    const create2 = await db.query<{ id: string; deduplicated: boolean }>(`
      SELECT * FROM public.rpc_create_support_ticket(
        'SUP-20261210-EF01',
        'idem-key-0001',
        'BUYER',
        NULL,
        '0123456789abcdef0123456789abcdef',
        '******1234',
        '11111111-1111-4111-8111-111111111111',
        'DELIVERY_TRACKING',
        'Courier scan question',
        'Buyer',
        'When will courier tracking update for my package?'
      );
    `);
    assert.equal(create2.rows[0].deduplicated, true);
    assert.equal(create2.rows[0].id, ticketId);

    // 4. Identity immutability trigger blocks unauthorized mutation of requester_role / transaction_id
    await assert.rejects(
      () => db.query(`UPDATE public.support_tickets SET requester_role = 'SELLER' WHERE id = $1`, [ticketId]),
      /Immutable support_tickets identity fields/
    );
    await assert.rejects(
      () => db.query(`UPDATE public.support_tickets SET transaction_id = NULL WHERE id = $1`, [ticketId]),
      /Immutable support_tickets identity fields/
    );

    // 5. resolved_at consistency maintained automatically by trigger
    const res1 = await db.query<{ resolved_at: string | null }>(
      `UPDATE public.support_tickets SET status = 'RESOLVED' WHERE id = $1 RETURNING resolved_at`,
      [ticketId]
    );
    assert.ok(res1.rows[0].resolved_at, 'resolved_at must be populated when RESOLVED');
    const res2 = await db.query<{ resolved_at: string | null }>(
      `UPDATE public.support_tickets SET status = 'IN_REVIEW' WHERE id = $1 RETURNING resolved_at`,
      [ticketId]
    );
    assert.equal(res2.rows[0].resolved_at, null, 'resolved_at must be cleared when reopened');

    // 6. ON DELETE RESTRICT prevents cascading wipe of messages
    await assert.rejects(
      () => db.query(`DELETE FROM public.support_tickets WHERE id = $1`, [ticketId]),
      /violates RESTRICT setting of foreign key constraint/
    );

    // 7. CHECK constraints block admin message without sender_user_id and path traversal attachments
    await assert.rejects(
      () =>
        db.query(
          `INSERT INTO public.support_ticket_messages (ticket_id, sender_role, sender_user_id, sender_label, body)
           VALUES ($1, 'ADMIN', NULL, 'Relyvora Support', 'Missing admin id')`,
          [ticketId]
        ),
      /chk_support_msg_admin_sender_id/
    );
    await assert.rejects(
      () =>
        db.query(
          `INSERT INTO public.support_ticket_messages
            (ticket_id, sender_role, sender_label, body, attachment_storage_path, attachment_filename, attachment_mime_type, attachment_size_bytes)
           VALUES ($1, 'BUYER', 'Buyer', 'Bad attachment path', 'orders/../secret.png', 'secret.png', 'image/png', 100)`,
          [ticketId]
        ),
      /chk_support_msg_attachment_metadata/
    );

    await db.close();
  });

  console.log('\n=== 2. Reconciled 17-State Role-Based Presentation Matrix ===');
  const ALL_17_STATES = [
    { label: '1. AWAITING_PAYMENT', tx: { status: 'AWAITING_PAYMENT' as const, excess_amount: 0 } },
    { label: '2. PARTIAL_PAYMENT', tx: { status: 'PARTIALLY_FUNDED' as const, amount_paid: 5000, excess_amount: 0 } },
    { label: '3. EXCESS_PAYMENT', tx: { status: 'FUNDS_LOCKED' as const, excess_amount: 5000 } },
    { label: '4. PAYMENT_EXPIRED', tx: { status: 'EXPIRED' as const, amount_paid: 0, excess_amount: 0 } },
    { label: '5. AWAITING_DISPATCH', tx: { status: 'FUNDS_LOCKED' as const, excess_amount: 0 } },
    { label: '6. DISPATCHED', tx: { status: 'DISPATCHED' as const, excess_amount: 0 } },
    { label: '7. DELIVERY_CONFIRMED', tx: { status: 'DISPATCHED' as const, code_verified_at: new Date().toISOString(), excess_amount: 0 } },
    {
      label: '8. COOLING_HOLD',
      tx: {
        status: 'DISPATCHED' as const,
        code_verified_at: new Date().toISOString(),
        payout_available_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        excess_amount: 0,
      },
    },
    { label: '9. SECURITY_REVIEW', tx: { status: 'DISPATCHED' as const, review_hold: true, excess_amount: 0 } },
    { label: '10. SETTLEMENT_PROCESSING', tx: { status: 'RELEASING' as const, excess_amount: 0 } },
    { label: '11. SETTLEMENT_FAILURE', tx: { status: 'RELEASING' as const, transfer_status: 'FAILED' as const, excess_amount: 0 } },
    { label: '12. SELLER_PAID', tx: { status: 'RELEASED' as const, released_at: new Date().toISOString(), excess_amount: 0 } },
    { label: '13. DISPUTED', tx: { status: 'DISPUTED' as const, excess_amount: 0 } },
    { label: '14. REFUND_PENDING', tx: { status: 'RESOLVING' as const, resolution_action: 'FULL_REFUND_BUYER', excess_amount: 0 } },
    { label: '15. REFUNDED', tx: { status: 'REFUNDED' as const, excess_amount: 0 } },
    {
      label: '16. PARTIALLY_RESOLVED',
      tx: { status: 'RELEASED' as const, resolution_action: 'SPLIT_50_50', released_at: new Date().toISOString(), excess_amount: 0 },
    },
    { label: '17. CANCELLED', tx: { status: 'CANCELLED' as const, amount_paid: 0, excess_amount: 0 } },
  ];

  await test('All 17 states resolve cleanly with distinct stateKeys for both BUYER and VENDOR', () => {
    const seenKeys = new Set<string>();
    for (const { label, tx } of ALL_17_STATES) {
      const buyer = resolveOrderPresentation(tx, 'BUYER');
      const seller = resolveOrderPresentation(tx, 'VENDOR');
      seenKeys.add(buyer.stateKey);
      assert.ok(buyer.statusLabel.length > 0, `BUYER statusLabel missing for ${label}`);
      assert.ok(buyer.primaryHeading.length > 0, `BUYER primaryHeading missing for ${label}`);
      assert.ok(seller.statusLabel.length > 0, `VENDOR statusLabel missing for ${label}`);
      assert.equal(seller.showRefundDestinationPanel, false, `VENDOR never sees refund bank panel on ${label}`);
      assert.equal(seller.showReleaseCodeCard, false, `VENDOR never sees buyer release code card on ${label}`);
    }
    assert.equal(seenKeys.size, 17, `Expected 17 distinct stateKeys, got ${seenKeys.size}`);
  });

  await test('Refund destination panel is NOT shown for ordinary DISPUTED orders; shown ONLY when actual refund destination is required', () => {
    assert.equal(resolveOrderPresentation({ status: 'FUNDS_LOCKED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'PARTIALLY_FUNDED', amount_paid: 5000, excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'DISPATCHED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'DISPUTED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);
    assert.equal(resolveOrderPresentation({ status: 'RELEASED', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel, false);

    // Legitimate refund destination triggers
    assert.equal(resolveOrderPresentation({ status: 'FUNDS_LOCKED', excess_amount: 5000 }, 'BUYER').showRefundDestinationPanel, true);
    assert.equal(resolveOrderPresentation({ status: 'DISPUTED', excess_amount: 5000 }, 'BUYER').showRefundDestinationPanel, true);
    assert.equal(
      resolveOrderPresentation({ status: 'RESOLVING', resolution_action: 'FULL_REFUND_BUYER', excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      true
    );
    assert.equal(
      resolveOrderPresentation({ status: 'CANCELLED', amount_paid: 10000, excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      true
    );
    assert.equal(
      resolveOrderPresentation({ status: 'EXPIRED', amount_paid: 5000, excess_amount: 0 }, 'BUYER').showRefundDestinationPanel,
      true
    );
  });

  await test('Security review is distinct from cooling hold, funded EXPIRED/CANCELLED are non-terminal, and split legs must all confirm', () => {
    const secReview = resolveOrderPresentation({ status: 'DISPATCHED', review_hold: true }, 'VENDOR');
    assert.equal(secReview.stateKey, 'SECURITY_REVIEW');
    assert.match(secReview.primaryMessage, /no payout time is scheduled/i);

    const fundedExpired = resolveOrderPresentation({ status: 'EXPIRED', amount_paid: 5000 }, 'BUYER');
    assert.equal(fundedExpired.hasUnreconciledFunds, true);
    assert.match(fundedExpired.statusLabel, /Reconciliation Pending/i);

    const pendingSplit = resolveOrderPresentation(
      {
        status: 'RELEASED',
        resolution_action: 'SPLIT_50_50',
        released_at: new Date().toISOString(),
        refund_transfer_status: 'ACCEPTED_PENDING',
      },
      'BUYER'
    );
    assert.equal(pendingSplit.stateKey, 'SETTLEMENT_PROCESSING', 'Split must stay processing while refund leg is pending');

    // Historical code_verified_at / review_hold must NEVER override a later confirmed settlement
    const settledAfterReview = resolveOrderPresentation(
      {
        status: 'RELEASED',
        code_verified_at: new Date(Date.now() - 86400000).toISOString(),
        review_hold: true,
        released_at: new Date().toISOString(),
      },
      'VENDOR'
    );
    assert.equal(settledAfterReview.stateKey, 'SELLER_PAID', 'Confirmed settlement must take precedence over historical review_hold/code_verified_at');
  });

  console.log('\n=== 3. Unconditional Buyer-Only Auth & Support Attachment Security ===');
  await test('Strictly buyer-only endpoints enforce { scope: "buyer" } unconditionally without seller fallback', () => {
    assert.equal(parseActorScopeContext('buyer'), 'buyer');
    assert.equal(parseActorScopeContext('vendor'), 'vendor');
    assert.equal(parseActorScopeContext('admin'), 'any');

    assert.match(readRepoFile('app/api/escrow/refund-destination/route.ts'), /resolveOrderActor\(request, tx, supabase, \{ scope: 'buyer' \}\)/);
    assert.match(readRepoFile('app/api/escrow/dispute/send-otp/route.ts'), /resolveOrderActor\(request, tx, supabase, \{ scope: 'buyer' \}\)/);
    assert.match(readRepoFile('app/api/escrow/reissue-code/route.ts'), /resolveOrderActor\(request, tx, supabase, \{ scope: 'buyer' \}\)/);
    assert.match(readRepoFile('app/api/escrow/dispute/route.ts'), /parseActorScopeContext/);
    assert.match(readRepoFile('app/api/escrow/dispute/respond/route.ts'), /parseActorScopeContext/);
  });

  await test('Support attachment endpoint enforces server-side ownership, support/ prefix & 60s signed URLs', () => {
    const attRoute = readRepoFile('app/api/support/tickets/[id]/attachment/route.ts');
    assert.match(attRoute, /SIGNED_URL_TTL_SECONDS = 60/);
    assert.match(attRoute, /!storagePath\.startsWith\('support\/'\) \|\| storagePath\.includes\('\.\.'\)/);
    assert.match(attRoute, /verifyAdminSession/);
    assert.match(attRoute, /verifyBuyerSessionForOrder/);
    assert.match(attRoute, /verifyVendorOnboardingSession/);
  });

  await test('Support helpers and role-differentiated financial summaries are wired', () => {
    const ref = generateSupportTicketRef();
    assert.match(ref, /^SUP-\d{8}-[0-9A-F]{4}$/);
    assert.equal(hashSupportContact('buyer@example.com'), hashSupportContact(' BUYER@example.com '));
    assert.equal(maskSupportContact('buyer@example.com'), 'bu***@example.com');
    assert.ok(VALID_SUPPORT_CATEGORIES.has('PAYMENT_HELP'));
    assert.ok(VALID_SUPPORT_STATUSES.has('AWAITING_CUSTOMER'));

    const view = readRepoFile('components/orders/OrderExperienceView.tsx');
    assert.match(view, /data-testid="buyer-financial-summary"/);
    assert.match(view, /data-testid="seller-financial-summary"/);
    assert.match(view, /Buyer-paid protection fee/);
    assert.match(view, /Expected settlement/);
    assert.match(view, /Confirmed payout/);
  });

  console.log('\n=== 4. UI Navigation, Guided Dispute & Persistent Support Checks ===');
  await test('Navbar, SellerWorkspaceShell, GuidedDisputeModal, BuyerSupportModal & Admin Support Inbox checks', () => {
    const navbar = readRepoFile('components/Navbar.tsx');
    assert.match(navbar, /const isOrderRoute = pathname\.startsWith\('\/order\/'\)/);
    assert.match(navbar, /Order tracking/);

    const shell = readRepoFile('components/vendor/SellerWorkspaceShell.tsx');
    for (const label of ['Overview', 'Orders', 'Payment links', 'Settlements', 'Disputes', 'Settings', 'Help']) {
      assert.ok(shell.includes(label), `SellerWorkspaceShell missing nav item: ${label}`);
    }

    const modal = readRepoFile('components/orders/GuidedDisputeModal.tsx');
    assert.match(modal, /type DisputeStep = 'issue' \| 'details' \| 'review' \| 'verify' \| 'confirmed'/);

    const supportModal = readRepoFile('components/common/BuyerSupportModal.tsx');
    assert.match(supportModal, /\/api\/support\/tickets/);
    assert.match(supportModal, /support@relyvora\.com/);
    assert.doesNotMatch(supportModal, /dangerouslySetInnerHTML/);

    const adminSupport = readRepoFile('app/(app)/admin/support/page.tsx');
    assert.match(adminSupport, /\/api\/admin\/support\/tickets/);
    assert.doesNotMatch(adminSupport, /dangerouslySetInnerHTML/);
  });

  console.log(`\nALL ${passed} PRODUCT EXPERIENCE & SQL HARDENING TESTS PASSED.\n`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
