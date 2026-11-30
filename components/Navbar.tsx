'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { isExplicitSandboxUiMode } from '@/lib/appUrls';

export function Navbar() {
  const pathname = usePathname();
  const live = !isExplicitSandboxUiMode();
  const isAdminRoute = pathname?.startsWith('/admin');
  const isHome = pathname === '/' || pathname === '/ng';

  return (
    <header
      className={`w-full bg-surface/95 backdrop-blur-md border-b border-border sticky ${
        live ? 'top-0' : 'top-7'
      } z-40`}
    >
      <div className="max-w-5xl mx-auto px-4 h-14 sm:h-16 flex items-center justify-between">
        <div className="flex items-center gap-2 sm:gap-2.5">
          <Link href="/" aria-label="Relyvora home" className="inline-flex items-center rounded-md">
            <Logo variant="full" height={30} withLink={false} />
          </Link>

          {!isAdminRoute && (
            <Link
              href="/"
              aria-label="Home"
              title="Home"
              aria-current={isHome ? 'page' : undefined}
              className={`inline-flex items-center justify-center rounded-lg p-1.5 transition-colors duration-150 hover:bg-emerald-base/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                isHome
                  ? 'text-accent'
                  : 'text-main/70 hover:text-accent'
              }`}
            >
              <Home className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
        </div>

        <div className="flex items-center">
          <Link
            href="/vendor"
            className="text-xs sm:text-sm font-semibold text-muted hover:text-main transition-colors px-2.5 py-1.5 rounded-lg"
          >
            Sign in
          </Link>
        </div>
      </div>
    </header>
  );
}
