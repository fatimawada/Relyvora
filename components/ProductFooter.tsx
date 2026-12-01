import React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { Logo } from '@/components/brand/Logo';

export function ProductFooter() {
  return (
    <footer className="w-full border-t border-border bg-surface py-8 sm:py-10 mt-10 sm:mt-16 text-xs text-muted">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 sm:gap-8">
          <div className="md:col-span-5 space-y-2 text-left">
            <div className="flex items-center gap-2">
              <Logo variant="full" height={24} withLink={false} />
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
                Nigeria
              </span>
            </div>
            <p className="text-xs text-muted max-w-sm leading-relaxed">
              Safe payment protection for online and social commerce across Nigeria.
            </p>
          </div>

          <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6 text-left">
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-main">
                Product
              </p>
              <ul className="space-y-1.5">
                <li>
                  <Link href="/about" className="inline-block py-0.5 hover:text-main transition-colors">
                    About Relyvora
                  </Link>
                </li>
                <li>
                  <Link href="/vendor/onboarding" className="inline-block py-0.5 text-accent font-semibold hover:underline">
                    Create your seller account
                  </Link>
                </li>
                <li>
                  <Link href="/vendor" className="inline-block py-0.5 hover:text-main transition-colors">
                    Seller sign in
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-main">
                Legal
              </p>
              <ul className="space-y-1.5">
                <li>
                  <Link href="/terms" target="_blank" rel="noopener noreferrer" className="inline-block py-0.5 hover:text-main transition-colors">
                    Terms
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="inline-block py-0.5 hover:text-main transition-colors">
                    Privacy
                  </Link>
                </li>
                <li>
                  <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="inline-block py-0.5 hover:text-main transition-colors">
                    Prohibited Items
                  </Link>
                </li>
                <li>
                  <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="inline-block py-0.5 hover:text-main transition-colors">
                    Disputes
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2 col-span-2 sm:col-span-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-main">
                Support
              </p>
              <ul className="space-y-1.5">
                <li>
                  <a href="mailto:support@relyvora.com" className="inline-block py-0.5 hover:text-main transition-colors break-all">
                    support@relyvora.com
                  </a>
                </li>
                <li className="text-[11px] text-muted pt-1">
                  Abuja, Nigeria
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="pt-5 border-t border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-[11px] text-muted">
          <span>Relyvora Technologies Limited (RC 9982218).</span>
          <div className="flex flex-wrap items-center gap-3 font-medium text-main/80">
            <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
            <Link
              href="/vendor/onboarding"
              className="hidden sm:inline-flex items-center gap-1 text-accent font-semibold hover:underline"
            >
              <span>Get started</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
