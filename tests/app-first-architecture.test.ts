/**
 * Application-First Nigerian Product Architecture Verification Suite
 *
 * Verifies:
 * 1. Authoritative server-side auth-aware entry routing (guest, unconfirmed, incomplete registration,
 *    verification pending with kycEnabled=true vs false, verified seller).
 * 2. NG root (/ng) removes all marketing landing sections (hero, phone mockup, pricing calculator,
 *    FAQs, feature cards) and renders minimal SellerAuthScreen with exact copy and passwordless OTP.
 * 3. Independent guest buyer access: middleware passes /pay/[id], /order/[id], legal pages, and
 *    /about straight through on ng.relyvora.com & staging.relyvora.com without forcing seller sign-in.
 * 4. Seller dashboard mobile bottom navigation (Home, Orders, Create, Payments, More + bottom sheet)
 *    with safe-area clearance, sign-out returning to auth entry, and zero wallet/withdrawal UI.
 * 5. Compact legal/support application footer and clean NG Navbar without marketing links.
 */

import fs from 'node:fs';
import { NextRequest } from 'next/server';
import { decideNgEntryDestination } from '../lib/ngEntryRouting';
import { middleware } from '../middleware';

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

function main() {
  console.log('======================================================================');
  console.log('RELYVORA APPLICATION-FIRST NG ARCHITECTURE VERIFICATION SUITE');
  console.log('======================================================================\n');

  // 1. Authoritative entry routing decision matrix
  console.log('--- 1. SERVER-SIDE AUTH-AWARE ENTRY ROUTING MATRIX ---');
  const guestRes = decideNgEntryDestination({
    authenticated: false,
    step1Complete: false,
    kycStatus: null,
    kycEnabled: true,
  });
  const unconfirmedRes = decideNgEntryDestination({
    authenticated: true,
    emailConfirmed: false,
    step1Complete: true,
    kycStatus: 'verified',
    kycEnabled: true,
  });
  const incompleteRegRes = decideNgEntryDestination({
    authenticated: true,
    emailConfirmed: true,
    step1Complete: false,
    kycStatus: 'pending',
    kycEnabled: true,
  });
  const verifyPendingOpenRes = decideNgEntryDestination({
    authenticated: true,
    emailConfirmed: true,
    step1Complete: true,
    kycStatus: 'pending',
    kycEnabled: true,
  });
  const verifyPendingPrelaunchRes = decideNgEntryDestination({
    authenticated: true,
    emailConfirmed: true,
    step1Complete: true,
    kycStatus: 'pending',
    kycEnabled: false,
  });
  const verifiedSellerRes = decideNgEntryDestination({
    authenticated: true,
    emailConfirmed: true,
    step1Complete: true,
    kycStatus: 'verified',
    kycEnabled: false,
  });

  assert(
    guestRes.action === 'render_auth' && unconfirmedRes.action === 'render_auth',
    'Unauthenticated and unconfirmed-email visitors stay on sign-in screen (no redirect loop)'
  );
  assert(
    incompleteRegRes.action === 'redirect' &&
      incompleteRegRes.destination === '/vendor/onboarding?step=1',
    'Authenticated sellers with incomplete registration redirect to /vendor/onboarding?step=1'
  );
  assert(
    verifyPendingOpenRes.action === 'redirect' &&
      verifyPendingOpenRes.destination === '/vendor/onboarding?step=2',
    'Registered sellers awaiting verification redirect to /vendor/onboarding?step=2 when KYC is enabled'
  );
  assert(
    verifyPendingPrelaunchRes.action === 'redirect' &&
      verifyPendingPrelaunchRes.destination === '/vendor',
    'Registered sellers awaiting verification redirect to /vendor setup dashboard when KYC is gated pre-launch'
  );
  assert(
    verifiedSellerRes.action === 'redirect' && verifiedSellerRes.destination === '/vendor',
    'Verified authenticated sellers redirect immediately to /vendor dashboard'
  );

  // 2. NG root and SellerAuthScreen structure & copy
  console.log('\n--- 2. APPLICATION-FIRST NG ROOT & AUTH SCREEN ---');
  const ngPageSrc = fs.readFileSync('app/(app)/ng/page.tsx', 'utf8');
  const authSrc = fs.readFileSync('components/auth/SellerAuthScreen.tsx', 'utf8');
  const navbarSrc = fs.readFileSync('components/Navbar.tsx', 'utf8');
  const footerSrc = fs.readFileSync('components/ProductFooter.tsx', 'utf8');
  const portalSrc = fs.readFileSync('components/vendor/VendorPortalClient.tsx', 'utf8');

  assert(
    ngPageSrc.includes('resolveNgEntryDestinationServer') &&
      ngPageSrc.includes('redirect(entry.destination)') &&
      ngPageSrc.includes('<SellerAuthScreen') &&
      !ngPageSrc.includes('PricingCalculator') &&
      !ngPageSrc.includes('FAQAccordion') &&
      !ngPageSrc.includes('NG_LANDING_COPY') &&
      !ngPageSrc.includes('Buy with confidence'),
    'app/(app)/ng/page.tsx removes all marketing landing sections and serves server-aware SellerAuthScreen'
  );

  assert(
    authSrc.includes('Welcome back.') &&
      authSrc.includes('Sign in to your seller account.') &&
      authSrc.includes('Email address') &&
      authSrc.includes('>Continue<') &&
      authSrc.includes("We&apos;ll send a six-digit sign-in code to your email.") &&
      authSrc.includes('Create an account') &&
      authSrc.includes('/media/images/merchant-desk.webp') &&
      authSrc.includes('shouldCreateUser: false') &&
      authSrc.includes('<TurnstileWidget') &&
      !authSrc.includes('type="password"') &&
      !/\bdark:/.test(authSrc),
    'SellerAuthScreen renders exact approved copy, existing merchant image on desktop, passwordless 6-digit OTP + Turnstile, zero password inputs, and zero dark: tokens'
  );

  // 3. Independent buyer & public legal route preservation in middleware
  console.log('\n--- 3. INDEPENDENT BUYER CHECKOUT & PUBLIC LEGAL ROUTE PRESERVATION ---');
  const ngRootRes = middleware(
    new NextRequest('https://ng.relyvora.com/', { headers: { host: 'ng.relyvora.com' } })
  );
  const stagingRootRes = middleware(
    new NextRequest('https://staging.relyvora.com/', { headers: { host: 'staging.relyvora.com' } })
  );
  const ngBuyerPayRes = middleware(
    new NextRequest('https://ng.relyvora.com/pay/8226c306-e178-4c64-877c-14e0b2c552f0', {
      headers: { host: 'ng.relyvora.com' },
    })
  );
  const stagingBuyerOrderRes = middleware(
    new NextRequest('https://staging.relyvora.com/order/8226c306-e178-4c64-877c-14e0b2c552f0', {
      headers: { host: 'staging.relyvora.com' },
    })
  );
  const ngTermsRes = middleware(
    new NextRequest('https://ng.relyvora.com/terms', { headers: { host: 'ng.relyvora.com' } })
  );
  const ngPrivacyRes = middleware(
    new NextRequest('https://ng.relyvora.com/privacy', { headers: { host: 'ng.relyvora.com' } })
  );
  const corpRootRes = middleware(
    new NextRequest('https://relyvora.com/', { headers: { host: 'relyvora.com' } })
  );

  assert(
    ngRootRes.headers.get('x-middleware-rewrite')?.endsWith('/ng') &&
      stagingRootRes.headers.get('x-middleware-rewrite')?.endsWith('/ng') &&
      !ngBuyerPayRes.headers.get('location') &&
      !ngBuyerPayRes.headers.get('x-middleware-rewrite') &&
      !stagingBuyerOrderRes.headers.get('location') &&
      !ngTermsRes.headers.get('location') &&
      !ngPrivacyRes.headers.get('location') &&
      !corpRootRes.headers.get('location') &&
      !corpRootRes.headers.get('x-middleware-rewrite'),
    'Middleware rewrites ng/staging roots to /ng while passing buyer /pay/*, /order/*, legal pages, and corporate relyvora.com/ through directly with zero forced seller sign-in'
  );

  // 4. Compact header/footer & Mobile application-style bottom navigation
  console.log('\n--- 4. MOBILE BOTTOM NAVIGATION, COMPACT FOOTER & SIGN-OUT FLOW ---');
  assert(
    !navbarSrc.includes('#how-it-works') &&
      !navbarSrc.includes('#pricing') &&
      !navbarSrc.includes('#faq') &&
      footerSrc.includes('About Relyvora') &&
      footerSrc.includes('/terms') &&
      footerSrc.includes('/privacy') &&
      footerSrc.includes('/disputes') &&
      footerSrc.includes('/prohibited-items') &&
      footerSrc.includes('mailto:support@relyvora.com') &&
      !footerSrc.includes('Get started'),
    'Navbar removes obsolete marketing anchor links and ProductFooter renders compact legal/support strip without repeated registration ads'
  );

  assert(
    portalSrc.includes('aria-label="Mobile seller navigation"') &&
      portalSrc.includes('>Home<') &&
      portalSrc.includes('>Orders<') &&
      portalSrc.includes('Create') &&
      portalSrc.includes('>Payments<') &&
      portalSrc.includes('>More<') &&
      portalSrc.includes('aria-label="More seller options"') &&
      portalSrc.includes('safe-area-inset-bottom') &&
      portalSrc.includes('window.location.assign(target)') &&
      !/Available wallet balance|Withdraw funds|Withdraw to bank/i.test(portalSrc),
    'Seller dashboard implements mobile bottom nav (Home, Orders, Create, Payments, More + bottom sheet), safe-area support, sign-out redirect to auth screen, and zero wallet/withdrawal UI'
  );

  console.log('\n======================================================================');
  console.log(`APP-FIRST ARCHITECTURE SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
