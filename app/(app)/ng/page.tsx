'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  CornerDownRight,
  ExternalLink,
  KeyRound,
  Landmark,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { PricingCalculator } from '@/components/pricing/PricingCalculator';
import { FAQAccordion } from '@/components/faq/FAQAccordion';
import { NG_LANDING_COPY, isNgEarlyAccessActive } from '@/lib/ngLandingCopy';
import { supabase } from '@/lib/supabase';

type VisitorAuthStage =
  | 'loading'
  | 'guest'
  | 'incomplete_registration'
  | 'incomplete_verification'
  | 'verified';

export default function NigerianMarketPage() {
  const {
    hero,
    whatsappPreview,
    trustStrip,
    howItWorks,
    comparison,
    pricing,
    faq,
    closingCta,
  } = NG_LANDING_COPY;

  const earlyAccessActive = isNgEarlyAccessActive();
  const trustIcons = [Landmark, KeyRound, Scale] as const;

  const [authStage, setAuthStage] = useState<VisitorAuthStage>('loading');
  const [kycAvailable, setKycAvailable] = useState<boolean>(false);
  const [mobileAudienceTab, setMobileAudienceTab] = useState<'buyers' | 'sellers'>('buyers');

  useEffect(() => {
    let active = true;

    async function resolveAuthCtaState() {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        const session = data?.session;
        if (!session?.user) {
          setAuthStage('guest');
          return;
        }

        const res = await fetch('/api/vendor/status', {
          cache: 'no-store',
          credentials: 'include',
          headers: session.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : undefined,
        }).catch(() => null);

        const json = res ? await res.json().catch(() => null) : null;
        if (!active) return;

        const isKycEnabled = Boolean(json?.gates?.kycEnabled);
        setKycAvailable(isKycEnabled);

        if (json?.vendor?.kycStatus === 'verified') {
          setAuthStage('verified');
          return;
        }

        const storeName = String(
          json?.vendor?.storeName ||
            json?.user?.storeName ||
            session.user.user_metadata?.store_name ||
            ''
        ).trim();
        const phoneNumber = String(
          json?.vendor?.phoneNumber ||
            json?.user?.phoneNumber ||
            session.user.user_metadata?.phone_number ||
            ''
        ).trim();

        if (!storeName || !phoneNumber) {
          setAuthStage('incomplete_registration');
          return;
        }

        setAuthStage('incomplete_verification');
      } catch {
        if (active) setAuthStage('guest');
      }
    }

    resolveAuthCtaState();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        setAuthStage('guest');
      } else {
        resolveAuthCtaState();
      }
    });

    return () => {
      active = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  const primaryCta = (() => {
    switch (authStage) {
      case 'verified':
        return { label: 'Go to your dashboard', href: '/vendor' };
      case 'incomplete_registration':
        return { label: 'Complete your account setup', href: '/vendor/onboarding' };
      case 'incomplete_verification':
        return kycAvailable
          ? { label: 'Continue verification', href: '/vendor/onboarding' }
          : { label: 'Go to your dashboard', href: '/vendor' };
      case 'guest':
      case 'loading':
      default:
        return { label: 'Create your seller account', href: '/vendor/onboarding' };
    }
  })();

  const isSignedIn = authStage !== 'guest' && authStage !== 'loading';

  return (
    <div className="w-full overflow-x-hidden">
      {/* 1. HERO SECTION */}
      <section className="w-full bg-surface border-b border-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-7 pb-10 sm:pt-14 sm:pb-18">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            {/* Left: Product Positioning & Actions */}
            <div className="lg:col-span-7 min-w-0 space-y-5 text-left">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/10 border border-accent/20 text-xs font-semibold text-accent">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Transaction protection for Nigeria</span>
              </div>

              <h1 className="!text-[30px] sm:!text-[44px] lg:!text-[52px] font-heading font-semibold text-main tracking-tight !leading-[1.1]">
                {hero.headline}
                <span className="text-accent block">{hero.headlineAccent}</span>
              </h1>

              <p className="text-[15px] sm:text-lg text-muted max-w-xl leading-relaxed font-sans">
                {hero.subline}
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 pt-1">
                {authStage === 'loading' ? (
                  <div
                    aria-hidden="true"
                    className="w-full sm:w-56 h-[48px] sm:h-[52px] rounded-xl bg-accent/15 animate-pulse"
                  />
                ) : (
                  <Link
                    href={primaryCta.href}
                    className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm sm:text-base flex items-center justify-center gap-2 shadow-xs transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                  >
                    <span>{primaryCta.label}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </Link>
                )}

                <a
                  href={hero.secondaryCtaHref}
                  className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span>{hero.secondaryCtaLabel}</span>
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0" aria-hidden="true" />
                  <span>Pay by bank transfer</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0" aria-hidden="true" />
                  <span>3% buyer fee (min ₦500)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0" aria-hidden="true" />
                  <span>No buyer sign-up needed</span>
                </span>
              </div>
            </div>

            {/* Right: Approved WhatsApp Template Phone Mockup */}
            <div className="lg:col-span-5 min-w-0 w-full max-w-[292px] sm:max-w-[320px] mx-auto">
              <div
                aria-label="WhatsApp order payment notification preview"
                className="rounded-[36px] sm:rounded-[40px] bg-[#0A1B3D] p-[7px] sm:p-[8px] shadow-[0_20px_44px_-14px_rgba(10,27,61,0.2)] ring-1 ring-[#1E335C]"
              >
                <div className="rounded-[29px] sm:rounded-[32px] bg-[#EFEAE2] overflow-hidden border border-white/10">
                  {/* Status Bar */}
                  <div className="bg-[#075E54] text-white/90 px-5 pt-2 pb-1.5 flex items-center justify-between text-[10.5px] font-semibold select-none">
                    <span className="tabular-nums">9:41</span>
                    <span aria-hidden="true" className="w-12 h-2.5 rounded-full bg-black/50" />
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="w-2.5 h-2 rounded-sm bg-current opacity-85" />
                      <span className="w-3.5 h-2 rounded-sm border border-current p-[1px]">
                        <span className="block w-full h-full bg-current" />
                      </span>
                    </span>
                  </div>

                  {/* Contact Header (no ungranted official Meta badge) */}
                  <div className="bg-[#075E54] text-white px-4 py-2.5 flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center shrink-0 shadow-xs">
                      <Logo variant="symbol" height={17} withLink={false} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="font-heading font-semibold text-[13.5px] text-white truncate block">
                        {whatsappPreview.senderName}
                      </span>
                      <p className="text-[11px] text-white/80 truncate font-sans leading-tight">
                        {whatsappPreview.senderSubtitle}
                      </p>
                    </div>
                  </div>

                  {/* Message Bubble (Rendered from Authoritative Meta payment_link_v1) */}
                  <div className="p-2.5 sm:p-3 space-y-2">
                    <div className="bg-white rounded-[14px] rounded-tl-[4px] p-3 shadow-xs border border-[#E2E8E4]/80 space-y-2 text-left">
                      <p className="text-[12px] sm:text-[12.5px] leading-[1.5] text-[#0A1B3D] font-sans">
                        {whatsappPreview.messageText}
                      </p>
                      <div className="pt-1.5 border-t border-[#EDF1EE] flex items-center justify-between gap-2 text-[10px] sm:text-[10.5px] text-[#64748B]">
                        <span>{whatsappPreview.footerText}</span>
                        <span className="text-[10px] text-[#64748B] tabular-nums shrink-0">
                          {whatsappPreview.timestamp}
                        </span>
                      </div>
                    </div>

                    {/* Quick Replies & URL Action */}
                    <div className="space-y-1.5">
                      <div className="w-full bg-white border border-[#E2E8E4] rounded-[11px] py-1.5 sm:py-2 px-3 text-center text-xs font-semibold text-[#0B6E55] flex items-center justify-center gap-1.5">
                        <CornerDownRight className="w-3.5 h-3.5 text-[#0FA36B] shrink-0" aria-hidden="true" />
                        <span>{whatsappPreview.quickReplies[0]}</span>
                      </div>
                      <div className="w-full bg-white border border-[#E2E8E4] rounded-[11px] py-1.5 sm:py-2 px-3 text-center text-xs font-semibold text-[#5A6880] flex items-center justify-center gap-1.5">
                        <CornerDownRight className="w-3.5 h-3.5 text-[#5A6880] shrink-0" aria-hidden="true" />
                        <span>{whatsappPreview.quickReplies[1]}</span>
                      </div>
                      <div className="w-full bg-white border border-[#E2E8E4] rounded-[11px] py-1.5 sm:py-2 px-3 text-center text-xs font-semibold text-[#0B6E55] flex items-center justify-center gap-1.5">
                        <ExternalLink className="w-3.5 h-3.5 text-[#0FA36B] shrink-0" aria-hidden="true" />
                        <span>{whatsappPreview.urlButtonLabel}</span>
                      </div>
                    </div>
                  </div>

                  {/* Home Indicator */}
                  <div className="pt-0.5 pb-2 flex items-center justify-center">
                    <div className="w-24 h-1 bg-[#0A1B3D]/20 rounded-full" aria-hidden="true" />
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-muted text-center font-medium mt-2.5">
                {whatsappPreview.caption}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-16 space-y-12 sm:space-y-20">
        {/* 2. TRUST HIGHLIGHTS (Compact rows on mobile, grouped bar on desktop) */}
        <section
          aria-label="Core payment protections"
          className="md:bg-surface md:border md:border-border md:rounded-2xl md:p-7 md:shadow-xs"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-0 md:gap-8 divide-y md:divide-y-0 md:divide-x divide-border">
            {trustStrip.map((item, idx) => {
              const IconComponent = trustIcons[idx] || ShieldCheck;
              return (
                <div
                  key={item.title}
                  className={`${
                    idx > 0 ? 'pt-4 md:pt-0 md:pl-8' : ''
                  } ${idx < trustStrip.length - 1 ? 'pb-4 md:pb-0' : ''} flex items-start gap-3 text-left`}
                >
                  <div className="w-9 h-9 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 mt-0.5">
                    <IconComponent className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="text-[15px] sm:text-base font-heading font-semibold text-main">
                      {item.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-muted leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. HOW IT WORKS (Compact vertical sequence on mobile, 4-column grid on desktop) */}
        <section id="how-it-works" className="space-y-6 sm:space-y-10 scroll-mt-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-end">
            <div className="lg:col-span-7 space-y-1.5 text-left">
              <p className="section-label">How it works</p>
              <h2 className="!text-[24px] sm:!text-[34px] font-heading font-semibold text-main tracking-tight">
                {howItWorks.heading}
              </h2>
              <p className="text-sm sm:text-base text-muted max-w-xl">
                {howItWorks.subline}
              </p>
            </div>
            <div className="hidden sm:block lg:col-span-5">
              <div className="rounded-2xl overflow-hidden border border-border bg-surface aspect-[16/9]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/delivery-handover.webp"
                  alt="Buyer inspecting a delivered package before sharing the six-digit release code"
                  loading="lazy"
                  className="w-full h-full object-cover object-center block"
                />
              </div>
            </div>
          </div>

          {/* Mobile Compact Vertical Sequence (< sm) */}
          <ol className="sm:hidden relative pl-4 space-y-5 before:content-[''] before:absolute before:left-[15px] before:top-3 before:bottom-3 before:w-px before:bg-border">
            {howItWorks.steps.map((step) => (
              <li key={step.stepNumber} className="relative pl-6 text-left">
                <span className="absolute -left-4 top-0.5 w-8 h-8 rounded-full bg-accent text-white font-heading font-bold text-xs flex items-center justify-center ring-4 ring-site">
                  {step.stepNumber}
                </span>
                <div className="space-y-1">
                  <h3 className="text-[15px] font-heading font-semibold text-main leading-snug">
                    {step.title}
                  </h3>
                  <p className="text-xs text-muted leading-relaxed">
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {/* Tablet / Desktop Clean Grid (sm+) */}
          <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {howItWorks.steps.map((step) => (
              <div
                key={step.stepNumber}
                className="bg-surface p-5 sm:p-6 rounded-2xl border border-border flex flex-col space-y-3 text-left"
              >
                <div className="w-8 h-8 rounded-lg bg-accent text-white flex items-center justify-center font-heading font-bold text-sm">
                  {step.stepNumber}
                </div>
                <h3 className="text-base font-heading font-semibold text-main leading-snug">
                  {step.title}
                </h3>
                <p className="text-xs sm:text-sm text-muted leading-relaxed">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 4. BUYER AND SELLER BENEFITS (Segmented switcher on mobile, 2-col on desktop) */}
        <section className="space-y-6 sm:space-y-8">
          <div className="max-w-2xl space-y-1.5 text-left">
            <p className="section-label">Protection for everyone</p>
            <h2 className="!text-[24px] sm:!text-[34px] font-heading font-semibold text-main tracking-tight">
              {comparison.heading}
            </h2>
            <p className="text-sm sm:text-base text-muted">{comparison.subline}</p>
          </div>

          {/* Mobile Buyer / Seller Switcher (< md) */}
          <div className="md:hidden space-y-4">
            <div
              role="tablist"
              aria-label="Buyer and seller benefits"
              className="grid grid-cols-2 p-1 rounded-xl bg-surface border border-border"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileAudienceTab === 'buyers'}
                onClick={() => setMobileAudienceTab('buyers')}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  mobileAudienceTab === 'buyers'
                    ? 'bg-accent text-white shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                {comparison.buyers.badge}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileAudienceTab === 'sellers'}
                onClick={() => setMobileAudienceTab('sellers')}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  mobileAudienceTab === 'sellers'
                    ? 'bg-[#0A1B3D] text-white shadow-xs'
                    : 'text-muted hover:text-main'
                }`}
              >
                {comparison.sellers.badge}
              </button>
            </div>

            {mobileAudienceTab === 'buyers' ? (
              <div className="space-y-3 text-left">
                <div className="aspect-[16/9] w-full rounded-2xl bg-site overflow-hidden border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/media/images/buyer-unboxing.webp"
                    alt="Buyer checking a delivered online order"
                    loading="lazy"
                    className="w-full h-full object-cover object-center block"
                  />
                </div>
                <h3 className="text-lg font-heading font-semibold text-main leading-snug">
                  {comparison.buyers.title}
                </h3>
                <p className="text-xs text-muted leading-relaxed">
                  {comparison.buyers.description}
                </p>
                <ul className="space-y-2 pt-1">
                  {comparison.buyers.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-start gap-2 text-xs text-main leading-relaxed"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="space-y-3 text-left">
                <div className="aspect-[16/9] w-full rounded-2xl bg-site overflow-hidden border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/media/images/seller-payment-confidence.webp"
                    alt="Online seller preparing a confirmed paid order for dispatch"
                    loading="lazy"
                    className="w-full h-full object-cover object-center block"
                  />
                </div>
                <h3 className="text-lg font-heading font-semibold text-main leading-snug">
                  {comparison.sellers.title}
                </h3>
                <p className="text-xs text-muted leading-relaxed">
                  {comparison.sellers.description}
                </p>
                <ul className="space-y-2 pt-1">
                  {comparison.sellers.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-start gap-2 text-xs text-main leading-relaxed"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Desktop 2-Column Benefits (md+) */}
          <div className="hidden md:grid md:grid-cols-2 gap-6 lg:gap-8">
            <div className="bg-surface border border-border rounded-2xl overflow-hidden flex flex-col">
              <div className="aspect-[16/9] w-full bg-site overflow-hidden border-b border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/buyer-unboxing.webp"
                  alt="Buyer checking a delivered online order"
                  loading="lazy"
                  className="w-full h-full object-cover object-center block"
                />
              </div>
              <div className="p-6 lg:p-7 space-y-3.5 text-left flex-1">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-accent/10 text-accent border border-accent/20">
                  {comparison.buyers.badge}
                </span>
                <h3 className="text-xl font-heading font-semibold text-main leading-snug">
                  {comparison.buyers.title}
                </h3>
                <p className="text-sm text-muted leading-relaxed">
                  {comparison.buyers.description}
                </p>
                <ul className="space-y-2 pt-1">
                  {comparison.buyers.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-start gap-2.5 text-sm text-main leading-relaxed"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="bg-surface border border-border rounded-2xl overflow-hidden flex flex-col">
              <div className="aspect-[16/9] w-full bg-site overflow-hidden border-b border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/seller-payment-confidence.webp"
                  alt="Online seller preparing a confirmed paid order for dispatch"
                  loading="lazy"
                  className="w-full h-full object-cover object-center block"
                />
              </div>
              <div className="p-6 lg:p-7 space-y-3.5 text-left flex-1">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-[#0A1B3D]/10 text-[#0A1B3D] border border-[#0A1B3D]/15">
                  {comparison.sellers.badge}
                </span>
                <h3 className="text-xl font-heading font-semibold text-main leading-snug">
                  {comparison.sellers.title}
                </h3>
                <p className="text-sm text-muted leading-relaxed">
                  {comparison.sellers.description}
                </p>
                <ul className="space-y-2 pt-1">
                  {comparison.sellers.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-start gap-2.5 text-sm text-main leading-relaxed"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* 5. TRANSPARENT PRICING (Single grouped summary list + interactive calculator) */}
        <section id="pricing" className="scroll-mt-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
            <div className="lg:col-span-5 space-y-5 text-left">
              <div className="space-y-1.5">
                <p className="section-label">Transparent pricing</p>
                <h2 className="!text-[24px] sm:!text-[34px] font-heading font-semibold text-main tracking-tight">
                  {pricing.heading}
                </h2>
                <p className="text-sm sm:text-base text-muted leading-relaxed">
                  {pricing.subline}
                </p>
              </div>

              <div className="bg-surface border border-border rounded-2xl divide-y divide-border">
                {pricing.highlights.map((item) => (
                  <div
                    key={item.label}
                    className="p-4 flex items-start justify-between gap-4"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-main">
                        {item.label}
                      </p>
                      <p className="text-xs text-muted leading-relaxed">{item.detail}</p>
                    </div>
                    <span className="font-heading font-bold text-base sm:text-lg text-main tabular-nums shrink-0">
                      {item.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              <PricingCalculator />
            </div>
          </div>
        </section>

        {/* 6. FAQ */}
        <section id="faq" className="scroll-mt-20 space-y-5 sm:space-y-7">
          <div className="max-w-2xl space-y-1.5 text-left">
            <p className="section-label">Help &amp; FAQ</p>
            <h2 className="!text-[24px] sm:!text-[34px] font-heading font-semibold text-main tracking-tight">
              {faq.heading}
            </h2>
            <p className="text-sm sm:text-base text-muted">{faq.subline}</p>
          </div>

          <FAQAccordion />
        </section>

        {/* 7. EARLY-ACCESS / LAUNCH-STATE CTA */}
        <section className="rounded-2xl sm:rounded-3xl bg-[#0A1B3D] text-white p-6 sm:p-10 lg:p-12">
          <div className="max-w-2xl space-y-4 text-left">
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-white/10 text-[#5BE3AB] border border-white/15">
              {closingCta.badge}
            </span>
            <h2 className="!text-[22px] sm:!text-[34px] font-heading font-semibold text-white tracking-tight !leading-[1.15]">
              {closingCta.heading}
            </h2>
            <p className="text-sm sm:text-base text-white/80 leading-relaxed">
              {closingCta.subline}
            </p>
            {earlyAccessActive && (
              <p className="text-xs sm:text-sm text-[#5BE3AB]/95 bg-white/5 border border-white/15 rounded-xl px-4 py-3 leading-relaxed">
                {closingCta.preLaunchNote}
              </p>
            )}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 pt-1">
              <Link
                href={primaryCta.href}
                className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-[#0FA36B] hover:bg-[#0B6E55] text-white font-semibold text-sm sm:text-base inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5BE3AB] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A1B3D]"
              >
                <span>{primaryCta.label}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
              {!isSignedIn && (
                <Link
                  href="/vendor"
                  className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-sm sm:text-base inline-flex items-center justify-center transition-colors"
                >
                  <span>Sign in to seller dashboard</span>
                </Link>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
