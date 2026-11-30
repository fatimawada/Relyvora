'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { isAnchorBrandApproved } from '@/lib/anchorBrand';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { getNigeriaAppHref, isStagingHostOrEnv } from '@/lib/appUrls';

const PLATFORM_LINKS = [
  { label: 'The Problem', href: '/problem' },
  { label: 'How it works', href: '/how-it-works' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Markets', href: '/markets' },
  { label: 'Impact', href: '/impact' },
  { label: 'FAQ', href: '/faq' },
  { label: 'Trust & Safety', href: '/trust-and-safety' },
  { label: 'About', href: '/about' },
];

const LEGAL_LINKS = [
  { label: 'Terms of Service', href: '/terms' },
  { label: 'Privacy Policy', href: '/privacy' },
  { label: 'Dispute Policy', href: '/disputes' },
  { label: 'Prohibited Items', href: '/prohibited-items' },
];

export function Footer() {
  const currentYear = new Date().getFullYear();
  const pathname = usePathname();
  const isTrustPage = pathname === '/trust-and-safety';
  const nigeriaAppHref = getNigeriaAppHref();
  const isStaging = isStagingHostOrEnv();
  const productLinks = [
    {
      label: 'Relyvora Nigeria',
      sub: isStaging ? 'staging.relyvora.com' : 'ng.relyvora.com',
      href: nigeriaAppHref,
    },
    {
      label: 'Relyvora Foundation',
      sub: isStaging ? '/foundation' : 'foundation.relyvora.com',
      href: isStaging ? '/foundation' : 'https://foundation.relyvora.com',
    },
  ];

  return (
    <footer className="w-full bg-surface border-t border-border mt-auto">
      <div className="max-w-container mx-auto px-6 py-10 lg:py-12 space-y-7">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-8 items-start">
          {/* Brand */}
          <div className="sm:col-span-2 lg:col-span-4 space-y-3.5">
            <Logo variant="full" height={34} withLink={true} />
            <p className="text-muted text-[14px] leading-relaxed max-w-sm">
              Payment protection for online and social commerce. Payments are securely held until your order arrives and you
              confirm delivery with a <span className="nowrap">six-digit</span> code.
            </p>
            {isAnchorBrandApproved() && (
              <p className="text-xs font-medium text-main">
                <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
              </p>
            )}
          </div>

          {/* Platform */}
          <div className="lg:col-span-3 space-y-3">
            <h2 className="section-label !text-muted">Platform</h2>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
              {PLATFORM_LINKS.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="text-main hover:text-accent transition-colors">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Products (external) */}
          <div className="lg:col-span-2 space-y-3">
            <h2 className="section-label !text-muted">Products</h2>
            <ul className="space-y-2.5">
              {productLinks.map((link) => {
                const isExternal = link.href.startsWith('http');
                return (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      target={isExternal ? '_blank' : undefined}
                      rel={isExternal ? 'noopener noreferrer' : undefined}
                      className="py-1.5 flex items-center justify-between gap-2 group"
                    >
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold text-main group-hover:text-accent transition-colors">
                          {link.label}
                        </span>
                        <span className="block text-[11px] text-muted truncate">{link.sub}</span>
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-muted group-hover:text-accent transition-colors shrink-0" aria-hidden="true" />
                      {isExternal && <span className="sr-only">(opens in a new tab)</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Contact */}
          <div className="lg:col-span-3 min-w-0 space-y-3">
            <h2 className="section-label !text-muted">Contact</h2>
            <ul className="space-y-3 text-[13.5px]">
              <li>
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted">Support</span>
                <a
                  href="mailto:support@relyvora.com"
                  className="text-main hover:text-accent font-medium transition-colors break-all sm:break-normal"
                >
                  support@relyvora.com
                </a>
                <span className="block text-xs text-muted mt-0.5">
                  For help with active transactions and delivery codes.
                </span>
              </li>
              <li>
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted">Partnerships</span>
                <a
                  href="mailto:partnerships@relyvora.com"
                  className="text-main hover:text-accent font-medium transition-colors break-all sm:break-normal"
                >
                  partnerships@relyvora.com
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Regulatory disclosure (approved wording) - shown once per page; suppressed on /trust-and-safety */}
        {!isTrustPage && (
          <div className="pt-6 border-t border-border text-xs text-muted leading-relaxed">
            <p>
              Relyvora Technologies Limited is a transaction protection technology platform. Payments are powered by our
              regulated Banking<span className="nowrap">-as-a-</span>Service partner, Anchor Technologies Limited, in
              partnership with <span className="nowrap">CBN-licensed</span> financial institutions.
            </p>
          </div>
        )}

        {/* Legal links, theme switch, and statutory details (TIN intentionally not shown) */}
        <div className="pt-6 border-t border-border flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-muted">
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="hover:text-main transition-colors"
              >
                {link.label}
              </Link>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <ThemeToggle />
            <p className="text-center md:text-right">
              © {currentYear} Relyvora Technologies Limited (RC 9982218). Abuja, Nigeria.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
