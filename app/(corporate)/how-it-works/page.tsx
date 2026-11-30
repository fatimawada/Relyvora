import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { HowItWorksSwitcher } from '@/components/how-it-works/HowItWorksSwitcher';

export const metadata: Metadata = {
  title: 'How It Works | Relyvora Payment Protection',
  description:
    'A step\u2011by\u2011step guide to safe online buying and selling with Relyvora secure payment links and our six\u2011digit doorstep release code.',
  alternates: { canonical: '/how-it-works' },
};

const STAGE_VISUALS = [
  {
    step: 'Stage 01',
    title: 'Secure payment link',
    description:
      'The seller creates a secure Relyvora payment link for the agreed order and shares it across their preferred messaging platform—such as WhatsApp, Instagram, or TikTok.',
    imageSrc: '/media/images/secure-payment.webp',
    imageAlt:
      'A sealed kraft parcel wrapped with an emerald satin ribbon and padlock beside a smartphone showing a payment message card.',
  },
  {
    step: 'Stage 02',
    title: 'Payment protected',
    description:
      'The buyer pays into a dedicated order account. Funds are held safely with our regulated banking partner until delivery is confirmed.',
    imageSrc: '/media/images/payment-protection.webp',
    imageAlt:
      'A brushed-emerald metallic padlock resting on sunlit travertine stone representing protected funds held in custody.',
  },
  {
    step: 'Stage 03',
    title: 'Order preparation and dispatch',
    description:
      'Seeing that the buyer’s payment is locked and committed, the merchant packs the item at her workspace and dispatches it with confidence.',
    imageSrc: '/media/images/merchant-desk.webp',
    imageAlt:
      'A sunlit merchant packing workspace with an open parcel wrapped in emerald tissue paper, tape dispenser, notebook, laptop, and smartphone.',
  },
  {
    step: 'Stage 04',
    title: 'Delivery inspection & confirmation',
    description:
      'The buyer receives and checks the parcel at the door first, then shares their six-digit release code to release payout to the seller.',
    imageSrc: '/media/images/delivery-handover.webp',
    imageAlt:
      'A dispatch rider handing a sealed parcel to a smiling woman wearing an emerald hijab at her front doorway.',
  },
];

export default function HowItWorksPage() {
  return (
    <div className="max-w-container mx-auto px-6 pt-16 pb-16 sm:pt-20 sm:pb-20 space-y-14 text-left">
      <div className="max-w-3xl space-y-4">
        <p className="section-label">How it works</p>
        <h1 className="page-h1 text-main">Four steps, from chat to delivery.</h1>
        <p className="text-muted text-lg sm:text-xl leading-relaxed">
          Relyvora works through a secure payment link you share across your preferred messaging platform. Payments are
          securely held until your order arrives and you confirm delivery with a <span className="nowrap">six-digit</span> code.
        </p>
      </div>

      {/* Interactive 4-stage transaction walkthrough */}
      <HowItWorksSwitcher />

      {/* Supporting 4-Stage Visual Guide (secure-payment, payment-protection, merchant-desk, delivery-handover) */}
      <section className="space-y-8 pt-4">
        <div className="max-w-2xl space-y-2">
          <p className="section-label">Step-by-step protection</p>
          <h2 className="text-2xl sm:text-3xl font-semibold text-main">
            What happens at every stage of the order
          </h2>
          <p className="text-muted text-base">
            From the moment the link is shared to doorstep inspection, neither side has to trade blind.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-stretch">
          {STAGE_VISUALS.map((stage, idx) => (
            <div
              key={stage.step}
              data-testid={`hiw-stage-card-${idx + 1}`}
              className="rounded-3xl border border-border bg-surface overflow-hidden flex flex-col justify-between shadow-2xs"
            >
              <div>
                <div className="aspect-[3/2] w-full overflow-hidden bg-site border-b border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={stage.imageSrc}
                    alt={stage.imageAlt}
                    width={1080}
                    height={720}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover object-top block"
                  />
                </div>
                <div className="p-6 sm:p-7 space-y-2.5">
                  <span className="text-xs font-semibold text-accent uppercase tracking-wider">
                    {stage.step}
                  </span>
                  <h3 className="text-xl font-semibold text-main">{stage.title}</h3>
                  <p className="text-sm text-muted leading-relaxed">{stage.description}</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Six-digit release code visual explanation (release-code.webp) */}
        <div
          data-testid="hiw-release-code-callout"
          className="rounded-3xl border border-border bg-surface overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-center"
        >
          <div className="lg:col-span-5 aspect-[3/2] lg:aspect-auto lg:h-full w-full overflow-hidden bg-site border-b lg:border-b-0 lg:border-r border-border">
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
          <div className="lg:col-span-7 p-6 sm:p-8 space-y-3">
            <span className="text-xs font-semibold text-accent uppercase tracking-wider">
              Doorstep Release Code
            </span>
            <h3 className="text-xl sm:text-2xl font-semibold text-main">
              How the <span className="nowrap">six-digit</span> release code protects both sides
            </h3>
            <p className="text-sm sm:text-base text-muted leading-relaxed">
              Every protected order generates a unique <span className="nowrap">six-digit</span> confirmation code sent
              privately to the buyer. Upon delivery, the buyer inspects the item to confirm that it matches the agreed
              order. If the order is satisfactory, the buyer provides the release code to confirm delivery and authorise
              payment to the seller. If there is an issue with the order, the buyer should raise a dispute in accordance
              with Relyvora’s{' '}
              <Link
                href="/disputes"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent font-medium underline underline-offset-2 hover:opacity-80"
              >
                Dispute Policy
              </Link>
              .
            </p>
          </div>
        </div>
      </section>

      {/* Dispute Section matching Section 3 */}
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
              Eligible order refund to the buyer after dispatch verification confirms non-delivery.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Buyer unreachable or refuses delivery</div>
            <p className="text-muted text-xs leading-relaxed">
              Order refund less the agreed delivery fee, with the delivery fee paid to the seller.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-site border border-border space-y-1.5">
            <div className="font-semibold text-main">Seller does not dispatch</div>
            <p className="text-muted text-xs leading-relaxed">
              Same-city orders overdue past 3 calendar days (7 days interstate) are referred for review, and the seller has 2 business days to provide valid proof.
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

      {/* Pricing CTA */}
      <div className="p-8 sm:p-10 rounded-3xl border border-border bg-surface flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-2">
          <p className="section-label">Pricing</p>
          <h2 className="text-2xl font-semibold text-main">Want to see how the 3% fee (minimum ₦500) works?</h2>
          <p className="text-muted text-sm max-w-lg">
            Try the fee calculator with your order amount to see what the buyer pays before checkout.
          </p>
        </div>
        <Link
          href="/pricing"
          className="inline-flex items-center gap-2 px-6 h-12 rounded-btn bg-main text-site dark:bg-accent dark:text-[#071229] font-semibold text-sm transition-opacity hover:opacity-90 shrink-0"
        >
          <span>Open the fee calculator</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
