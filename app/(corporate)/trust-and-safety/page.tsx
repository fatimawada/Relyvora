import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, Building2, KeyRound, Scale, Mail } from 'lucide-react';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { isAnchorBrandApproved } from '@/lib/anchorBrand';

export const metadata: Metadata = {
  title: 'Trust & Safety | Relyvora Transaction Protection',
  description: isAnchorBrandApproved()
    ? 'How Relyvora protects buyers and sellers with banking partner custody powered by Anchor, a six\u2011digit release code, and a clear dispute policy.'
    : 'How Relyvora protects buyers and sellers with regulated banking partner custody, a six\u2011digit release code, and a clear dispute policy.',
  alternates: { canonical: '/trust-and-safety' },
};

export default function TrustAndSafetyPage() {
  return (
    <div className="max-w-container mx-auto px-6 pt-16 pb-16 sm:pt-20 sm:pb-20 space-y-12 text-left">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <div className="lg:col-span-7 space-y-4">
          <p className="section-label">Trust &amp; Safety</p>
          <h1 className="page-h1 text-main">How your payment stays protected.</h1>
          <p className="text-muted text-lg sm:text-xl leading-relaxed">
            Relyvora holds the buyer’s payment until the order arrives and is confirmed with a{' '}
            <span className="nowrap">six-digit</span> code, backed by a written dispute policy.
          </p>
        </div>

        {/* Delivery inspection visual (delivery-handover.webp) */}
        <div className="lg:col-span-5">
          <figure
            data-testid="trust-delivery-handover-visual"
          >
            <div className="aspect-[5/4] w-full overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/media/images/delivery-handover.webp"
                alt="A dispatch rider handing a sealed parcel to a smiling woman wearing an emerald hijab at her front doorway."
                width={1000}
                height={800}
                loading="eager"
                decoding="async"
                className="w-full h-full object-cover object-top block"
              />
            </div>
          </figure>
        </div>
      </div>

      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 card-perspective items-stretch">
          {/* 1. Banking Partner / Payment Protection (payment-protection.webp) */}
          <div
            data-testid="trust-payment-protection-card"
            className="rounded-card border border-border bg-surface card-lift overflow-hidden flex flex-col justify-between"
          >
            <div>
              <div className="aspect-[3/2] w-full overflow-hidden bg-site border-b border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/payment-protection.webp"
                  alt="A brushed-emerald metallic padlock resting on sunlit travertine stone representing protected funds held in custody."
                  width={1080}
                  height={1080}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover block"
                />
              </div>
              <div className="p-7 space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center">
                  <Building2 className="w-6 h-6" aria-hidden="true" />
                </div>
                <h2 className="text-xl font-semibold text-main">Held with our banking partner</h2>
                <p className="text-muted text-sm leading-relaxed">
                  Payments are powered by our regulated Banking<span className="nowrap">-as-a-</span>Service partner,{' '}
                  <AnchorBrandText>Anchor Technologies Limited</AnchorBrandText>, in partnership with{' '}
                  <span className="nowrap">CBN-licensed</span> financial institutions.
                </p>
              </div>
            </div>
          </div>

          {/* 2. Six-digit release code (release-code.webp) */}
          <div
            data-testid="trust-release-code-card"
            className="rounded-card border border-border bg-surface card-lift overflow-hidden flex flex-col justify-between"
          >
            <div>
              <div className="aspect-[3/2] w-full overflow-hidden bg-site border-b border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/media/images/release-code.webp"
                  alt="A sealed kraft parcel wrapped with an emerald ribbon and padlock tag beside a smartphone showing six empty release code confirmation boxes."
                  width={1080}
                  height={720}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover block"
                />
              </div>
              <div className="p-7 space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center">
                  <KeyRound className="w-6 h-6" aria-hidden="true" />
                </div>
                <h2 className="text-xl font-semibold text-main">
                  <span className="nowrap">Six-digit</span> release code
                </h2>
                <p className="text-muted text-sm leading-relaxed">
                  The seller is paid when the buyer checks the order and confirms with their six-digit code. If there is a
                  dispute, the money stays frozen while Relyvora Support reviews it. In some cases set out in the dispute
                  policy, Relyvora can refund or release without the code.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* 3. Written Policy Summary (balanced horizontal card) */}
        <div
          data-testid="trust-written-policy-card"
          className="p-6 sm:p-7 rounded-card border border-border bg-surface card-lift flex flex-col sm:flex-row sm:items-center gap-5"
        >
          <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
            <Scale className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold text-main">Written dispute policy</h2>
            <p className="text-muted text-sm leading-relaxed max-w-3xl">
              Every transaction is protected by clear rules for damaged items, lost packages, doorstep rejections, and
              unresponsive sellers.
            </p>
          </div>
        </div>
      </div>

      {/* Dispute Section */}
      <section className="p-8 sm:p-10 rounded-3xl border border-border bg-surface space-y-6">
        <div className="space-y-2">
          <p className="section-label">Disputes &amp; Refunds</p>
          <h2 className="text-2xl font-semibold text-main">What happens if something goes wrong</h2>
          <p className="text-muted text-base leading-relaxed max-w-3xl">
            If an order does not match what was agreed, arrives damaged, or goes wrong in another way, the buyer raises a
            dispute from their transaction page before sharing the code, or emails{' '}
            <a href="mailto:support@relyvora.com" className="text-accent underline font-medium">
              support@relyvora.com
            </a>{' '}
            with the transaction reference. The money stays frozen while Relyvora Support reviews it.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Wrong or damaged item</div>
            <p className="text-muted text-xs leading-relaxed">
              Eligible order refund to the buyer following evidence review under the Dispute Policy.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Lost in transit</div>
            <p className="text-muted text-xs leading-relaxed">
              Eligible order refund to the buyer if dispatch verification shows the package never arrived at the agreed destination.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Buyer unreachable or refuses delivery</div>
            <p className="text-muted text-xs leading-relaxed">
              Buyer is refunded the order balance less the agreed delivery fee, and the delivery fee is paid to the seller.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Seller does not dispatch</div>
            <p className="text-muted text-xs leading-relaxed">
              Same-city orders overdue past 3 calendar days (7 days interstate) are referred for review, and the seller has 2 business days to provide valid dispatch proof.
            </p>
          </div>
        </div>

        <div className="pt-2">
          <Link
            href="/disputes"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
          >
            <span>Read the full dispute policy</span>
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* In-page Banking Partner Disclosure (stands in for footer disclosure on this page) */}
      <div className="p-8 sm:p-10 rounded-3xl border border-border bg-surface space-y-3">
        <p className="section-label">Banking partner disclosure</p>
        <p className="text-sm sm:text-base text-main leading-relaxed">
          Relyvora Technologies Limited is a transaction protection technology platform. Payments are powered by our
          regulated Banking<span className="nowrap">-as-a-</span>Service partner, Anchor Technologies Limited, in
          partnership with <span className="nowrap">CBN-licensed</span> financial institutions.
        </p>
      </div>

      {/* Still stuck / Contact section */}
      <div className="p-8 sm:p-10 rounded-3xl border border-border bg-surface flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold text-main">Still stuck? Email support@relyvora.com</h2>
          <p className="text-muted text-sm max-w-lg leading-relaxed">
            Need help with an active transaction or delivery code? Contact our dedicated support team directly.
          </p>
        </div>
        <a
          href="mailto:support@relyvora.com"
          className="inline-flex items-center gap-2 px-6 h-12 rounded-btn bg-main text-site dark:bg-accent dark:text-[#071229] font-semibold text-sm transition-opacity hover:opacity-90 shrink-0"
        >
          <Mail className="w-4 h-4" aria-hidden="true" />
          <span>Email support@relyvora.com</span>
        </a>
      </div>
    </div>
  );
}
