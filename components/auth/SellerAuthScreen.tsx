'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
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
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { Logo } from '@/components/brand/Logo';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';

export interface SellerAuthScreenProps {
  onAuthenticated?: () => Promise<void> | void;
  autoRouteActiveSession?: boolean;
}

type AuthScreenMode = 'password' | 'mfa_challenge' | 'forgot_password' | 'migrate_otp';
type SubPhase = 'email' | 'otp' | 'set_password';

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
  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  const [mode, setMode] = useState<AuthScreenMode>('password');
  const [subPhase, setSubPhase] = useState<SubPhase>('email');

  // Credentials
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // New password (for recovery reset or OTP-only account migration)
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  // 6-digit email OTP (for recovery or migration) & 6-digit authenticator TOTP (for MFA challenge)
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [pendingPostMfaAction, setPendingPostMfaAction] = useState<'enter_app' | 'set_recovery_password' | 'set_migration_password'>('enter_app');

  // Turnstile & cooldowns
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [resendCooldownSeconds, setResendCooldownSeconds] = useState(0);

  // Feedback & busy states
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isCheckingClientSession, setIsCheckingClientSession] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('migrate') === '1') {
      setMode('migrate_otp');
      setSubPhase('email');
    }
  }, []);

  useEffect(() => {
    if (resendCooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSeconds]);

  const switchMode = (nextMode: AuthScreenMode) => {
    setMode(nextMode);
    setSubPhase('email');
    setErrorMsg(null);
    setNoticeMsg(null);
    setPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setEmailOtpCode('');
    setTotpCode('');
    setResendCooldownSeconds(0);
    setCaptchaToken('');
    setCaptchaResetKey((k) => k + 1);
  };

  const completeSignInRouting = async (accessToken: string) => {
    if (onAuthenticated) {
      await onAuthenticated();
      return;
    }
    const statusRes = await fetch('/api/vendor/status', {
      cache: 'no-store',
      credentials: 'include',
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => null);
    const statusJson = statusRes ? await statusRes.json().catch(() => null) : null;
    const target = statusJson?.authenticated ? resolveClientPostAuthPath(statusJson) : '/vendor';
    router.replace(target);
  };

  const checkMfaRequirementOrProceed = async (
    accessToken: string,
    afterMfa: 'enter_app' | 'set_recovery_password' | 'set_migration_password'
  ) => {
    const [aalRes, factorsRes] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel().catch(() => ({ data: null })),
      supabase.auth.mfa.listFactors().catch(() => ({ data: null })),
    ]);

    const currentLevel = aalRes.data?.currentLevel || 'aal1';
    const nextLevel = aalRes.data?.nextLevel || 'aal1';
    const verifiedTotp = (factorsRes.data?.totp || []).filter((f: any) => f.status === 'verified');

    if ((nextLevel === 'aal2' || verifiedTotp.length > 0) && currentLevel !== 'aal2') {
      setMfaFactorId(verifiedTotp[0]?.id || null);
      setPendingPostMfaAction(afterMfa);
      setTotpCode('');
      setMode('mfa_challenge');
      setNoticeMsg('Enter the 6-digit code from your authenticator app to finish signing in.');
      return;
    }

    if (afterMfa === 'set_recovery_password') {
      setMode('forgot_password');
      setSubPhase('set_password');
      setNoticeMsg('Recovery code verified. Create a new password for your account.');
      return;
    }

    if (afterMfa === 'set_migration_password') {
      setMode('migrate_otp');
      setSubPhase('set_password');
      setNoticeMsg('Email verified. Set up a password for faster everyday sign-in.');
      return;
    }

    await completeSignInRouting(accessToken);
  };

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
          if (json?.security?.mfaChallengeRequired) {
            const factorsRes = await supabase.auth.mfa.listFactors().catch(() => ({ data: null }));
            const verifiedTotp = (factorsRes.data?.totp || []).filter((f: any) => f.status === 'verified');
            setMfaFactorId(verifiedTotp[0]?.id || null);
            setPendingPostMfaAction('enter_app');
            setMode('mfa_challenge');
            setIsCheckingClientSession(false);
            return;
          }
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

  // 1. Primary Email + Password Sign-In
  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    const targetEmail = email.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setErrorMsg('Enter a valid email address.');
      return;
    }
    if (!password) {
      setErrorMsg('Enter your password.');
      return;
    }
    if (turnstileSiteKey && !captchaToken.trim()) {
      setErrorMsg('Security check is still finishing. Please try again in a moment.');
      return;
    }

    setIsBusy(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: targetEmail,
        password,
        options: captchaToken.trim() ? { captchaToken: captchaToken.trim() } : undefined,
      });

      setCaptchaToken('');
      setCaptchaResetKey((k) => k + 1);

      if (error || !data?.session?.access_token) {
        const rawErr = String(error?.message || '');
        if (/captcha/i.test(rawErr)) {
          setErrorMsg('Security check expired. Please try again.');
        } else if (/rate limit|too many requests/i.test(rawErr)) {
          setErrorMsg('Too many sign-in attempts. Please wait a few minutes and try again.');
        } else {
          // Neutral anti-enumeration message for wrong password or unknown email
          setErrorMsg('Invalid email address or password. Check your details or reset your password.');
        }
        return;
      }

      setPassword('');
      await checkMfaRequirementOrProceed(data.session.access_token, 'enter_app');
    } catch {
      setErrorMsg('Network error while signing in. Please try again.');
      setCaptchaToken('');
      setCaptchaResetKey((k) => k + 1);
    } finally {
      setIsBusy(false);
    }
  };

  // 2. Authenticator App MFA Challenge Verification
  const handleVerifyMfaChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanCode = sanitizeOtpDigits(totpCode);
    if (cleanCode.length !== 6) {
      setErrorMsg('Enter the 6-digit code from your authenticator app.');
      return;
    }

    setIsBusy(true);
    try {
      const { data: currentSess } = await supabase.auth.getSession();
      const currentAccessToken = currentSess?.session?.access_token;
      if (!currentAccessToken) {
        setErrorMsg('Your session expired. Sign in again.');
        return;
      }

      const verifyRes = await fetch('/api/vendor/security/mfa-verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentAccessToken}`,
        },
        body: JSON.stringify({
          totpCode: cleanCode,
          factorId: mfaFactorId || undefined,
          context:
            pendingPostMfaAction === 'set_recovery_password'
              ? 'recovery_mfa_challenge'
              : pendingPostMfaAction === 'set_migration_password'
                ? 'migration_mfa_challenge'
                : 'sign_in_mfa',
        }),
      });
      const verifyJson = await verifyRes.json().catch(() => ({}));

      if (!verifyRes.ok || !verifyJson.success) {
        setErrorMsg(
          verifyJson.error ||
            'That authenticator code is invalid or expired. Enter the current 6-digit code.'
        );
        return;
      }

      let accessToken = currentAccessToken;
      if (verifyJson.session?.access_token && verifyJson.session?.refresh_token) {
        await supabase.auth.setSession({
          access_token: verifyJson.session.access_token,
          refresh_token: verifyJson.session.refresh_token,
        });
        accessToken = verifyJson.session.access_token;
      } else {
        const { data: refreshed } = await supabase.auth.getSession();
        accessToken = refreshed?.session?.access_token || currentAccessToken;
      }

      setTotpCode('');

      if (pendingPostMfaAction === 'set_recovery_password') {
        setMode('forgot_password');
        setSubPhase('set_password');
        setNoticeMsg('Authenticator verified. Create your new password below.');
        return;
      }
      if (pendingPostMfaAction === 'set_migration_password') {
        setMode('migrate_otp');
        setSubPhase('set_password');
        setNoticeMsg('Authenticator verified. Set up your new password below.');
        return;
      }
      if (accessToken) {
        await completeSignInRouting(accessToken);
      }
    } catch {
      setErrorMsg('Unable to verify authenticator code right now. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  // 3. Forgot Password — Step 1: Send 6-Digit Recovery Code (Neutral anti-enumeration)
  const handleSendRecoveryCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (resendCooldownSeconds > 0) return;
    setErrorMsg(null);
    setNoticeMsg(null);

    const targetEmail = email.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setErrorMsg('Enter a valid email address.');
      return;
    }
    if (turnstileSiteKey && !captchaToken.trim()) {
      setErrorMsg('Security check is still finishing. Please try again in a moment.');
      return;
    }

    setIsBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        ...(captchaToken.trim() ? { captchaToken: captchaToken.trim() } : {}),
      });

      setCaptchaToken('');
      setCaptchaResetKey((k) => k + 1);

      if (error && !isNonExistentAccountOtpError(error.message)) {
        const waitSec = extractCooldownSecondsFromError(error.message);
        if (waitSec) setResendCooldownSeconds(waitSec);
        if (/rate limit|only request this after|captcha/i.test(error.message || '')) {
          setErrorMsg(formatOtpSendError(error.message));
          return;
        }
      }

      setEmail(targetEmail);
      setEmailOtpCode('');
      setSubPhase('otp');
      setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      setNoticeMsg(
        `If an account exists for ${targetEmail}, we sent a six-digit recovery code. Check your inbox and spam folder.`
      );
    } catch {
      setErrorMsg('Unable to send recovery code right now. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  // 4. Forgot Password — Step 2: Verify 6-Digit Recovery Code (type: 'recovery')
  const handleVerifyRecoveryCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    const cleanCode = sanitizeOtpDigits(emailOtpCode);
    if (cleanCode.length !== 6) {
      setErrorMsg('Enter the six-digit recovery code sent to your email.');
      return;
    }

    setIsBusy(true);
    try {
      const targetEmail = email.trim().toLowerCase();
      const res = await fetch('/api/vendor/auth/verify-recovery-otp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: targetEmail,
          token: cleanCode,
        }),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success || !json.session?.access_token || !json.session?.refresh_token) {
        setErrorMsg(json.error || formatOtpVerifyError());
        return;
      }

      await supabase.auth.setSession({
        access_token: json.session.access_token,
        refresh_token: json.session.refresh_token,
      });

      setEmailOtpCode('');
      await checkMfaRequirementOrProceed(json.session.access_token, 'set_recovery_password');
    } catch {
      setErrorMsg(formatOtpVerifyError());
    } finally {
      setIsBusy(false);
    }
  };

  // 5. Existing OTP-Only Seller Migration — Step 1: Send 6-Digit Email Code (Neutral anti-enumeration)
  const handleSendMigrationOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (resendCooldownSeconds > 0) return;
    setErrorMsg(null);
    setNoticeMsg(null);

    const targetEmail = email.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setErrorMsg('Enter a valid email address.');
      return;
    }
    if (turnstileSiteKey && !captchaToken.trim()) {
      setErrorMsg('Security check is still finishing. Please try again in a moment.');
      return;
    }

    setIsBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: targetEmail,
        options: {
          shouldCreateUser: false,
          ...(captchaToken.trim() ? { captchaToken: captchaToken.trim() } : {}),
        },
      });

      setCaptchaToken('');
      setCaptchaResetKey((k) => k + 1);

      if (error) {
        if (isNonExistentAccountOtpError(error.message)) {
          setEmail(targetEmail);
          setEmailOtpCode('');
          setSubPhase('otp');
          setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
          setNoticeMsg(getNeutralSignInOtpNotice(targetEmail));
          return;
        }
        const waitSec = extractCooldownSecondsFromError(error.message);
        if (waitSec) setResendCooldownSeconds(waitSec);
        setErrorMsg(formatOtpSendError(error.message));
        return;
      }

      setEmail(targetEmail);
      setEmailOtpCode('');
      setSubPhase('otp');
      setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      setNoticeMsg(getNeutralSignInOtpNotice(targetEmail));
    } catch {
      setErrorMsg('Network error while sending code. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  // 6. Existing OTP-Only Seller Migration — Step 2: Verify 6-Digit Email Code
  const handleVerifyMigrationOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    const cleanCode = sanitizeOtpDigits(emailOtpCode);
    if (cleanCode.length !== 6) {
      setErrorMsg('Enter the six-digit code sent to your email.');
      return;
    }

    setIsBusy(true);
    try {
      const targetEmail = email.trim().toLowerCase();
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

      if (res.error || !res.data?.session?.access_token) {
        setErrorMsg(formatOtpVerifyError());
        return;
      }

      setEmailOtpCode('');
      await checkMfaRequirementOrProceed(res.data.session.access_token, 'set_migration_password');
    } catch {
      setErrorMsg(formatOtpVerifyError());
    } finally {
      setIsBusy(false);
    }
  };

  // 7. Complete Password Setup (Recovery Reset OR Existing Account Migration)
  const handleCompletePasswordSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);

    const policy = evaluatePasswordPolicy(newPassword, { email });
    if (!policy.valid) {
      setErrorMsg(policy.errors[0]);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg('Password confirmation does not match.');
      return;
    }

    setIsBusy(true);
    try {
      const { data: sessData } = await supabase.auth.getSession();
      const accessToken = sessData?.session?.access_token;
      if (!accessToken) {
        setErrorMsg('Your verification session expired. Please start again.');
        return;
      }

      const apiMode = mode === 'forgot_password' ? 'recovery_reset' : 'migration_setup';
      const res = await fetch('/api/vendor/security/password', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          mode: apiMode,
          newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success) {
        if (json.code === 'ALREADY_MIGRATED') {
          await completeSignInRouting(accessToken);
          return;
        }
        setErrorMsg(json.error || 'Could not save your new password. Please try again.');
        return;
      }

      setNewPassword('');
      setConfirmNewPassword('');
      if (json.requireFreshSignIn) {
        await supabase.auth.signOut().catch(() => {});
        setMode('password');
        setSubPhase('email');
        setPassword('');
        setNoticeMsg('Your password has been updated and previous sessions were signed out. Sign in with your new password.');
        return;
      }
      await completeSignInRouting(accessToken);
    } catch {
      setErrorMsg('Network error while saving your password. Please try again.');
    } finally {
      setIsBusy(false);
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

  const headingText =
    mode === 'mfa_challenge'
      ? 'Verify your authenticator.'
      : mode === 'forgot_password'
        ? subPhase === 'set_password'
          ? 'Create a new password.'
          : 'Reset your password.'
        : mode === 'migrate_otp'
          ? subPhase === 'set_password'
            ? 'Set up your password.'
            : 'Verify your existing account.'
          : 'Welcome back.';

  const subtitleText =
    mode === 'mfa_challenge'
      ? 'Enter the 6-digit code from your authenticator app to finish signing in.'
      : mode === 'forgot_password'
        ? subPhase === 'set_password'
          ? 'Choose a strong passphrase of at least 15 characters. Other sessions will be signed out.'
          : subPhase === 'otp'
            ? 'Enter the six-digit recovery code sent to your registered email.'
            : 'Enter your email address and we will send a six-digit recovery code.'
        : mode === 'migrate_otp'
          ? subPhase === 'set_password'
            ? 'Set a password on your existing Relyvora account. Your store profile, verification status, and orders stay intact.'
            : subPhase === 'otp'
              ? 'Enter the six-digit verification code sent to your email.'
              : 'Registered earlier with email codes? Verify your email to set up a password on your existing account.'
          : 'Sign in to your seller account.';

  return (
    <div
      data-testid="fullscreen-auth-shell"
      className={`${viewportHeightClass} w-full grid grid-cols-1 lg:grid-cols-12 bg-surface`}
    >
      {/* Left Desktop Editorial Brand Panel */}
      <div className="hidden lg:flex lg:col-span-6 relative bg-[#0A1B3D] text-white flex-col justify-between p-9 xl:p-12 overflow-hidden">
        <img
          src="/media/images/merchant-desk.webp"
          alt="Nigerian online seller managing orders on Relyvora"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A1B3D] via-[#0A1B3D]/50 to-[#0A1B3D]/35" />

        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-xl shadow-xs">
            <Logo variant="full" height={22} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </div>
        </div>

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
      <div className="lg:col-span-6 flex flex-col justify-between bg-surface px-6 py-5 sm:px-10 sm:py-6 lg:px-12 lg:py-6">
        {/* Mobile-only top bar (desktop shows single Relyvora Nigeria logo & About link on the photographic panel) */}
        <div className="w-full max-w-[400px] mx-auto flex lg:hidden items-center justify-between gap-3 pb-2">
          <div className="flex items-center gap-2">
            <Logo variant="full" height={24} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </div>
          <Link
            href="/about"
            className="text-xs font-medium text-muted hover:text-main transition-colors"
          >
            About Relyvora
          </Link>
        </div>

        {/* Centered Focused Authentication Form */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-4 lg:py-2 space-y-4">
          {mode !== 'password' && (
            <button
              type="button"
              onClick={() => switchMode('password')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-main cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to sign in</span>
            </button>
          )}

          <div className="space-y-1.5 text-left">
            <h1 className="!text-2xl sm:!text-[30px] font-heading font-semibold text-main tracking-tight">
              {headingText}
            </h1>
            <p className="text-sm text-muted leading-relaxed">{subtitleText}</p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {noticeMsg && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-xs text-main"
            >
              {noticeMsg}
            </div>
          )}

          {/* MODE 1: ORDINARY EMAIL + PASSWORD SIGN-IN */}
          {mode === 'password' && (
            <form onSubmit={handlePasswordSignIn} noValidate className="space-y-4">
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
                    name="email"
                    type="email"
                    required
                    autoComplete="username"
                    placeholder="you@yourstore.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="seller-signin-password" className="block text-xs font-semibold text-main">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot_password')}
                    className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="seller-signin-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-11 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-main cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action="seller_signin"
                resetKey={captchaResetKey}
                theme="light"
                appearance="interaction-only"
                onVerify={(token) => {
                  setCaptchaToken(token);
                  setErrorMsg(null);
                }}
                onExpire={() => setCaptchaToken('')}
              />

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <span>Sign in</span>
                )}
              </button>
            </form>
          )}

          {/* MODE 2: AUTHENTICATOR APP MFA CHALLENGE */}
          {mode === 'mfa_challenge' && (
            <form onSubmit={handleVerifyMfaChallenge} noValidate className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="seller-mfa-code" className="block text-xs font-semibold text-main">
                  6-digit authenticator code
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="seller-mfa-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => {
                      setTotpCode(sanitizeOtpDigits(e.target.value));
                      setErrorMsg(null);
                    }}
                    className="w-full min-h-[48px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-center text-lg font-heading tabular-nums font-bold tracking-[0.25em] text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isBusy || totpCode.length !== 6}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Verify authenticator code</span>
                )}
              </button>

              <p className="text-[11px] text-muted leading-relaxed bg-site border border-border rounded-xl p-3">
                Lost access to your authenticator device? Email{' '}
                <a href="mailto:support@relyvora.com" className="text-accent font-semibold underline">
                  support@relyvora.com
                </a>{' '}
                for identity-verified recovery. Relyvora never disables two-factor authentication by email alone.
              </p>
            </form>
          )}

          {/* MODE 3 & 4: FORGOT PASSWORD OR EXISTING ACCOUNT MIGRATION */}
          {(mode === 'forgot_password' || mode === 'migrate_otp') && subPhase === 'email' && (
            <form
              onSubmit={mode === 'forgot_password' ? handleSendRecoveryCode : handleSendMigrationOtp}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label htmlFor="seller-recovery-email" className="block text-xs font-semibold text-main">
                  Email address
                </label>
                <div className="relative">
                  <Mail
                    className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="seller-recovery-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@yourstore.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              </div>

              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action={mode === 'forgot_password' ? 'seller_recovery' : 'seller_migration'}
                resetKey={captchaResetKey}
                theme="light"
                appearance="interaction-only"
                onVerify={(token) => {
                  setCaptchaToken(token);
                  setErrorMsg(null);
                }}
                onExpire={() => setCaptchaToken('')}
              />

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Sending code...</span>
                  </>
                ) : (
                  <span>
                    {mode === 'forgot_password' ? 'Send recovery code' : 'Send verification code'}
                  </span>
                )}
              </button>
            </form>
          )}

          {(mode === 'forgot_password' || mode === 'migrate_otp') && subPhase === 'otp' && (
            <form
              onSubmit={mode === 'forgot_password' ? handleVerifyRecoveryCode : handleVerifyMigrationOtp}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label htmlFor="seller-otp-code" className="block text-xs font-semibold text-main">
                  {mode === 'forgot_password' ? 'Six-digit recovery code' : 'Six-digit verification code'}
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="seller-otp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={emailOtpCode}
                    onChange={(e) => {
                      setEmailOtpCode(sanitizeOtpDigits(e.target.value));
                      setErrorMsg(null);
                    }}
                    className="w-full min-h-[48px] bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-center text-lg font-heading tabular-nums font-bold tracking-[0.25em] text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isBusy || emailOtpCode.length !== 6}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Verify code</span>
                )}
              </button>

              {resendCooldownSeconds === 0 && (
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  action={mode === 'forgot_password' ? 'seller_recovery_resend' : 'seller_migration_resend'}
                  resetKey={captchaResetKey}
                  theme="light"
                  appearance="interaction-only"
                  onVerify={(token) => setCaptchaToken(token)}
                  onExpire={() => setCaptchaToken('')}
                />
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border text-xs">
                <button
                  type="button"
                  disabled={isBusy || resendCooldownSeconds > 0}
                  onClick={() =>
                    mode === 'forgot_password'
                      ? handleSendRecoveryCode(undefined)
                      : handleSendMigrationOtp(undefined)
                  }
                  className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed py-1"
                >
                  {isBusy
                    ? 'Sending...'
                    : resendCooldownSeconds > 0
                      ? `Send a new code in ${resendCooldownSeconds}s`
                      : 'Send a new code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubPhase('email');
                    setEmailOtpCode('');
                    setErrorMsg(null);
                    setNoticeMsg(null);
                    setResendCooldownSeconds(0);
                  }}
                  className="text-muted hover:text-main cursor-pointer py-1"
                >
                  Use a different email
                </button>
              </div>
            </form>
          )}

          {(mode === 'forgot_password' || mode === 'migrate_otp') && subPhase === 'set_password' && (
            <form onSubmit={handleCompletePasswordSave} noValidate className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="seller-new-password" className="block text-xs font-semibold text-main">
                  New password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="seller-new-password"
                    name="new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="At least 15 characters"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="w-full min-h-[46px] bg-site border border-border rounded-xl pl-10 pr-11 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-main cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <PasswordStrengthMeter password={newPassword} email={email} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seller-confirm-password" className="block text-xs font-semibold text-main">
                  Confirm new password
                </label>
                <input
                  id="seller-confirm-password"
                  name="confirm-password"
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  value={confirmNewPassword}
                  onChange={(e) => {
                    setConfirmNewPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="w-full min-h-[46px] bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                />
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Saving password...</span>
                  </>
                ) : (
                  <span>Save password and continue</span>
                )}
              </button>
            </form>
          )}

          {mode === 'password' && (
            <div className="pt-4 border-t border-border space-y-2.5">
              <p className="text-xs text-muted text-center">New to Relyvora?</p>
              <Link
                href="/vendor/onboarding"
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-sm flex items-center justify-center transition-colors"
              >
                Create an account
              </Link>
            </div>
          )}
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
