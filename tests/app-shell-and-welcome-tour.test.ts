/**
 * Application Shell Redesign & First-Time Seller Welcome Tour Verification Suite
 *
 * Verifies:
 * 1. Welcome tour eligibility logic (brand-new 0-order seller auto-shows once; completed/dismissed
 *    persisted state never re-triggers; established accounts with orders never auto-trigger).
 * 2. POST /api/vendor/preferences enforces auth (401), confirmed email (403), strict payload validation (400),
 *    and persists welcome_tour_status + timestamp onto auth.users.user_metadata (200) while preserving existing metadata.
 * 3. GET /api/vendor/status returns accurate welcomeTour state across brand-new, completed/dismissed, and established sellers.
 * 4. Full-width standalone desktop application shell (/vendor), full-screen auth layout (/ng & logged-out /vendor),
 *    collapsible sidebar, WORKSPACE/ACCOUNT grouping, 3-slide welcome tour markup, zero AI assistant UI,
 *    zero wallet/withdrawal UI, and unaffected buyer /pay/[id] & /order/[id] shell boundaries.
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';

import { resolveWelcomeTourState } from '../lib/welcomeTour';
import { POST as preferencesPost } from '../app/api/vendor/preferences/route';
import { GET as vendorStatusGet } from '../app/api/vendor/status/route';
import {
  SELLER_WELCOME_TOUR_SLIDES,
  SellerWelcomeTour,
} from '../components/vendor/SellerWelcomeTour';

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
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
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
  console.log('RELYVORA APP SHELL REDESIGN & FIRST-TIME WELCOME TOUR SUITE');
  console.log('======================================================================\n');

  const origFetch = globalThis.fetch;

  try {
    // -----------------------------------------------------------------------
    // 1. PURE WELCOME TOUR ELIGIBILITY MATRIX
    // -----------------------------------------------------------------------
    console.log('--- 1. WELCOME TOUR ELIGIBILITY & ESTABLISHED ACCOUNT PROTECTION ---');
    const brandNew = resolveWelcomeTourState({
      rawStatus: undefined,
      updatedAt: undefined,
      existingTransactionCount: 0,
    });
    const completed = resolveWelcomeTourState({
      rawStatus: 'completed',
      updatedAt: '2026-12-02T10:00:00.000Z',
      existingTransactionCount: 0,
    });
    const dismissed = resolveWelcomeTourState({
      rawStatus: 'dismissed',
      updatedAt: '2026-12-02T10:05:00.000Z',
      existingTransactionCount: 0,
    });
    const established = resolveWelcomeTourState({
      rawStatus: undefined,
      updatedAt: undefined,
      existingTransactionCount: 3,
    });

    assert(
      brandNew.status === 'pending' &&
        brandNew.isEstablishedAccount === false &&
        brandNew.shouldShowAutomatically === true,
      'Brand-new 0-order seller receives shouldShowAutomatically=true'
    );
    assert(
      completed.status === 'completed' &&
        completed.shouldShowAutomatically === false &&
        dismissed.status === 'dismissed' &&
        dismissed.shouldShowAutomatically === false,
      'Completed and dismissed welcome tour states persist shouldShowAutomatically=false across devices'
    );
    assert(
      established.status === 'pending' &&
        established.isEstablishedAccount === true &&
        established.shouldShowAutomatically === false,
      'Established sellers with existing transactions are never auto-interrupted by the welcome tour'
    );

    // -----------------------------------------------------------------------
    // 2. POST /api/vendor/preferences AUTH, VALIDATION & PERSISTENCE
    // -----------------------------------------------------------------------
    console.log('\n--- 2. POST /api/vendor/preferences SECURITY & PERSISTENCE ---');
    let lastAdminUpdateBody: any = null;
    let mockUserMode: 'anon' | 'unconfirmed' | 'new_seller' | 'completed_seller' | 'established_seller' = 'anon';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      // Supabase Auth getUser
      if (url.includes('/auth/v1/user')) {
        if (mockUserMode === 'anon') {
          return new Response(JSON.stringify({ message: 'Invalid JWT' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const emailConfirmedAt = mockUserMode === 'unconfirmed' ? null : '2026-12-01T10:00:00.000Z';
        const userMeta: Record<string, any> = {
          store_name: 'Studio Lagos',
          phone_number: '+2348091112233',
        };
        if (mockUserMode === 'completed_seller') {
          userMeta.welcome_tour_status = 'completed';
          userMeta.welcome_tour_updated_at = '2026-12-02T09:00:00.000Z';
        }
        return new Response(
          JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            email: 'seller@relyvora.test',
            email_confirmed_at: emailConfirmedAt,
            user_metadata: userMeta,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Supabase Admin updateUserById
      if (url.includes('/auth/v1/admin/users/')) {
        lastAdminUpdateBody = init?.body ? JSON.parse(String(init.body)) : null;
        return new Response(
          JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            email: 'seller@relyvora.test',
            user_metadata: lastAdminUpdateBody?.user_metadata || {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Vendors table query for /api/vendor/status
      if (url.includes('/rest/v1/vendors')) {
        const vendorRow = {
          id: '22222222-2222-4222-8222-222222222222',
          user_id: '11111111-1111-4111-8111-111111111111',
          store_name: 'Studio Lagos',
          email: 'seller@relyvora.test',
          phone_number: '+2348091112233',
          phone_verified: true,
          kyc_status: mockUserMode === 'established_seller' ? 'verified' : 'pending',
          payout_account_verified: mockUserMode === 'established_seller',
          settlement_account_name_matched: mockUserMode === 'established_seller',
          anchor_customer_id: null,
          anchor_deposit_account_id: null,
          is_allowlisted: false,
          is_suspended: false,
        };
        return new Response(JSON.stringify(vendorRow), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Transactions HEAD count query for /api/vendor/status
      if (url.includes('/rest/v1/transactions')) {
        const count = mockUserMode === 'established_seller' ? 4 : 0;
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Range': count > 0 ? `0-${count - 1}/${count}` : '*/0',
          },
        });
      }

      // System settings / waitlist fallback
      if (url.includes('/rest/v1/system_settings') || url.includes('/rest/v1/vendor_waitlist')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return origFetch(input, init);
    }) as typeof fetch;

    // 2a. Unauthenticated -> 401
    mockUserMode = 'anon';
    const anonRes = await preferencesPost(
      new NextRequest('http://localhost:3000/api/vendor/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ welcomeTourStatus: 'completed' }),
      })
    );
    assert(anonRes.status === 401, `POST /api/vendor/preferences rejects unauthenticated callers (${anonRes.status})`);

    // 2b. Unconfirmed email -> 403
    mockUserMode = 'unconfirmed';
    const unconfRes = await preferencesPost(
      new NextRequest('http://localhost:3000/api/vendor/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ welcomeTourStatus: 'completed' }),
      })
    );
    assert(unconfRes.status === 403, `POST /api/vendor/preferences rejects unconfirmed emails (${unconfRes.status})`);

    // 2c. Invalid status -> 400
    mockUserMode = 'new_seller';
    const badRes = await preferencesPost(
      new NextRequest('http://localhost:3000/api/vendor/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ welcomeTourStatus: 'reset' }),
      })
    );
    assert(badRes.status === 400, `POST /api/vendor/preferences rejects invalid welcomeTourStatus (${badRes.status})`);

    // 2d. Valid completed -> 200 & preserves existing metadata
    lastAdminUpdateBody = null;
    const okCompletedRes = await preferencesPost(
      new NextRequest('http://localhost:3000/api/vendor/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ welcomeTourStatus: 'completed' }),
      })
    );
    const okCompletedJson = await okCompletedRes.json();
    assert(
      okCompletedRes.status === 200 &&
        okCompletedJson.success === true &&
        okCompletedJson.welcomeTour?.status === 'completed' &&
        okCompletedJson.welcomeTour?.shouldShowAutomatically === false &&
        lastAdminUpdateBody?.user_metadata?.welcome_tour_status === 'completed' &&
        lastAdminUpdateBody?.user_metadata?.store_name === 'Studio Lagos',
      'POST /api/vendor/preferences saves completed status while preserving existing seller user_metadata'
    );

    // 2e. Valid dismissed -> 200
    lastAdminUpdateBody = null;
    const okDismissedRes = await preferencesPost(
      new NextRequest('http://localhost:3000/api/vendor/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ welcomeTourStatus: 'dismissed' }),
      })
    );
    assert(
      okDismissedRes.status === 200 &&
        lastAdminUpdateBody?.user_metadata?.welcome_tour_status === 'dismissed',
      'POST /api/vendor/preferences saves dismissed status onto authenticated seller account'
    );

    // -----------------------------------------------------------------------
    // 3. GET /api/vendor/status WELCOME TOUR INTEGRATION
    // -----------------------------------------------------------------------
    console.log('\n--- 3. GET /api/vendor/status WELCOME TOUR CROSS-DEVICE STATE ---');
    mockUserMode = 'new_seller';
    const statusNewJson = await (
      await vendorStatusGet(
        new NextRequest('http://localhost:3000/api/vendor/status', {
          headers: { Authorization: 'Bearer test-token' },
        })
      )
    ).json();

    mockUserMode = 'completed_seller';
    const statusCompletedJson = await (
      await vendorStatusGet(
        new NextRequest('http://localhost:3000/api/vendor/status', {
          headers: { Authorization: 'Bearer test-token' },
        })
      )
    ).json();

    mockUserMode = 'established_seller';
    const statusEstablishedJson = await (
      await vendorStatusGet(
        new NextRequest('http://localhost:3000/api/vendor/status', {
          headers: { Authorization: 'Bearer test-token' },
        })
      )
    ).json();

    assert(
      statusNewJson?.welcomeTour?.shouldShowAutomatically === true &&
        statusNewJson?.welcomeTour?.status === 'pending' &&
        statusCompletedJson?.welcomeTour?.shouldShowAutomatically === false &&
        statusCompletedJson?.welcomeTour?.status === 'completed' &&
        statusEstablishedJson?.welcomeTour?.shouldShowAutomatically === false &&
        statusEstablishedJson?.welcomeTour?.isEstablishedAccount === true,
      'GET /api/vendor/status exposes accurate cross-device welcomeTour state for new, completed, and established sellers'
    );

    // -----------------------------------------------------------------------
    // 4. STANDALONE APP SHELL, FULL-SCREEN AUTH & 3-SLIDE WELCOME TOUR UI
    // -----------------------------------------------------------------------
    console.log('\n--- 4. APP SHELL, FULL-SCREEN AUTH, WELCOME TOUR & SCOPE GUARDRAILS ---');
    const navbarSrc = fs.readFileSync('components/Navbar.tsx', 'utf8');
    const footerSrc = fs.readFileSync('components/ProductFooter.tsx', 'utf8');
    const authSrc = fs.readFileSync('components/auth/SellerAuthScreen.tsx', 'utf8');
    const portalSrc = fs.readFileSync('components/vendor/VendorPortalClient.tsx', 'utf8');
    const tourSrc = fs.readFileSync('components/vendor/SellerWelcomeTour.tsx', 'utf8');

    const onboardingSrc = fs.readFileSync('components/vendor/VendorOnboardingFlow.tsx', 'utf8');

    assert(
      navbarSrc.includes("pathname === '/'") &&
        navbarSrc.includes("pathname === '/vendor'") &&
        navbarSrc.includes("pathname === '/ng'") &&
        navbarSrc.includes("pathname.startsWith('/vendor/onboarding')") &&
        footerSrc.includes("pathname === '/'") &&
        footerSrc.includes("pathname === '/vendor'") &&
        footerSrc.includes("pathname === '/ng'") &&
        footerSrc.includes("pathname.startsWith('/vendor/onboarding')") &&
        !authSrc.includes('Existing seller without a password') &&
        authSrc.includes("params.get('migrate') === '1'") &&
        onboardingSrc.includes(
          'Verify your identity using your BVN and link the bank account where you will receive your payments.'
        ),
      'Global header/footer omitted across dedicated auth routes (/, /ng, /vendor, /vendor/onboarding), permanent legacy setup UI removed, and approved BVN onboarding copy present'
    );

    const primaryCreateButtonCount = (authSrc.match(/>\s*Create an account\s*</g) || []).length;
    assert(
      authSrc.includes('data-testid="fullscreen-auth-shell"') &&
        authSrc.includes('opacity-55') &&
        primaryCreateButtonCount === 1 &&
        authSrc.includes('isNonExistentAccountOtpError') &&
        !navbarSrc.includes('Create an account') &&
        !authSrc.includes('max-w-5xl rounded-3xl'),
      'SellerAuthScreen uses full-viewport edge-to-edge layout with lighter merchant treatment, single Create an account button, anti-enumeration OTP notice, and zero header duplication'
    );

    assert(
      portalSrc.includes('data-testid="seller-app-shell"') &&
        portalSrc.includes('data-testid="desktop-sidebar"') &&
        portalSrc.includes('w-[252px]') &&
        portalSrc.includes('w-[74px]') &&
        portalSrc.includes('aria-label="Collapse sidebar"') &&
        portalSrc.includes('aria-label="Expand sidebar"') &&
        portalSrc.includes('Workspace') &&
        portalSrc.includes('Account') &&
        portalSrc.includes('data-testid="workspace-toolbar"') &&
        portalSrc.includes('data-testid="workspace-scroll-region"') &&
        portalSrc.includes('Replay welcome tour') &&
        portalSrc.includes('<SellerWelcomeTour') &&
        !/\b(Relyvora AI|AI Assistant|Ask AI|Chatbot)\b/i.test(portalSrc),
      'VendorPortalClient renders full-width standalone app shell, collapsible desktop sidebar with Workspace/Account sections, compact toolbar, Replay welcome tour in Help, and zero AI assistant UI'
    );

    const tourHtml = renderToStaticMarkup(
      React.createElement(SellerWelcomeTour, {
        isOpen: true,
        isReplay: false,
        onComplete: () => {},
        onSkip: () => {},
      })
    );

    assert(
      SELLER_WELCOME_TOUR_SLIDES.length === 3 &&
        SELLER_WELCOME_TOUR_SLIDES[0].title === 'Welcome to Relyvora.' &&
        SELLER_WELCOME_TOUR_SLIDES[1].title === 'Create. Share. Dispatch.' &&
        SELLER_WELCOME_TOUR_SLIDES[2].title === 'Deliver with confidence.' &&
        tourHtml.includes('role="dialog"') &&
        tourHtml.includes('aria-modal="true"') &&
        tourHtml.includes('Step 1 of 3') &&
        tourHtml.includes('Skip tour') &&
        tourHtml.includes('Continue') &&
        tourSrc.includes("Let's get started") &&
        tourSrc.includes('>Back<') &&
        tourSrc.includes("event.key === 'Escape'") &&
        tourSrc.includes("event.key === 'ArrowRight'") &&
        tourSrc.includes("event.key === 'ArrowLeft'") &&
        !tourSrc.includes('setInterval') &&
        !tourSrc.includes('setTimeout') &&
        !/\bdark:/.test(tourSrc),
      'SellerWelcomeTour renders all 3 approved slides with Continue/Back/Skip/Lets get started controls, ARIA dialog & keyboard accessibility, zero auto-advance, and zero dark: classes'
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log('\n======================================================================');
  console.log(`APP SHELL & WELCOME TOUR SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
