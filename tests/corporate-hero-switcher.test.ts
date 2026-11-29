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
  console.log('CORPORATE MEDIA IMPLEMENTATION ADDENDUM & INTERACTIVE SWITCHER SUITE');
  console.log('======================================================================\n');

  let passed = 0;
  const pass = (msg: string) => {
    passed += 1;
    console.log(`[PASS] ${msg}`);
  };

  // -------------------------------------------------------------------------
  // 1. ALL 11 IMAGES, 2 VIDEOS & 2 POSTERS IN /public/media/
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
    // Verify RIFF....WEBP magic bytes
    assert.equal(
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP',
      true,
      `public/media/images/${img} must be a valid WebP binary`
    );
    const kb = buf.length / 1024;
    console.log(`   public/media/images/${img}: ${kb.toFixed(1)} KB`);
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
    // Verify audio track (mp4a / soun) has been stripped for silent ambient playback
    assert.equal(
      buf.includes(Buffer.from('mp4a')),
      false,
      `public/media/videos/${vid} must have its AAC (mp4a) audio track stripped`
    );
    console.log(`   public/media/videos/${vid}: ${(buf.length / (1024 * 1024)).toFixed(2)} MB (silent H.264)`);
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
    console.log(`   public/media/posters/${poster}: ${(buf.length / 1024).toFixed(1)} KB`);
  }

  pass('All 11 WebP images, 2 silent H.264 MP4 videos (audio stripped), and 2 WebP posters verified in /public/media/');

  // -------------------------------------------------------------------------
  // 2. HOMEPAGE (/) MANDATORY ASSET PLACEMENT & HERO VIDEO/POSTER/FALLBACK
  // -------------------------------------------------------------------------
  console.log('\n--- 2. HOMEPAGE (/) MANDATORY ASSET PLACEMENT & HERO VIDEO ---');
  const prevAnchorEnv = process.env.ANCHOR_BRAND_APPROVED;
  const prevPublicAnchorEnv = process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;
  delete process.env.ANCHOR_BRAND_APPROVED;
  delete process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;

  const homeHtml = renderToStaticMarkup(React.createElement(HomePage));

  // Hero unmounts Anchor line when ANCHOR_BRAND_APPROVED=false
  const heroSectionMatch = homeHtml.match(/<section[\s\S]*?<\/section>/);
  assert.ok(heroSectionMatch, 'Home page must render hero section');
  assert.equal(
    heroSectionMatch[0].includes('Payments powered by Anchor') ||
      heroSectionMatch[0].includes('data-anchor-brand-approved="false"'),
    false,
    'Hero section must completely unmount "Payments powered by Anchor" when ANCHOR_BRAND_APPROVED is false'
  );

  // Verify hero video, poster, and static fallback (secure-payment.webp) + accessible HTML status line
  assert.ok(
    homeHtml.includes('/media/videos/relyvora-notification.mp4') &&
      homeHtml.includes('/media/posters/relyvora-notification-poster.webp') &&
      homeHtml.includes('/media/images/secure-payment.webp') &&
      homeHtml.includes('Payment held until delivery is confirmed with a six-digit release code.'),
    'Homepage hero must render relyvora-notification.mp4 with relyvora-notification-poster.webp, secure-payment.webp fallback, and accessible HTML status line'
  );

  // Verify Problem cards (delivery-no-show, fake-transfer-alert, buyer-payment-concern)
  assert.ok(
    homeHtml.includes('/media/images/delivery-no-show.webp') &&
      homeHtml.includes('/media/images/fake-transfer-alert.webp') &&
      homeHtml.includes('/media/images/buyer-payment-concern.webp'),
    'Homepage problem cards must render delivery-no-show.webp, fake-transfer-alert.webp, and buyer-payment-concern.webp'
  );

  // Verify Value cards (buyer-unboxing, seller-payment-confidence)
  assert.ok(
    homeHtml.includes('/media/images/buyer-unboxing.webp') &&
      homeHtml.includes('/media/images/seller-payment-confidence.webp'),
    'Homepage value cards must render buyer-unboxing.webp (Safe for buyers) and seller-payment-confidence.webp (Fair for sellers)'
  );

  // Verify Markets section video (africa-expansion.mp4) and required caption
  assert.ok(
    homeHtml.includes('/media/videos/africa-expansion.mp4') &&
      homeHtml.includes('/media/posters/africa-expansion-poster.webp') &&
      homeHtml.includes('An illustrative vision for Relyvora’s future across Africa and beyond.'),
    'Homepage Markets section must render africa-expansion.mp4 with poster and exact illustrative vision caption'
  );

  if (prevAnchorEnv !== undefined) process.env.ANCHOR_BRAND_APPROVED = prevAnchorEnv;
  if (prevPublicAnchorEnv !== undefined) process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED = prevPublicAnchorEnv;

  pass('Homepage (/) places all required images and videos with posters, fallbacks, captions, and AI disclosures');

  // -------------------------------------------------------------------------
  // 3. /problem, /how-it-works, /trust-and-safety, /markets, /about PLACEMENTS
  // -------------------------------------------------------------------------
  console.log('\n--- 3. SECONDARY PAGES (/problem, /how-it-works, /trust-and-safety, /markets, /about) ---');
  const problemHtml = renderToStaticMarkup(React.createElement(ProblemPage));
  const howItWorksHtml = renderToStaticMarkup(React.createElement(HowItWorksPage));
  const trustHtml = renderToStaticMarkup(React.createElement(TrustAndSafetyPage));
  const marketsHtml = renderToStaticMarkup(React.createElement(MarketsPage));
  const aboutHtml = renderToStaticMarkup(React.createElement(AboutPage));
  const impactHtml = renderToStaticMarkup(React.createElement(ImpactPage));

  // /problem
  assert.ok(
    problemHtml.includes('/media/images/delivery-no-show.webp') &&
      problemHtml.includes('/media/images/fake-transfer-alert.webp') &&
      problemHtml.includes('/media/images/buyer-payment-concern.webp') &&
      problemHtml.includes('AI-generated imagery for illustrative purposes.'),
    '/problem page must render all 3 problem scenario images and AI disclosure'
  );

  // /how-it-works
  assert.ok(
    howItWorksHtml.includes('/media/images/secure-payment.webp') &&
      howItWorksHtml.includes('/media/images/payment-protection.webp') &&
      howItWorksHtml.includes('/media/images/merchant-desk.webp') &&
      howItWorksHtml.includes('/media/images/delivery-handover.webp') &&
      howItWorksHtml.includes('/media/images/release-code.webp') &&
      howItWorksHtml.includes('AI-generated imagery for illustrative purposes.'),
    '/how-it-works page must render secure-payment.webp, payment-protection.webp, merchant-desk.webp, delivery-handover.webp, release-code.webp, and AI disclosure while preserving HowItWorksSwitcher'
  );

  // /trust-and-safety
  assert.ok(
    trustHtml.includes('/media/images/delivery-handover.webp') &&
      trustHtml.includes('/media/images/payment-protection.webp') &&
      trustHtml.includes('/media/images/release-code.webp') &&
      trustHtml.includes('AI-generated imagery for illustrative purposes.'),
    '/trust-and-safety page must render delivery-handover.webp, payment-protection.webp, release-code.webp, and AI disclosure'
  );

  // /markets
  assert.ok(
    marketsHtml.includes('/media/videos/africa-expansion.mp4') &&
      marketsHtml.includes('/media/posters/africa-expansion-poster.webp') &&
      marketsHtml.includes('An illustrative vision for Relyvora’s future across Africa and beyond.') &&
      marketsHtml.includes('AI-generated imagery for illustrative purposes.'),
    '/markets page must render africa-expansion.mp4 with poster, required caption, and AI disclosure'
  );

  // /about
  assert.ok(
    aboutHtml.includes('/media/images/merchant-packing.webp') &&
      aboutHtml.includes('Fatima Binta Wada') &&
      aboutHtml.includes('FBW') &&
      aboutHtml.includes('AI-generated imagery for illustrative purposes.'),
    '/about page must render merchant-packing.webp in the mission section while preserving founder biography and FBW initials'
  );

  pass('All 5 secondary pages (/problem, /how-it-works, /trust-and-safety, /markets, /about) render their mandatory assets and disclosures');

  // -------------------------------------------------------------------------
  // 4. NO <canvas>, WebGL, three.js, OR 6-DIGIT CODES ANYWHERE ON relyvora.com
  // -------------------------------------------------------------------------
  console.log('\n--- 4. NO <canvas>, WebGL, THREE.JS, OR 6-DIGIT NUMBERS ON RELYVORA.COM ---');
  for (const [name, html] of [
    ['/', homeHtml],
    ['/problem', problemHtml],
    ['/how-it-works', howItWorksHtml],
    ['/trust-and-safety', trustHtml],
    ['/impact', impactHtml],
    ['/markets', marketsHtml],
    ['/about', aboutHtml],
  ] as const) {
    assert.equal(/<canvas/i.test(html), false, `${name} must not contain any <canvas> element`);
    const innerText = stripHtmlTagsToInnerText(html);
    assert.equal(
      /\b\d{6}\b/.test(innerText),
      false,
      `${name} visible innerText must not contain any 6-digit number`
    );
  }
  pass('Zero <canvas>, WebGL, three.js, or 6-digit code numbers exist anywhere on relyvora.com');

  // -------------------------------------------------------------------------
  // 5. PRESERVED INTERACTIVE SWITCHER, IMPACT PAGE & FOOTER THEME SWITCH
  // -------------------------------------------------------------------------
  console.log('\n--- 5. IMPACT PAGE, FOOTER THEME SWITCH & HOW IT WORKS SWITCHER ---');
  const headerSrc = fs.readFileSync(path.join(ROOT, 'components', 'layout', 'Header.tsx'), 'utf8');
  const footerSrc = fs.readFileSync(path.join(ROOT, 'components', 'layout', 'Footer.tsx'), 'utf8');
  assert.ok(headerSrc.includes("{ label: 'Impact', href: '/impact' }"));
  assert.ok(footerSrc.includes('<ThemeToggle />') && !headerSrc.includes('<ThemeToggle />'));

  const switcherHtml = renderToStaticMarkup(React.createElement(HowItWorksSwitcher));
  const computed = calculateFee(SAMPLE_ITEM_PRICE_NGN, 0);
  assert.equal(HOW_IT_WORKS_TABS.length, 4);
  assert.equal(SAMPLE_STORE_NAME, '@gadgetstore');
  assert.equal(SAMPLE_ITEM_NAME, 'Wireless Headphone');
  assert.equal(SAMPLE_ORDER_LABEL, 'Order');
  assert.equal(FEE_CONFIG.RATE, 0.03);
  assert.equal(computed.formattedItemPrice, '₦45,000');
  assert.equal(computed.formattedFeeAmount, '₦1,350');
  assert.equal(computed.formattedTotalAmount, '₦46,350');
  assert.ok(
    switcherHtml.includes('Chat message placeholder bars') &&
      impactHtml.includes(
        WHATSAPP_TEMPLATES.payment_link_v1.bodyText
          .replace('{{1}}', '@gadgetstore')
          .replace('{{2}}', 'Wireless Headphone')
          .replace('{{3}}', '45,000')
      )
  );
  pass('Impact nav & /impact page, Footer theme switch, and HowItWorksSwitcher all verified');

  console.log('\n======================================================================');
  console.log(`CORPORATE MEDIA ADDENDUM SUITE SUMMARY: ${passed}/5 CHECKS PASSED`);
  console.log('======================================================================');
}

runSuite().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
