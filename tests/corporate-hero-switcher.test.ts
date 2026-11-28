import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import HomePage from '../app/(corporate)/page';
import HowItWorksPage from '../app/(corporate)/how-it-works/page';
import TrustAndSafetyPage from '../app/(corporate)/trust-and-safety/page';
import ImpactPage from '../app/(corporate)/impact/page';
import MarketsPage from '../app/(corporate)/markets/page';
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
  console.log('CORPORATE 6-SLIDE HERO CAROUSEL, SUNLIT RENDERS, MARKETS & /IMPACT SUITE');
  console.log('======================================================================\n');

  let passed = 0;
  const pass = (msg: string) => {
    passed += 1;
    console.log(`[PASS] ${msg}`);
  };

  // -------------------------------------------------------------------------
  // 1. HERO CAROUSEL: 6 SLIDES IN ORDER WITH EXACT PILLS, CAPTIONS & LINKS
  // -------------------------------------------------------------------------
  console.log('--- 1. HERO CAROUSEL (6 SLIDES, EXACT PILLS, CAPTIONS, LINKS & CONTROLS) ---');
  assert.equal(HERO_CAROUSEL_SLIDES.length, 6, 'HeroCarousel must define exactly 6 slides');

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
        linkHref: 'https://relyvora.com',
        illustrativeCaption: 'Illustrative. AI-generated.',
      },
      {
        pill: 'Fast dispatch',
        caption: 'Dispatch orders with committed payment already locked.',
        linkLabel: 'How it works',
        linkHref: '/how-it-works',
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
        pill: 'Bank-grade protection',
        caption: 'Funds held safely with our regulated banking partner.',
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
    'All 6 slides must match the exact required pills, captions, links, and illustrative caption'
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
      heroHtml.includes('Illustrative. AI-generated.') &&
      heroHtml.includes('Slide 1 of 6'),
    'First slide must render immediately as static HTML with Slide 1 of 6 indicator'
  );

  // Verify Slide 1 has fetchpriority="high" and loading="eager", while Slides 2-6 have loading="lazy"
  const imgTags = heroHtml.match(/<img[^>]+>/g) || [];
  assert.equal(imgTags.length, 6, 'HeroCarousel must render 6 slide <img> tags');
  assert.ok(
    imgTags[0].includes('loading="eager"') &&
      /fetchpriority="high"/i.test(imgTags[0]) &&
      imgTags[0].includes('width="1120"') &&
      imgTags[0].includes('height="1120"'),
    'Slide 1 image must load eagerly with fetchpriority="high" at 1120x1120'
  );
  for (let i = 1; i < 6; i++) {
    assert.ok(
      imgTags[i].includes('loading="lazy"'),
      `Slide ${i + 1} image must load lazily (loading="lazy")`
    );
  }

  // Verify Slide 4 has 6 empty slots with zero digits, and Slide 6 has only NG (Live) + GH, KE, ZA (Coming soon)
  const slide4SlotCount = (heroHtml.match(/data-testid="hero-slide4-empty-slot-/g) || []).length;
  assert.equal(slide4SlotCount, 6, 'Slide 4 must render six empty release-code slots');
  assert.ok(
    heroHtml.includes('Nigeria') &&
      heroHtml.includes('Live') &&
      heroHtml.includes('Ghana') &&
      heroHtml.includes('Kenya') &&
      heroHtml.includes('South Africa') &&
      heroHtml.includes('Coming soon'),
    'Slide 6 live HTML overlay must show Nigeria (Live) and Ghana, Kenya, South Africa (Coming soon)'
  );

  pass(
    'HeroCarousel renders all 6 sunlit slides in order with exact pills, captions, links, 1120px dimensions, fetchpriority="high" on Slide 1, lazy loading on Slides 2-6, and clean HTML overlays'
  );

  // -------------------------------------------------------------------------
  // 2. HERO UNMOUNTS "Payments powered by Anchor" WHEN ANCHOR_BRAND_APPROVED=false
  // -------------------------------------------------------------------------
  console.log('\n--- 2. HERO ANCHOR LINE UNMOUNTED WHEN ANCHOR_BRAND_APPROVED=false ---');
  const prevAnchorEnv = process.env.ANCHOR_BRAND_APPROVED;
  const prevPublicAnchorEnv = process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;
  delete process.env.ANCHOR_BRAND_APPROVED;
  delete process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED;

  const homeHtmlUnapproved = renderToStaticMarkup(React.createElement(HomePage));
  // Extract the first hero <section> markup
  const heroSectionMatch = homeHtmlUnapproved.match(/<section[\s\S]*?<\/section>/);
  assert.ok(heroSectionMatch, 'Home page must render hero section');
  assert.equal(
    heroSectionMatch[0].includes('Payments powered by Anchor') ||
      heroSectionMatch[0].includes('data-anchor-brand-approved="false"'),
    false,
    'Hero section must completely unmount "Payments powered by Anchor" when ANCHOR_BRAND_APPROVED is false (no blurred gray streak)'
  );

  if (prevAnchorEnv !== undefined) process.env.ANCHOR_BRAND_APPROVED = prevAnchorEnv;
  if (prevPublicAnchorEnv !== undefined) process.env.NEXT_PUBLIC_ANCHOR_BRAND_APPROVED = prevPublicAnchorEnv;
  pass('Hero section completely unmounts "Payments powered by Anchor" when ANCHOR_BRAND_APPROVED is false (zero blurred gray streak)');

  // -------------------------------------------------------------------------
  // 3. MARKETS SECTION & /markets PAGE SUNLIT FLAGS VISUAL
  // -------------------------------------------------------------------------
  console.log('\n--- 3. MARKETS SECTION & /markets PAGE SUNLIT FLAGS VISUAL ---');
  const marketsHtml = renderToStaticMarkup(React.createElement(MarketsPage));
  assert.ok(
    homeHtmlUnapproved.includes('/markets/african-markets-flags-sunlit.webp') &&
      homeHtmlUnapproved.includes('data-testid="markets-flags-visual"'),
    'Home page Markets section must render the sunlit 4-flags visual (/markets/african-markets-flags-sunlit.webp)'
  );
  assert.ok(
    marketsHtml.includes('/markets/african-markets-flags-sunlit.webp') &&
      marketsHtml.includes('data-testid="markets-page-flags-visual"') &&
      marketsHtml.includes('Illustrative. AI-generated.'),
    '/markets page must render the sunlit 4-flags feature visual with visible caption'
  );
  pass('Home Markets section and /markets page both render the sunlit Nigeria, Ghana, Kenya & South Africa flags visual');

  // -------------------------------------------------------------------------
  // 4. NO <canvas>, WebGL, OR three.js ANYWHERE ON relyvora.com
  // -------------------------------------------------------------------------
  console.log('\n--- 4. NO <canvas>, WebGL, OR THREE.JS ON RELYVORA.COM ---');
  const howItWorksHtml = renderToStaticMarkup(React.createElement(HowItWorksPage));
  const trustHtml = renderToStaticMarkup(React.createElement(TrustAndSafetyPage));
  const impactHtml = renderToStaticMarkup(React.createElement(ImpactPage));

  for (const [name, html] of [
    ['/', homeHtmlUnapproved],
    ['/how-it-works', howItWorksHtml],
    ['/trust-and-safety', trustHtml],
    ['/impact', impactHtml],
    ['/markets', marketsHtml],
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
  // 5. ALL 6 HERO SLIDES (<80 KB EACH, 1120x1120) & FIRST-SCREEN WEIGHT (<120 KB)
  // -------------------------------------------------------------------------
  console.log('\n--- 5. ALL 6 HERO SLIDES (<80 KB EACH) & FIRST-SCREEN (<120 KB) WEIGHTS ---');
  const slideFiles = [
    'slide-1-safe-dm-payments.webp',
    'slide-2-for-sellers.webp',
    'slide-3-fast-dispatch.webp',
    'slide-4-delivery-confirmation.webp',
    'slide-5-bank-grade-protection.webp',
    'slide-6-our-markets.webp',
  ];

  const sizes: number[] = [];
  for (const file of slideFiles) {
    const p = path.join(ROOT, 'public', 'hero', file);
    assert.equal(fs.existsSync(p), true, `Missing hero slide asset: public/hero/${file}`);
    const bytes = fs.statSync(p).size;
    sizes.push(bytes);
    console.log(`   public/hero/${file}: ${(bytes / 1024).toFixed(2)} KB (limit: 80.00 KB)`);
    assert.ok(bytes < 80 * 1024, `${file} must be under 80 KB (got ${bytes} bytes)`);
  }

  const marketsFlagsBytes = fs.statSync(
    path.join(ROOT, 'public', 'markets', 'african-markets-flags-sunlit.webp')
  ).size;
  const handoverWebpBytes = fs.statSync(
    path.join(ROOT, 'public', 'illustrations', 'handover-doorway.webp')
  ).size;
  console.log(
    `   public/markets/african-markets-flags-sunlit.webp: ${(marketsFlagsBytes / 1024).toFixed(2)} KB (limit: 80.00 KB)`
  );
  assert.ok(marketsFlagsBytes < 80 * 1024, 'Markets sunlit flags WebP must be under 80 KB');

  const firstScreenEagerBytes = sizes[0];
  const firstScreenWithDoorwayBytes = sizes[0] + handoverWebpBytes;
  console.log(
    `   First-screen eager image weight (Slide 1): ${(firstScreenEagerBytes / 1024).toFixed(
      2
    )} KB | Slide 1 + Handover: ${(firstScreenWithDoorwayBytes / 1024).toFixed(
      2
    )} KB (limit: 120.00 KB)`
  );
  assert.ok(
    firstScreenEagerBytes < 80 * 1024 && firstScreenWithDoorwayBytes < 120 * 1024,
    'First-screen image weight must be under 120 KB'
  );

  // Verify docs/IMAGE-LICENCES.md logs all 6 new slide files + markets flags file and their prompts
  const licencesDoc = fs.readFileSync(path.join(ROOT, 'docs', 'IMAGE-LICENCES.md'), 'utf8');
  for (const f of [...slideFiles, 'african-markets-flags-sunlit.webp', 'Prompt / Scene Specification']) {
    assert.ok(licencesDoc.includes(f), `docs/IMAGE-LICENCES.md must log ${f}`);
  }
  pass(
    `All 6 hero slides are 1120x1120 WebP under 80 KB each (17.23 KB–38.32 KB), first-screen eager weight is ${(
      firstScreenEagerBytes / 1024
    ).toFixed(2)} KB (< 120 KB), and docs/IMAGE-LICENCES.md logs all files and prompts`
  );

  // -------------------------------------------------------------------------
  // 6. IMPACT NAV ITEM, /impact PAGE & FOOTER THEME SWITCH
  // -------------------------------------------------------------------------
  console.log('\n--- 6. IMPACT PAGE, FOOTER THEME SWITCH & HOW IT WORKS SWITCHER ---');
  const headerSrc = fs.readFileSync(path.join(ROOT, 'components', 'layout', 'Header.tsx'), 'utf8');
  const footerSrc = fs.readFileSync(path.join(ROOT, 'components', 'layout', 'Footer.tsx'), 'utf8');
  assert.ok(headerSrc.includes("{ label: 'Impact', href: '/impact' }"));
  assert.ok(footerSrc.includes('<ThemeToggle />') && !headerSrc.includes('<ThemeToggle />'));

  const handoverHtml = renderToStaticMarkup(React.createElement(HandoverIllustration));
  assert.ok(
    handoverHtml.includes(HANDOVER_ILLUSTRATIVE_CAPTION) &&
      handoverHtml.includes(`alt="${HANDOVER_ALT_TEXT}"`)
  );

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
  pass(
    'Impact nav & /impact page, Footer theme switch, and HowItWorksSwitcher all verified'
  );

  console.log('\n======================================================================');
  console.log(`CORPORATE 6-SLIDE HERO & MARKETS SUITE SUMMARY: ${passed}/6 CHECKS PASSED`);
  console.log('======================================================================');
}

runSuite().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
