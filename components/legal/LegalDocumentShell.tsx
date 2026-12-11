import React from 'react';
import Link from 'next/link';
import { ArrowLeft, BookOpen, Mail, ShieldCheck } from 'lucide-react';

export interface LegalTocItem {
  id: string;
  number: string;
  title: string;
}

export interface LegalDocumentShellProps {
  title: string;
  subtitle: string;
  effectiveDate: string;
  version: string;
  activeSlug: 'legal' | 'terms' | 'disputes' | 'privacy' | 'prohibited-items';
  toc?: LegalTocItem[];
  highlightNote?: string;
  children: React.ReactNode;
}

const LEGAL_NAV_LINKS = [
  { slug: 'legal', href: '/legal', label: 'Legal Centre Overview' },
  { slug: 'terms', href: '/terms', label: 'Terms of Service & Protection Agreement' },
  { slug: 'disputes', href: '/disputes', label: 'Dispute & Refund Policy' },
  { slug: 'privacy', href: '/privacy', label: 'Privacy & Cookie Policy' },
  { slug: 'prohibited-items', href: '/prohibited-items', label: 'Acceptable Use / Prohibited Items' },
  { slug: 'protection', href: '/legal#money-protection', label: 'How Your Money Is Protected' },
] as const;

export function LegalDocumentShell({
  title,
  subtitle,
  effectiveDate,
  version,
  activeSlug,
  toc = [],
  highlightNote,
  children,
}: LegalDocumentShellProps) {
  return (
    <div className="w-full bg-site min-h-[75vh] py-10 sm:py-14 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Top Breadcrumb & Header */}
        <div className="space-y-4 border-b border-border pb-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <Link
              href="/legal"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Relyvora Legal Centre</span>
            </Link>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-accent/10 text-accent border border-accent/20">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Relyvora Technologies Limited (RC 9982218)</span>
            </span>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl sm:text-4xl font-heading font-bold text-main tracking-tight">
              {title}
            </h1>
            <p className="text-sm text-muted max-w-3xl leading-relaxed">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
            <span>
              Effective date: <strong className="text-main">{effectiveDate}</strong>
            </span>
            <span>
              Version: <strong className="text-main">{version}</strong>
            </span>
            <span>
              Legal &amp; support contact:{' '}
              <a href="mailto:support@relyvora.com" className="text-accent font-semibold hover:underline">
                support@relyvora.com
              </a>
            </span>
          </div>
        </div>

        {/* Two-column Legal Layout: Sidebar TOC + Related Policies | Main Document */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-20">
            {toc.length > 0 && (
              <nav
                aria-label="Table of contents"
                className="bg-surface border border-border rounded-2xl p-5 space-y-3"
              >
                <p className="text-xs font-heading font-semibold uppercase tracking-wider text-muted flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>Contents</span>
                </p>
                <ol className="space-y-1.5 text-xs">
                  {toc.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className="flex items-baseline gap-2 py-1 text-muted hover:text-accent transition-colors"
                      >
                        <span className="font-heading font-semibold text-main/70 tabular-nums shrink-0">
                          {item.number}
                        </span>
                        <span>{item.title}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
            )}

            <nav
              aria-label="Related legal policies"
              className="bg-surface border border-border rounded-2xl p-5 space-y-3"
            >
              <p className="text-xs font-heading font-semibold uppercase tracking-wider text-muted">
                Legal Centre Documents
              </p>
              <ul className="space-y-1.5 text-xs">
                {LEGAL_NAV_LINKS.map((item) => {
                  const isActive = item.slug === activeSlug;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`block px-3 py-2 rounded-xl transition-colors ${
                          isActive
                            ? 'bg-accent/10 text-accent font-semibold border border-accent/20'
                            : 'text-muted hover:text-main hover:bg-site'
                        }`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="bg-[#0A1B3D] text-white rounded-2xl p-5 space-y-2.5 text-xs">
              <p className="font-heading font-semibold text-sm">Questions about a policy?</p>
              <p className="text-white/80 leading-relaxed">
                Contact our support team for general policy enquiries. Formal order disputes must be raised from your order tracking page.
              </p>
              <a
                href="mailto:support@relyvora.com"
                className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold hover:underline"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                <span>support@relyvora.com</span>
              </a>
            </div>
          </aside>

          <main className="lg:col-span-8 space-y-6">
            {highlightNote && (
              <div className="p-4 sm:p-5 rounded-2xl bg-accent/5 border border-accent/20 text-xs sm:text-sm text-main leading-relaxed">
                {highlightNote}
              </div>
            )}
            <article className="bg-surface border border-border rounded-3xl p-6 sm:p-8 space-y-6 text-sm text-main leading-relaxed shadow-xs">
              {children}
            </article>
          </main>
        </div>
      </div>
    </div>
  );
}
