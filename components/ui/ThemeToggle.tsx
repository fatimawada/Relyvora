'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Sun, Moon } from 'lucide-react';

type Theme = 'light' | 'dark';

const STORAGE_KEY = 'relyvora-theme';

function isLightOnlySurface(pathname: string, hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h.startsWith('ng.') || h.startsWith('staging.')) {
    return true;
  }
  return (
    pathname === '/ng' ||
    pathname.startsWith('/ng/') ||
    pathname === '/vendor' ||
    pathname.startsWith('/vendor/') ||
    pathname.startsWith('/pay/') ||
    pathname.startsWith('/order/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}

/**
 * Corporate Footer Theme Switch (relyvora.com only).
 * Remembers light/dark preference in localStorage ('relyvora-theme') across visits.
 * Always hidden on Nigeria product hosts (ng.relyvora.com / staging.relyvora.com) and app routes,
 * which remain strictly light-only.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const pathname = usePathname() || '';
  const [theme, setTheme] = useState<Theme | null>(null);
  const [hidden, setHidden] = useState<boolean>(() => isLightOnlySurface(pathname, ''));

  useEffect(() => {
    const host = typeof window !== 'undefined' ? window.location.hostname || '' : '';
    if (isLightOnlySurface(pathname, host)) {
      setHidden(true);
      applyTheme('light');
      return;
    }
    setHidden(false);
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Theme | null;
      if (stored === 'dark' || stored === 'light') {
        applyTheme(stored);
      }
    } catch {
      /* storage unavailable */
    }
    setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = (e: MediaQueryListEvent) => {
      if (localStorage.getItem(STORAGE_KEY)) return;
      const next: Theme = e.matches ? 'dark' : 'light';
      applyTheme(next);
      setTheme(next);
    };
    media.addEventListener('change', onSystemChange);

    const onSync = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener('relyvora-theme-change', onSync);

    return () => {
      media.removeEventListener('change', onSystemChange);
      window.removeEventListener('relyvora-theme-change', onSync);
    };
  }, [pathname]);

  if (hidden || isLightOnlySurface(pathname, '')) {
    return null;
  }

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable */
    }
    setTheme(next);
    window.dispatchEvent(new CustomEvent<Theme>('relyvora-theme-change', { detail: next }));
  };

  const isDark = theme === 'dark';

  return (
    <button
      onClick={toggleTheme}
      type="button"
      data-testid="footer-theme-toggle"
      className={`h-9 px-3.5 shrink-0 rounded-full border border-border bg-site text-main hover:border-accent hover:text-accent focus:outline-none focus:ring-0 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 transition-colors duration-200 inline-flex items-center gap-2 text-xs font-semibold ${className}`}
      aria-label="Toggle theme"
      aria-pressed={theme ? isDark : undefined}
      title={theme ? `Toggle theme (currently ${theme})` : 'Toggle theme'}
    >
      <span className="inline-flex items-center gap-1.5" aria-hidden="true">
        {isDark ? (
          <>
            <Moon className="w-3.5 h-3.5 text-accent" />
            <span>Dark theme</span>
          </>
        ) : (
          <>
            <Sun className="w-3.5 h-3.5 text-accent" />
            <span>Light theme</span>
          </>
        )}
      </span>
    </button>
  );
}
