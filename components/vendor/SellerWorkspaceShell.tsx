'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  HelpCircle,
  Landmark,
  LayoutDashboard,
  Link2,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Settings,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { isExplicitSandboxUiMode } from '@/lib/appUrls';
import { supabase } from '@/lib/supabase';

export interface SellerWorkspaceShellProps {
  children: React.ReactNode;
  pageTitle?: string;
  pageSubtitle?: string;
  storeName?: string | null;
}

export function SellerWorkspaceShell({
  children,
  pageTitle = 'Order Management',
  pageSubtitle,
  storeName,
}: SellerWorkspaceShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const isSandboxRibbon = isExplicitSandboxUiMode();

  const shellHeightClass = isSandboxRibbon
    ? 'min-h-[calc(100dvh-1.75rem)] lg:h-[calc(100dvh-1.75rem)]'
    : 'min-h-dvh lg:h-dvh';

  const handleSignOut = async () => {
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore
    }
    await supabase.auth.signOut().catch(() => {});
    if (typeof window !== 'undefined') {
      const target =
        window.location.hostname.startsWith('ng.') || window.location.hostname.startsWith('staging.')
          ? '/'
          : '/ng';
      window.location.assign(target);
    }
  };

  const navItems = [
    { label: 'Overview', href: '/vendor?section=overview', icon: LayoutDashboard, active: false },
    { label: 'Orders', href: '/vendor?section=orders', icon: Package, active: true },
    { label: 'Payment links', href: '/vendor?section=links', icon: Link2, active: false },
    { label: 'Settlements', href: '/vendor?section=settlements', icon: Landmark, active: false },
    { label: 'Disputes', href: '/vendor?section=disputes', icon: Scale, active: false },
  ];

  const accountItems = [
    { label: 'Settings', href: '/vendor?section=settings', icon: Settings },
    { label: 'Help', href: '/vendor?section=help', icon: HelpCircle },
  ];

  return (
    <div
      data-testid="seller-order-workspace-shell"
      className={`${shellHeightClass} w-full bg-site flex flex-col lg:flex-row lg:overflow-hidden`}
    >
      {/* Persistent Collapsible Desktop Sidebar */}
      <aside
        data-testid="desktop-sidebar"
        className={`hidden lg:flex flex-col shrink-0 bg-surface border-r border-border transition-all duration-200 ${
          sidebarCollapsed ? 'w-[74px]' : 'w-[252px]'
        }`}
      >
        <div
          className={`h-16 border-b border-border flex items-center ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          } gap-2 shrink-0`}
        >
          {!sidebarCollapsed && (
            <Link href="/vendor" className="inline-flex items-center gap-2 min-w-0">
              <Logo variant="full" height={22} withLink={false} />
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-accent/10 text-accent border border-accent/20">
                NG
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site transition-colors cursor-pointer"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5" aria-label="Seller workspace navigation">
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                Workspace
              </p>
            )}
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                  } py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    item.active
                      ? 'bg-accent/10 text-accent font-semibold'
                      : 'text-muted hover:text-main hover:bg-site'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </div>

          <div className="space-y-1 pt-2 border-t border-border/70">
            {!sidebarCollapsed && (
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                Account
              </p>
            )}
            {accountItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                  } py-2.5 rounded-xl text-sm font-medium text-muted hover:text-main hover:bg-site transition-colors`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </div>
        </nav>

        <div className="p-3 border-t border-border shrink-0 space-y-2">
          {!sidebarCollapsed && storeName && (
            <div className="px-3 py-2 rounded-xl bg-site border border-border">
              <p className="text-[10px] text-muted uppercase font-semibold">Seller Store</p>
              <p className="text-xs font-semibold text-main truncate">{storeName}</p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            title={sidebarCollapsed ? 'Sign out' : undefined}
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
            } py-2 rounded-xl text-xs font-semibold text-muted hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer`}
          >
            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Region */}
      <div className="flex-1 flex flex-col min-w-0 lg:overflow-hidden">
        {/* Compact Top Workspace Toolbar */}
        <header
          data-testid="workspace-toolbar"
          className="h-14 sm:h-16 bg-surface border-b border-border px-4 sm:px-6 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/vendor"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-main transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Orders</span>
            </Link>
            <span className="text-border hidden sm:inline">/</span>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-heading font-semibold text-main truncate">
                {pageTitle}
              </h1>
              {pageSubtitle && (
                <p className="text-[11px] text-muted truncate hidden sm:block">{pageSubtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="lg:hidden inline-flex items-center gap-1.5">
              <Logo variant="full" height={20} withLink={false} />
            </span>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <div
          data-testid="workspace-scroll-region"
          className="flex-1 lg:overflow-y-auto pb-20 lg:pb-8"
        >
          {children}
        </div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile seller navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-border px-2 py-1.5 grid grid-cols-5 gap-1"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-semibold ${
                item.active ? 'text-accent bg-accent/10' : 'text-muted hover:text-main'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
