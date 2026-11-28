import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import HomePage from '../app/(corporate)/page';
import HowItWorksPage from '../app/(corporate)/how-it-works/page';
import TrustAndSafetyPage from '../app/(corporate)/trust-and-safety/page';
import ImpactPage from '../app/(corporate)/impact/page';
import {
  HERO_CAROUSEL_SLIDES,
  HeroCarousel,
} from '../components/hero/HeroCarousel';
import {
  HOW_IT_WORKS_TABS,
  HowItWorksSwitcher,
  SAMPLE_ITEM_NAME,
  SAMPLE_ITEM_PRICE_NGN,
  SAMPLE_ORDER_LABEL,
  SAMPLE_STORE_NAME,
} from '../components/how-it-works/HowItWorksSwitcher';
import {
  HANDOVER_ALT_TEXT,
  HANDOVER_ILLUSTRATIVE_CAPTION,
  HandoverIllustration,
} from '../components/common/HandoverIllustration';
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
  console.log('CORPORATE HERO CAROUSEL, OBJECT RENDERS, /IMPACT & DARK MODE SUITE');
  console.log('======================================================================\n');

  let passed = 0;
  const pass = (msg: string) => {
    passed += 1;
    console.log(`[PASS] ${msg}`);
  };

  // -------------------------------------------------------------------------
  // 1. HERO CAROUSEL: 4 SLIDES IN ORDER WITH EXACT PILLS, CAPTIONS & LINKS
  // -------------------------------------------------------------------------
  console.log('--- 1. HERO CAROUSEL (4 SLIDES, EXACT PILLS, CAPTIONS, LINKS & CONTROLS) ---');
  assert.equal(HERO_CAROUSEL_SLIDES.length, 4, 'HeroCarousel must define exactly 4 slides');

  assert.deepEqual(
    HERO_CAROUSEL_SLIDES.map((s) => ({
      pill: s.pill,
      caption: s.caption,
      linkLabel: s.linkLabel,
      linkHref: s.linkHref,
      illustrativeCaption: s.illustrativeCaption,
    })),
    [
      {
        pill: 'Safe DM payments',
        caption: 'Your money waits until delivery is confirmed.',
        linkLabel: 'How it works',
        linkHref: '/how-it-works',
        illustrativeCaption: 'Illustrative. AI-generated.',
      },
      {
        pill: 'For sellers',
        caption: 'Ship knowing the payment is held.',
        linkLabel: 'Create your seller account',
        linkHref: 'https://ng.relyvora.com',
        illustrativeCaption: 'Illustrative. AI-generated.',
      },
      {
        pill: 'Delivery confirmation',
        caption: 'Six digits, shared only after you check the order.',
        linkLabel: 'Trust and safety',
        linkHref: '/trust-and-safety',
        illustrativeCaption: 'Illustrative. AI-generated.',
      },
      {
        pill: 'Our markets',
        caption: 'Starting in Nigeria. Ghana, Kenya and South Africa coming soon.',
        linkLabel: 'See markets',
        linkHref: '/markets',
        illustrativeCaption: 'Illustrative. AI-generated.',
      },
    ],
    'All 4 slides must match the exact required pills, captions, links, and illustrative caption'
  );

  const heroHtml = renderToStaticMarkup(React.createElement(HeroCarousel));
  assert.ok(
    heroHtml.includes('aria-label="Previous slide"') &&
      heroHtml.includes('aria-label="Next slide"'),
    'Hero carousel must render keyboard-operable "Previous slide" and "Next slide" arrow buttons'
  );
  assert.ok(
    heroHtml.includes('data-testid="hero-carousel-pause"'),
    'Hero carousel must render a visible pause button on the card'
  );
  assert.ok(
    heroHtml.includes('Safe DM payments') &&
      heroHtml.includes('Your money waits until delivery is confirmed.') &&
      heroHtml.includes('How it works') &&
      heroHtml.includes('Illustrative. AI-generated.'),
    'First slide must render immediately as static HTML so the hero is never blank'
  );

  // Verify Slide 3 has 6 empty slots with zero digits, and Slide 4 has only NG (Live) + GH, KE, ZA (Coming soon)
  const slide3SlotCount = (heroHtml.match(/data-testid="hero-slide3-empty-slot-/g) || []).length;
  assert.equal(slide3SlotCount, 6, 'Slide 3 must render six empty release-code slots');
  assert.ok(
    heroHtml.includes('Nigeria') &&
      heroHtml.includes('Live') &&
      heroHtml.includes('Ghana') &&
      heroHtml.includes('Kenya') &&
      heroHtml.includes('South Africa') &&
      heroHtml.includes('Coming soon'),
    'Slide 4 live HTML overlay must show Nigeria (Live) and Ghana, Kenya, South Africa (Coming soon)'
  );

  const heroSrc = fs.readFileSync(
    path.join(ROOT, 'components', 'hero', 'HeroCarousel.tsx'),
    'utf8'
  );
  const globalsCss = fs.readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf8');
  assert.ok(
    heroSrc.includes('AUTOPLAY_INTERVAL_MS = 6000') &&
      heroSrc.includes('prefers-reduced-motion: reduce') &&
      heroSrc.includes('setStoppedByArrowInteraction(true)') &&
      globalsCss.includes('150ms forwards'),
    'HeroCarousel must autoplay every 6s, stop on arrow interaction, respect prefers-reduced-motion, and stagger caption lines 150ms apart'
  );
  pass(
    'HeroCarousel renders all 4 slides in order with exact pills, captions, links, 150ms line stagger, 6s autoplay, pause button, arrow controls, and reduced-motion support'
  );

  // -------------------------------------------------------------------------
  // 2. NO <canvas>, WebGL, OR three.js ANYWHERE ON relyvora.com
  // -------------------------------------------------------------------------
  console.log('\n--- 2. NO <canvas>, WebGL, OR THREE.JS ON RELYVORA.COM ---');
  const homeHtml = renderToStaticMarkup(React.createElement(HomePage));
  const howItWorksHtml = renderToStaticMarkup(React.createElement(HowItWorksPage));
  const trustHtml = renderToStaticMarkup(React.createElement(TrustAndSafetyPage));
  const impactHtml = renderToStaticMarkup(React.createElement(ImpactPage));

  for (const [name, html] of [
    ['/', homeHtml],
    ['/how-it-works', howItWorksHtml],
    ['/trust-and-safety', trustHtml],
    ['/impact', impactHtml],
  ] as const) {
    assert.equal(/<canvas/i.test(html), false, `${name} must not contain any <canvas> element`);
    const innerText = stripHtmlTagsToInnerText(html);
    assert.equal(
      /\b\d{6}\b/.test(innerText),
      false,
      `${name} visible innerText must not contain any 6-digit number`
    );
  }

  const corporateDir = path.join(ROOT, 'app', '(corporate)');
  const collectFiles = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectFiles(full));
      else if (/\.(tsx?|jsx?)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of collectFiles(corporateDir)) {
    const src = fs.readFileSync(file, 'utf8');
    assert.equal(
      /HeroStage|EscrowObjects3D|from ['"]three['"]|@react-three/.test(src),
      false,
      `Corporate route ${path.relative(ROOT, file)} must not import three.js or WebGL components`
    );
  }
  pass('Zero <canvas>, WebGL, or three.js imports exist anywhere on relyvora.com');

  // -------------------------------------------------------------------------
  // 3. VISIBLE CAPTIONS ON EVERY RENDER & ZERO HUMAN SHAPES IN REGISTER
  // -------------------------------------------------------------------------
  console.log('\n--- 3. IMAGE CAPTIONS, ZERO HUMAN SHAPES & IMAGE-LICENCES.MD REGISTER ---');
  const handoverHtml = renderToStaticMarkup(React.createElement(HandoverIllustration));
  assert.ok(
    handoverHtml.includes(HANDOVER_ILLUSTRATIVE_CAPTION) &&
      handoverHtml.includes(`alt="${HANDOVER_ALT_TEXT}"`),
    'HandoverIllustration must display visible caption "Illustrative render." and object-only alt text'
  );
  assert.ok(
    heroHtml.includes('Illustrative. AI-generated.'),
    'HeroCarousel must display visible caption "Illustrative. AI-generated." next to the render'
  );

  // Verify handover-doorway.svg has zero human/person/rider/buyer/face/hand elements
  const handoverSvgSrc = fs.readFileSync(
    path.join(ROOT, 'public', 'illustrations', 'handover-doorway.svg'),
    'utf8'
  );
  assert.equal(
    /rider|buyer|seller|person|face|hand|head|torso|legs/i.test(handoverSvgSrc),
    false,
    'handover-doorway.svg must contain strictly objects, doorway, parcel, and device (zero human shapes)'
  );

  // Verify docs/IMAGE-LICENCES.md logs all approved files, tool, plan, terms, automated + manual check, and zero flagged human shapes
  const licencesDoc = fs.readFileSync(path.join(ROOT, 'docs', 'IMAGE-LICENCES.md'), 'utf8');
  for (const requiredEntry of [
    '/public/hero/slide-1-safe-dm-payments.webp',
    '/public/hero/slide-2-for-sellers.webp',
    '/public/hero/slide-3-delivery-confirmation.webp',
    '/public/hero/slide-4-our-markets.webp',
    '/public/illustrations/handover-doorway.webp',
    'Automated Text Detection',
    'Automated Face / Skin-Cluster Detection',
    'Manual Compliance Check',
    'Owner Sign-Off',
  ]) {
    assert.ok(
      licencesDoc.includes(requiredEntry),
      `docs/IMAGE-LICENCES.md must include ${requiredEntry}`
    );
  }
  pass(
    'Every rendered image carries "Illustrative. AI-generated." or "Illustrative render."; zero human shapes exist; docs/IMAGE-LICENCES.md register is complete'
  );

  // -------------------------------------------------------------------------
  // 4. SLIDE 1 IMAGE < 80 KB & FIRST-SCREEN IMAGE WEIGHT < 120 KB
  // -------------------------------------------------------------------------
  console.log('\n--- 4. SLIDE 1 (<80 KB) & FIRST-SCREEN (<120 KB) IMAGE WEIGHTS ---');
  const slide1Bytes = fs.statSync(
    path.join(ROOT, 'public', 'hero', 'slide-1-safe-dm-payments.webp')
  ).size;
  const slide2Bytes = fs.statSync(
    path.join(ROOT, 'public', 'hero', 'slide-2-for-sellers.webp')
  ).size;
  const slide3Bytes = fs.statSync(
    path.join(ROOT, 'public', 'hero', 'slide-3-delivery-confirmation.webp')
  ).size;
  const slide4Bytes = fs.statSync(
    path.join(ROOT, 'public', 'hero', 'slide-4-our-markets.webp')
  ).size;
  const handoverWebpBytes = fs.statSync(
    path.join(ROOT, 'public', 'illustrations', 'handover-doorway.webp')
  ).size;

  const firstScreenImageBytes = slide1Bytes + handoverWebpBytes;
  const allSlidesBytes = slide1Bytes + slide2Bytes + slide3Bytes + slide4Bytes;

  console.log(
    `   Slide 1 WebP: ${(slide1Bytes / 1024).toFixed(2)} KB (limit: 80.00 KB)`
  );
  console.log(
    `   Slide 2 WebP: ${(slide2Bytes / 1024).toFixed(2)} KB | Slide 3 WebP: ${(
      slide3Bytes / 1024
    ).toFixed(2)} KB | Slide 4 WebP: ${(slide4Bytes / 1024).toFixed(2)} KB`
  );
  console.log(
    `   Handover Doorway WebP: ${(handoverWebpBytes / 1024).toFixed(2)} KB`
  );
  console.log(
    `   First-screen image weight (Slide 1 + Handover): ${(
      firstScreenImageBytes / 1024
    ).toFixed(2)} KB (limit: 120.00 KB) | All 4 slides combined: ${(
      allSlidesBytes / 1024
    ).toFixed(2)} KB`
  );

  assert.ok(slide1Bytes < 80 * 1024, `Slide 1 image must be under 80 KB (got ${slide1Bytes})`);
  assert.ok(
    firstScreenImageBytes < 120 * 1024 && allSlidesBytes < 120 * 1024,
    `First-screen image weight must be under 120 KB (got ${firstScreenImageBytes})`
  );
  pass(
    `Slide 1 is ${(slide1Bytes / 1024).toFixed(2)} KB (< 80 KB) and first-screen image weight is ${(
      firstScreenImageBytes / 1024
    ).toFixed(2)} KB (< 120 KB)`
  );

  // -------------------------------------------------------------------------
  // 5. IMPACT NAV ITEM & /impact PAGE CONTENT
  // -------------------------------------------------------------------------
  console.log('\n--- 5. IMPACT TOP NAV ITEM & /impact PAGE CONTENT ---');
  const headerSrc = fs.readFileSync(
    path.join(ROOT, 'components', 'layout', 'Header.tsx'),
    'utf8'
  );
  assert.ok(
    headerSrc.includes("{ label: 'Impact', href: '/impact' }"),
    'Top navigation in Header.tsx must include { label: "Impact", href: "/impact" }'
  );

  const expectedFoundationAim =
    'Relyvora Foundation is a planned initiative to help women and young people sell online with confidence, starting in Nigeria.';
  assert.ok(
    impactHtml.includes(expectedFoundationAim),
    '/impact must include the exact Foundation aim sentence'
  );
  assert.ok(
    impactHtml.includes('Planned') &&
      impactHtml.includes('href="https://foundation.relyvora.com"') &&
      impactHtml.includes('Learn more'),
    '/impact must show status "Planned" and a "Learn more" button linking to https://foundation.relyvora.com'
  );
  assert.ok(
    impactHtml.includes('Safer payments') &&
      impactHtml.includes(
        WHATSAPP_TEMPLATES.payment_link_v1.bodyText
          .replace('{{1}}', '@gadgetstore')
          .replace('{{2}}', 'Wireless Headphone')
          .replace('{{3}}', '45,000')
      ),
    '/impact must contain the "Safer payments" section with the approved message text generated from WHATSAPP_TEMPLATES.payment_link_v1'
  );

  // Verify /impact contains ONLY the Foundation aim section and the Safer payments section (2 sections total)
  const sectionCount = (impactHtml.match(/<section\b/g) || []).length;
  assert.equal(
    sectionCount,
    2,
    `/impact must contain only the Foundation aim section and the Safer payments section (found ${sectionCount} sections)`
  );
  pass(
    'Top nav "Impact" links to /impact; /impact contains only the Foundation aim ("Planned" + https://foundation.relyvora.com) and the Safer payments section with template-generated wording'
  );

  // -------------------------------------------------------------------------
  // 6. FOOTER THEME SWITCH PERSISTENCE & NG LIGHT-ONLY ISOLATION
  // -------------------------------------------------------------------------
  console.log('\n--- 6. CORPORATE FOOTER THEME SWITCH & NG LIGHT-ONLY ISOLATION ---');
  const footerSrc = fs.readFileSync(
    path.join(ROOT, 'components', 'layout', 'Footer.tsx'),
    'utf8'
  );
  const themeToggleSrc = fs.readFileSync(
    path.join(ROOT, 'components', 'ui', 'ThemeToggle.tsx'),
    'utf8'
  );
  const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'app', 'layout.tsx'), 'utf8');

  assert.ok(
    footerSrc.includes('<ThemeToggle />') && !headerSrc.includes('<ThemeToggle />'),
    'Theme switch must be in the corporate Footer (and not in Header)'
  );
  assert.ok(
    themeToggleSrc.includes("localStorage.setItem(STORAGE_KEY, next)") &&
      themeToggleSrc.includes("isLightOnlySurface") &&
      rootLayoutSrc.includes("localStorage.getItem('relyvora-theme')"),
    'Footer theme switch must persist across visits in localStorage while enforcing light-only on ng.relyvora.com'
  );
  pass(
    'Footer theme switch persists theme in localStorage ("relyvora-theme") on relyvora.com while ng.relyvora.com stays strictly light-only'
  );

  // -------------------------------------------------------------------------
  // 7. HOW IT WORKS SWITCHER: PLACEHOLDER BARS ON PHONE & DYNAMIC FEE_CONFIG
  // -------------------------------------------------------------------------
  console.log('\n--- 7. HOW IT WORKS SWITCHER & DYNAMIC FEE_CONFIG ---');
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
      switcherHtml.includes('₦45,000') &&
      switcherHtml.includes('₦1,350') &&
      switcherHtml.includes('₦46,350'),
    'HowItWorksSwitcher phone screen uses placeholder bars for chat bubble and dynamic FEE_CONFIG amounts'
  );
  pass(
    'HowItWorksSwitcher renders placeholder bars in phone chat bubble and dynamic FEE_CONFIG amounts (₦45,000 / ₦1,350 / ₦46,350)'
  );

  console.log('\n======================================================================');
  console.log(`CORPORATE HERO CAROUSEL & IMPACT SUITE SUMMARY: ${passed}/7 CHECKS PASSED`);
  console.log('======================================================================');
}

runSuite().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
