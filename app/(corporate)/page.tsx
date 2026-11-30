import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Lock, Percent, ShoppingBag, Store } from 'lucide-react';
import { FlagIcon } from '@/components/flags/FlagIcon';
import { DecorativeVideoPlayer } from '@/components/common/DecorativeVideoPlayer';
import { HowItWorksSwitcher } from '@/components/how-it-works/HowItWorksSwitcher';
import { LegacyHashRedirect } from '@/components/layout/LegacyHashRedirect';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { isAnchorBrandApproved } from '@/lib/anchorBrand';
import { LAUNCH_STATUS, calculateFee } from '@/lib/feeConfig';
import { getNigeriaAppHref } from '@/lib/appUrls';

export const metadata: Metadata = {
  title: 'Relyvora | Safe payments for online and social commerce',
  description: isAnchorBrandApproved()
    ? 'Buy and sell online with peace of mind. Payments are securely held until the buyer receives their order and confirms delivery with a six\u2011digit code. Payments powered by Anchor.'
    : 'Buy and sell online with peace of mind. Payments are securely held until the buyer receives their order and confirms delivery with a six\u2011digit code.',
  alternates: { canonical: '/' },
};

const SIX_DIGIT = <span className="nowrap">six-digit</span>;

const PROBLEMS = [
  {
    title: <span className="nowrap">Pay-on-delivery</span>,
    titleSuffix: ' no-shows.',
    body: 'The seller pays a rider, and the buyer does not pick up at the door.',
    imageSrc: '/media/images/delivery-no-show.webp',
    imageAlt:
      'A dispatch rider holding a sealed parcel while checking his phone outside a closed residential gate.',
    objectPosition: 'object-top',
  },
  {
    title: 'Fake transfer alerts.',
    titleSuffix: '',
    body: 'A screenshot that looks like payment, but the money never arrives.',
    imageSrc: '/media/images/fake-transfer-alert.webp',
    imageAlt:
      'A concerned merchant at her packing desk checking her smartphone beside a prepared parcel.',
    objectPosition: 'object-top',
  },
  {
    title: 'Paying and hoping.',
    titleSuffix: '',
    body: 'The buyer transfers first, then the seller goes quiet.',
    imageSrc: '/media/images/buyer-payment-concern.webp',
    imageAlt:
      'A concerned online shopper looking uncertainly at her smartphone.',
    objectPosition: 'object-center',
  },
];

const MARKETS = [
  { code: 'NG' as const, name: 'Nigeria', currency: 'Naira (NGN)', live: true },
  { code: 'GH' as const, name: 'Ghana', currency: 'Cedi (GHS)', live: false },
  { code: 'KE' as const, name: 'Kenya', currency: 'Shilling (KES)', live: false },
  { code: 'ZA' as const, name: 'South Africa', currency: 'Rand (ZAR)', live: false },
];

export default function HomePage() {
  const example = calculateFee(45000);
  const nigeriaStatus = LAUNCH_STATUS === 'launching' ? 'Starting here' : 'Live';
  const nigeriaAppHref = getNigeriaAppHref();
  const isExternalNgHref = nigeriaAppHref.startsWith('http');

  return (
    <div className="w-full">
      <LegacyHashRedirect />

      {/* ------------------------------------------------------------- */}
      {/* HERO (balanced editorial two-column composition)               */}
      {/* Full opening viewport separation on desktop so The Problem     */}
      {/* never visually intrudes into the hero canvas                   */}
      {/* ------------------------------------------------------------- */}
      <section className="max-w-container mx-auto px-6 pt-8 pb-16 sm:pt-12 sm:pb-20 lg:min-h-[min(calc(100svh-72px),860px)] lg:py-20 lg:flex lg:items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-5">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-border bg-surface text-[13px] font-semibold text-accent">
              <span className="w-1.5 h-1.5 rounded-full bg-accent" aria-hidden="true" />
              <span>Africa-first payment protection</span>
            </div>

            <h1 className="text-main">
              Trade with{' '}
              <br />
              <span className="text-accent">confidence.</span>
            </h1>

            <p className="text-muted text-base sm:text-lg max-w-xl leading-relaxed">
              Buy and sell online with peace of mind. Payments are securely held until the buyer receives their order and
              confirms delivery with a {SIX_DIGIT} code.
            </p>

            <div className="pt-1 flex flex-wrap items-center gap-3 sm:gap-4">
              <Link
                href="/how-it-works"
                className="px-6 h-12 rounded-btn font-semibold text-sm bg-main text-site dark:bg-accent dark:text-[#071229] hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-2"
              >
                <span>I&apos;m buying</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <a
                href={nigeriaAppHref}
                target={isExternalNgHref ? '_blank' : undefined}
                rel={isExternalNgHref ? 'noopener noreferrer' : undefined}
                className="px-6 h-12 rounded-btn font-semibold text-sm border border-border bg-surface text-main hover:border-accent hover:text-accent transition-colors inline-flex items-center justify-center gap-2"
              >
                <span>I&apos;m selling</span>
                <ArrowUpRight className="w-4 h-4 opacity-70" aria-hidden="true" />
                {isExternalNgHref && <span className="sr-only">(opens ng.relyvora.com in a new tab)</span>}
              </a>
            </div>

            {isAnchorBrandApproved() && (
              <p className="flex items-center gap-2 text-sm text-muted">
                <span className="w-1.5 h-1.5 rounded-full bg-muted/60" aria-hidden="true" />
                <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
              </p>
            )}
          </div>

          <div className="lg:col-span-7 space-y-3">
            {/* Hero Video matched to native 16:9 video dimensions so parcel & smartphone remain 100% visible */}
            <DecorativeVideoPlayer
              testId="hero-video-player"
              videoSrc="/media/videos/relyvora-notification.mp4"
              posterSrc="/media/posters/relyvora-notification-poster.webp"
              fallbackImageSrc="/media/images/secure-payment.webp"
              altText="An emerald-ribboned parcel with a security padlock resting beside a smartphone receiving a Relyvora payment notification."
              aspectClassName="aspect-video"
              videoClassName="object-cover object-center"
              lazyLoad={false}
              loop={true}
            />

            {/* Accessible HTML payment protection explanatory line below video */}
            <p className="inline-flex items-center gap-2 px-1 text-xs sm:text-[13px] font-medium text-muted">
              <Lock className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
              <span>Buyer protection. Seller confidence.</span>
            </p>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* THE PROBLEM BAND (3 art-directed 4:3 editorial stories)        */}
      {/* ------------------------------------------------------------- */}
      <section className="bg-surface border-y border-border">
        <div className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-2xl space-y-3.5">
              <p className="section-label">The problem</p>
              <h2 className="text-main">Buying in the DMs still runs on trust you cannot check.</h2>
            </div>

            <Link
              href="/problem"
              className="inline-flex items-center gap-2 text-sm font-semibold text-accent hover:underline shrink-0"
            >
              <span>Read more about the problem</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <ul className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-7 lg:gap-8 items-stretch">
            {PROBLEMS.map((item, i) => (
              <li
                key={i}
                data-testid={`home-problem-card-${i + 1}`}
                className="flex flex-col space-y-4"
              >
                {/* Consistent 4:3 editorial image container */}
                <div className="aspect-[4/3] w-full overflow-hidden rounded-2xl bg-site border border-border/70">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.imageSrc}
                    alt={item.imageAlt}
                    width={1000}
                    height={750}
                    loading="lazy"
                    decoding="async"
                    className={`w-full h-full object-cover ${item.objectPosition} block`}
                  />
                </div>
                <div className="space-y-1.5 px-0.5">
                  <h3 className="text-lg font-heading font-semibold text-main leading-snug">
                    {item.title}
                    {item.titleSuffix}
                  </h3>
                  <p className="text-[15px] leading-relaxed text-muted">
                    {item.body}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* BUYER & SELLER SECTION (2 equal-width cards + pricing strip)   */}
      {/* ------------------------------------------------------------- */}
      <section className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24">
        <div className="max-w-2xl space-y-3.5">
          <h2 className="text-main">Safe for the buyer. Fair for the seller.</h2>
          <p className="text-muted text-base sm:text-lg">
            Relyvora works through a secure payment link you share in your preferred messaging platform.
          </p>
        </div>

        {/* Two equal-width editorial cards side by side on desktop */}
        <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-7 lg:gap-8 items-stretch">
          {/* Card 1: Safe for buyers (buyer-unboxing.webp) */}
          <div
            data-testid="home-safe-for-buyers"
            className="rounded-2xl border border-border bg-surface overflow-hidden flex flex-col justify-between"
          >
            <div>
              <div className="aspect-[3/2] w-full overflow-hidden bg-site border-b border-border/70">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/buyer-unboxing.webp"
                  alt="A smiling woman at home opening her delivered package on a living room sofa."
                  width={1000}
                  height={667}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover object-top block"
                />
              </div>
              <div className="p-6 sm:p-7 space-y-3">
                <div className="inline-flex items-center gap-2.5 text-accent">
                  <div className="w-10 h-10 rounded-xl bg-accent/10 flex items-center justify-center">
                    <ShoppingBag className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-main text-xl font-semibold">Safe for buyers</h3>
                </div>
                <p className="text-muted text-[15px] leading-relaxed">
                  Pay without wondering if the seller will deliver. Your money is held with our banking partner until your order
                  arrives and you confirm with your code.
                </p>
              </div>
            </div>
          </div>

          {/* Card 2: Fair for sellers (seller-payment-confidence.webp) */}
          <div
            data-testid="home-fair-for-sellers"
            className="rounded-2xl border border-border bg-surface overflow-hidden flex flex-col justify-between"
          >
            <div>
              <div className="aspect-[3/2] w-full overflow-hidden bg-site border-b border-border/70">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/seller-payment-confidence.webp"
                  alt="A smiling merchant holding a packed parcel while checking her smartphone at her workspace."
                  width={1000}
                  height={667}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover object-top block"
                />
              </div>
              <div className="p-6 sm:p-7 space-y-3">
                <div className="inline-flex items-center gap-2.5 text-accent">
                  <div className="w-10 h-10 rounded-xl bg-accent/10 flex items-center justify-center">
                    <Store className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-main text-xl font-semibold">Fair for sellers</h3>
                </div>
                <p className="text-muted text-[15px] leading-relaxed">
                  Ship knowing the buyer has already paid. No more sending out an order and getting a <span className="nowrap">no-show</span> at the door.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Compact Horizontal Clear Pricing Strip grouped cleanly beneath the two lifestyle cards */}
        <div
          data-testid="home-clear-pricing-strip"
          className="mt-6 sm:mt-7 px-6 py-5 rounded-2xl border border-border bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
              <Percent className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <h3 className="text-base font-heading font-semibold text-main">Clear pricing</h3>
              <p className="text-muted text-sm">
                3% (minimum ₦500), paid by the buyer and shown before they pay.
              </p>
            </div>
          </div>

          <Link
            href="/pricing"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline shrink-0"
          >
            <span>See how pricing works</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* HOW IT WORKS: interactive switcher + phone mock (surface)      */}
      {/* ------------------------------------------------------------- */}
      <section className="bg-surface border-y border-border">
        <div className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24 space-y-10">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-2xl space-y-3.5">
              <p className="section-label">How it works</p>
              <h2 className="text-main">Four steps, from chat to delivery.</h2>
            </div>

            <Link
              href="/how-it-works"
              className="inline-flex items-center gap-2 text-sm font-semibold text-accent hover:underline"
            >
              <span>See the full walkthrough</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <HowItWorksSwitcher />
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* PRICING (clean, typography-driven)                             */}
      {/* ------------------------------------------------------------- */}
      <section className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-4">
            <p className="section-label">Pricing</p>
            <h2 className="text-main">3% (minimum ₦500), paid by the buyer.</h2>
            <p className="text-muted text-base sm:text-lg max-w-xl">
              The buyer pays 3% at checkout, with a minimum fee of ₦500. Shown before you pay.
            </p>
            <div className="pt-2">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 px-5 h-11 rounded-btn text-sm font-semibold border border-border bg-surface hover:border-accent text-main hover:text-accent transition-colors"
              >
                <span>Open the fee calculator</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 p-6 sm:p-7 rounded-2xl bg-surface border border-border space-y-4">
            <div className="flex items-center justify-between text-xs text-muted font-medium">
              <span>Illustrative example</span>
              <span className="text-accent font-semibold">3% (min ₦500)</span>
            </div>
            <div className="space-y-2.5 pt-2 border-t border-border text-sm">
              <div className="flex justify-between text-muted">
                <span>Item price</span>
                <span className="font-semibold text-main">{example.formattedItemPrice}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Relyvora fee (3%)</span>
                <span className="font-semibold text-accent">{example.formattedFeeAmount}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-border font-semibold text-main text-base">
                <span>Buyer pays</span>
                <span>{example.formattedTotalAmount}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* MARKETS (cinematic architectural banner + integrated cards)     */}
      {/* ------------------------------------------------------------- */}
      <section className="bg-surface border-y border-border">
        <div className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24 space-y-10">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-3.5">
              <p className="section-label">Markets</p>
              <h2 className="text-main">Built for African commerce.</h2>
            </div>
            <Link href="/markets" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              <span>View markets</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="space-y-7">
            {/* Cinematic Africa expansion architectural banner (~420–450px desktop height preserving skyline landmarks) */}
            <DecorativeVideoPlayer
              testId="home-markets-video"
              videoSrc="/media/videos/africa-expansion.mp4"
              posterSrc="/media/posters/africa-expansion-poster.webp"
              altText="Cinematic aerial views of African cityscapes and contemporary architecture representing Relyvora's long-term vision."
              aspectClassName="aspect-video sm:aspect-[21/9] max-h-[440px]"
              videoClassName="object-cover object-center"
              lazyLoad={true}
              loop={true}
            />

            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6">
              {MARKETS.map((m) => (
                <li key={m.code} className="p-5 rounded-2xl bg-site border border-border space-y-3">
                  <div className="flex items-center justify-between">
                    <FlagIcon country={m.code} size={26} />
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                        m.live ? 'bg-accent/10 text-accent' : 'bg-border text-muted'
                      }`}
                    >
                      {m.live ? nigeriaStatus : 'Coming soon'}
                    </span>
                  </div>
                  <div>
                    <div className="font-semibold text-main">{m.name}</div>
                    <div className="text-sm text-muted">{m.currency}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* FAQ TEASER (clean editorial two-column scan)                   */}
      {/* ------------------------------------------------------------- */}
      <section className="max-w-container mx-auto px-6 py-16 sm:py-20 lg:py-24 space-y-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-3.5">
            <p className="section-label">Questions</p>
            <h2 className="text-main">Frequently asked questions.</h2>
          </div>
          <Link href="/faq" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
            <span>See all questions</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-8 border-t border-border pt-8">
          <div className="space-y-2">
            <h3 className="font-semibold text-main text-base">How does Relyvora protect buyers?</h3>
            <p className="text-muted text-sm leading-relaxed">
              When you pay through a Relyvora link, your money is held with our banking partner. The seller is not paid until
              your order arrives and you confirm with your {SIX_DIGIT} code.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-main text-base">How does Relyvora protect sellers?</h3>
            <p className="text-muted text-sm leading-relaxed">
              You send the order only after the buyer has paid and the money is held, so you are not left with a{' '}
              <span className="nowrap">no-show</span> at the door.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-main text-base">Who pays the fee?</h3>
            <p className="text-muted text-sm leading-relaxed">
              The buyer pays the 3% fee (minimum ₦500) at checkout. It is shown on the payment screen before they pay.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-main text-base">Where is the money held?</h3>
            <p className="text-muted text-sm leading-relaxed">
              Payments are powered by our regulated Banking<span className="nowrap">-as-a-</span>Service partner,{' '}
              <AnchorBrandText>Anchor Technologies Limited</AnchorBrandText>, in partnership with{' '}
              <span className="nowrap">CBN-licensed</span> financial institutions.
            </p>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- */}
      {/* FINAL CTA (deep midnight closing statement)                    */}
      {/* ------------------------------------------------------------- */}
      <section
        data-testid="home-final-cta"
        className="bg-[#0A1B3D] text-white border-t border-[#162C5B]"
      >
        <div className="max-w-container mx-auto px-6 py-14 sm:py-16 lg:py-20 text-center space-y-4">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5BE3AB]">
            Get started
          </p>
          <h2 className="text-white max-w-xl mx-auto">Ready to trade without the fear?</h2>
          <p className="text-white/80 text-base sm:text-lg max-w-lg mx-auto leading-relaxed">
            Send your next payment link, or pay your next seller, through Relyvora.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-4">
            <a
              href={nigeriaAppHref}
              target={isExternalNgHref ? '_blank' : undefined}
              rel={isExternalNgHref ? 'noopener noreferrer' : undefined}
              className="px-6 h-12 rounded-btn font-semibold text-sm bg-[#0FA36B] hover:bg-[#0D8E5D] text-white transition-colors inline-flex items-center justify-center gap-2"
            >
              <span>Go to Relyvora NG</span>
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              {isExternalNgHref && <span className="sr-only">(opens in a new tab)</span>}
            </a>
            <Link
              href="/how-it-works"
              className="px-6 h-12 rounded-btn font-semibold text-sm border border-white/25 bg-white/5 hover:bg-white/10 text-white transition-colors inline-flex items-center justify-center"
            >
              Learn how it works
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
