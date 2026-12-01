'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  X,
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
  const isAdminRoute = pathname.startsWith('/admin');
  const isVendorRoute = pathname === '/vendor' || pathname.startsWith('/vendor/');
  const isBuyerCheckoutRoute = pathname.startsWith('/pay/');
  const isOrderRoute = pathname.startsWith('/order/');
  const isHome = pathname === '/' || pathname === '/ng';

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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
    setMobileMenuOpen(false);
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
    setMobileMenuOpen(false);
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore storage errors
    }
    await supabase.auth.signOut().catch(() => {});
    setSellerUser(null);
    if (isVendorRoute && typeof window !== 'undefined') {
      window.location.assign('/vendor');
    }
  };

  const navItems = [
    { label: 'How it works', href: isHome ? '#how-it-works' : '/#how-it-works' },
    { label: 'Pricing', href: isHome ? '#pricing' : '/#pricing' },
    { label: 'Help', href: isHome ? '#faq' : '/#faq' },
  ];

  const isAuthenticated = Boolean(sellerUser);
  const displayName = sellerUser?.storeName || sellerUser?.email || 'Seller';
  const initials =
    displayName.replace(/^@/, '').slice(0, 2).toUpperCase() || 'RV';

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
            <Logo variant="full" height={26} withLink={false} />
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

        {/* Focused buyer checkout indicator on /pay/[id], or calm buyer tracking badge on /order/[id] when unauthenticated */}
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
          <>
            {/* Center: Public Product Links (hidden inside authenticated seller shell, order pages, and admin) */}
            {!isAdminRoute && !isOrderRoute && !(isVendorRoute && isAuthenticated) && (
              <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
                {navItems.map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="px-3.5 py-2 rounded-lg text-sm font-medium text-muted hover:text-main hover:bg-site transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            )}

            {/* Right: Unauthenticated CTAs OR Authenticated Account Menu (suppress flash during auth resolution) */}
            <div className="flex items-center gap-2 shrink-0">
              {!isAdminRoute && !authResolved && (
                <div
                  aria-hidden="true"
                  className="hidden sm:block h-9 w-40 rounded-xl bg-site animate-pulse"
                />
              )}

              {!isAdminRoute && authResolved && !isAuthenticated && (
                <>
                  <Link
                    href="/vendor"
                    className="hidden sm:inline-flex items-center px-3.5 py-2 rounded-xl text-sm font-semibold text-main hover:text-accent hover:bg-site transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/vendor/onboarding"
                    className="hidden sm:inline-flex items-center px-4 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-sm font-semibold shadow-xs transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                  >
                    Get started
                  </Link>
                </>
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

              {/* Mobile Menu Toggle (public / non-admin / non-order routes) */}
              {!isAdminRoute && !isOrderRoute && !(isVendorRoute && isAuthenticated) && (
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((open) => !open)}
                  aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                  aria-expanded={mobileMenuOpen}
                  className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-xl border border-border bg-site text-main hover:text-accent transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {mobileMenuOpen ? (
                    <X className="w-5 h-5" aria-hidden="true" />
                  ) : (
                    <Menu className="w-5 h-5" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && !isAdminRoute && !isBuyerCheckoutRoute && !(isVendorRoute && isAuthenticated) && (
        <div className="md:hidden border-t border-border bg-surface px-4 py-4 space-y-3 shadow-md">
          <nav aria-label="Mobile navigation" className="flex flex-col space-y-1">
            <Link
              href="/"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2.5 rounded-xl text-sm font-medium text-main hover:bg-site transition-colors"
            >
              Home
            </Link>
            {navItems.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="px-3 py-2.5 rounded-xl text-sm font-medium text-main hover:bg-site transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {authResolved && !isAuthenticated && (
            <div className="pt-3 border-t border-border flex flex-col gap-2">
              <Link
                href="/vendor"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full py-2.5 px-4 rounded-xl border border-border bg-site text-center text-sm font-semibold text-main hover:bg-border/30 transition-colors"
              >
                Sign in
              </Link>
              <Link
                href="/vendor/onboarding"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full py-2.5 px-4 rounded-xl bg-accent text-white text-center text-sm font-semibold hover:opacity-95 transition-opacity"
              >
                Get started
              </Link>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
