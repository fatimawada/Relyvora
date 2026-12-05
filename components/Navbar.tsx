'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  Home,
  LayoutDashboard,
  LogOut,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { isExplicitSandboxUiMode } from '@/lib/appUrls';
import { supabase } from '@/lib/supabase';

interface SignedInSellerSummary {
  email: string;
  storeName: string | null;
}

export function Navbar() {
  const pathname = usePathname() || '';
  const live = !isExplicitSandboxUiMode();
  const isStandaloneAppShell =
    pathname === '/' ||
    pathname === '/vendor' ||
    pathname === '/ng' ||
    pathname.startsWith('/vendor/onboarding') ||
    pathname.startsWith('/vendor/orders');
  const isAdminRoute = pathname.startsWith('/admin');
  const isBuyerCheckoutRoute = pathname.startsWith('/pay/');
  const isOrderRoute = pathname.startsWith('/order/');
  const isOnboardingRoute = pathname.startsWith('/vendor/onboarding');

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [sellerUser, setSellerUser] = useState<SignedInSellerSummary | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const syncSession = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        const user = data?.session?.user;
        if (user?.email) {
          const metaStore =
            typeof user.user_metadata?.store_name === 'string'
              ? user.user_metadata.store_name
              : null;
          setSellerUser({ email: user.email, storeName: metaStore });
        } else {
          setSellerUser(null);
        }
      } catch {
        if (active) setSellerUser(null);
      } finally {
        if (active) setAuthResolved(true);
      }
    };

    syncSession();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      if (user?.email) {
        const metaStore =
          typeof user.user_metadata?.store_name === 'string'
            ? user.user_metadata.store_name
            : null;
        setSellerUser({ email: user.email, storeName: metaStore });
      } else {
        setSellerUser(null);
      }
      setAuthResolved(true);
    });

    return () => {
      active = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    setAccountMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [accountMenuOpen]);

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore storage errors
    }
    await supabase.auth.signOut().catch(() => {});
    setSellerUser(null);
    if (typeof window !== 'undefined') {
      const target =
        window.location.hostname.startsWith('ng.') || window.location.hostname.startsWith('staging.')
          ? '/'
          : '/ng';
      window.location.assign(target);
    }
  };

  if (isStandaloneAppShell) {
    return null;
  }

  const isAuthenticated = Boolean(sellerUser);
  const displayName = sellerUser?.storeName || sellerUser?.email || 'Seller';
  const initials = displayName.replace(/^@/, '').slice(0, 2).toUpperCase() || 'RV';

  return (
    <header
      className={`w-full bg-surface border-b border-border sticky ${
        live ? 'top-0' : 'top-7'
      } z-40`}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
        {/* Left: Relyvora Logo + Subtle Nigeria Identifier */}
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/"
            aria-label="Relyvora home"
            className="inline-flex items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0"
          >
            <Logo variant="full" height={24} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold tracking-wide bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </Link>

          {!isAdminRoute && !isBuyerCheckoutRoute && (
            <Link
              href="/"
              aria-label="Home"
              title="Home"
              className="hidden sm:inline-flex items-center justify-center rounded-lg p-1.5 text-muted hover:text-accent hover:bg-accent/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Home className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
        </div>

        {/* Right: Context-specific application actions */}
        {isBuyerCheckoutRoute ? (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent/10 border border-accent/20 text-xs font-semibold text-accent shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Protected checkout</span>
          </div>
        ) : isOrderRoute && authResolved && !isAuthenticated ? (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent/10 border border-accent/20 text-xs font-semibold text-accent shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Order tracking</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            {!isAdminRoute && !authResolved && (
              <div
                aria-hidden="true"
                className="h-9 w-28 rounded-xl bg-site animate-pulse"
              />
            )}

            {!isAdminRoute && authResolved && !isAuthenticated && (
              <div className="flex items-center gap-2">
                <Link
                  href="/about"
                  className="hidden sm:inline-flex items-center px-3 py-2 rounded-xl text-xs font-medium text-muted hover:text-main hover:bg-site transition-colors"
                >
                  About Relyvora
                </Link>
                {isOnboardingRoute ? (
                  <Link
                    href="/vendor"
                    className="inline-flex items-center px-3.5 py-2 rounded-xl border border-border bg-site hover:bg-border/30 text-xs sm:text-sm font-semibold text-main transition-colors"
                  >
                    Sign in
                  </Link>
                ) : (
                  <Link
                    href="/vendor/onboarding"
                    className="inline-flex items-center px-3.5 py-2 rounded-xl border border-border bg-site hover:bg-border/30 text-xs sm:text-sm font-semibold text-main transition-colors"
                  >
                    Create account
                  </Link>
                )}
              </div>
            )}

            {!isAdminRoute && authResolved && isAuthenticated && (
              <div ref={accountMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((open) => !open)}
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-xl border border-border bg-site hover:bg-surface text-main transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="w-7 h-7 rounded-lg bg-accent text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {initials}
                  </span>
                  <span className="hidden sm:inline text-xs font-semibold text-main max-w-[140px] truncate">
                    {displayName}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                </button>

                {accountMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-56 rounded-2xl bg-surface border border-border shadow-lg py-1.5 z-50"
                  >
                    <div className="px-3.5 py-2 border-b border-border">
                      <p className="text-xs font-semibold text-main truncate">{displayName}</p>
                      <p className="text-[11px] text-muted truncate">{sellerUser?.email}</p>
                    </div>
                    <Link
                      href="/vendor?section=overview"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-main hover:bg-site transition-colors"
                    >
                      <LayoutDashboard className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      <span>Seller dashboard</span>
                    </Link>
                    <Link
                      href="/vendor?section=settings"
                      role="menuitem"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-main hover:bg-site transition-colors"
                    >
                      <Settings className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      <span>Account settings</span>
                    </Link>
                    <div className="my-1 border-t border-border" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer text-left"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
