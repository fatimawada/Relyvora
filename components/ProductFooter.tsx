import React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { Logo } from '@/components/brand/Logo';

export function ProductFooter() {
  return (
    <footer className="w-full border-t border-border bg-surface py-10 mt-16 text-xs text-muted">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 text-left">
            <div className="flex items-center gap-2">
              <Logo variant="full" height={24} withLink={false} />
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
                Nigeria
              </span>
            </div>
            <p className="text-xs text-muted max-w-md leading-relaxed">
              Safe payment protection for online and social commerce across Nigeria.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
            <Link href="/about" className="hover:text-main transition-colors font-semibold text-main">
              About Relyvora
            </Link>
            <Link href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Terms
            </Link>
            <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Privacy
            </Link>
            <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Prohibited Items
            </Link>
            <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Disputes
            </Link>
            <a href="mailto:support@relyvora.com" className="hover:text-main transition-colors">
              support@relyvora.com
            </a>
          </div>
        </div>

        <div className="pt-5 border-t border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11px] text-muted">
          <span>Relyvora Technologies Limited (RC 9982218). Abuja, Nigeria.</span>
          <div className="flex flex-wrap items-center gap-3 font-medium text-main/80">
            <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
            <Link
              href="/vendor/onboarding"
              className="inline-flex items-center gap-1 text-accent font-semibold hover:underline"
            >
              <span>Create your seller account</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
