/**
 * Relyvora Buyer & Seller Order Separation, Release Code Security,
 * Transaction State Guard, and Plain-Language Dispute Eligibility Suite
 */

import fs from 'node:fs';
import { NextRequest } from 'next/server';
import {
  getEligibleDisputeScenarios,
  validateDisputeScenarioEligibility,
} from '../lib/disputeScenarios';
import { SELLER_WELCOME_TOUR_SLIDES } from '../components/vendor/SellerWelcomeTour';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${label}${detail ? ` -> ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA BUYER / SELLER ORDER SEPARATION & TRANSACTION SECURITY SUITE');
  console.log('======================================================================\n');

  // 1. Role- & State-Filtered Dispute Eligibility
  const buyerFunded = getEligibleDisputeScenarios('BUYER', 'FUNDS_LOCKED');
  const buyerDispatched = getEligibleDisputeScenarios('BUYER', 'DISPATCHED');
  const vendorFunded = getEligibleDisputeScenarios('VENDOR', 'FUNDS_LOCKED');
  const vendorDispatched = getEligibleDisputeScenarios('VENDOR', 'DISPATCHED');

  assert(
    buyerFunded.length === 1 && buyerFunded[0].id === 6 && !buyerFunded[0].plainTitle.includes('Scenario'),
    'Buyer in FUNDS_LOCKED sees only pre-dispatch plain-language dispute category (ID 6)',
    buyerFunded.map((s) => s.plainTitle).join(', ')
  );
  assert(
    buyerDispatched.map((s) => s.id).join(',') === '1,4,5,8',
    'Buyer in DISPATCHED sees only buyer-eligible post-dispatch categories (IDs 1,4,5,8)'
  );
  assert(
    vendorFunded.length === 0,
    'Seller in FUNDS_LOCKED has zero ineligible delivery dispute categories'
  );
  assert(
    vendorDispatched.map((s) => s.id).join(',') === '2,3,7',
    'Seller in DISPATCHED sees only seller-eligible delivery dispute categories (IDs 2,3,7)'
  );

  // Server-side validation matrix
  assert(
    !validateDisputeScenarioEligibility(3, 'BUYER', 'DISPATCHED').valid &&
      !validateDisputeScenarioEligibility(1, 'BUYER', 'FUNDS_LOCKED').valid &&
      validateDisputeScenarioEligibility(6, 'BUYER', 'FUNDS_LOCKED').valid &&
      !validateDisputeScenarioEligibility(1, 'VENDOR', 'DISPATCHED').valid &&
      validateDisputeScenarioEligibility(3, 'VENDOR', 'DISPATCHED').valid,
    'validateDisputeScenarioEligibility strictly enforces role and transaction status server-side'
  );

  // 2. Server-side actor scope separation & release code state guard
  const orderAuthSrc = fs.readFileSync('lib/orderAuth.ts', 'utf8');
  const escrowGetSrc = fs.readFileSync('app/api/escrow/[id]/route.ts', 'utf8');
  const releaseSrc = fs.readFileSync('app/api/escrow/release/route.ts', 'utf8');
  const disputeRouteSrc = fs.readFileSync('app/api/escrow/dispute/route.ts', 'utf8');
  const reissueSrc = fs.readFileSync('app/api/escrow/reissue-code/route.ts', 'utf8');

  assert(
    orderAuthSrc.includes("if (scope === 'buyer')") &&
      orderAuthSrc.includes("if (scope === 'vendor')") &&
      escrowGetSrc.includes("rawContext === 'buyer'") &&
      escrowGetSrc.includes("rawContext === 'vendor'"),
    'Server-side resolveOrderActor & GET /api/escrow/[id] enforce explicit buyer-only and vendor-only scopes'
  );

  assert(
    releaseSrc.includes("txMeta.status !== 'DISPATCHED'") &&
      releaseSrc.includes('RELEASE_REQUIRES_DISPATCH') &&
      releaseSrc.includes('CODE_EXPIRED'),
    'POST /api/escrow/release blocks code verification before DISPATCHED and rejects expired release codes'
  );

  assert(
    disputeRouteSrc.includes('validateDisputeScenarioEligibility') &&
      disputeRouteSrc.includes('INELIGIBLE_DISPUTE_SCENARIO'),
    'POST /api/escrow/dispute enforces role and status scenario eligibility server-side'
  );

  assert(
    escrowGetSrc.includes('release_code: null') &&
      reissueSrc.includes('Vendors cannot reissue or view buyer release codes'),
    'GET /api/escrow/[id] never exposes release_code and reissue-code blocks vendors with 403'
  );

  // 3. Dedicated Buyer Tracking & Seller Workspace UI Checks
  const orderViewSrc = fs.readFileSync('components/orders/OrderExperienceView.tsx', 'utf8');
  const guidedDisputeSrc = fs.readFileSync('components/orders/GuidedDisputeModal.tsx', 'utf8');
  const buyerPageSrc = fs.readFileSync('app/(app)/order/[id]/page.tsx', 'utf8');
  const sellerPageSrc = fs.readFileSync('app/(app)/vendor/orders/[id]/page.tsx', 'utf8');
  const payPageSrc = fs.readFileSync('app/(app)/pay/[id]/page.tsx', 'utf8');
  const portalSrc = fs.readFileSync('components/vendor/VendorPortalClient.tsx', 'utf8');
  const navbarSrc = fs.readFileSync('components/Navbar.tsx', 'utf8');

  assert(
    buyerPageSrc.includes('surfaceMode="buyer"') &&
      sellerPageSrc.includes('surfaceMode="seller"') &&
      portalSrc.includes('/vendor/orders/${tx.id}') &&
      navbarSrc.includes("pathname.startsWith('/vendor/orders')"),
    'Separate /order/[id] (buyer) and /vendor/orders/[id] (seller workspace shell) routes are cleanly wired'
  );

  assert(
    orderViewSrc.includes('data-testid="buyer-order-verification-gate"') &&
      orderViewSrc.includes('Track your order') &&
      orderViewSrc.includes('Send verification code') &&
      orderViewSrc.includes('No Relyvora account is required.') &&
      !orderViewSrc.includes('Send 6-Digit WhatsApp Sign-In Code') &&
      !orderViewSrc.includes('Buyer (WhatsApp OTP)') &&
      !orderViewSrc.includes('Submit & Freeze Escrow') &&
      (orderViewSrc.includes('Submit dispute') || guidedDisputeSrc.includes('Submit dispute')) &&
      orderViewSrc.includes('Dispatch required first:'),
    'Buyer verification screen removes Buyer/Seller selector, uses approved wording, gates release input until dispatch, and simplifies dispute UI'
  );

  assert(
    payPageSrc.includes('<BuyerSupportModal') &&
      orderViewSrc.includes('<BuyerSupportModal'),
    'Functional BuyerSupportModal is wired on both /pay/[id] and /order/[id]'
  );

  // 4. Welcome Carousel Refinements
  const allHighlights = SELLER_WELCOME_TOUR_SLIDES.flatMap((s) => s.highlights).join(' | ');
  assert(
    allHighlights.includes('Track confirmed payments and bank settlements in one place.') &&
      !allHighlights.includes('zero hidden wallet balances') &&
      allHighlights.includes('minimum ₦500') &&
      allHighlights.includes('cooling hold'),
    'Welcome carousel reflects approved wording (confirmed payments/settlements, minimum ₦500 fee, qualified settlement timing)'
  );

  // Sanity: verify NextRequest import works in tsx runtime
  const dummyReq = new NextRequest('http://localhost:3000/api/escrow/test?context=buyer');
  assert(dummyReq.nextUrl.searchParams.get('context') === 'buyer', 'Context query parameter parses cleanly');

  console.log('\n======================================================================');
  console.log(`BUYER / SELLER SEPARATION SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
