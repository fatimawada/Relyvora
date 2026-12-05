'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ShieldCheck,
  Lock,
  Mail,
  Phone,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Store,
  CreditCard,
  Calendar,
  KeyRound,
  Loader2,
  Clock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { Logo } from '@/components/brand/Logo';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { isExplicitSandboxUiMode } from '@/lib/appUrls';
import { supabase } from '@/lib/supabase';
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  extractCooldownSecondsFromError,
  formatOtpSendError,
  formatOtpVerifyError,
  sanitizeOtpDigits,
} from '@/lib/emailOtpAuth';
import { NIGERIAN_BANKS } from '@/lib/nigerianBanks';
import { NIGERIAN_STATE_LABELS } from '@/lib/nigerianStates';
import type { PaymentsMode } from '@/lib/paymentsMode';

export { NIGERIAN_BANKS };

const nigerianPhoneRegex = /^(?:\+234|0)[789][01]\d{8}$/;

export const NIGERIAN_STATES = NIGERIAN_STATE_LABELS;

// STEP 1 SCHEMA: Open Sign-Up (Store name, Email, WhatsApp number ONLY)
export const step1Schema = z.object({
  storeName: z
    .string()
    .trim()
    .min(2, { message: 'Store name must be at least 2 characters.' })
    .max(60, { message: 'Store name cannot exceed 60 characters.' }),
  email: z
    .string()
    .trim()
    .min(1, { message: 'Email address is required.' })
    .email({ message: 'Please enter a valid email address.' }),
  phoneNumber: z
    .string()
    .trim()
    .min(1, { message: 'WhatsApp number is required.' })
    .refine(
      (val) => nigerianPhoneRegex.test(val.replace(/\s+/g, '')),
      { message: 'Enter a valid Nigerian WhatsApp number (e.g. 0801 000 0000 or +2348010000000).' }
    ),
});

export type Step1FormData = z.infer<typeof step1Schema>;

// STEP 2 SCHEMA: Individual Sellers Only (Anchor BVN-based individual verification)
export const step2Schema = z.object({
  legalFirstName: z
    .string()
    .trim()
    .min(2, { message: 'Legal first name must be at least 2 characters.' }),
  legalLastName: z
    .string()
    .trim()
    .min(2, { message: 'Legal last name must be at least 2 characters.' }),
  dateOfBirth: z
    .string()
    .min(1, { message: 'Date of birth is required for verification.' })
    .refine((val) => {
      const birthDate = new Date(val);
      if (Number.isNaN(birthDate.getTime())) return false;
      const today = new Date();
      let age = today.getFullYear() - birthDate.getFullYear();
      const m = today.getMonth() - birthDate.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      return age >= 18;
    }, { message: 'You must be at least 18 years old.' }),
  gender: z.enum(['FEMALE', 'MALE', 'OTHER'], {
    message: 'Please select a gender.',
  }),
  address: z
    .string()
    .trim()
    .min(5, { message: 'Residential address must be at least 5 characters.' }),
  city: z
    .string()
    .trim()
    .min(2, { message: 'City is required.' }),
  state: z
    .string()
    .trim()
    .min(2, { message: 'State is required.' }),
  idNumber: z
    .string()
    .trim()
    .min(1, { message: 'BVN is required.' })
    .regex(/^\d{11}$/, { message: 'BVN must be exactly 11 digits.' }),
  bankCode: z
    .string()
    .min(1, { message: 'Please select your commercial bank.' }),
  accountNumber: z
    .string()
    .trim()
    .min(1, { message: 'Account number is required.' })
    .regex(/^\d{10}$/, { message: 'Account number must be exactly 10 digits.' }),
});

export type Step2FormData = z.infer<typeof step2Schema>;

export interface VendorOnboardingFlowProps {
  initialKycEnabled?: boolean;
  initialLaunchStatus?: 'launching' | 'live';
  initialPaymentsMode?: PaymentsMode;
  initialReleaseTemplateApproved?: boolean;
}

export function VendorOnboardingFlow({
  initialKycEnabled = false,
  initialPaymentsMode = 'sandbox',
}: VendorOnboardingFlowProps) {
  const isLivePaymentsMode = initialPaymentsMode === 'live';
  const isSandboxRibbon = isExplicitSandboxUiMode();
  const viewportHeightClass = isSandboxRibbon
    ? 'min-h-[calc(100dvh-1.75rem)]'
    : 'min-h-dvh';
  const [isHydrating, setIsHydrating] = useState(true);
  const [kycEnabled, setKycEnabled] = useState<boolean>(initialKycEnabled);
  const [currentStep, setCurrentStep] = useState<1 | 2>(1);
  const [step1Phase, setStep1Phase] = useState<'form' | 'otp'>('form');
  const [step1Data, setStep1Data] = useState<Step1FormData | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string>('');
  const [otpCode, setOtpCode] = useState<string>('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [resendCooldownSeconds, setResendCooldownSeconds] = useState<number>(0);
  const [signupPassword, setSignupPassword] = useState<string>('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState<string>('');
  const [showSignupPassword, setShowSignupPassword] = useState<boolean>(false);
  const [magicLinkSentNotice, setMagicLinkSentNotice] = useState<string | null>(null);
  const [waitlistRecorded, setWaitlistRecorded] = useState<boolean>(false);

  useEffect(() => {
    if (resendCooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSeconds]);

  const [captchaToken, setCaptchaToken] = useState<string>('');
  const [captchaResetKey, setCaptchaResetKey] = useState<number>(0);
  const [step1AcceptedTerms, setStep1AcceptedTerms] = useState(false);
  const [acceptedTermsAndProhibitedItems, setAcceptedTermsAndProhibitedItems] = useState(false);
  const [emailConfirmationNotice, setEmailConfirmationNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isAlreadyVerified, setIsAlreadyVerified] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [sandboxKycResponse, setSandboxKycResponse] = useState<Record<string, unknown> | null>(null);

  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  const {
    register: registerStep1,
    handleSubmit: handleSubmitStep1,
    setValue: setValueStep1,
    formState: {
      errors: errorsStep1,
      touchedFields: touchedStep1,
      isSubmitted: isSubmittedStep1,
    },
  } = useForm<Step1FormData>({
    resolver: zodResolver(step1Schema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      storeName: '',
      email: '',
      phoneNumber: '',
    },
  });

  const {
    register: registerStep2,
    handleSubmit: handleSubmitStep2,
    formState: {
      errors: errorsStep2,
      touchedFields: touchedStep2,
      isSubmitted: isSubmittedStep2,
    },
  } = useForm<Step2FormData>({
    resolver: zodResolver(step2Schema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      gender: '' as unknown as Step2FormData['gender'],
      city: '',
      state: '',
    },
  });

  const syncWaitlistProfile = useCallback(
    async (profile: { storeName: string; phoneNumber: string }, accessToken?: string | null) => {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }
        const res = await fetch('/api/vendor/waitlist', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            storeName: profile.storeName.trim(),
            phoneNumber: profile.phoneNumber.trim(),
            acceptedTerms: true,
            privacyAcknowledged: true,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok && json.success) {
          setWaitlistRecorded(true);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;

    async function hydrateSessionAndGates() {
      try {
        const searchParams =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const confirmedParam = searchParams?.get('confirmed') === '1';

        const { data: sessionData } = await supabase.auth.getSession();
        if (cancelled) return;

        const accessToken = sessionData?.session?.access_token || null;
        const statusRes = await fetch('/api/vendor/status', {
          cache: 'no-store',
          credentials: 'include',
          headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        }).catch(() => null);

        const statusJson = statusRes ? await statusRes.json().catch(() => null) : null;
        if (cancelled) return;

        if (statusJson?.gates && typeof statusJson.gates.kycEnabled === 'boolean') {
          setKycEnabled(statusJson.gates.kycEnabled);
        }

        const user = sessionData?.session?.user;
        const confirmedEmail =
          (statusJson?.user?.email || user?.email || '').trim().toLowerCase();

        let savedProfile: { storeName?: string; email?: string; phoneNumber?: string } | null = null;
        if (typeof window !== 'undefined') {
          try {
            const raw = window.localStorage.getItem('relyvora_pending_onboarding_profile');
            if (raw) {
              const parsed = JSON.parse(raw);
              // Only reuse local draft if it strictly belongs to the currently authenticated email
              if (
                confirmedEmail &&
                typeof parsed?.email === 'string' &&
                parsed.email.trim().toLowerCase() === confirmedEmail
              ) {
                savedProfile = parsed;
              }
            }
          } catch {
            savedProfile = null;
          }
        }

        const syncStepUrl = (resolvedStep: 1 | 2) => {
          if (typeof window === 'undefined') return;
          const url = new URL(window.location.href);
          if (resolvedStep === 1) {
            url.searchParams.delete('step');
          } else {
            url.searchParams.set('step', '2');
          }
          window.history.replaceState({}, '', url.toString());
        };

        const accountStoreName =
          String(
            statusJson?.vendor?.storeName ||
              statusJson?.user?.storeName ||
              user?.user_metadata?.store_name ||
              savedProfile?.storeName ||
              ''
          ).trim();
        const accountPhone =
          String(
            statusJson?.vendor?.phoneNumber ||
              statusJson?.user?.phoneNumber ||
              user?.user_metadata?.phone_number ||
              savedProfile?.phoneNumber ||
              ''
          ).trim();

        if (statusJson?.waitlistRecorded) {
          setWaitlistRecorded(true);
        }

        if (confirmedEmail) {
          setValueStep1('email', confirmedEmail, { shouldValidate: false, shouldTouch: false });
          if (accountStoreName) {
            setValueStep1('storeName', accountStoreName, { shouldValidate: false, shouldTouch: false });
          }
          if (accountPhone) {
            setValueStep1('phoneNumber', accountPhone, { shouldValidate: false, shouldTouch: false });
          }

          if (statusJson?.vendor?.kycStatus === 'verified') {
            setStep1Data({
              storeName: accountStoreName || 'Your store',
              email: confirmedEmail,
              phoneNumber: accountPhone || '',
            });
            setIsAlreadyVerified(true);
            setIsSuccess(true);
            setCurrentStep(2);
            syncStepUrl(2);
            return;
          }

          if (accountStoreName && accountPhone) {
            setStep1Data({
              storeName: accountStoreName,
              email: confirmedEmail,
              phoneNumber: accountPhone,
            });
            if (!statusJson?.waitlistRecorded) {
              await syncWaitlistProfile(
                { storeName: accountStoreName, phoneNumber: accountPhone },
                accessToken
              );
            }
            if (cancelled) return;
            setCurrentStep(2);
            syncStepUrl(2);
            if (confirmedParam) {
              setEmailConfirmationNotice(`Email confirmed (${confirmedEmail}).`);
            }
            return;
          }

          setCurrentStep(1);
          syncStepUrl(1);
          if (confirmedParam) {
            setEmailConfirmationNotice(
              `Email confirmed (${confirmedEmail}). Enter your store name and WhatsApp number below to continue.`
            );
          }
        } else {
          setCurrentStep(1);
          syncStepUrl(1);
          if (confirmedParam) {
            setEmailConfirmationNotice(
              'Your email address has been confirmed. Enter your email to receive a 6-digit sign-in code or continue.'
            );
          }
        }
      } catch {
        // Ignore mount hydration failures cleanly
      } finally {
        if (!cancelled) {
          setIsHydrating(false);
        }
      }
    }

    hydrateSessionAndGates();
    return () => {
      cancelled = true;
    };
  }, [setValueStep1, syncWaitlistProfile]);

  const sendOtpForStep1 = async (data: Step1FormData, isResend = false) => {
    const targetEmail = data.email.trim().toLowerCase();
    const cleanStore = data.storeName.trim();
    const cleanPhone = data.phoneNumber.trim();
    const currentCaptchaToken = captchaToken.trim();

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          'relyvora_pending_onboarding_profile',
          JSON.stringify({
            storeName: cleanStore,
            email: targetEmail,
            phoneNumber: cleanPhone,
          })
        );
      } catch {
        // ignore storage quota errors
      }
    }

    if (isResend) {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: targetEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          ...(currentCaptchaToken ? { captchaToken: currentCaptchaToken } : {}),
        },
      });
      setCaptchaToken('');
      setCaptchaResetKey((k) => k + 1);
      if (error) {
        const serverWait = extractCooldownSecondsFromError(error.message);
        if (serverWait) setResendCooldownSeconds(serverWait);
        throw new Error(formatOtpSendError(error.message));
      }
      setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
      return;
    }

    const pwPolicy = evaluatePasswordPolicy(signupPassword, {
      email: targetEmail,
      storeName: cleanStore,
    });
    if (!pwPolicy.valid) {
      throw new Error(pwPolicy.errors[0]);
    }
    if (signupPassword !== signupConfirmPassword) {
      throw new Error('Password confirmation does not match.');
    }

    const res = await fetch('/api/vendor/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: cleanStore,
        email: targetEmail,
        phoneNumber: cleanPhone,
        password: signupPassword,
        confirmPassword: signupConfirmPassword,
        acceptedTerms: step1AcceptedTerms,
        captchaToken: currentCaptchaToken,
      }),
    });
    const json = await res.json().catch(() => ({}));

    setCaptchaToken('');
    setCaptchaResetKey((k) => k + 1);

    if (!res.ok || !json.success) {
      const serverWait = extractCooldownSecondsFromError(json.error);
      if (serverWait) {
        setResendCooldownSeconds(serverWait);
      }
      throw new Error(json.error || 'Could not start account registration. Please try again.');
    }

    setStep1Data({ storeName: cleanStore, email: targetEmail, phoneNumber: cleanPhone });
    setPendingEmail(targetEmail);
    setSignupPassword('');
    setSignupConfirmPassword('');
    setOtpCode('');
    setOtpError(null);
    setMagicLinkSentNotice(
      typeof json.message === 'string' && json.message.trim()
        ? json.message.trim()
        : `If ${targetEmail} is eligible for a new Relyvora account, a six-digit verification code has been sent. Check your inbox and spam folder. If you already have an account, sign in or reset your password.`
    );
    setResendCooldownSeconds(OTP_RESEND_COOLDOWN_SECONDS);
    setStep1Phase('otp');
  };

  const onStep1Submit = async (data: Step1FormData) => {
    setIsSubmitting(true);
    setServerError(null);
    setEmailConfirmationNotice(null);

    try {
      if (!step1AcceptedTerms) {
        setServerError('Please accept the Terms of Service, Privacy Policy, and Prohibited Items Policy and confirm you are 18+.');
        return;
      }
      const targetEmail = data.email.trim().toLowerCase();
      const { data: sessionData } = await supabase.auth.getSession();
      const activeEmail = sessionData?.session?.user?.email?.trim().toLowerCase();

      // Already signed in with matching confirmed email -> record waitlist and advance with no extra code needed
      if (sessionData?.session?.access_token && activeEmail === targetEmail) {
        const cleanProfile = {
          storeName: data.storeName.trim(),
          email: targetEmail,
          phoneNumber: data.phoneNumber.trim(),
        };
        setStep1Data(cleanProfile);
        await syncWaitlistProfile(cleanProfile, sessionData.session.access_token);
        setCurrentStep(2);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (turnstileSiteKey && !captchaToken.trim()) {
        setServerError('Security check is still loading. Please try again in a moment.');
        return;
      }

      await sendOtpForStep1(data);
    } catch (err: any) {
      setServerError(err?.message || 'Unable to start verification. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyStep1Otp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOtp = sanitizeOtpDigits(otpCode);
    if (cleanOtp.length !== 6) {
      setOtpError('Enter the 6-digit code sent to your email.');
      return;
    }

    setIsSubmitting(true);
    setOtpError(null);
    setServerError(null);

    try {
      let verifyResult = await supabase.auth.verifyOtp({
        email: pendingEmail,
        token: cleanOtp,
        type: 'email',
      });

      if (verifyResult.error) {
        // Fallback check if Supabase issued a signup confirmation OTP
        const signupVerify = await supabase.auth.verifyOtp({
          email: pendingEmail,
          token: cleanOtp,
          type: 'signup',
        });
        if (!signupVerify.error && signupVerify.data?.session) {
          verifyResult = signupVerify;
        }
      }

      if (verifyResult.error || !verifyResult.data?.session) {
        setOtpError(formatOtpVerifyError());
        return;
      }

      const token = verifyResult.data.session.access_token;
      if (step1Data) {
        const savedOk = await syncWaitlistProfile(step1Data, token);
        if (!savedOk) {
          setServerError('Your email is confirmed, and your account will finish syncing on the next step.');
        }
      }

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem('relyvora_pending_onboarding_profile');
        } catch {
          // ignore
        }
      }

      setCurrentStep(2);
      setStep1Phase('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setOtpError('Could not verify that code. Request a new code and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendStep1Otp = async (_asFallbackLink = false) => {
    if (!step1Data || resendCooldownSeconds > 0) return;
    if (turnstileSiteKey && !captchaToken.trim()) {
      setOtpError('Please wait for the security check to complete before requesting a new code.');
      return;
    }

    setIsSubmitting(true);
    setOtpError(null);
    setMagicLinkSentNotice(null);

    try {
      await sendOtpForStep1(step1Data, true);
      setMagicLinkSentNotice(
        `If ${step1Data.email} is awaiting verification, a new six-digit code has been sent. Check your inbox and spam folder, or sign in if you already have an account.`
      );
    } catch (err: any) {
      setOtpError(err?.message || 'Unable to send a new code right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const onStep2Submit = async (data: Step2FormData) => {
    if (!kycEnabled) {
      setServerError('Live identity verification is paused until live launch.');
      return;
    }

    setIsSubmitting(true);
    setServerError(null);

    try {
      if (!acceptedTermsAndProhibitedItems) {
        throw new Error(
          'Please accept the Relyvora Terms of Service, Privacy Policy, and Prohibited Items Policy to continue.'
        );
      }
      if (turnstileSiteKey && !captchaToken.trim()) {
        throw new Error('Security check incomplete. Please try submitting again.');
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const fullPayload = {
        profile: step1Data,
        regulatoryKyc: {
          ...data,
          idType: 'BVN',
        },
        captchaToken: captchaToken.trim(),
        acceptedTermsAndProhibitedItems,
      };

      const response = await fetch('/api/vendor/onboarding', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(fullPayload),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        setCaptchaToken('');
        setCaptchaResetKey((k) => k + 1);
        throw new Error(
          result.error || 'We could not complete your verification right now. Please review your details and try again.'
        );
      }

      if (result.data?.anchorSandboxResponse) {
        setSandboxKycResponse(result.data.anchorSandboxResponse as Record<string, unknown>);
      }
      setIsSuccess(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setServerError(err.message || 'Verification could not be completed. Please check your details and try again.');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOutOnboarding = async () => {
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore storage errors
    }
    await supabase.auth.signOut();
    setStep1Data(null);
    setCurrentStep(1);
    setStep1Phase('form');
    setWaitlistRecorded(false);
    setEmailConfirmationNotice(null);
    setServerError(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('step');
      url.searchParams.delete('confirmed');
      window.history.replaceState({}, '', url.toString());
    }
  };

  if (isHydrating) {
    return (
      <div className={`${viewportHeightClass} w-full bg-surface flex flex-col items-center justify-center px-4 text-center space-y-3`}>
        <Loader2 className="w-7 h-7 animate-spin text-accent mx-auto" />
        <p className="text-xs sm:text-sm text-muted">Checking your seller account...</p>
      </div>
    );
  }

  return (
    <div
      data-testid="dedicated-onboarding-auth-shell"
      className={`${viewportHeightClass} w-full grid grid-cols-1 lg:grid-cols-12 bg-surface`}
    >
      {/* Left Desktop Photographic Split-Screen Brand Panel */}
      <aside className="hidden lg:flex lg:col-span-5 xl:col-span-5 relative bg-[#0A1B3D] text-white flex-col justify-between p-9 xl:p-12 overflow-hidden">
        <Image
          src="/media/images/merchant-desk.webp"
          alt="Nigerian online seller setting up a protected Relyvora account"
          fill
          sizes="(min-width: 1024px) 42vw, 100vw"
          className="object-cover object-center opacity-50"
          priority
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A1B3D] via-[#0A1B3D]/65 to-[#0A1B3D]/45" />

        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-xl shadow-xs">
            <Logo variant="full" height={22} withLink={false} />
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              Nigeria
            </span>
          </div>
        </div>

        <div className="relative z-10 space-y-6 my-auto py-6 max-w-md">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/15 text-[#7AF0BE] border border-white/20 backdrop-blur-xs">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{kycEnabled ? 'Seller Registration & Verification' : 'Seller Registration'}</span>
          </div>

          <div className="space-y-2">
            <h1 className="!text-2xl xl:!text-3xl font-heading font-semibold tracking-tight leading-tight text-white">
              Create your Relyvora seller account
            </h1>
            <p className="text-sm text-white/80 leading-relaxed">
              {kycEnabled
                ? 'Set up your store details and verify your payout account so buyers can pay with confidence before you dispatch.'
                : 'Register your store with your email and WhatsApp number so you are ready as seller verification opens.'}
            </p>
          </div>

          {/* Vertical Step Progress */}
          <ol className="space-y-4 pt-1">
            <li className="flex items-start gap-3.5">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${
                  currentStep > 1 || isSuccess
                    ? 'bg-emerald-500 text-white'
                    : 'bg-white text-[#0A1B3D]'
                }`}
              >
                {currentStep > 1 || isSuccess ? <CheckCircle2 className="w-4 h-4" /> : '1'}
              </div>
              <div>
                <p className="text-sm font-semibold text-white">Store details &amp; email verification</p>
                <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                  Create your password and verify your email with a six-digit code.
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3.5">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${
                  isSuccess
                    ? 'bg-emerald-500 text-white'
                    : currentStep === 2
                      ? kycEnabled
                        ? 'bg-white text-[#0A1B3D]'
                        : 'bg-amber-400 text-[#0A1B3D]'
                      : 'bg-white/15 text-white/80 border border-white/25'
                }`}
              >
                {isSuccess ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : currentStep === 2 && !kycEnabled ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  '2'
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-white">Identity &amp; payout account</p>
                <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                  Verify your identity using your BVN and link the bank account where you will receive your payments.
                </p>
              </div>
            </li>
          </ol>
        </div>

        <div className="relative z-10 flex items-center justify-between gap-4 text-xs">
          <Link
            href="/about"
            className="inline-flex items-center gap-1.5 font-semibold text-[#7AF0BE] hover:text-white transition-colors"
          >
            <span>About Relyvora</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </aside>

      {/* Right Desktop / Full-Screen Mobile Form Column */}
      <div className="lg:col-span-7 xl:col-span-7 flex flex-col justify-between bg-surface px-5 py-4 sm:px-10 sm:py-5 lg:px-12 lg:py-6">
        {/* Mobile-only top bar (single Relyvora Nigeria logo & About link) */}
        <div className="w-full max-w-[540px] mx-auto flex lg:hidden items-center justify-between gap-3 pb-3">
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

        <div className="w-full max-w-[540px] mx-auto py-1 lg:pt-2 space-y-5">
          {/* Mobile-only Compact Header & Stepper */}
          <div className="lg:hidden space-y-3">
            <div className="space-y-1 text-left">
              <h1 className="text-xl font-heading font-bold text-main tracking-tight">
                Create your Relyvora seller account
              </h1>
              <p className="text-xs text-muted leading-relaxed">
                {currentStep === 2
                  ? 'Verify your identity using your BVN and link the bank account where you will receive your payments.'
                  : 'Create your password and verify your email with a six-digit code.'}
              </p>
            </div>

            {!isSuccess && (
              <div className="grid grid-cols-2 gap-2.5">
                <div
                  className={`p-3 rounded-2xl border text-left transition-colors ${
                    currentStep === 1
                      ? 'bg-surface border-accent shadow-xs'
                      : 'bg-accent/5 border-accent/25'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-accent text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                      {currentStep > 1 ? <CheckCircle2 className="w-3.5 h-3.5" /> : '1'}
                    </span>
                    <span className="text-xs font-semibold text-main">Store Sign-Up</span>
                  </div>
                </div>
                <div
                  className={`p-3 rounded-2xl border text-left transition-colors ${
                    currentStep === 2
                      ? kycEnabled
                        ? 'bg-surface border-accent shadow-xs'
                        : 'bg-amber-50 border-amber-200'
                      : 'bg-surface border-border opacity-75'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                        currentStep === 2
                          ? kycEnabled
                            ? 'bg-accent text-white'
                            : 'bg-amber-600 text-white'
                          : 'bg-site text-muted border border-border'
                      }`}
                    >
                      {currentStep === 2 && !kycEnabled ? <Lock className="w-3 h-3" /> : '2'}
                    </span>
                    <span className="text-xs font-semibold text-main">Identity &amp; Payout</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* SUCCESS STATE (KYC VERIFIED) */}
          {isSuccess ? (
            <div className="p-6 sm:p-9 rounded-3xl bg-surface border border-border shadow-card space-y-6 text-center">
              <div className="w-16 h-16 rounded-2xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <h2 className="text-2xl font-heading font-bold text-main tracking-tight">
                  {isAlreadyVerified ? 'Seller Account Verified' : 'Verification Complete'}
                </h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-md mx-auto">
                  {isLivePaymentsMode ? (
                    <>
                      Your store <strong className="text-main">{step1Data?.storeName}</strong> is verified and ready to receive protected settlements.
                    </>
                  ) : (
                    <>
                      Your store <strong className="text-main">{step1Data?.storeName}</strong> is verified in test mode. Create a payment link next to walk through the protected order flow.
                    </>
                  )}
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-site border border-border text-left space-y-2.5 text-xs font-sans">
                <div className="flex items-center justify-between gap-4 text-main">
                  <span className="text-muted">Settlement partner</span>
                  <span className="font-semibold text-accent text-right">
                    <AnchorBrandText>Anchor Technologies</AnchorBrandText>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 text-main">
                  <span className="text-muted">Payout account</span>
                  <span className="font-semibold text-main text-right">
                    Verified with our banking partner
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 text-main">
                  <span className="text-muted">Delivery authorisation</span>
                  <span className="font-semibold text-accent text-right">Six-digit buyer release code</span>
                </div>
                {!isLivePaymentsMode && sandboxKycResponse && (
                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-border text-main">
                    <span className="text-muted">Environment</span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      Test mode — no real money moves
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2">
                <Link
                  href="/vendor"
                  className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all"
                >
                  <span>Go to Seller Dashboard</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="p-6 sm:p-8 rounded-3xl bg-surface border border-border shadow-card space-y-6">
              {serverError && (
                <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              {emailConfirmationNotice && (
                <div role="status" className="p-4 rounded-xl bg-accent/10 border border-accent/25 text-main text-xs flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                  <span>{emailConfirmationNotice}</span>
                </div>
              )}

              {/* STEP 1A: BASIC STORE SIGN-UP (3 FIELDS ONLY: STORE NAME, EMAIL, WHATSAPP) */}
              {currentStep === 1 && step1Phase === 'form' && (
                <form onSubmit={handleSubmitStep1(onStep1Submit)} noValidate className="space-y-5">
                  <div className="border-b border-border pb-4">
                    <h2 className="text-lg font-heading font-bold text-main flex items-center gap-2">
                      <Store className="w-4 h-4 text-accent" />
                      <span>Step 1: Store Details</span>
                    </h2>
                    <p className="text-xs text-muted mt-1 leading-relaxed">
                      Enter your store details and create a password. We will email you a six-digit code to verify your email address.
                    </p>
                  </div>

                  {/* Store Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-store-name" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Store name</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <p id="onboard-store-name-hint" className="text-[11px] text-muted">
                      Shown to buyers on payment links and order receipts (2–60 characters).
                    </p>
                    <div className="relative">
                      <Store className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="onboard-store-name"
                        type="text"
                        autoComplete="organization"
                        aria-invalid={Boolean(errorsStep1.storeName && (touchedStep1.storeName || isSubmittedStep1))}
                        aria-describedby={
                          errorsStep1.storeName && (touchedStep1.storeName || isSubmittedStep1)
                            ? 'onboard-store-name-error onboard-store-name-hint'
                            : 'onboard-store-name-hint'
                        }
                        {...registerStep1('storeName')}
                        placeholder="Your store or trading name"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep1.storeName && (touchedStep1.storeName || isSubmittedStep1)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                    </div>
                    {errorsStep1.storeName && (touchedStep1.storeName || isSubmittedStep1) && (
                      <p id="onboard-store-name-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errorsStep1.storeName.message}</span>
                      </p>
                    )}
                  </div>

                  {/* Email Address */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-email" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Email address</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <p id="onboard-email-hint" className="text-[11px] text-muted">
                      Used for signing in, email verification, and security notifications.
                    </p>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="onboard-email"
                        type="email"
                        autoComplete="email"
                        aria-invalid={Boolean(errorsStep1.email && (touchedStep1.email || isSubmittedStep1))}
                        aria-describedby={
                          errorsStep1.email && (touchedStep1.email || isSubmittedStep1)
                            ? 'onboard-email-error onboard-email-hint'
                            : 'onboard-email-hint'
                        }
                        {...registerStep1('email')}
                        placeholder="you@yourstore.com"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep1.email && (touchedStep1.email || isSubmittedStep1)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                    </div>
                    {errorsStep1.email && (touchedStep1.email || isSubmittedStep1) && (
                      <p id="onboard-email-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errorsStep1.email.message}</span>
                      </p>
                    )}
                  </div>

                  {/* WhatsApp Number */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-whatsapp" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>WhatsApp number</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <p id="onboard-whatsapp-hint" className="text-[11px] text-muted">
                      Nigerian mobile number (0800 000 0000 or +2348000000000) for seller and order notifications.
                    </p>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="onboard-whatsapp"
                        type="tel"
                        autoComplete="tel"
                        aria-invalid={Boolean(errorsStep1.phoneNumber && (touchedStep1.phoneNumber || isSubmittedStep1))}
                        aria-describedby={
                          errorsStep1.phoneNumber && (touchedStep1.phoneNumber || isSubmittedStep1)
                            ? 'onboard-whatsapp-error onboard-whatsapp-hint'
                            : 'onboard-whatsapp-hint'
                        }
                        {...registerStep1('phoneNumber')}
                        placeholder="0800 000 0000 or +2348000000000"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep1.phoneNumber && (touchedStep1.phoneNumber || isSubmittedStep1)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                    </div>
                    {errorsStep1.phoneNumber && (touchedStep1.phoneNumber || isSubmittedStep1) && (
                      <p id="onboard-whatsapp-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errorsStep1.phoneNumber.message}</span>
                      </p>
                    )}
                  </div>

                  {/* Password */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-password" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Password</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="onboard-password"
                        name="new-password"
                        type={showSignupPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={signupPassword}
                        onChange={(e) => {
                          setSignupPassword(e.target.value);
                          if (serverError) setServerError(null);
                        }}
                        placeholder="At least 15 characters"
                        className="w-full pl-10 pr-11 py-3 rounded-xl border border-border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignupPassword((prev) => !prev)}
                        aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-main cursor-pointer"
                      >
                        {showSignupPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <PasswordStrengthMeter password={signupPassword} />
                  </div>

                  {/* Confirm Password */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-confirm-password" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Confirm password</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="onboard-confirm-password"
                        name="confirm-password"
                        type={showSignupPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={signupConfirmPassword}
                        onChange={(e) => {
                          setSignupConfirmPassword(e.target.value);
                          if (serverError) setServerError(null);
                        }}
                        placeholder="Re-enter your password"
                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-site border border-border">
                    <label className="flex items-start gap-2.5 text-xs text-main cursor-pointer leading-relaxed">
                      <input
                        type="checkbox"
                        checked={step1AcceptedTerms}
                        onChange={(e) => {
                          setStep1AcceptedTerms(e.target.checked);
                          if (e.target.checked) setServerError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-border text-accent focus:ring-accent shrink-0"
                      />
                      <span>
                        I confirm I am at least 18 years old and agree to Relyvora&apos;s{' '}
                        <Link href="/terms" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Terms of Service
                        </Link>
                        ,{' '}
                        <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Privacy Policy
                        </Link>
                        , and{' '}
                        <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Prohibited Items Policy
                        </Link>
                        .
                      </span>
                    </label>
                  </div>

                  {/* Invisible / interaction-only Turnstile */}
                  <TurnstileWidget
                    siteKey={turnstileSiteKey}
                    action="seller_signup"
                    resetKey={captchaResetKey}
                    theme="light"
                    appearance="interaction-only"
                    onVerify={(token) => {
                      setCaptchaToken(token);
                      setServerError(null);
                    }}
                    onExpire={() => setCaptchaToken('')}
                  />

                  <div className="pt-1">
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Sending verification code...</span>
                        </>
                      ) : (
                        <>
                          <span>Create your seller account</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>

                  <div className="text-center pt-2 border-t border-border">
                    <p className="text-xs text-muted">
                      Already have a seller account?{' '}
                      <Link href="/vendor" className="text-accent font-semibold hover:underline">
                        Sign in here
                      </Link>
                    </p>
                  </div>
                </form>
              )}

              {/* STEP 1B: 6-DIGIT EMAIL CODE VERIFICATION */}
              {currentStep === 1 && step1Phase === 'otp' && (
                <form onSubmit={handleVerifyStep1Otp} noValidate className="space-y-5">
                  <div className="border-b border-border pb-4">
                    <h2 className="text-lg font-heading font-bold text-main flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-accent" />
                      <span>Confirm your email with a six-digit code</span>
                    </h2>
                    <p className="text-xs text-muted mt-1 leading-relaxed">
                      Enter the six-digit verification code for <strong className="text-main">{pendingEmail}</strong>.
                    </p>
                  </div>

                  {otpError && (
                    <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{otpError}</span>
                    </div>
                  )}

                  {magicLinkSentNotice && (
                    <div role="status" className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-main text-xs">
                      {magicLinkSentNotice}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="onboard-otp" className="text-xs font-semibold text-main block">
                      Six-digit email code
                    </label>
                    <p className="text-[11px] text-muted">Check your inbox or spam folder for the six digits.</p>
                    <input
                      id="onboard-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value.replace(/\D/g, ''));
                        setOtpError(null);
                      }}
                      placeholder="Enter 6-digit code"
                      className="w-full px-4 py-3.5 rounded-xl border border-border bg-site text-center text-xl font-heading tabular-nums font-bold tracking-[0.25em] text-main placeholder:text-sm placeholder:font-sans placeholder:tracking-normal placeholder:font-normal placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>

                  {resendCooldownSeconds === 0 && (
                    <TurnstileWidget
                      siteKey={turnstileSiteKey}
                      action="seller_signup_resend"
                      resetKey={captchaResetKey}
                      theme="light"
                      appearance="interaction-only"
                      onVerify={(token) => setCaptchaToken(token)}
                      onExpire={() => setCaptchaToken('')}
                    />
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting || otpCode.trim().length !== 6}
                    className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying code...</span>
                      </>
                    ) : (
                      <>
                        <span>Verify code &amp; continue</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setStep1Phase('form');
                        setOtpError(null);
                        setMagicLinkSentNotice(null);
                      }}
                      className="text-muted hover:text-main cursor-pointer"
                    >
                      Change email or store details
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting || resendCooldownSeconds > 0}
                      onClick={() => handleResendStep1Otp(false)}
                      className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {resendCooldownSeconds > 0
                        ? `Send a new code in ${resendCooldownSeconds}s`
                        : 'Send a new code'}
                    </button>
                  </div>

                  <p className="text-[11px] text-muted text-center">
                    Already have a Relyvora account?{' '}
                    <Link href="/vendor" className="text-accent font-semibold hover:underline">
                      Sign in here
                    </Link>
                  </p>
                </form>
              )}

              {/* STEP 2A: LOCKED STATE ONLY IN PRE-LAUNCH LIVE MODE */}
              {currentStep === 2 && !kycEnabled && (
                <div className="space-y-6">
                  <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-amber-200 text-[11px] font-semibold text-amber-800">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Identity Verification Pending Launch</span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-heading font-bold text-main tracking-tight">
                      Live identity verification is not active yet.
                    </h2>
                    <p className="text-xs sm:text-sm text-muted leading-relaxed">
                      We do not collect live BVN, date of birth, or payout bank details until live launch is enabled.
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-accent/5 border border-accent/20 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-accent uppercase tracking-wide">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Account Saved</span>
                    </div>
                    <p className="text-xs text-muted leading-relaxed">
                      Your store account details are saved. You can review your dashboard now and complete verification once live onboarding opens.
                    </p>

                    <div className="bg-surface border border-border rounded-xl p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Store name</span>
                        <span className="font-semibold text-main">{step1Data?.storeName || 'Saved on account'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Email</span>
                        <span className="font-semibold text-main">{step1Data?.email || 'Confirmed'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">WhatsApp</span>
                        <span className="font-semibold text-main">{step1Data?.phoneNumber || 'Saved on account'}</span>
                      </div>
                    </div>
                  </div>

                  <Link
                    href="/vendor"
                    className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all"
                  >
                    <span>Go to Seller Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>

                  <div className="flex items-center justify-end pt-3 border-t border-border text-xs text-muted">
                    <button
                      type="button"
                      onClick={handleSignOutOnboarding}
                      className="hover:text-main hover:underline cursor-pointer"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2B: ACTIVE ANCHOR KYC FORM ONLY WHEN KYC_ENABLED === TRUE */}
              {currentStep === 2 && kycEnabled && (
                <form onSubmit={handleSubmitStep2(onStep2Submit)} noValidate className="space-y-5">
                  <div className="border-b border-border pb-4 flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-heading font-bold text-main flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-accent" />
                        <span>Step 2: Identity &amp; Payout Account</span>
                      </h2>
                      <p className="text-xs text-muted mt-1 leading-relaxed">
                        Verify your identity using your BVN and link the bank account where you will receive your payments.
                      </p>
                      <p className="text-[11px] text-muted mt-1">
                        Store: <strong className="text-main">{step1Data?.storeName}</strong> &middot; {step1Data?.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSignOutOnboarding}
                      className="text-xs font-semibold text-muted hover:text-main cursor-pointer shrink-0 pt-1"
                    >
                      Sign out
                    </button>
                  </div>

                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <strong className="font-semibold block">Account name match required</strong>
                      <p className="leading-relaxed">
                        Your settlement bank account name must match the legal name registered on your BVN.
                      </p>
                    </div>
                  </div>

                  {/* Legal Name */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="onboard-first-name" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Legal first name</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <input
                        id="onboard-first-name"
                        type="text"
                        autoComplete="given-name"
                        aria-invalid={Boolean(errorsStep2.legalFirstName && (touchedStep2.legalFirstName || isSubmittedStep2))}
                        aria-describedby={errorsStep2.legalFirstName && (touchedStep2.legalFirstName || isSubmittedStep2) ? 'onboard-first-name-error' : undefined}
                        {...registerStep2('legalFirstName')}
                        placeholder="First name on your ID"
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.legalFirstName && (touchedStep2.legalFirstName || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                      {errorsStep2.legalFirstName && (touchedStep2.legalFirstName || isSubmittedStep2) && (
                        <p id="onboard-first-name-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.legalFirstName.message}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="onboard-last-name" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Legal surname</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <input
                        id="onboard-last-name"
                        type="text"
                        autoComplete="family-name"
                        aria-invalid={Boolean(errorsStep2.legalLastName && (touchedStep2.legalLastName || isSubmittedStep2))}
                        aria-describedby={errorsStep2.legalLastName && (touchedStep2.legalLastName || isSubmittedStep2) ? 'onboard-last-name-error' : undefined}
                        {...registerStep2('legalLastName')}
                        placeholder="Surname on your ID"
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.legalLastName && (touchedStep2.legalLastName || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                      {errorsStep2.legalLastName && (touchedStep2.legalLastName || isSubmittedStep2) && (
                        <p id="onboard-last-name-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.legalLastName.message}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Date of Birth & Gender */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="onboard-dob" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Date of birth</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <p id="onboard-dob-hint" className="text-[11px] text-muted">
                        Format: DD/MM/YYYY (must be 18 or older).
                      </p>
                      <div className="relative">
                        <Calendar className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="onboard-dob"
                          type="date"
                          max={new Date(new Date().setFullYear(new Date().getFullYear() - 18)).toISOString().slice(0, 10)}
                          aria-invalid={Boolean(errorsStep2.dateOfBirth && (touchedStep2.dateOfBirth || isSubmittedStep2))}
                          aria-describedby={
                            errorsStep2.dateOfBirth && (touchedStep2.dateOfBirth || isSubmittedStep2)
                              ? 'onboard-dob-error onboard-dob-hint'
                              : 'onboard-dob-hint'
                          }
                          {...registerStep2('dateOfBirth')}
                          className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-site text-sm text-main focus:outline-none focus:ring-2 transition-colors ${
                            errorsStep2.dateOfBirth && (touchedStep2.dateOfBirth || isSubmittedStep2)
                              ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                              : 'border-border focus:border-accent focus:ring-accent/20'
                          }`}
                        />
                      </div>
                      {errorsStep2.dateOfBirth && (touchedStep2.dateOfBirth || isSubmittedStep2) && (
                        <p id="onboard-dob-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.dateOfBirth.message}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="onboard-gender" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Gender</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <p id="onboard-gender-hint" className="text-[11px] text-muted">
                        Select as listed on your identity record.
                      </p>
                      <select
                        id="onboard-gender"
                        aria-invalid={Boolean(errorsStep2.gender && (touchedStep2.gender || isSubmittedStep2))}
                        aria-describedby={
                          errorsStep2.gender && (touchedStep2.gender || isSubmittedStep2)
                            ? 'onboard-gender-error onboard-gender-hint'
                            : 'onboard-gender-hint'
                        }
                        {...registerStep2('gender')}
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.gender && (touchedStep2.gender || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      >
                        <option value="">Select gender</option>
                        <option value="FEMALE">Female</option>
                        <option value="MALE">Male</option>
                        <option value="OTHER">Other</option>
                      </select>
                      {errorsStep2.gender && (touchedStep2.gender || isSubmittedStep2) && (
                        <p id="onboard-gender-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.gender.message}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Address */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-address" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Residential address</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <textarea
                      id="onboard-address"
                      rows={2}
                      aria-invalid={Boolean(errorsStep2.address && (touchedStep2.address || isSubmittedStep2))}
                      aria-describedby={errorsStep2.address && (touchedStep2.address || isSubmittedStep2) ? 'onboard-address-error' : undefined}
                      {...registerStep2('address')}
                      placeholder="Street address, area, and landmark"
                      className={`w-full p-3.5 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors resize-none ${
                        errorsStep2.address && (touchedStep2.address || isSubmittedStep2)
                          ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                          : 'border-border focus:border-accent focus:ring-accent/20'
                      }`}
                    />
                    {errorsStep2.address && (touchedStep2.address || isSubmittedStep2) && (
                      <p id="onboard-address-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errorsStep2.address.message}</span>
                      </p>
                    )}
                  </div>

                  {/* City & State */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="onboard-city" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>City</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <input
                        id="onboard-city"
                        type="text"
                        aria-invalid={Boolean(errorsStep2.city && (touchedStep2.city || isSubmittedStep2))}
                        aria-describedby={errorsStep2.city && (touchedStep2.city || isSubmittedStep2) ? 'onboard-city-error' : undefined}
                        {...registerStep2('city')}
                        placeholder="e.g. Ikeja, Abuja, Port Harcourt"
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.city && (touchedStep2.city || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      />
                      {errorsStep2.city && (touchedStep2.city || isSubmittedStep2) && (
                        <p id="onboard-city-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.city.message}</span>
                        </p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="onboard-state" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>State</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <select
                        id="onboard-state"
                        aria-invalid={Boolean(errorsStep2.state && (touchedStep2.state || isSubmittedStep2))}
                        aria-describedby={errorsStep2.state && (touchedStep2.state || isSubmittedStep2) ? 'onboard-state-error' : undefined}
                        {...registerStep2('state')}
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.state && (touchedStep2.state || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      >
                        <option value="">Select state</option>
                        {NIGERIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {errorsStep2.state && (touchedStep2.state || isSubmittedStep2) && (
                        <p id="onboard-state-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.state.message}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Individual BVN Verification */}
                  <div className="space-y-1.5">
                    <label htmlFor="onboard-id-number" className="text-xs font-semibold text-main flex items-center gap-1">
                      <span>Bank Verification Number (BVN)</span>
                      <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <p id="onboard-id-number-hint" className="text-[11px] text-muted">
                      Enter your 11-digit personal BVN with no spaces to verify your identity.
                    </p>
                    <input
                      id="onboard-id-number"
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      aria-invalid={Boolean(errorsStep2.idNumber && (touchedStep2.idNumber || isSubmittedStep2))}
                      aria-describedby={
                        errorsStep2.idNumber && (touchedStep2.idNumber || isSubmittedStep2)
                          ? 'onboard-id-number-error onboard-id-number-hint'
                          : 'onboard-id-number-hint'
                      }
                      {...registerStep2('idNumber')}
                      placeholder="11-digit BVN"
                      className={`w-full px-3.5 py-3 rounded-xl border bg-site font-heading tabular-nums text-sm text-main placeholder:text-muted placeholder:font-sans focus:outline-none focus:ring-2 transition-colors ${
                        errorsStep2.idNumber && (touchedStep2.idNumber || isSubmittedStep2)
                          ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                          : 'border-border focus:border-accent focus:ring-accent/20'
                      }`}
                    />
                    {errorsStep2.idNumber && (touchedStep2.idNumber || isSubmittedStep2) && (
                      <p id="onboard-id-number-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errorsStep2.idNumber.message}</span>
                      </p>
                    )}
                  </div>

                  {/* Settlement Bank */}
                  <div className="space-y-4 pt-3 border-t border-border">
                    <div className="space-y-1.5">
                      <label htmlFor="onboard-bank" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Settlement bank</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <select
                        id="onboard-bank"
                        aria-invalid={Boolean(errorsStep2.bankCode && (touchedStep2.bankCode || isSubmittedStep2))}
                        aria-describedby={errorsStep2.bankCode && (touchedStep2.bankCode || isSubmittedStep2) ? 'onboard-bank-error' : undefined}
                        {...registerStep2('bankCode')}
                        className={`w-full px-3.5 py-3 rounded-xl border bg-site text-sm text-main focus:outline-none focus:ring-2 transition-colors ${
                          errorsStep2.bankCode && (touchedStep2.bankCode || isSubmittedStep2)
                            ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                            : 'border-border focus:border-accent focus:ring-accent/20'
                        }`}
                      >
                        <option value="">Select your bank</option>
                        {NIGERIAN_BANKS.map((bank) => (
                          <option key={bank.code} value={bank.code}>
                            {bank.name}
                          </option>
                        ))}
                      </select>
                      {errorsStep2.bankCode && (touchedStep2.bankCode || isSubmittedStep2) && (
                        <p id="onboard-bank-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.bankCode.message}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="onboard-account-number" className="text-xs font-semibold text-main flex items-center gap-1">
                        <span>Account number</span>
                        <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <p id="onboard-account-number-hint" className="text-[11px] text-muted">
                        10-digit NUBAN account number in your verified legal name.
                      </p>
                      <div className="relative">
                        <CreditCard className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="onboard-account-number"
                          type="text"
                          inputMode="numeric"
                          maxLength={10}
                          aria-invalid={Boolean(errorsStep2.accountNumber && (touchedStep2.accountNumber || isSubmittedStep2))}
                          aria-describedby={
                            errorsStep2.accountNumber && (touchedStep2.accountNumber || isSubmittedStep2)
                              ? 'onboard-account-number-error onboard-account-number-hint'
                              : 'onboard-account-number-hint'
                          }
                          {...registerStep2('accountNumber')}
                          placeholder="10-digit account number"
                          className={`w-full pl-10 pr-4 py-3 rounded-xl border bg-site font-heading tabular-nums text-sm text-main placeholder:text-muted placeholder:font-sans focus:outline-none focus:ring-2 transition-colors ${
                            errorsStep2.accountNumber && (touchedStep2.accountNumber || isSubmittedStep2)
                              ? 'border-rose-500 focus:ring-rose-200 bg-rose-50/40'
                              : 'border-border focus:border-accent focus:ring-accent/20'
                          }`}
                        />
                      </div>
                      {errorsStep2.accountNumber && (touchedStep2.accountNumber || isSubmittedStep2) && (
                        <p id="onboard-account-number-error" className="text-xs text-rose-700 flex items-center gap-1 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorsStep2.accountNumber.message}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Terms Checkbox */}
                  <div className="p-4 rounded-xl bg-site border border-border space-y-2.5">
                    <label className="flex items-start gap-2.5 text-xs text-main cursor-pointer leading-relaxed">
                      <input
                        type="checkbox"
                        checked={acceptedTermsAndProhibitedItems}
                        onChange={(e) => {
                          setAcceptedTermsAndProhibitedItems(e.target.checked);
                          if (e.target.checked) setServerError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-border text-accent focus:ring-accent shrink-0"
                      />
                      <span>
                        I confirm I am at least 18 years old and my store complies with the{' '}
                        <Link href="/terms" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Terms of Service
                        </Link>
                        ,{' '}
                        <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Dispute Policy
                        </Link>
                        , and{' '}
                        <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                          Prohibited Items Policy
                        </Link>
                        .
                      </span>
                    </label>
                    <p className="text-[11px] text-muted leading-relaxed pt-2 border-t border-border">
                      <strong className="text-main">Verification notice:</strong> Your identity and settlement bank details are used to verify your seller account and set up bank payouts through our regulated banking partner. See our{' '}
                      <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                        Privacy Policy
                      </Link>
                      .
                    </p>
                  </div>

                  <TurnstileWidget
                    siteKey={turnstileSiteKey}
                    action="seller_kyc"
                    resetKey={captchaResetKey}
                    theme="light"
                    appearance="interaction-only"
                    onVerify={(token) => {
                      setCaptchaToken(token);
                      setServerError(null);
                    }}
                    onExpire={() => setCaptchaToken('')}
                  />

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Submitting verification...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>Complete verification</span>
                      </>
                    )}
                  </button>

                  <div className="pt-3 text-center border-t border-border">
                    <p className="text-[11px] text-muted font-sans">
                      Seller verification and bank settlement are processed through our regulated banking partner.{' '}
                      <AnchorBrandText>Verification powered by Anchor</AnchorBrandText>
                    </p>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Compact Legal & Support Footer inside Auth Column */}
        <div className="w-full max-w-[540px] mx-auto pt-4 mt-4 border-t border-border/70 space-y-2 text-center text-[11px] text-muted">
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
