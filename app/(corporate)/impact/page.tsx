import React from 'react';
import type { Metadata } from 'next';
import { ArrowUpRight, ShieldCheck, Sparkles } from 'lucide-react';
import { WHATSAPP_TEMPLATES } from '@/lib/whatsapp';
import { calculateFee } from '@/lib/feeConfig';

export const metadata: Metadata = {
  title: 'Impact | Relyvora Foundation & Safer Payments',
  description:
    'Relyvora Foundation is a planned initiative to help women and young people sell online with confidence, starting in Nigeria.',
  alternates: { canonical: '/impact' },
};

/**
 * Generates the approved payment_link_v1 message text directly from the template registry
 * (WHATSAPP_TEMPLATES.payment_link_v1) with sample order values.
 */
function renderApprovedPaymentLinkTemplate(): string {
  const example = calculateFee(45000, 0);
  const rawPrice = example.itemPrice.toLocaleString('en-NG');
  return WHATSAPP_TEMPLATES.payment_link_v1.bodyText
    .replace('{{1}}', '@gadgetstore')
    .replace('{{2}}', 'Wireless Headphone')
    .replace('{{3}}', rawPrice);
}

export default function ImpactPage() {
  const approvedMessageText = renderApprovedPaymentLinkTemplate();
  const quickReplies = (WHATSAPP_TEMPLATES.payment_link_v1.buttons || []).filter(
    (b) => b.type === 'QUICK_REPLY'
  );

  return (
    <div
      data-testid="impact-page"
      className="max-w-container mx-auto px-6 pt-16 pb-16 sm:pt-20 sm:pb-20 space-y-12 text-left"
    >
      {/* 1. Foundation Aim Section (Status: Planned) */}
      <section
        data-testid="impact-foundation-section"
        className="p-8 sm:p-10 rounded-3xl border border-border bg-surface space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 section-label">
            <Sparkles className="w-4 h-4" aria-hidden="true" />
            <span>Impact &amp; Foundation</span>
          </div>

          <span
            data-testid="impact-status-badge"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-accent/10 text-accent border border-accent/20"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-accent" aria-hidden="true" />
            <span>Status: Planned</span>
          </span>
        </div>

        <div className="max-w-3xl space-y-4">
          <h1 className="page-h1 text-main">
            Helping women and young people sell online with confidence.
          </h1>

          <p
            data-testid="impact-foundation-aim"
            className="text-muted text-lg sm:text-xl leading-relaxed"
          >
            Relyvora Foundation is a planned initiative to help women and young people sell online with confidence, starting in Nigeria.
          </p>
        </div>

        <div className="pt-2">
          <a
            href="https://foundation.relyvora.com"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="impact-learn-more-link"
            className="inline-flex items-center gap-2 px-6 h-12 rounded-btn bg-main text-site dark:bg-accent dark:text-[#071229] font-semibold text-sm transition-opacity hover:opacity-90"
          >
            <span>Learn more</span>
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* 2. Safer payments Section (Explains protection mechanism + approved template text) */}
      <section
        data-testid="impact-safer-payments-section"
        className="p-8 sm:p-10 rounded-3xl border border-border bg-surface space-y-6"
      >
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 section-label">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Safer payments</span>
          </div>

          <h2 className="text-2xl sm:text-3xl font-semibold text-main">
            How payment protection works in everyday chats
          </h2>

          <p className="text-muted text-base leading-relaxed">
            When a seller creates a payment link on Relyvora, the buyer pays into a dedicated account held with our regulated banking partner instead of transferring unprotected to a personal account. The money stays held while the seller dispatches the order, and is released only when the buyer inspects the package at delivery and confirms with their <span className="nowrap">six-digit</span> release code.
          </p>
        </div>

        {/* Approved message text generated directly from WHATSAPP_TEMPLATES.payment_link_v1 */}
        <div className="max-w-2xl p-6 rounded-2xl bg-site border border-border space-y-4">
          <div className="flex items-center justify-between text-xs text-muted font-semibold">
            <span>Approved payment notification template ({WHATSAPP_TEMPLATES.payment_link_v1.name})</span>
            <span className="text-accent">Order</span>
          </div>

          <blockquote
            data-testid="impact-approved-template-text"
            className="text-sm sm:text-base text-main leading-relaxed font-medium"
          >
            &ldquo;{approvedMessageText}&rdquo;
          </blockquote>

          {quickReplies.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
              {quickReplies.map((btn) => (
                <span
                  key={btn.text}
                  className="px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-semibold text-main"
                >
                  {btn.text}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
