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
import { isExplicitSandboxUiMode } from '@/lib/appUrls';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  extractCooldownSecondsFromError,
  formatOtpSendError,
  formatOtpVerifyError,
  getNeutralSignInOtpNotice,
  isNonExistentAccountOtpError,
  sanitizeOtpDigits,
} from '@/lib/emailOtpAuth';
import { Logo } from '@/components/brand/Logo';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';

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
  const isSandboxRibbon = isExplicitSandboxUiMode();

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPhase, setLoginPhase] = useState<'email' | 'otp'>('email');
  const [loginOtpCode, setLoginOtpCode] = useState('');
  const [loginCaptchaToken, setLoginCaptchaToken] = useState('');
  const [loginCaptchaResetKey, setLoginCaptchaResetKey] = useState(0);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [resendCooldownSeconds, setResendCooldownSeconds] = useState(0);
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isCheckingClientSession, setIsCheckingClientSession] = useState(false);

  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  // Resend cooldown countdown aligned with Supabase 60-second email OTP interval
  useEffect(() => {
    if (resendCooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSeconds]);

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
    if (resendCooldownSeconds > 0) return;
    setLoginError(null);
    setLoginNotice(null);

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
          ...(loginCaptchaToken.trim() ? { captchaToken: loginCaptchaToken.trim() } : {}),
        },
      });

      setLoginCaptchaToken('');
      setLoginCaptchaResetKey((k) => k + 1);

      if (error) {
        if (isNonExistentAccountOtpError(error.message)) {
          // Anti-enumeration: never reveal whether an email is registered and never auto-create accounts
          setLoginEmail(targetEmail);
          setLoginOtpCode('');
          setLoginPhase('otp');
          setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
          setLoginNotice(getNeutralSignInOtpNotice(targetEmail));
          return;
        }
        const serverWait = extractCooldownSecondsFromError(error.message);
        if (serverWait) {
          setResendCooldownSeconds(serverWait);
        }
        setLoginError(formatOtpSendError(error.message));
        return;
      }

      setLoginEmail(targetEmail);
      setLoginOtpCode('');
      setLoginPhase('otp');
      setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      setLoginNotice(getNeutralSignInOtpNotice(targetEmail));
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

    const cleanCode = sanitizeOtpDigits(loginOtpCode);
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
        setLoginError(formatOtpVerifyError());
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

  const viewportHeightClass = isSandboxRibbon
    ? 'min-h-[calc(100dvh-1.75rem)]'
    : 'min-h-dvh';

  if (isCheckingClientSession) {
    return (
      <div className={`${viewportHeightClass} w-full bg-surface flex flex-col items-center justify-center px-4 text-center space-y-3`}>
        <Loader2 className="w-7 h-7 animate-spin text-accent" aria-hidden="true" />
        <p className="text-sm text-muted">Opening your seller workspace...</p>
      </div>
    );
  }

  return (
    <div
      data-testid="fullscreen-auth-shell"
      className={`${viewportHeightClass} w-full grid grid-cols-1 lg:grid-cols-12 bg-surface`}
    >
      {/* Left Desktop Editorial Brand Panel — lighter, intentional merchant photography treatment */}
      <div className="hidden lg:flex lg:col-span-6 relative bg-[#0A1B3D] text-white flex-col justify-between p-10 xl:p-14 overflow-hidden">
        <img
          src="/media/images/merchant-desk.webp"
          alt="Nigerian online seller managing orders on Relyvora"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A1B3D] via-[#0A1B3D]/50 to-[#0A1B3D]/35" />

        {/* Top-left Brand Identity */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-xl shadow-xs">
            <Logo variant="full" height={22} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </div>
        </div>

        {/* Bottom-left Restrained Operational Statement */}
        <div className="relative z-10 space-y-4 max-w-md">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/15 text-[#7AF0BE] border border-white/20 backdrop-blur-xs">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Seller Workspace</span>
          </div>
          <h2 className="!text-3xl font-heading font-semibold text-white leading-tight tracking-tight">
            Protected orders and confirmed settlements in one workspace.
          </h2>
          <p className="text-sm text-white/85 leading-relaxed">
            Generate bank-transfer payment links, verify buyer funding before dispatch, and confirm delivery with a six-digit release code.
          </p>
          <div className="pt-1 flex items-center gap-4 text-xs">
            <Link
              href="/about"
              className="inline-flex items-center gap-1.5 font-semibold text-[#7AF0BE] hover:text-white transition-colors"
            >
              <span>About Relyvora</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>

      {/* Right Desktop / Full-Screen Mobile Authentication Column */}
      <div className="lg:col-span-6 flex flex-col justify-between bg-surface px-6 py-7 sm:px-10 sm:py-10 lg:px-14 lg:py-10">
        {/* Top bar: Mobile brand header + subtle desktop corporate link */}
        <div className="w-full max-w-[400px] mx-auto flex items-center justify-between gap-3">
          <div className="flex lg:hidden items-center gap-2">
            <Logo variant="full" height={24} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </div>
          <div className="hidden lg:block" />
          <Link
            href="/about"
            className="text-xs font-medium text-muted hover:text-main transition-colors"
          >
            About Relyvora
          </Link>
        </div>

        {/* Centered Focused Authentication Form */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-8 lg:py-4 space-y-6">
          <div className="space-y-1.5 text-left">
            <h1 className="!text-2xl sm:!text-[30px] font-heading font-semibold text-main tracking-tight">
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
                    className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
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
                  disabled={isSendingCode || resendCooldownSeconds > 0}
                  onClick={() => handleSendOtpCode(undefined)}
                  className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed py-1"
                >
                  {isSendingCode
                    ? 'Sending...'
                    : resendCooldownSeconds > 0
                      ? `Send a new code in ${resendCooldownSeconds}s`
                      : 'Send a new code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginPhase('email');
                    setLoginOtpCode('');
                    setLoginError(null);
                    setLoginNotice(null);
                    setResendCooldownSeconds(0);
                  }}
                  className="text-muted hover:text-main cursor-pointer py-1"
                >
                  Use a different email
                </button>
              </div>
            </form>
          )}

          <div className="pt-4 border-t border-border space-y-2.5">
            <p className="text-xs text-muted text-center">New to Relyvora?</p>
            <Link
              href="/vendor/onboarding"
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-sm flex items-center justify-center transition-colors"
            >
              Create an account
            </Link>
          </div>
        </div>

        {/* Compact Legal & Support Footer inside Auth Column */}
        <div className="w-full max-w-[400px] mx-auto pt-4 border-t border-border/70 space-y-2 text-center text-[11px] text-muted">
          <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 font-medium">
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
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-2 text-[10px] text-muted/80">
            <span>Relyvora Technologies Limited (RC 9982218)</span>
            <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
          </div>
        </div>
      </div>
    </div>
  );
}
