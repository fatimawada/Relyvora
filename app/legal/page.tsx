import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, FileText, Lock, Scale, ShieldAlert, ShieldCheck, Cookie } from 'lucide-react';
import { LegalDocumentShell } from '@/components/legal/LegalDocumentShell';
import { AUTHORITATIVE_POLICY_VERSIONS } from '@/lib/policyVersions';

export const metadata: Metadata = {
  title: 'Legal Centre | Relyvora Nigeria',
  description:
    'Relyvora Nigeria Legal Centre: Terms of Service, Payment Protection Agreement, Dispute & Refund Policy, Privacy & Cookie Policy, Prohibited Items Policy, and How Your Money Is Protected.',
};

const LEGAL_CARDS = [
  {
    number: '01',
    title: 'Terms of Service',
    description:
      'Governing terms for individual sellers and buyers using Relyvora Nigeria payment links, order tracking, and account security.',
    href: '/terms',
    version: AUTHORITATIVE_POLICY_VERSIONS.terms,
    icon: FileText,
  },
  {
    number: '02',
    title: 'Payment Protection Agreement',
    description:
      'Order protection rules, 3% buyer-paid protection fee (minimum ₦500), delivery release codes, cooling holds, and bank settlement mechanics (incorporated in Terms of Service).',
    href: '/terms',
    version: AUTHORITATIVE_POLICY_VERSIONS.terms,
    icon: ShieldCheck,
  },
  {
    number: '03',
    title: 'Dispute & Refund Policy',
    description:
      'Eligible formal dispute categories, 2-business-day (WAT) counterparty response timelines, evidence requirements, and refund destination rules.',
    href: '/disputes',
    version: AUTHORITATIVE_POLICY_VERSIONS.disputes,
    icon: Scale,
  },
  {
    number: '04',
    title: 'Privacy Policy',
    description:
      'How Relyvora handles account information, BVN verification via our regulated KYC/banking infrastructure provider, private evidence storage, support tickets, and advisory AI redaction.',
    href: '/privacy',
    version: AUTHORITATIVE_POLICY_VERSIONS.privacy,
    icon: Lock,
  },
  {
    number: '05',
    title: 'Cookie Policy',
    description:
      'Essential authentication cookies, order-scoped buyer tracking cookies, and security anti-abuse controls (incorporated in our Privacy Policy).',
    href: '/privacy',
    version: AUTHORITATIVE_POLICY_VERSIONS.privacy,
    icon: Cookie,
  },
  {
    number: '06',
    title: 'Acceptable Use / Prohibited Items Policy',
    description:
      'Restricted and prohibited goods and activities that cannot be sold or funded through Relyvora Nigeria payment links.',
    href: '/prohibited-items',
    version: AUTHORITATIVE_POLICY_VERSIONS.prohibitedItems,
    icon: ShieldAlert,
  },
];

export default function LegalCentrePage() {
  return (
    <LegalDocumentShell
      title="Relyvora Legal Centre"
      subtitle="Clear, transparent policies governing Relyvora Nigeria's protected social-commerce payment links, delivery confirmation, disputes, refunds, and data protection."
      effectiveDate="April 2026 (Current Approved Baseline)"
      version={AUTHORITATIVE_POLICY_VERSIONS.terms}
      activeSlug="legal"
      toc={[
        { id: 'policies-directory', number: '01', title: 'Policy Directory' },
        { id: 'money-protection', number: '02', title: 'How Your Money Is Protected' },
        { id: 'company-contact', number: '03', title: 'Company & Legal Contact' },
      ]}
      highlightNote="All existing public policy URLs (/terms, /disputes, /privacy, /prohibited-items) remain active. Relyvora Technologies Limited (RC 9982218) currently onboards individual Nigerian sellers (18+) using personal BVN identity verification."
    >
      <section id="policies-directory" className="space-y-4 scroll-mt-24">
        <h2 className="text-lg sm:text-xl font-heading font-bold text-main">
          1. Policy Directory
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {LEGAL_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.number}
                href={card.href}
                className="group p-4 rounded-2xl bg-site border border-border hover:border-accent/50 transition-colors flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="w-8 h-8 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[11px] font-heading font-semibold text-muted tabular-nums">
                      v{card.version}
                    </span>
                  </div>
                  <h3 className="text-sm font-heading font-semibold text-main group-hover:text-accent transition-colors">
                    {card.title}
                  </h3>
                  <p className="text-xs text-muted leading-relaxed">{card.description}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent">
                  <span>Read document</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section id="money-protection" className="space-y-4 pt-6 border-t border-border scroll-mt-24">
        <h2 className="text-lg sm:text-xl font-heading font-bold text-main">
          2. How Your Money Is Protected
        </h2>
        <p className="text-xs sm:text-sm text-muted leading-relaxed">
          Relyvora protects high-value social-commerce orders (such as gadgets, electronics, hair, fashion, and accessories) using a structured bank-transfer workflow:
        </p>
        <ol className="space-y-3 text-xs sm:text-sm text-main">
          <li className="p-3.5 rounded-xl bg-site border border-border">
            <strong className="font-heading block">1. Agreed Order Terms Before Payment</strong>
            <span className="text-muted text-xs leading-relaxed">
              The seller creates a payment link with the agreed item price, optional delivery charge, product description, specifications, and optional product photographs. The buyer reviews the exact summary and protection fee (3%, minimum ₦500) before transferring funds.
            </span>
          </li>
          <li className="p-3.5 rounded-xl bg-site border border-border">
            <strong className="font-heading block">2. Payment Held Until Delivery Confirmation</strong>
            <span className="text-muted text-xs leading-relaxed">
              Once the buyer&apos;s bank transfer is confirmed, funds are held while the seller packs and dispatches the order within the dispatch window (3 calendar days same-city or 7 calendar days interstate) with courier details and proof.
            </span>
          </li>
          <li className="p-3.5 rounded-xl bg-site border border-border">
            <strong className="font-heading block">3. Inspect Before Sharing Your Private 6-Digit Release Code</strong>
            <span className="text-muted text-xs leading-relaxed">
              Only the verified buyer receives the private 6-digit delivery release code. Expired release codes or missed delivery deadlines never automatically release funds. Share the code only after inspecting your delivered item.
            </span>
          </li>
          <li className="p-3.5 rounded-xl bg-site border border-border">
            <strong className="font-heading block">4. Cooling Hold, Dispute Pause &amp; Verified Bank Settlement</strong>
            <span className="text-muted text-xs leading-relaxed">
              After delivery confirmation, applicable cooling-hold rules run before bank settlement is initiated to the seller&apos;s verified Nigerian bank account. If an eligible formal dispute is opened before settlement, payout is paused pending evidence review.
            </span>
          </li>
        </ol>
      </section>

      <section id="company-contact" className="space-y-2 pt-6 border-t border-border scroll-mt-24">
        <h2 className="text-lg sm:text-xl font-heading font-bold text-main">
          3. Company &amp; Legal Contact
        </h2>
        <p className="text-xs sm:text-sm text-muted leading-relaxed">
          <strong className="text-main">Relyvora Technologies Limited</strong> (RC 9982218), Nigeria. For policy questions, data requests, or general support, email{' '}
          <a href="mailto:support@relyvora.com" className="text-accent font-semibold hover:underline">
            support@relyvora.com
          </a>
          .
        </p>
      </section>
    </LegalDocumentShell>
  );
}
