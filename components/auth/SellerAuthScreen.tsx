'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Logo } from '@/components/brand/Logo';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';

export interface SellerAuthScreenProps {
  /**
   * Optional callback invoked after OTP sign-in completes (used when embedded
   * inside /vendor to hydrate the dashboard in place without a redirect loop).
   * When omitted (at /ng root), routes authoritatively via /api/vendor/status.
   */
  onAuthenticated?: () => Promise<void> | void;
  /**
   * Whether to check for an active client session on mount and auto-route.
   * Enabled at /ng root as a client safeguard; disabled when embedded inside /vendor.
   */
  autoRouteActiveSession?: boolean;
}

function resolveClientPostAuthPath(statusJson: any): string {
  const kycStatus = String(statusJson?.vendor?.kycStatus || '').trim().toLowerCase();
  if (kycStatus === 'verified') {
    return '/vendor';
  }
  const storeName = String(
    statusJson?.vendor?.storeName || statusJson?.user?.storeName || ''
  ).trim();
  const phoneNumber = String(
    statusJson?.vendor?.phoneNumber || statusJson?.user?.phoneNumber || ''
  ).trim();
  const step1Complete = Boolean(storeName && phoneNumber);
  if (!step1Complete) {
    return '/vendor/onboarding?step=1';
  }
  return statusJson?.gates?.kycEnabled ? '/vendor/onboarding?step=2' : '/vendor';
}

export function SellerAuthScreen({
  onAuthenticated,
  autoRouteActiveSession = false,
}: SellerAuthScreenProps) {
  const router = useRouter();

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPhase, setLoginPhase] = useState<'email' | 'otp'>('email');
  const [loginOtpCode, setLoginOtpCode] = useState('');
  const [loginCaptchaToken, setLoginCaptchaToken] = useState('');
  const [loginCaptchaResetKey, setLoginCaptchaResetKey] = useState(0);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [loginNeedsSignup, setLoginNeedsSignup] = useState(false);
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isCheckingClientSession, setIsCheckingClientSession] = useState(false);

  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  // Client safeguard for edge cases where browser holds a valid session not yet reflected in SSR
  useEffect(() => {
    if (!autoRouteActiveSession) return;
    let active = true;

    async function checkExistingSession() {
      try {
        const { data } = await supabase.auth.getSession();
        const session = data?.session;
        if (!active || !session?.user || !session.access_token) return;

        setIsCheckingClientSession(true);
        const res = await fetch('/api/vendor/status', {
          cache: 'no-store',
          credentials: 'include',
          headers: { Authorization: `Bearer ${session.access_token}` },
        }).catch(() => null);

        const json = res ? await res.json().catch(() => null) : null;
        if (!active) return;

        if (json?.authenticated) {
          router.replace(resolveClientPostAuthPath(json));
          return;
        }
        setIsCheckingClientSession(false);
      } catch {
        if (active) setIsCheckingClientSession(false);
      }
    }

    checkExistingSession();
    return () => {
      active = false;
    };
  }, [autoRouteActiveSession, router]);

  const handleSendOtpCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLoginError(null);
    setLoginNotice(null);
    setLoginNeedsSignup(false);

    const targetEmail = loginEmail.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setLoginError('Enter a valid email address.');
      return;
    }

    if (turnstileSiteKey && !loginCaptchaToken.trim()) {
      setLoginError('Security check is still finishing. Please try again in a moment.');
      return;
    }

    setIsSendingCode(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: targetEmail,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          ...(loginCaptchaToken.trim() ? { captchaToken: loginCaptchaToken.trim() } : {}),
        },
      });

      setLoginCaptchaToken('');
      setLoginCaptchaResetKey((k) => k + 1);

      if (error) {
        if (/signups not allowed|user not found/i.test(error.message || '')) {
          setLoginNeedsSignup(true);
          setLoginError('No seller account found for that email. Create an account to get started.');
        } else {
          setLoginError(error.message || 'Could not send sign-in code. Please try again.');
        }
        return;
      }

      setLoginEmail(targetEmail);
      setLoginOtpCode('');
      setLoginPhase('otp');
      setLoginNotice(`We sent a six-digit sign-in code to ${targetEmail}.`);
    } catch {
      setLoginError('Network error while sending code. Please try again.');
      setLoginCaptchaToken('');
      setLoginCaptchaResetKey((k) => k + 1);
    } finally {
      setIsSendingCode(false);
    }
  };

  const handleVerifyOtpCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginNotice(null);

    const cleanCode = loginOtpCode.replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      setLoginError('Enter the six-digit code sent to your email.');
      return;
    }

    setIsVerifyingCode(true);
    try {
      const targetEmail = loginEmail.trim().toLowerCase();
      let res = await supabase.auth.verifyOtp({
        email: targetEmail,
        token: cleanCode,
        type: 'email',
      });

      if (res.error) {
        const signupFallback = await supabase.auth.verifyOtp({
          email: targetEmail,
          token: cleanCode,
          type: 'signup',
        });
        if (!signupFallback.error && signupFallback.data?.session) {
          res = signupFallback;
        }
      }

      if (res.error || !res.data?.session) {
        setLoginError('That six-digit code is invalid or expired. Tap "Send a new code" to try again.');
        return;
      }

      setLoginOtpCode('');
      setLoginPhase('email');

      if (onAuthenticated) {
        await onAuthenticated();
        return;
      }

      // Resolve authoritative destination server-side via /api/vendor/status
      const statusRes = await fetch('/api/vendor/status', {
        cache: 'no-store',
        credentials: 'include',
        headers: { Authorization: `Bearer ${res.data.session.access_token}` },
      }).catch(() => null);
      const statusJson = statusRes ? await statusRes.json().catch(() => null) : null;
      const target = statusJson?.authenticated ? resolveClientPostAuthPath(statusJson) : '/vendor';
      router.replace(target);
    } catch {
      setLoginError('Unable to verify that code. Send a new code and try again.');
    } finally {
      setIsVerifyingCode(false);
    }
  };

  if (isCheckingClientSession) {
    return (
      <div className="min-h-[65vh] flex flex-col items-center justify-center px-4 text-center space-y-3">
        <Loader2 className="w-7 h-7 animate-spin text-accent" aria-hidden="true" />
        <p className="text-sm text-muted">Opening your seller workspace...</p>
      </div>
    );
  }

  return (
    <div className="w-full flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12 lg:py-16">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-0 bg-surface border border-border rounded-3xl shadow-card overflow-hidden">
        {/* Desktop Restrained Brand Panel (hidden on mobile to keep sign-in immediately above the fold) */}
        <div className="hidden lg:flex lg:col-span-6 relative bg-[#0A1B3D] text-white flex-col justify-between p-10 overflow-hidden min-h-[560px]">
          <img
            src="/media/images/merchant-desk.webp"
            alt="Nigerian online seller managing orders on Relyvora"
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A1B3D] via-[#0A1B3D]/80 to-[#0A1B3D]/55" />

          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-white/10 text-[#5BE3AB] border border-white/15 backdrop-blur-xs">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Relyvora Nigeria</span>
            </div>
          </div>

          <div className="relative z-10 space-y-4 max-w-sm">
            <h2 className="!text-2xl font-heading font-semibold text-white leading-snug tracking-tight">
              Protected orders and confirmed settlements in one place.
            </h2>
            <p className="text-sm text-white/80 leading-relaxed">
              Create payment links, confirm buyer bank transfers before dispatch, and verify delivery with a six-digit release code.
            </p>
            <div className="pt-2">
              <Link
                href="/about"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5BE3AB] hover:text-white transition-colors"
              >
                <span>About Relyvora</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>

        {/* Focused Sign-In Column */}
        <div className="lg:col-span-6 p-6 sm:p-10 lg:p-12 flex flex-col justify-between bg-surface">
          <div className="w-full max-w-sm mx-auto space-y-6">
            <div className="space-y-2 text-left">
              <div className="lg:hidden flex items-center gap-2 pb-2">
                <Logo variant="full" height={24} withLink={false} />
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
                  Nigeria
                </span>
              </div>
              <h1 className="!text-2xl sm:!text-3xl font-heading font-semibold text-main tracking-tight">
                Welcome back.
              </h1>
              <p className="text-sm text-muted leading-relaxed">
                Sign in to your seller account.
              </p>
            </div>

            {loginError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{loginError}</span>
                </div>
                {loginNeedsSignup && (
                  <div>
                    <Link
                      href="/vendor/onboarding"
                      className="font-semibold text-accent hover:underline"
                    >
                      Create an account
                    </Link>
                  </div>
                )}
              </div>
            )}

            {loginNotice && (
              <div
                role="status"
                className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-xs text-main"
              >
                {loginNotice}
              </div>
            )}

            {loginPhase === 'email' ? (
              <form onSubmit={(e) => handleSendOtpCode(e)} noValidate className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="seller-signin-email" className="block text-xs font-semibold text-main">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail
                      className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      id="seller-signin-email"
                      type="email"
                      required
                      autoComplete="email"
                      aria-describedby="seller-signin-email-hint"
                      placeholder="you@yourstore.com"
                      value={loginEmail}
                      onChange={(e) => {
                        setLoginEmail(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>
                  <p id="seller-signin-email-hint" className="text-xs text-muted leading-relaxed">
                    We&apos;ll send a six-digit sign-in code to your email.
                  </p>
                </div>

                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  resetKey={loginCaptchaResetKey}
                  theme="light"
                  appearance="interaction-only"
                  onVerify={(token) => {
                    setLoginCaptchaToken(token);
                    setLoginError(null);
                  }}
                  onExpire={() => setLoginCaptchaToken('')}
                />

                <button
                  type="submit"
                  disabled={isSendingCode}
                  className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
                >
                  {isSendingCode ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Sending code...</span>
                    </>
                  ) : (
                    <span>Continue</span>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtpCode} noValidate className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="seller-signin-otp" className="block text-xs font-semibold text-main">
                    Six-digit sign-in code
                  </label>
                  <p id="seller-signin-otp-hint" className="text-xs text-muted">
                    Enter the six-digit code sent to <strong className="text-main">{loginEmail}</strong>.
                  </p>
                  <div className="relative">
                    <KeyRound
                      className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      id="seller-signin-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      aria-describedby="seller-signin-otp-hint"
                      maxLength={6}
                      placeholder="000000"
                      value={loginOtpCode}
                      onChange={(e) => {
                        setLoginOtpCode(e.target.value.replace(/\D/g, ''));
                        setLoginError(null);
                      }}
                      className="w-full min-h-[48px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-center text-lg font-heading tabular-nums font-bold tracking-[0.25em] text-main placeholder:text-sm placeholder:font-sans placeholder:tracking-normal placeholder:font-normal placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isVerifyingCode || loginOtpCode.trim().length !== 6}
                  className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
                >
                  {isVerifyingCode ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <span>Verify and sign in</span>
                  )}
                </button>

                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  resetKey={loginCaptchaResetKey}
                  theme="light"
                  appearance="interaction-only"
                  onVerify={(token) => setLoginCaptchaToken(token)}
                  onExpire={() => setLoginCaptchaToken('')}
                />

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border text-xs">
                  <button
                    type="button"
                    disabled={isSendingCode}
                    onClick={() => handleSendOtpCode(undefined)}
                    className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50 py-1"
                  >
                    {isSendingCode ? 'Sending...' : 'Send a new code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginPhase('email');
                      setLoginOtpCode('');
                      setLoginError(null);
                      setLoginNotice(null);
                    }}
                    className="text-muted hover:text-main cursor-pointer py-1"
                  >
                    Use a different email
                  </button>
                </div>
              </form>
            )}

            <div className="pt-4 border-t border-border space-y-3">
              <p className="text-xs text-muted text-center">New to Relyvora?</p>
              <Link
                href="/vendor/onboarding"
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-sm flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>Create an account</span>
              </Link>
            </div>
          </div>

          <div className="w-full max-w-sm mx-auto pt-8 mt-6 border-t border-border/70 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] text-muted">
            <Link href="/about" className="hover:text-main transition-colors">
              About Relyvora
            </Link>
            <Link href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Terms
            </Link>
            <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">
              Privacy
            </Link>
            <a href="mailto:support@relyvora.com" className="hover:text-main transition-colors">
              Help
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
