'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';

export function ProductFooter() {
  const pathname = usePathname() || '';
  // Dedicated authentication routes (/, /ng, /vendor/onboarding) and the standalone
  // authenticated seller workspace (/vendor) manage legal and support access internally
  // without a global website footer.
  if (
    pathname === '/' ||
    pathname === '/vendor' ||
    pathname === '/ng' ||
    pathname.startsWith('/vendor/onboarding') ||
    pathname.startsWith('/vendor/orders')
  ) {
    return null;
  }

  return (
    <footer className="w-full border-t border-border bg-surface text-[11px] text-muted py-5">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>Relyvora Technologies Limited (RC 9982218).</span>
          <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
        </div>

        <nav aria-label="Legal and support" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-medium">
          <Link href="/about" className="hover:text-main transition-colors">
            About Relyvora
          </Link>
          <Link href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
            Terms
          </Link>
          <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
            Privacy
          </Link>
          <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
            Disputes
          </Link>
          <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
            Prohibited Items
          </Link>
          <a href="mailto:support@relyvora.com" className="hover:text-main transition-colors">
            Help
          </a>
        </nav>
      </div>
    </footer>
  );
}
