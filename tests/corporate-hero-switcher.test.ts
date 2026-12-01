import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import HomePage from '../app/(corporate)/page';
import ProblemPage from '../app/(corporate)/problem/page';
import HowItWorksPage from '../app/(corporate)/how-it-works/page';
import TrustAndSafetyPage from '../app/(corporate)/trust-and-safety/page';
import ImpactPage from '../app/(corporate)/impact/page';
import MarketsPage from '../app/(corporate)/markets/page';
import AboutPage from '../app/(corporate)/about/page';
import { SellerAuthScreen } from '../components/auth/SellerAuthScreen';
import { Header } from '../components/layout/Header';
import { Navbar } from '../components/Navbar';
import {
  HOW_IT_WORKS_TABS,
  HowItWorksSwitcher,
  SAMPLE_ITEM_NAME,
  SAMPLE_ITEM_PRICE_NGN,
  SAMPLE_ORDER_LABEL,
  SAMPLE_STORE_NAME,
} from '../components/how-it-works/HowItWorksSwitcher';
import { FEE_CONFIG, calculateFee } from '../lib/feeConfig';
import { WHATSAPP_TEMPLATES } from '../lib/whatsapp';
import {
  REGISTERED_PREVIEW_TEMPLATES,
  renderOrderDispatchedTemplatePreview,
  renderPaymentLinkTemplatePreview,
} from '../lib/whatsappTemplatePreview';
import { NG_LANDING_COPY } from '../lib/ngLandingCopy';

const ROOT = process.cwd();

function stripHtmlTagsToInnerText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

async function runSuite() {
  console.log('======================================================================');
  console.log('CORPORATE DESIGN REFINEMENT, AMBIENT VIDEO & WHATSAPP MOCKUP SUITE');
  console.log('======================================================================\n');

  let passed = 0;
  const pass = (msg: string) => {
    passed += 1;
    console.log(`[PASS] ${msg}`);
  };

  // -------------------------------------------------------------------------
  // 1. ALL 11 IMAGES, 2 SILENT VIDEOS & 2 POSTERS IN /public/media/
  // -------------------------------------------------------------------------
  console.log('--- 1. MEDIA ASSET INVENTORY IN /public/media/{images,videos,posters} ---');
  const requiredImages = [
    'merchant-packing.webp',
    'seller-payment-confidence.webp',
    'buyer-unboxing.webp',
    'delivery-handover.webp',
    'buyer-payment-concern.webp',
    'secure-payment.webp',
    'release-code.webp',
    'payment-protection.webp',
    'merchant-desk.webp',
    'delivery-no-show.webp',
    'fake-transfer-alert.webp',
  ];

  for (const img of requiredImages) {
    const p = path.join(ROOT, 'public', 'media', 'images', img);
    assert.equal(fs.existsSync(p), true, `Missing required WebP image: public/media/images/${img}`);
    const buf = fs.readFileSync(p);
    assert.equal(
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP',
      true,
      `public/media/images/${img} must be a valid WebP binary`
    );
    const kb = buf.length / 1024;
    assert.ok(kb < 150, `${img} should be optimised WebP (< 150 KB, got ${kb.toFixed(1)} KB)`);
  }

  const requiredVideos = ['relyvora-notification.mp4', 'africa-expansion.mp4'];
  for (const vid of requiredVideos) {
    const p = path.join(ROOT, 'public', 'media', 'videos', vid);
    assert.equal(fs.existsSync(p), true, `Missing required MP4 video: public/media/videos/${vid}`);
    const buf = fs.readFileSync(p);
    assert.equal(
      buf.includes(Buffer.from('ftyp')) && buf.includes(Buffer.from('avc1')),
      true,
      `public/media/videos/${vid} must be a valid H.264 MP4 container`
    );
    assert.equal(
      buf.includes(Buffer.from('mp4a')),
      false,
      `public/media/videos/${vid} must have its AAC (mp4a) audio track stripped`
    );
  }

  const requiredPosters = [
    'relyvora-notification-poster.webp',
    'africa-expansion-poster.webp',
  ];
  for (const poster of requiredPosters) {
    const p = path.join(ROOT, 'public', 'media', 'posters', poster);
    assert.equal(fs.existsSync(p), true, `Missing required WebP poster: public/media/posters/${poster}`);
    const buf = fs.readFileSync(p);
    assert.equal(
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP',
      true,
      `public/media/posters/${poster} must be a valid WebP binary`
    );
  }

  pass('All 11 WebP images, 2 silent H.264 MP4 videos (audio stripped), and 2 WebP posters verified in /public/media/');

  // -------------------------------------------------------------------------
  // 2. HOMEPAGE (/) REFINED LAYOUT, BUYER/SELLER 2-COL + PRICING STRIP & CTA
  // -------------------------------------------------------------------------
  console.log('\n--- 2. HOMEPAGE (/) LAYOUT, 2-COL BUYER/SELLER + PRICING STRIP & DEEP MIDNIGHT CTA ---');
  const prevAnchorEnv = process.env.ANCHOR_BRAND_APPROVED;
  const prevPublicAnchorEnv = process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;
  delete process.env.ANCHOR_BRAND_APPROVED;
  delete process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;

  const homeHtml = renderToStaticMarkup(React.createElement(HomePage));

  const heroSectionMatch = homeHtml.match(/<section[\s\S]*?<\/section>/);
  assert.ok(heroSectionMatch, 'Home page must render hero section');
  assert.equal(
    heroSectionMatch[0].includes('Payments powered by Anchor') ||
      heroSectionMatch[0].includes('data-anchor-brand-approved="false"'),
    false,
    'Hero section must completely unmount "Payments powered by Anchor" when ANCHOR_BRAND_APPROVED is false'
  );

  // Verify hero description, video, poster, fallback, and updated caption
  const homeInnerText = stripHtmlTagsToInnerText(homeHtml);
  assert.ok(
    homeInnerText.includes(
      'Buy and sell online with peace of mind. Payments are securely held until the buyer receives their order and confirms delivery with a six-digit code.'
    ) &&
      homeHtml.includes('/media/videos/relyvora-notification.mp4') &&
      homeHtml.includes('/media/posters/relyvora-notification-poster.webp') &&
      homeHtml.includes('/media/images/secure-payment.webp') &&
      homeHtml.includes('Buyer protection. Seller confidence.') &&
      !homeHtml.includes('Buy and sell on WhatsApp and Instagram with peace of mind.') &&
      !homeHtml.includes('Payment held until delivery is confirmed with a six-digit release code.'),
    'Homepage hero must render platform-independent description, relyvora-notification.mp4, secure-payment.webp fallback, and "Buyer protection. Seller confidence." caption'
  );

  // Verify Problem cards (delivery-no-show, fake-transfer-alert, buyer-payment-concern)
  assert.ok(
    homeHtml.includes('/media/images/delivery-no-show.webp') &&
      homeHtml.includes('/media/images/fake-transfer-alert.webp') &&
      homeHtml.includes('/media/images/buyer-payment-concern.webp'),
    'Homepage problem cards must render delivery-no-show.webp, fake-transfer-alert.webp, and buyer-payment-concern.webp'
  );

  // Verify Buyer & Seller 2-column layout + horizontal Clear pricing strip
  assert.ok(
    homeHtml.includes('data-testid="home-safe-for-buyers"') &&
      homeHtml.includes('data-testid="home-fair-for-sellers"') &&
      homeHtml.includes('data-testid="home-clear-pricing-strip"') &&
      homeHtml.includes('/media/images/buyer-unboxing.webp') &&
      homeHtml.includes('/media/images/seller-payment-confidence.webp'),
    'Homepage must render 2 side-by-side Buyer & Seller cards plus the compact horizontal Clear pricing strip below'
  );

  // Verify Markets section video (africa-expansion.mp4) and removal of the Markets caption
  assert.ok(
    homeHtml.includes('data-video-src="/media/videos/africa-expansion.mp4"') &&
      homeHtml.includes('data-poster-src="/media/posters/africa-expansion-poster.webp"') &&
      !homeHtml.includes('An illustrative vision for Relyvora’s future across Africa and beyond.'),
    'Homepage Markets section must render africa-expansion.mp4 with poster and zero Markets caption'
  );

  // Verify Final CTA deep midnight background
  assert.ok(
    homeHtml.includes('data-testid="home-final-cta"') &&
      homeHtml.includes('bg-[#0A1B3D]') &&
      homeHtml.includes('Ready to trade without the fear?'),
    'Homepage Final CTA must use deep midnight (#0A1B3D) high-contrast closing band'
  );

  if (prevAnchorEnv !== undefined) process.env.ANCHOR_BRAND_APPROVED = prevAnchorEnv;
  if (prevPublicAnchorEnv !== undefined) process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED = prevPublicAnchorEnv;

  pass('Homepage (/) renders refined Hero, 4:3 Problem stories, 2-col Buyer/Seller + horizontal Clear pricing strip, Markets banner, and deep midnight Final CTA');

  // -------------------------------------------------------------------------
  // 3. ZERO REPETITIVE "AI-generated imagery for illustrative purposes." CAPTIONS
  // -------------------------------------------------------------------------
  console.log('\n--- 3. REMOVAL OF REPETITIVE AI DISCLOSURE CAPTIONS ACROSS ALL PAGES ---');
  const problemHtml = renderToStaticMarkup(React.createElement(ProblemPage));
  const howItWorksHtml = renderToStaticMarkup(React.createElement(HowItWorksPage));
  const trustHtml = renderToStaticMarkup(React.createElement(TrustAndSafetyPage));
  const marketsHtml = renderToStaticMarkup(React.createElement(MarketsPage));
  const aboutHtml = renderToStaticMarkup(React.createElement(AboutPage));
  const impactHtml = renderToStaticMarkup(React.createElement(ImpactPage));
  const ngAuthSrc = fs.readFileSync('app/(app)/ng/page.tsx', 'utf8');
  const sellerAuthSrc = fs.readFileSync('components/auth/SellerAuthScreen.tsx', 'utf8');

  for (const [name, html] of [
    ['/', homeHtml],
    ['/problem', problemHtml],
    ['/how-it-works', howItWorksHtml],
    ['/trust-and-safety', trustHtml],
    ['/impact', impactHtml],
    ['/markets', marketsHtml],
    ['/about', aboutHtml],
  ] as const) {
    assert.equal(
      html.includes('AI-generated imagery for illustrative purposes.'),
      false,
      `${name} must not contain repetitive "AI-generated imagery for illustrative purposes." captions`
    );
    assert.equal(/<canvas/i.test(html), false, `${name} must not contain any <canvas> element`);
    const innerText = stripHtmlTagsToInnerText(html);
    assert.equal(
      /\b\d{6}\b/.test(innerText),
      false,
      `${name} visible innerText must not contain any 6-digit number`
    );
  }

  // Verify secondary pages still render all mandatory assets
  assert.ok(
    problemHtml.includes('/media/images/delivery-no-show.webp') &&
      problemHtml.includes('/media/images/fake-transfer-alert.webp') &&
      problemHtml.includes('/media/images/buyer-payment-concern.webp')
  );
  assert.ok(
    howItWorksHtml.includes('/media/images/secure-payment.webp') &&
      howItWorksHtml.includes('/media/images/payment-protection.webp') &&
      howItWorksHtml.includes('/media/images/merchant-desk.webp') &&
      howItWorksHtml.includes('/media/images/delivery-handover.webp') &&
      howItWorksHtml.includes('/media/images/release-code.webp')
  );
  const howItWorksInnerText = stripHtmlTagsToInnerText(howItWorksHtml).replace(/\s+\./g, '.');
  assert.ok(
    howItWorksInnerText.includes(
      'Every protected order generates a unique six-digit confirmation code sent privately to the buyer. Upon delivery, the buyer inspects the item to confirm that it matches the agreed order. If the order is satisfactory, the buyer provides the release code to confirm delivery and authorise payment to the seller. If there is an issue with the order, the buyer should raise a dispute in accordance with Relyvora’s Dispute Policy.'
    ) &&
      howItWorksHtml.includes('href="/disputes"') &&
      !howItWorksInnerText.includes('shares the code only when ready to release payment'),
    '/how-it-works release code section must render updated inspection/dispute copy with Dispute Policy link'
  );
  assert.ok(
    trustHtml.includes('/media/images/delivery-handover.webp') &&
      trustHtml.includes('/media/images/payment-protection.webp') &&
      trustHtml.includes('/media/images/release-code.webp') &&
      trustHtml.includes('data-testid="trust-written-policy-card"') &&
      !trustHtml.includes('All security imagery is conceptual') &&
      !trustHtml.includes('Relyvora does not physically lock customer packages'),
    '/trust-and-safety must remove the conceptual imagery explanation and render the rebalanced Written dispute policy card'
  );

  // Verify Home icon navigation in Header (global) and Navbar (NG)
  const headerHtml = renderToStaticMarkup(React.createElement(Header));
  const navbarHtml = renderToStaticMarkup(React.createElement(Navbar));
  assert.ok(
    headerHtml.includes('aria-label="Home"') &&
      headerHtml.includes('title="Home"') &&
      headerHtml.includes('aria-label="Relyvora home"') &&
      headerHtml.includes('>Home<') &&
      navbarHtml.includes('aria-label="Home"') &&
      navbarHtml.includes('title="Home"') &&
      navbarHtml.includes('aria-label="Relyvora home"'),
    'Both global Header (including mobile drawer) and NG Navbar must render minimalist Home icon navigation beside the clickable Relyvora logo'
  );
  assert.ok(
    marketsHtml.includes('data-video-src="/media/videos/africa-expansion.mp4"') &&
      !marketsHtml.includes('An illustrative vision for Relyvora’s future across Africa and beyond.')
  );
  assert.ok(
    aboutHtml.includes('/media/images/merchant-packing.webp') &&
      aboutHtml.includes('Fatima Binta Wada') &&
      aboutHtml.includes('FBW')
  );

  pass('Zero repetitive AI disclosure captions, zero <canvas>/three.js, zero 6-digit codes, and all mandatory assets present across all corporate pages');

  // -------------------------------------------------------------------------
  // 4. WHATSAPP TEMPLATE MOCKUP VERIFICATION (relyvora.com & ng.relyvora.com)
  // -------------------------------------------------------------------------
  console.log('\n--- 4. WHATSAPP TEMPLATE MOCKUP SYNCHRONIZATION (relyvora.com & ng.relyvora.com) ---');
  assert.equal(
    REGISTERED_PREVIEW_TEMPLATES.payment_link_v1.bodyTemplate,
    WHATSAPP_TEMPLATES.payment_link_v1.bodyText,
    'payment_link_v1 preview bodyTemplate must match WHATSAPP_TEMPLATES.payment_link_v1.bodyText'
  );
  assert.equal(
    REGISTERED_PREVIEW_TEMPLATES.order_dispatched_v1.bodyTemplate,
    WHATSAPP_TEMPLATES.order_dispatched_v1.bodyText,
    'order_dispatched_v1 preview bodyTemplate must match WHATSAPP_TEMPLATES.order_dispatched_v1.bodyText'
  );

  const expectedStep1Body =
    'Hello. GadgetStore has created a payment link on Relyvora for Wireless Headphones (₦45,000). Your payment is securely held until your order is delivered. Tap Continue to open your payment page.';
  const step1Rendered = renderPaymentLinkTemplatePreview();
  assert.equal(step1Rendered.bodyText, expectedStep1Body);
  assert.equal(step1Rendered.footerText, "Not expecting this? Tap 'Not my order.'");
  assert.deepEqual(
    step1Rendered.buttons.map((b) => `${b.type}:${b.text}`),
    ['QUICK_REPLY:Continue', 'QUICK_REPLY:Not my order', 'URL:Review and pay']
  );

  const step3Rendered = renderOrderDispatchedTemplatePreview();
  assert.ok(
    step3Rendered.bodyText.includes('Good news: GadgetStore marked your order Wireless Headphones (Ref: ORD-4501) as dispatched with Dispatch Rider.') &&
      step3Rendered.bodyText.includes('Please inspect your package carefully on arrival before finalizing order handover on Relyvora.')
  );

  const switcherHtml = renderToStaticMarkup(React.createElement(HowItWorksSwitcher));
  const computed = calculateFee(SAMPLE_ITEM_PRICE_NGN, 0);
  assert.equal(HOW_IT_WORKS_TABS.length, 4);
  assert.equal(HOW_IT_WORKS_TABS[1].stepTitle, 'Buyer pays and payment is protected');
  assert.equal(HOW_IT_WORKS_TABS[1].statusPillText, 'Payment protected');
  assert.equal(SAMPLE_STORE_NAME, 'GadgetStore');
  assert.equal(SAMPLE_ITEM_NAME, 'Wireless Headphones');
  assert.equal(SAMPLE_ORDER_LABEL, 'Order');
  assert.equal(FEE_CONFIG.RATE, 0.03);
  assert.equal(computed.formattedItemPrice, '₦45,000');
  assert.equal(computed.formattedFeeAmount, '₦1,350');
  assert.equal(computed.formattedTotalAmount, '₦46,350');

  // Verify Step 1, Step 2, and Step 3 messages/statuses are rendered inside HowItWorksSwitcher
  assert.ok(
    switcherHtml.includes(expectedStep1Body) &&
      switcherHtml.includes('Not expecting this? Tap &#x27;Not my order.&#x27;') &&
      switcherHtml.includes('Continue') &&
      switcherHtml.includes('Not my order') &&
      switcherHtml.includes('Review and pay') &&
      switcherHtml.includes('Payment protected') &&
      switcherHtml.includes('Your payment is confirmed and securely held while <strong class="text-[#0A1B3D] dark:text-white">GadgetStore</strong> prepares your order for dispatch.') &&
      switcherHtml.includes('Step 2 of 4 · Awaiting dispatch') &&
      !switcherHtml.includes('Money held with our banking partner') &&
      !switcherHtml.includes('Funds locked until delivery') &&
      switcherHtml.includes(step3Rendered.bodyText) &&
      switcherHtml.includes('View Order') &&
      !switcherHtml.includes('Sample Store') &&
      !switcherHtml.includes('Sample item') &&
      !switcherHtml.includes('data-testid="hiw-step1-summary-card"') &&
      !switcherHtml.includes('data-testid="hiw-step2-summary-card"') &&
      !switcherHtml.includes('data-testid="hiw-step3-summary-card"') &&
      !switcherHtml.includes('data-testid="hiw-step4-summary-card"') &&
      !switcherHtml.includes('phone-order-summary-card'),
    'HowItWorksSwitcher must render Step 2 "Payment protected" + "Step 2 of 4 · Awaiting dispatch" and GadgetStore & Wireless Headphones consistently across all stages'
  );
  assert.equal(
    switcherHtml.includes('Secured by Relyvora') || switcherHtml.includes('>WhatsApp<'),
    false,
    'HowItWorksSwitcher must not contain "Secured by Relyvora" or the redundant "WHATSAPP" badge'
  );

  // Verify /impact also renders GadgetStore & Wireless Headphones
  assert.ok(
    impactHtml.includes(expectedStep1Body) &&
      !impactHtml.includes('Sample Store') &&
      !impactHtml.includes('Sample item'),
    '/impact page must render payment_link_v1 with GadgetStore and Wireless Headphones'
  );

  // Verify ng.relyvora.com (/ng) is application-first (no marketing phone mockup or duplicated corporate copy) while shared template registry remains synchronized
  assert.equal(NG_LANDING_COPY.whatsappPreview.messageText, expectedStep1Body);
  assert.equal(NG_LANDING_COPY.whatsappPreview.footerText, "Not expecting this? Tap 'Not my order.'");
  assert.deepEqual(NG_LANDING_COPY.whatsappPreview.quickReplies, ['Continue', 'Not my order']);
  assert.equal(NG_LANDING_COPY.whatsappPreview.urlButtonLabel, 'Review and pay');
  assert.equal(NG_LANDING_COPY.howItWorks.steps[1].title, 'Buyer pays and payment is protected');
  assert.ok(
    ngAuthSrc.includes('resolveNgEntryDestinationServer') &&
      ngAuthSrc.includes('<SellerAuthScreen') &&
      !ngAuthSrc.includes('PricingCalculator') &&
      !ngAuthSrc.includes('FAQAccordion') &&
      sellerAuthSrc.includes('Welcome back.') &&
      sellerAuthSrc.includes('Create an account') &&
      typeof SellerAuthScreen === 'function',
    'ng.relyvora.com (/ng) renders application-first auth entry (no duplicated marketing landing page) while corporate WhatsApp mockups remain synchronized'
  );

  pass('WhatsApp mockups on relyvora.com render payment_link_v1 & order_dispatched_v1 from the template registry and ng.relyvora.com (/ng) serves application-first auth entry');

  console.log('\n======================================================================');
  console.log(`CORPORATE DESIGN REFINEMENT SUITE SUMMARY: ${passed}/4 CHECKS PASSED`);
  console.log('======================================================================');
}

runSuite().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
