'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Link2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';

export interface WelcomeTourSlide {
  step: number;
  eyebrow: string;
  title: string;
  description: string;
  highlights: string[];
  imageSrc: string;
  imageAlt: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const SELLER_WELCOME_TOUR_SLIDES: WelcomeTourSlide[] = [
  {
    step: 1,
    eyebrow: 'Your seller workspace',
    title: 'Welcome to Relyvora.',
    description:
      'Manage buyer payment links, live orders, dispatch proof, and confirmed bank settlements from one focused Nigerian commerce workspace.',
    highlights: [
      'Track every order from payment link to confirmed settlement.',
      'Track confirmed payments and bank settlements in one place.',
      'Revisit this walkthrough anytime from the Help section.',
    ],
    imageSrc: '/media/images/merchant-desk.webp',
    imageAlt: 'Seller preparing online orders at a workspace desk',
    icon: ShieldCheck,
  },
  {
    step: 2,
    eyebrow: 'Confirm payment before dispatch',
    title: 'Create. Share. Dispatch.',
    description:
      'Generate a protected payment link in seconds, share it with your buyer, and confirm payment is securely held before handing orders to a courier.',
    highlights: [
      'Buyers pay by bank transfer with no buyer account sign-up.',
      'The buyer pays the 3% protection fee (minimum ₦500); you receive your agreed order amount.',
      'Upload courier details and dispatch proof directly on the order page.',
    ],
    imageSrc: '/media/images/merchant-packing.webp',
    imageAlt: 'Seller packing a confirmed customer order for dispatch',
    icon: Link2,
  },
  {
    step: 3,
    eyebrow: 'Verified delivery & settlement',
    title: 'Deliver with confidence.',
    description:
      'After delivery, your buyer inspects their order and shares their six-digit release code. Enter it on the order page to confirm delivery and start settlement to your bank account.',
    highlights: [
      'Release codes stay private to the buyer until inspection.',
      'After delivery verification and any applicable cooling hold, completed orders settle directly to your verified bank account.',
      'Clear dispute timelines and evidence records protect both sides.',
    ],
    imageSrc: '/media/images/delivery-handover.webp',
    imageAlt: 'Customer receiving and inspecting a delivered parcel',
    icon: CheckCircle2,
  },
];

export interface SellerWelcomeTourProps {
  isOpen: boolean;
  isReplay?: boolean;
  isSaving?: boolean;
  onComplete: () => void;
  onSkip: () => void;
}

export function SellerWelcomeTour({
  isOpen,
  isReplay = false,
  isSaving = false,
  onComplete,
  onSkip,
}: SellerWelcomeTourProps) {
  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setSlideIndex(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onSkip();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setSlideIndex((prev) =>
          prev < SELLER_WELCOME_TOUR_SLIDES.length - 1 ? prev + 1 : prev
        );
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setSlideIndex((prev) => (prev > 0 ? prev - 1 : prev));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onSkip]);

  if (!isOpen) {
    return null;
  }

  const slide = SELLER_WELCOME_TOUR_SLIDES[slideIndex];
  const SlideIcon = slide.icon;
  const totalSlides = SELLER_WELCOME_TOUR_SLIDES.length;
  const isFirst = slideIndex === 0;
  const isLast = slideIndex === totalSlides - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-tour-title"
      aria-describedby="welcome-tour-description"
      data-testid="seller-welcome-tour"
      data-slide-step={slide.step}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#0A1B3D]/60 backdrop-blur-xs"
      onClick={onSkip}
    >
      <div
        className="w-full max-w-2xl bg-surface border border-border rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-5 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Logo variant="full" height={22} withLink={false} />
            <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-site border border-border text-muted">
              Step {slide.step} of {totalSlides}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSkip}
              disabled={isSaving}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-muted hover:text-main hover:bg-site transition-colors cursor-pointer disabled:opacity-50"
            >
              {isReplay ? 'Close' : 'Skip tour'}
            </button>
            <button
              type="button"
              onClick={onSkip}
              disabled={isSaving}
              aria-label="Close welcome tour"
              className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable slide body (compact on desktop to avoid unnecessary internal scrolling) */}
        <div className="overflow-y-auto flex-1">
          <div className="relative h-40 sm:h-44 w-full bg-[#0A1B3D] overflow-hidden">
            <img
              src={slide.imageSrc}
              alt={slide.imageAlt}
              className="w-full h-full object-cover object-[center_30%] opacity-85"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#0A1B3D]/80 via-[#0A1B3D]/25 to-transparent"
              aria-hidden="true"
            />
            <div className="absolute bottom-3.5 left-5 right-5 flex items-center gap-2.5 text-white">
              <span className="w-8 h-8 rounded-xl bg-[#0FA36B] text-white flex items-center justify-center shrink-0 shadow-xs">
                <SlideIcon className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="text-xs font-semibold tracking-wide text-white/95">
                {slide.eyebrow}
              </span>
            </div>
          </div>

          <div className="p-4 sm:p-6 space-y-3.5">
            <div className="space-y-1.5">
              <h2
                id="welcome-tour-title"
                className="!text-xl sm:!text-2xl font-heading font-semibold text-main tracking-tight"
              >
                {slide.title}
              </h2>
              <p
                id="welcome-tour-description"
                className="text-sm text-muted leading-relaxed"
              >
                {slide.description}
              </p>
            </div>

            <ul className="space-y-2 bg-site border border-border rounded-2xl p-3.5">
              {slide.highlights.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-xs sm:text-sm text-main">
                  <CheckCircle2
                    className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-snug">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Footer navigation */}
        <div className="px-5 sm:px-7 py-4 border-t border-border bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
          {/* Progress dots */}
          <div className="flex items-center justify-center sm:justify-start gap-2" role="tablist" aria-label="Welcome tour steps">
            {SELLER_WELCOME_TOUR_SLIDES.map((s, idx) => {
              const active = idx === slideIndex;
              return (
                <button
                  key={s.step}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Go to step ${s.step}: ${s.title}`}
                  onClick={() => setSlideIndex(idx)}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    active
                      ? 'w-7 bg-accent'
                      : 'w-2 bg-border hover:bg-muted/50'
                  }`}
                />
              );
            })}
          </div>

          {/* Back / Continue / Let's get started */}
          <div className="flex items-center justify-end gap-2.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setSlideIndex((prev) => Math.max(0, prev - 1))}
                disabled={isSaving}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-site hover:bg-border/40 border border-border text-main text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={onComplete}
                disabled={isSaving}
                className="flex-1 sm:flex-none min-h-[42px] px-5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-opacity disabled:opacity-50"
              >
                <span>{isReplay ? 'Done' : "Let's get started"}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setSlideIndex((prev) => Math.min(totalSlides - 1, prev + 1))
                }
                disabled={isSaving}
                className="flex-1 sm:flex-none min-h-[42px] px-5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-opacity disabled:opacity-50"
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
