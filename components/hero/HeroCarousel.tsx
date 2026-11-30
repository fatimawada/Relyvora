'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  Pause,
  Play,
} from 'lucide-react';
import { FlagIcon } from '@/components/flags/FlagIcon';

export interface HeroCarouselSlide {
  id:
    | 'safe-dm-payments'
    | 'for-sellers'
    | 'fast-dispatch'
    | 'delivery-confirmation'
    | 'bank-grade-protection'
    | 'our-markets';
  pill: string;
  imageSrc: string;
  imageAlt: string;
  caption: string;
  linkLabel: string;
  linkHref: string;
  isExternal: boolean;
  illustrativeCaption: 'Illustrative. AI-generated.';
}

export const HERO_CAROUSEL_SLIDES: readonly HeroCarouselSlide[] = [
  {
    id: 'safe-dm-payments',
    pill: 'Safe DM payments',
    imageSrc: '/hero/slide-1-safe-dm-payments.webp',
    imageAlt:
      'Macro sunlit studio close-up of a sleek matte-black smartphone resting on warm travertine stone displaying a glowing emerald shield graphic.',
    caption: 'Your money waits until delivery is confirmed.',
    linkLabel: 'How it works',
    linkHref: '/how-it-works',
    isExternal: false,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
  {
    id: 'for-sellers',
    pill: 'For sellers',
    imageSrc: '/hero/slide-2-for-sellers.webp',
    imageAlt:
      'Bright sunlit modern Nigerian boutique workspace with neatly folded emerald shopping bags, satin ribbon spools, and a sleek emerald tablet stand.',
    caption: 'Ship knowing the payment is held.',
    linkLabel: 'Create your seller account',
    linkHref: 'https://relyvora.com',
    isExternal: true,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
  {
    id: 'fast-dispatch',
    pill: 'Fast dispatch',
    imageSrc: '/hero/slide-3-fast-dispatch.webp',
    imageAlt:
      'Sleek emerald-and-matte-black delivery scooter parked in warm golden sunlight along a clean modern Abuja and Lagos architectural avenue with a glowing emerald security beacon on its insulated carrier case.',
    caption: 'Dispatch orders with committed payment already locked.',
    linkLabel: 'How it works',
    linkHref: '/how-it-works',
    isExternal: false,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
  {
    id: 'delivery-confirmation',
    pill: 'Delivery confirmation',
    imageSrc: '/hero/slide-4-delivery-confirmation.webp',
    imageAlt:
      'Bright sunlit close-up of a sealed kraft-and-emerald parcel with a matte-slate padlock and six blank recessed slots.',
    caption: 'Six digits, shared only after you check the order.',
    linkLabel: 'Trust and safety',
    linkHref: '/trust-and-safety',
    isExternal: false,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
  {
    id: 'bank-grade-protection',
    pill: 'Protected escrow custody',
    imageSrc: '/hero/slide-5-bank-grade-protection.webp',
    imageAlt:
      'Macro architectural render of a brushed-emerald and anodized-slate geometric vault lock catching natural sunlight against crisp white travertine stone.',
    caption: 'Funds held safely with our regulated banking partner.',
    linkLabel: 'Trust and safety',
    linkHref: '/trust-and-safety',
    isExternal: false,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
  {
    id: 'our-markets',
    pill: 'Our markets',
    imageSrc: '/hero/slide-6-our-markets.webp',
    imageAlt:
      'Bright editorial architectural landmark collage pairing stylized landmarks of Lagos, Accra, Nairobi, and Johannesburg connected by a crisp emerald arc against a bright sky.',
    caption: 'Starting in Nigeria. Ghana, Kenya and South Africa coming soon.',
    linkLabel: 'See markets',
    linkHref: '/markets',
    isExternal: false,
    illustrativeCaption: 'Illustrative. AI-generated.',
  },
] as const;

const AUTOPLAY_INTERVAL_MS = 6000;

export function HeroCarousel() {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [stoppedByArrowInteraction, setStoppedByArrowInteraction] = useState<boolean>(false);
  const [isHovered, setIsHovered] = useState<boolean>(false);
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(media.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const shouldAutoplay =
    !reducedMotion &&
    !isPaused &&
    !stoppedByArrowInteraction &&
    !isHovered &&
    !isFocused;

  useEffect(() => {
    if (!shouldAutoplay) return;
    const timer = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % HERO_CAROUSEL_SLIDES.length);
    }, AUTOPLAY_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [shouldAutoplay, activeIndex]);

  const handlePrev = useCallback(() => {
    setStoppedByArrowInteraction(true);
    setActiveIndex(
      (prev) => (prev - 1 + HERO_CAROUSEL_SLIDES.length) % HERO_CAROUSEL_SLIDES.length
    );
  }, []);

  const handleNext = useCallback(() => {
    setStoppedByArrowInteraction(true);
    setActiveIndex((prev) => (prev + 1) % HERO_CAROUSEL_SLIDES.length);
  }, []);

  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      if (!next) {
        setStoppedByArrowInteraction(false);
      }
      return next;
    });
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handlePrev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleNext();
    }
  };

  const activeSlide = HERO_CAROUSEL_SLIDES[activeIndex];
  const effectivelyPaused = isPaused || stoppedByArrowInteraction || reducedMotion;

  return (
    <div
      className="w-full max-w-[560px] mx-auto lg:ml-auto space-y-2.5"
      data-testid="hero-carousel"
      data-active-slide={activeIndex}
      data-autoplay-active={shouldAutoplay ? 'true' : 'false'}
    >
      {/* Large full-bleed rounded story card (~560px square on desktop, full width on mobile) */}
      <div
        role="region"
        aria-roledescription="carousel"
        aria-label="Relyvora payment protection highlights"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onFocus={() => setIsFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsFocused(false);
          }
        }}
        onKeyDown={handleKeyDown}
        className="relative w-full aspect-square rounded-[28px] sm:rounded-[32px] overflow-hidden border border-border bg-[#F5EFE4] dark:bg-[#071229] shadow-xl select-none"
      >
        {/* Decorative thin emerald ribbon line along the top edge (motif, no letter R or logo) */}
        <div
          className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#0B6E55] via-[#0FA36B] to-[#5BE3AB] z-20"
          aria-hidden="true"
        />

        {/* Slide Images & Live HTML Overlays (Slide 1 is static HTML with fetchPriority="high"; Slides 2-6 load lazily) */}
        {HERO_CAROUSEL_SLIDES.map((slide, idx) => {
          const isCurrent = idx === activeIndex;
          return (
            <div
              key={slide.id}
              data-testid={`hero-slide-${idx + 1}`}
              aria-hidden={!isCurrent}
              className={`absolute inset-0 transition-opacity duration-500 ease-out motion-reduce:transition-none ${
                isCurrent ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              {/* Pre-rendered 1120px static WebP image (<80 KB each, zero faces/people/text inside image) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={slide.imageSrc}
                alt={slide.imageAlt}
                width={1120}
                height={1120}
                loading={idx === 0 ? 'eager' : 'lazy'}
                fetchPriority={idx === 0 ? 'high' : 'auto'}
                decoding="async"
                className="w-full h-full object-cover"
              />

              {/* Subtle bottom vignette so slide indicator dots and bottom-right dark caption card always pass contrast while keeping sunlit upper scene bright */}
              <div
                className="absolute inset-0 bg-gradient-to-t from-[#071229]/60 via-transparent to-transparent pointer-events-none"
                aria-hidden="true"
              />

              {/* Live HTML Overlays per slide (zero duplicate background graphics) */}
              {slide.id === 'for-sellers' && (
                <div
                  className="absolute top-16 right-4 sm:right-6 z-10 pointer-events-none"
                  aria-hidden="true"
                >
                  {/* Live HTML lock badge reading "Payment held" */}
                  <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#071229] border border-[#5BE3AB]/45 text-white text-xs font-semibold shadow-xl">
                    <Lock className="w-3.5 h-3.5 text-[#5BE3AB] shrink-0" aria-hidden="true" />
                    <span>Payment held</span>
                  </div>
                </div>
              )}

              {slide.id === 'delivery-confirmation' && (
                <div
                  className="absolute top-16 right-4 sm:right-6 z-10 pointer-events-none"
                  aria-hidden="true"
                >
                  {/* Clean live HTML six empty release-code slots overlay (no duplicate slots in background image) */}
                  <div className="rounded-2xl bg-[#071229] border border-[#5BE3AB]/45 p-2.5 shadow-xl">
                    <div className="grid grid-cols-6 gap-1.5">
                      {Array.from({ length: 6 }).map((_, slotIdx) => (
                        <span
                          key={slotIdx}
                          data-testid={`hero-slide4-empty-slot-${slotIdx + 1}`}
                          className="w-5 h-6 sm:w-6 sm:h-7 rounded-md bg-[#0E2147] border border-[#5BE3AB]/60 block"
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {slide.id === 'our-markets' && (
                <div
                  className="absolute top-16 right-4 sm:right-6 z-10 pointer-events-none"
                  aria-hidden="true"
                >
                  {/* Clean HTML/CSS country status card overlay on top of the landmark collage */}
                  <div className="w-48 sm:w-52 rounded-2xl bg-[#071229] border border-[#5BE3AB]/40 p-2.5 space-y-1.5 shadow-xl text-[11px]">
                    <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#0B6E55]/55 border border-[#5BE3AB]/50 text-white font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <FlagIcon country="NG" size={14} />
                        <span>Nigeria</span>
                      </span>
                      <span className="text-[#5BE3AB]">Live</span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#0E2147] text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <FlagIcon country="GH" size={14} />
                        <span>Ghana</span>
                      </span>
                      <span className="text-[10px] text-[#B4C2DA]">Coming soon</span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#0E2147] text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <FlagIcon country="KE" size={14} />
                        <span>Kenya</span>
                      </span>
                      <span className="text-[10px] text-[#B4C2DA]">Coming soon</span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[#0E2147] text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <FlagIcon country="ZA" size={14} />
                        <span>South Africa</span>
                      </span>
                      <span className="text-[10px] text-[#B4C2DA]">Coming soon</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Top Bar: Top-Left Category Pill + Top-Right Pause/Play Button */}
        <div className="absolute top-4 sm:top-5 inset-x-4 sm:inset-x-5 z-20 flex items-center justify-between gap-2">
          {/* Top-left category pill + 3-block brand motif */}
          <div
            data-testid="hero-active-pill"
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#071229] border border-[#5BE3AB]/40 text-white text-xs sm:text-[13px] font-semibold shadow-lg"
          >
            {/* Three-block decorative motif (never letter R) */}
            <span className="inline-flex items-end gap-0.5" aria-hidden="true">
              <span className="w-1 h-2 rounded-[1px] bg-[#0B6E55] block" />
              <span className="w-1 h-2.5 rounded-[1px] bg-[#0FA36B] block" />
              <span className="w-1 h-3 rounded-[1px] bg-[#5BE3AB] block" />
            </span>
            <span>{activeSlide.pill}</span>
          </div>

          {/* Visible Pause / Play button on the card */}
          <button
            type="button"
            onClick={handleTogglePause}
            aria-label={effectivelyPaused ? 'Play slide autoplay' : 'Pause slide autoplay'}
            aria-pressed={effectivelyPaused}
            data-testid="hero-carousel-pause"
            className="w-9 h-9 rounded-full bg-[#071229] hover:bg-[#0E2147] border border-[#5BE3AB]/40 text-white inline-flex items-center justify-center shadow-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
          >
            {effectivelyPaused ? (
              <Play className="w-4 h-4 text-[#5BE3AB]" aria-hidden="true" />
            ) : (
              <Pause className="w-4 h-4 text-white" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Left & Right Arrow Buttons (keyboard operable, labelled "Previous slide" and "Next slide") */}
        <button
          type="button"
          onClick={handlePrev}
          aria-label="Previous slide"
          data-testid="hero-carousel-prev"
          className="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#071229] hover:bg-[#0E2147] border border-[#5BE3AB]/40 text-white inline-flex items-center justify-center shadow-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={handleNext}
          aria-label="Next slide"
          data-testid="hero-carousel-next"
          className="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#071229] hover:bg-[#0E2147] border border-[#5BE3AB]/40 text-white inline-flex items-center justify-center shadow-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
        >
          <ChevronRight className="w-5 h-5" aria-hidden="true" />
        </button>

        {/* Bottom Bar: Slide Dots on Bottom-Left + Dark Caption Card on Bottom-Right */}
        <div className="absolute bottom-4 sm:bottom-5 inset-x-4 sm:inset-x-5 z-20 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          {/* Slide progress indicators (6 dots) */}
          <div className="flex items-center gap-1.5" role="group" aria-label="Slide indicators">
            {HERO_CAROUSEL_SLIDES.map((s, idx) => {
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-label={`Go to slide ${idx + 1}: ${s.pill}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  data-testid={`hero-dot-${idx + 1}`}
                  onClick={() => {
                    setStoppedByArrowInteraction(true);
                    setActiveIndex(idx);
                  }}
                  className="py-1.5 px-0.5 inline-flex items-center"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all duration-300 ${
                      isCurrent ? 'w-6 bg-[#5BE3AB]' : 'w-2 bg-white/50 hover:bg-white/80'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Bottom-right dark caption card with staggered lines (150ms apart, transform + opacity only) */}
          <div
            key={activeSlide.id}
            data-testid="hero-caption-card"
            className="w-full sm:max-w-[330px] rounded-2xl bg-[#071229]/95 backdrop-blur-md border border-white/15 p-4 text-left shadow-xl space-y-2.5"
          >
            <p
              data-testid="hero-active-caption"
              className="hero-caption-line-1 text-sm sm:text-[15px] font-medium text-[#F4F6F9] leading-snug"
            >
              {activeSlide.caption}
            </p>

            <div className="hero-caption-line-2 pt-0.5">
              {activeSlide.isExternal ? (
                <a
                  href={activeSlide.linkHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="hero-active-link"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#5BE3AB] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
                >
                  <span>{activeSlide.linkLabel}</span>
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              ) : (
                <Link
                  href={activeSlide.linkHref}
                  data-testid="hero-active-link"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#5BE3AB] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
                >
                  <span>{activeSlide.linkLabel}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Visible caption next to every rendered image */}
      <div className="flex items-center justify-between px-1 text-xs text-muted">
        <span data-testid="hero-illustrative-caption">{activeSlide.illustrativeCaption}</span>
        <span>
          Slide {activeIndex + 1} of {HERO_CAROUSEL_SLIDES.length}
        </span>
      </div>
    </div>
  );
}
