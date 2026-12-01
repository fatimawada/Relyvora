'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import {
  supabase,
  getTransactions,
} from '@/lib/supabase';
import { Transaction } from '@/lib/types';
import { calculatePricing, formatNaira, MINIMUM_PROTECTION_FEE } from '@/lib/pricing';
import { StatusBadge } from '@/components/StatusBadge';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';
import { Logo } from '@/components/brand/Logo';
import type { VendorGateSnapshot } from '@/lib/launchGates';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  HelpCircle,
  Info,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Package,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';

interface VendorStatusApiPayload {
  authenticated: boolean;
  user?: {
    id: string;
    email: string;
    emailConfirmed: boolean;
    storeName: string | null;
    phoneNumber: string | null;
  };
  vendor?: {
    id: string;
    storeName: string;
    email: string;
    phoneNumber: string | null;
    phoneVerified: boolean;
    kycStatus: string;
    payoutAccountVerified: boolean;
    settlementAccountNameMatched: boolean;
    settlementAccountMasked: string | null;
    isAllowlisted: boolean;
    isSuspended: boolean;
  } | null;
  waitlistRecorded?: boolean;
  gates?: VendorGateSnapshot;
}

type DashboardSection =
  | 'overview'
  | 'orders'
  | 'links'
  | 'settlements'
  | 'disputes'
  | 'settings'
  | 'help';

const VALID_SECTIONS: DashboardSection[] = [
  'overview',
  'orders',
  'links',
  'settlements',
  'disputes',
  'settings',
  'help',
];

function getOrderPlainSummary(tx: Transaction): { statusLabel: string; nextStep: string } {
  switch (tx.status) {
    case 'AWAITING_PAYMENT':
      return {
        statusLabel: 'Awaiting payment',
        nextStep: tx.buyer_phone_verified
          ? 'Buyer confirmed their order link and can transfer now.'
          : 'Share the checkout link with your buyer so they can review and transfer.',
      };
    case 'PARTIALLY_FUNDED':
      return {
        statusLabel: 'Partial payment received',
        nextStep: 'Waiting for the buyer to transfer the remaining balance before dispatch.',
      };
    case 'FUNDS_LOCKED':
      return {
        statusLabel: 'Payment confirmed',
        nextStep: 'Pack the item, dispatch to the buyer, and record courier details and proof.',
      };
    case 'DISPATCHED':
      return {
        statusLabel: 'Order dispatched',
        nextStep: 'Collect the buyer six-digit release code after delivery inspection.',
      };
    case 'RELEASING':
    case 'VENDOR_PAID':
      return {
        statusLabel: 'Settlement processing',
        nextStep: 'Transfer to your verified settlement account is processing.',
      };
    case 'RELEASED':
      return {
        statusLabel: 'Seller paid',
        nextStep: 'Settlement confirmed.',
      };
    case 'DISPUTED':
    case 'RESOLVING':
      return {
        statusLabel: 'Disputed',
        nextStep: 'Open the order page to review the deadline and submit evidence.',
      };
    case 'REFUNDED':
      return {
        statusLabel: 'Refunded',
        nextStep: 'Closed. Refund completed to buyer.',
      };
    case 'CANCELLED':
      return {
        statusLabel: 'Cancelled',
        nextStep: 'Closed. Order was cancelled.',
      };
    case 'EXPIRED':
      return {
        statusLabel: 'Link expired',
        nextStep: 'Closed. Create a new payment link if the buyer still wants this order.',
      };
    default:
      return {
        statusLabel: String(tx.status),
        nextStep: 'Open the order page to view details.',
      };
  }
}

export interface VendorPortalClientProps {
  initialGates: VendorGateSnapshot;
}

export function VendorPortalClient({ initialGates }: VendorPortalClientProps) {
  const [gates, setGates] = useState<VendorGateSnapshot>(initialGates);
  const [vendorStatus, setVendorStatus] = useState<VendorStatusApiPayload | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeSection, setActiveSection] = useState<DashboardSection>('overview');
  const [orderFilter, setOrderFilter] = useState<'all' | 'attention' | 'active' | 'completed' | 'closed'>('all');
  const [orderQuery, setOrderQuery] = useState('');

  // Logged-out seller sign-in state (6-digit email OTP)
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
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

  // Payment link creation state
  const [itemName, setItemName] = useState('');
  const [itemPriceInput, setItemPriceInput] = useState('');
  const [showSeparateDelivery, setShowSeparateDelivery] = useState(false);
  const [deliveryFeeInput, setDeliveryFeeInput] = useState('');
  const [deliveryType, setDeliveryType] = useState<'same_city' | 'interstate'>('same_city');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [buyerWhatsappConsent, setBuyerWhatsappConsent] = useState(false);
  const [buyerNotes, setBuyerNotes] = useState('');
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [generatedTx, setGeneratedTx] = useState<Transaction | null>(null);
  const [whatsappNotice, setWhatsappNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  const formatAmountInput = (raw: string): string => {
    const digitsOnly = raw.replace(/[^\d]/g, '');
    if (!digitsOnly) return '';
    return Number(digitsOnly).toLocaleString('en-NG');
  };

  // Sync section with URL query (?section=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sec = params.get('section') as DashboardSection | null;
    if (sec && VALID_SECTIONS.includes(sec)) {
      setActiveSection(sec);
    }
  }, []);

  const navigateSection = (sec: DashboardSection) => {
    setActiveSection(sec);
    setLinkError(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('section', sec);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const itemOnlyPrice = useMemo(() => {
    const cleaned = String(itemPriceInput || '').replace(/[^\d]/g, '');
    return Math.max(0, parseInt(cleaned, 10) || 0);
  }, [itemPriceInput]);

  const separateDeliveryFee = useMemo(() => {
    if (!showSeparateDelivery) return 0;
    const cleaned = String(deliveryFeeInput || '').replace(/[^\d]/g, '');
    return Math.max(0, parseInt(cleaned, 10) || 0);
  }, [showSeparateDelivery, deliveryFeeInput]);

  const pricing = useMemo(() => {
    return calculatePricing(itemOnlyPrice, separateDeliveryFee);
  }, [itemOnlyPrice, separateDeliveryFee]);

  // Verified metrics derived exclusively from real transaction records (no fictional figures, no wallet balance)
  const metrics = useMemo(() => {
    let paymentsHeld = 0;
    let confirmedSettlements = 0;
    let processingSettlements = 0;
    let activeOrders = 0;
    let attentionOrders = 0;

    for (const tx of transactions) {
      const sellerOrderAmt = Number(tx.item_price || 0) + Number(tx.delivery_fee || 0);
      if (['FUNDS_LOCKED', 'DISPATCHED', 'DISPUTED', 'RESOLVING'].includes(tx.status)) {
        paymentsHeld += sellerOrderAmt;
      }
      if (tx.status === 'RELEASED') {
        confirmedSettlements += sellerOrderAmt;
      }
      if (tx.status === 'RELEASING' || tx.status === 'VENDOR_PAID') {
        processingSettlements += sellerOrderAmt;
      }
      if (['AWAITING_PAYMENT', 'PARTIALLY_FUNDED', 'FUNDS_LOCKED', 'DISPATCHED', 'RELEASING', 'VENDOR_PAID'].includes(tx.status)) {
        activeOrders++;
      }
      if (
        tx.status === 'FUNDS_LOCKED' ||
        tx.status === 'DISPUTED' ||
        tx.status === 'RESOLVING' ||
        tx.status === 'PARTIALLY_FUNDED' ||
        Boolean((tx as any).review_hold)
      ) {
        attentionOrders++;
      }
    }

    return {
      paymentsHeld,
      confirmedSettlements,
      processingSettlements,
      activeOrders,
      attentionOrders,
    };
  }, [transactions]);

  const openPaymentLinks = useMemo(
    () => transactions.filter((t) => t.status === 'AWAITING_PAYMENT'),
    [transactions]
  );

  const settlementOrders = useMemo(
    () => transactions.filter((t) => ['RELEASED', 'RELEASING', 'VENDOR_PAID'].includes(t.status)),
    [transactions]
  );

  const disputeOrders = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t.status === 'DISPUTED' ||
          t.status === 'RESOLVING' ||
          Boolean(t.disputed_at)
      ),
    [transactions]
  );

  const filteredOrders = useMemo(() => {
    const q = orderQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (orderFilter === 'attention') {
        const needsAtt =
          tx.status === 'FUNDS_LOCKED' ||
          tx.status === 'DISPUTED' ||
          tx.status === 'RESOLVING' ||
          tx.status === 'PARTIALLY_FUNDED' ||
          Boolean((tx as any).review_hold);
        if (!needsAtt) return false;
      } else if (orderFilter === 'active') {
        if (!['AWAITING_PAYMENT', 'PARTIALLY_FUNDED', 'FUNDS_LOCKED', 'DISPATCHED', 'RELEASING', 'VENDOR_PAID'].includes(tx.status)) {
          return false;
        }
      } else if (orderFilter === 'completed') {
        if (tx.status !== 'RELEASED') return false;
      } else if (orderFilter === 'closed') {
        if (!['REFUNDED', 'CANCELLED', 'EXPIRED'].includes(tx.status)) return false;
      }
      if (q) {
        const hay = `${tx.item_name} ${tx.id} ${tx.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, orderFilter, orderQuery]);

  const getVendorAuthHeaders = async (): Promise<Record<string, string>> => {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const refreshVendorPortal = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      const accessToken = sessionData?.session?.access_token || null;
      const email = user?.email?.trim().toLowerCase() || null;

      const statusRes = await fetch('/api/vendor/status', {
        cache: 'no-store',
        credentials: 'include',
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      }).catch(() => null);

      const statusJson = (statusRes ? await statusRes.json().catch(() => null) : null) as
        | VendorStatusApiPayload
        | null;

      if (statusJson?.gates) {
        setGates(statusJson.gates);
      }

      if (email && accessToken) {
        setSessionEmail(email);
        setVendorStatus(statusJson);
        const { data } = await getTransactions();
        setTransactions(data || []);
      } else {
        setSessionEmail(null);
        setVendorStatus(null);
        setTransactions([]);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshVendorPortal();
  }, [refreshVendorPortal]);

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
          setLoginError('No seller account found for that email. Create your seller account first.');
        } else {
          setLoginError(error.message || 'Could not send sign-in code. Please try again.');
        }
        return;
      }

      setLoginEmail(targetEmail);
      setLoginOtpCode('');
      setLoginPhase('otp');
      setLoginNotice(`We sent a 6-digit code to ${targetEmail}.`);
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
      setLoginError('Enter the 6-digit code from your email.');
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
        setLoginError('That 6-digit code is invalid or has expired. Tap "Send a new code" to get a fresh one.');
        return;
      }

      setLoginOtpCode('');
      setLoginPhase('email');
      await refreshVendorPortal();
    } catch {
      setLoginError('Unable to verify that code. Send a new code and try again.');
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const handleVendorSignOut = async () => {
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore storage errors
    }
    await supabase.auth.signOut();
    setSessionEmail(null);
    setVendorStatus(null);
    setTransactions([]);
    setGeneratedTx(null);
    setLoginPhase('email');
    setLoginOtpCode('');
    setLoginError(null);
    setLoginNotice(null);
  };

  const handleGenerateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gates.canCreateLinks) return;
    if (!itemName.trim() || pricing.itemPrice <= 0) return;

    setIsSubmittingLink(true);
    setLinkError(null);
    setWhatsappNotice(null);
    try {
      const authHeaders = await getVendorAuthHeaders();
      const hasSeparateDelivery = showSeparateDelivery && separateDeliveryFee > 0;
      const res = await fetch('/api/escrow/create-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          itemName: itemName.trim(),
          itemPrice: itemOnlyPrice,
          deliveryFee: hasSeparateDelivery ? separateDeliveryFee : 0,
          deliveryIncludedInPrice: !hasSeparateDelivery,
          deliveryType,
          buyerPhone: buyerPhone.trim() || null,
          buyerWhatsappConsent,
          buyerNotes: buyerNotes.trim() || null,
        }),
      });

      const json = await res.json();
      if (res.ok && json.success && json.transaction) {
        setGeneratedTx(json.transaction);
        setBuyerWhatsappConsent(false);
        setItemName('');
        setItemPriceInput('');
        setDeliveryFeeInput('');
        setShowSeparateDelivery(false);
        setBuyerPhone('');
        setBuyerNotes('');
        if (json.whatsapp_error) {
          setWhatsappNotice(
            gates.paymentsMode !== 'live'
              ? 'WhatsApp notification was skipped in test mode. Copy and share the payment link below.'
              : 'WhatsApp notification could not be delivered automatically. Copy and share the payment link below.'
          );
        }
        await refreshVendorPortal();
      } else {
        setLinkError(json.error || 'Could not create payment link.');
      }
    } catch (err: any) {
      setLinkError(err?.message || 'Network error while creating payment link.');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleCancelOrder = async (tx: Transaction) => {
    if (!gates.canCreateLinks) return;
    const reason = window.prompt(
      `Cancel order "${tx.item_name}" before dispatch? Enter a short reason (min 3 characters):`,
      'Out of stock'
    );
    if (!reason || reason.trim().length < 3) return;

    setCancellingId(tx.id);
    setActionFeedback(null);
    try {
      const authHeaders = await getVendorAuthHeaders();
      const res = await fetch('/api/escrow/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: tx.id,
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setActionFeedback(json.error || 'Could not cancel order.');
      } else {
        await refreshVendorPortal();
      }
    } catch (err: any) {
      setActionFeedback(err?.message || 'Network error cancelling order.');
    } finally {
      setCancellingId(null);
    }
  };

  const getPayUrl = (id: string) => {
    if (typeof window !== 'undefined') {
      return `${window.location.origin}/pay/${id}`;
    }
    return `/pay/${id}`;
  };

  const copyLink = (id: string) => {
    navigator.clipboard.writeText(getPayUrl(id));
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Loading session state
  if (isLoading && !sessionEmail) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center space-y-3 w-full">
        <Loader2 className="w-7 h-7 animate-spin text-accent mx-auto" />
        <p className="text-sm text-muted">Loading your seller dashboard...</p>
      </div>
    );
  }

  // LOGGED-OUT VIEW: Clean two-column sign-in experience (zero order form or orders list rendered)
  if (!sessionEmail) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-16 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Desktop Brand Panel */}
          <div className="hidden lg:flex lg:col-span-5 rounded-3xl bg-[#0A1B3D] text-white p-8 flex-col justify-between space-y-8">
            <div className="space-y-5">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-white/10 text-[#5BE3AB] border border-white/15">
                Relyvora Nigeria
              </span>
              <h2 className="!text-2xl font-heading font-semibold text-white leading-snug">
                Manage protected orders and seller payouts in one place.
              </h2>
              <p className="text-sm text-white/75 leading-relaxed">
                Confirm full buyer funding before dispatch, track six-digit delivery confirmations, and keep every order documented.
              </p>
            </div>

            <div className="space-y-3 text-xs text-white/85">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#5BE3AB] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Passwordless six-digit email code sign-in</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#5BE3AB] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Sellers receive the agreed order amount without fee deduction</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#5BE3AB] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Clear dispatch proof and structured dispute support</span>
              </div>
            </div>
          </div>

          {/* Sign-In Card */}
          <div className="lg:col-span-7 flex items-center justify-center">
            <div className="w-full max-w-md bg-surface border border-border rounded-3xl p-6 sm:p-8 shadow-xs space-y-6">
              <div className="space-y-2 text-left">
                <div className="lg:hidden pb-2">
                  <Logo variant="full" height={28} withLink={false} />
                </div>
                <h1 className="!text-2xl font-heading font-semibold text-main tracking-tight">
                  Seller sign in
                </h1>
                <p className="text-sm text-muted leading-relaxed">
                  Enter your seller account email and we will send you a six-digit sign-in code.
                </p>
              </div>

              {loginError && (
                <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{loginError}</span>
                  </div>
                  {loginNeedsSignup && (
                    <div>
                      <Link href="/vendor/onboarding" className="font-semibold text-accent hover:underline">
                        Create your seller account
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {loginNotice && (
                <div role="status" className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-xs text-main">
                  {loginNotice}
                </div>
              )}

              {loginPhase === 'email' ? (
                <form onSubmit={(e) => handleSendOtpCode(e)} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="seller-signin-email" className="block text-xs font-semibold text-main">
                      Email address
                    </label>
                    <p id="seller-signin-email-hint" className="text-[11px] text-muted">
                      Use the email address registered with your Relyvora seller account.
                    </p>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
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
                        className="w-full bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                      />
                    </div>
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
                    className="w-full py-3.5 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
                  >
                    {isSendingCode ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Sending code...</span>
                      </>
                    ) : (
                      <span>Send sign-in code</span>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtpCode} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="seller-signin-otp" className="block text-xs font-semibold text-main">
                      6-digit email code
                    </label>
                    <p id="seller-signin-otp-hint" className="text-[11px] text-muted">
                      Enter the six-digit code sent to {loginEmail}.
                    </p>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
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
                        className="w-full bg-site border border-border rounded-xl pl-10 pr-3.5 py-3 text-center text-lg font-heading tabular-nums font-bold tracking-[0.25em] text-main placeholder:text-sm placeholder:font-sans placeholder:tracking-normal placeholder:font-normal placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isVerifyingCode || loginOtpCode.trim().length !== 6}
                    className="w-full py-3.5 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50 transition-opacity flex items-center justify-center gap-2 shadow-xs"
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
                      className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50"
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
                      className="text-muted hover:text-main cursor-pointer"
                    >
                      Use a different email
                    </button>
                  </div>
                </form>
              )}

              <div className="pt-4 border-t border-border text-center text-xs text-muted">
                New to Relyvora?{' '}
                <Link href="/vendor/onboarding" className="font-semibold text-accent hover:underline">
                  Create your seller account
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // AUTHENTICATED SELLER APPLICATION SHELL
  const storeName =
    vendorStatus?.vendor?.storeName ||
    vendorStatus?.user?.storeName ||
    sessionEmail;
  const avatarInitials = storeName.replace(/^@/, '').slice(0, 2).toUpperCase() || 'RV';
  const kycStatusRaw = vendorStatus?.vendor?.kycStatus || 'pending';
  const kycVerified = kycStatusRaw === 'verified';
  const payoutReady = Boolean(
    vendorStatus?.vendor?.payoutAccountVerified &&
      vendorStatus?.vendor?.settlementAccountNameMatched
  );
  const accountVerified = kycVerified && payoutReady;

  const sidebarItems: Array<{
    id: DashboardSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', icon: Package, badge: transactions.length || undefined },
    { id: 'links', label: 'Payment links', icon: Link2, badge: openPaymentLinks.length || undefined },
    { id: 'settlements', label: 'Settlements', icon: Landmark },
    { id: 'disputes', label: 'Disputes', icon: Scale, badge: disputeOrders.filter((d) => d.status === 'DISPUTED').length || undefined },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Help', icon: HelpCircle },
  ];

  const renderOrderRow = (tx: Transaction) => {
    const summary = getOrderPlainSummary(tx);
    const sellerAmount = Number(tx.item_price || 0) + Number(tx.delivery_fee || 0);
    return (
      <div
        key={tx.id}
        className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-site/60 transition-colors"
      >
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sm text-main truncate">{tx.item_name}</span>
            <StatusBadge status={tx.status} transaction={tx} size="sm" />
          </div>
          <p className="text-xs text-muted leading-snug">
            <span className="font-medium text-main">{summary.statusLabel}:</span> {summary.nextStep}
          </p>
          <p className="text-[11px] text-muted tabular-nums">
            Seller amount {formatNaira(sellerAmount)} • Buyer total {formatNaira(Number(tx.total_amount))} •{' '}
            {new Date(tx.created_at).toLocaleDateString('en-NG', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {tx.status === 'AWAITING_PAYMENT' && (
            <button
              type="button"
              onClick={() => copyLink(tx.id)}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-site text-main border border-border hover:bg-border/30 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedId === tx.id ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5 text-muted" />}
              <span>{copiedId === tx.id ? 'Copied' : 'Copy link'}</span>
            </button>
          )}
          {gates.canCreateLinks && ['AWAITING_PAYMENT', 'FUNDS_LOCKED'].includes(tx.status) && (
            <button
              type="button"
              onClick={() => handleCancelOrder(tx)}
              disabled={cancellingId === tx.id}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>{cancellingId === tx.id ? 'Cancelling...' : 'Cancel'}</span>
            </button>
          )}
          <Link
            href={tx.status === 'AWAITING_PAYMENT' ? `/pay/${tx.id}` : `/order/${tx.id}`}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-surface text-main border border-border hover:border-accent/50 hover:text-accent inline-flex items-center gap-1 transition-colors"
          >
            <span>{tx.status === 'AWAITING_PAYMENT' ? 'Open checkout' : 'Open order'}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 w-full">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Desktop Left Navigation Sidebar */}
        <aside aria-label="Seller navigation" className="hidden lg:flex lg:col-span-3 flex-col bg-surface border border-border rounded-2xl p-4 space-y-5 sticky top-24">
          <div className="flex items-center gap-3 px-2 py-1">
            <div className="w-10 h-10 rounded-xl bg-[#0A1B3D] text-white flex items-center justify-center font-heading font-bold text-sm shrink-0">
              {avatarInitials}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-heading font-semibold text-main truncate">{storeName}</p>
              <p className="text-[11px] text-muted truncate">{sessionEmail}</p>
            </div>
          </div>

          <nav className="space-y-1">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateSection(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-accent/10 text-accent font-semibold'
                      : 'text-muted hover:text-main hover:bg-site'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full ${
                        isActive ? 'bg-accent text-white' : 'bg-site text-muted border border-border'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-border">
            <button
              type="button"
              onClick={handleVendorSignOut}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-muted hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="lg:col-span-9 min-w-0 space-y-6">
          {/* Mobile Section Navigation Strip */}
          <nav
            aria-label="Seller sections"
            className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
          >
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateSection(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-accent text-white border-accent'
                      : 'bg-surface text-muted border-border hover:text-main'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Workspace Header Bar */}
          <div className="bg-surface border border-border rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="!text-xl sm:!text-2xl font-heading font-semibold text-main tracking-tight truncate">
                  {activeSection === 'overview'
                    ? storeName
                    : sidebarItems.find((s) => s.id === activeSection)?.label || storeName}
                </h1>
                {activeSection === 'overview' && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                      accountVerified
                        ? 'bg-accent/10 text-accent border-accent/20'
                        : 'bg-site text-muted border-border'
                    }`}
                  >
                    {accountVerified ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                        <span>Bank account linked</span>
                      </>
                    ) : (
                      <>
                        <Clock className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                        <span>{gates.kycEnabled ? 'Verification required' : 'Account registered'}</span>
                      </>
                    )}
                  </span>
                )}
              </div>
              {activeSection === 'overview' && !accountVerified && (
                <p className="text-xs text-muted">
                  Complete verification to start creating buyer payment links.
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={refreshVendorPortal}
                disabled={isLoading}
                className="px-3 py-2 text-xs font-semibold text-main bg-site hover:bg-border/30 rounded-xl transition-colors inline-flex items-center gap-1.5 border border-border cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-accent' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
              {activeSection !== 'links' && (
                <button
                  type="button"
                  disabled={!gates.canCreateLinks}
                  onClick={() => navigateSection('links')}
                  className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-accent hover:opacity-95 disabled:bg-slate-200 disabled:text-slate-500 text-white font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-xs transition-opacity cursor-pointer disabled:cursor-not-allowed"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Create payment link</span>
                </button>
              )}
            </div>
          </div>

          {actionFeedback && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{actionFeedback}</span>
            </div>
          )}

          {/* ===================== OVERVIEW SECTION ===================== */}
          {activeSection === 'overview' && (
            <div className="space-y-6">
              {/* Concise Unverified / Pre-Launch Setup Experience (replaces 3 repetitive technical cards) */}
              {(!accountVerified || !gates.canCreateLinks) && (
                <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                        Account setup
                      </p>
                      <h2 className="!text-lg sm:!text-xl font-heading font-semibold text-main">
                        {!accountVerified
                          ? gates.kycEnabled
                            ? 'Complete seller verification to start creating payment links'
                            : 'Your seller account is registered for launch'
                          : 'Your seller account is verified'}
                      </h2>
                      <p className="text-xs sm:text-sm text-muted max-w-xl leading-relaxed">
                        {!accountVerified
                          ? gates.kycEnabled
                            ? 'Finish identity and payout bank account verification so Relyvora can generate payment links and confirm settlements for your orders.'
                            : 'Identity verification and live payment links are not yet open during early access. We will notify you by email as soon as verification opens.'
                          : 'Your identity and payout account are verified. Live payment links will become available once live payments launch.'}
                      </p>
                    </div>

                    {!accountVerified && gates.kycEnabled && (
                      <Link
                        href="/vendor/onboarding"
                        className="shrink-0 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-xs transition-opacity"
                      >
                        <span>Continue verification</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </Link>
                    )}
                  </div>

                  {/* Linear Setup Checklist */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border">
                    <div className="flex items-start gap-2.5 p-3 rounded-xl bg-site border border-border">
                      <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="text-xs font-semibold text-main">1. Seller account created</p>
                        <p className="text-[11px] text-muted mt-0.5">Email and store profile saved.</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2.5 p-3 rounded-xl bg-site border border-border">
                      {accountVerified ? (
                        <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      ) : gates.kycEnabled ? (
                        <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Lock className="w-4 h-4 text-muted shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div>
                        <p className="text-xs font-semibold text-main">2. Identity &amp; payout bank</p>
                        <p className="text-[11px] text-muted mt-0.5">
                          {accountVerified
                            ? 'Verified for settlements.'
                            : gates.kycEnabled
                              ? 'Ready for you to complete.'
                              : 'Opens when launch begins.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2.5 p-3 rounded-xl bg-site border border-border">
                      {gates.canCreateLinks ? (
                        <CheckCircle2 className="w-4 h-4 text-[#0FA36B] shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Lock className="w-4 h-4 text-muted shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div>
                        <p className="text-xs font-semibold text-main">3. Create payment links</p>
                        <p className="text-[11px] text-muted mt-0.5">
                          {gates.canCreateLinks
                            ? 'Active on your account.'
                            : 'Unlocks after verification and launch.'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Verified Transaction Metrics (Zero wallets, zero fictional numbers, strict confirmed-only settlements) */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 space-y-1">
                  <p className="text-xs font-medium text-muted">Payments held</p>
                  <p className="text-lg sm:text-2xl font-heading font-bold text-main tabular-nums">
                    {formatNaira(metrics.paymentsHeld)}
                  </p>
                  <p className="text-[11px] text-muted leading-snug">Funded orders awaiting delivery</p>
                </div>

                <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 space-y-1">
                  <p className="text-xs font-medium text-muted">Total paid</p>
                  <p className="text-lg sm:text-2xl font-heading font-bold text-accent tabular-nums">
                    {formatNaira(metrics.confirmedSettlements)}
                  </p>
                  <p className="text-[11px] text-muted leading-snug">Confirmed settlements only</p>
                </div>

                <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 space-y-1">
                  <p className="text-xs font-medium text-muted">Active orders</p>
                  <p className="text-lg sm:text-2xl font-heading font-bold text-main tabular-nums">
                    {metrics.activeOrders}
                  </p>
                  <p className="text-[11px] text-muted leading-snug">Checkout, dispatch, or payout</p>
                </div>

                <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 space-y-1">
                  <p className="text-xs font-medium text-muted">Needs attention</p>
                  <p className="text-lg sm:text-2xl font-heading font-bold text-main tabular-nums">
                    {metrics.attentionOrders}
                  </p>
                  <p className="text-[11px] text-muted leading-snug">Dispatch, partial payment, or dispute</p>
                </div>
              </div>

              {/* Recent Orders Card */}
              <div className="bg-surface border border-border rounded-2xl overflow-hidden">
                <div className="p-5 sm:p-6 border-b border-border flex items-center justify-between gap-3">
                  <div>
                    <h2 className="!text-base sm:!text-lg font-heading font-semibold text-main">
                      Recent orders
                    </h2>
                    <p className="text-xs text-muted mt-0.5">
                      Latest protected orders and next steps.
                    </p>
                  </div>
                  {transactions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => navigateSection('orders')}
                      className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                    >
                      View all ({transactions.length})
                    </button>
                  )}
                </div>

                {isLoading ? (
                  <div className="p-10 text-center text-muted text-xs flex flex-col items-center gap-2">
                    <Loader2 className="w-6 h-6 animate-spin text-accent" />
                    <span>Loading orders...</span>
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="p-10 sm:p-12 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-site border border-border flex items-center justify-center mx-auto text-muted">
                      <Package className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-heading font-semibold text-main">No orders yet</h3>
                      <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                        {gates.canCreateLinks
                          ? 'Create your first payment link to share with a buyer. Confirmed payments and delivery milestones will appear here.'
                          : 'Your buyer orders will appear here once verification is complete and live payment links are active.'}
                      </p>
                    </div>
                    {gates.canCreateLinks && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => navigateSection('links')}
                          className="px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" aria-hidden="true" />
                          <span>Create payment link</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {transactions.slice(0, 6).map(renderOrderRow)}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===================== ORDERS SECTION ===================== */}
          {activeSection === 'orders' && (
            <div className="bg-surface border border-border rounded-2xl overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-border space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      type="search"
                      value={orderQuery}
                      onChange={(e) => setOrderQuery(e.target.value)}
                      placeholder="Search by item name or reference"
                      className="w-full bg-site border border-border rounded-xl pl-10 pr-3.5 py-2 text-xs sm:text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        ['all', 'All'],
                        ['attention', 'Needs attention'],
                        ['active', 'Active'],
                        ['completed', 'Seller paid'],
                        ['closed', 'Closed'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setOrderFilter(key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          orderFilter === key
                            ? 'bg-accent text-white border-accent'
                            : 'bg-site text-muted border-border hover:text-main'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredOrders.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Package className="w-8 h-8 text-muted mx-auto" aria-hidden="true" />
                  <h3 className="text-sm font-heading font-semibold text-main">No matching orders</h3>
                  <p className="text-xs text-muted">
                    {transactions.length === 0
                      ? 'Orders created from your payment links will appear here.'
                      : 'Try clearing your search or switching status filters.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border">{filteredOrders.map(renderOrderRow)}</div>
              )}
            </div>
          )}

          {/* ===================== PAYMENT LINKS SECTION ===================== */}
          {activeSection === 'links' && (
            <div className="space-y-6">
              {!gates.canCreateLinks ? (
                <div className="bg-surface border border-border rounded-2xl p-6 sm:p-8 space-y-4">
                  <div className="w-11 h-11 rounded-2xl bg-site border border-border flex items-center justify-center text-muted">
                    <Lock className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="!text-lg font-heading font-semibold text-main">
                      Payment link creation is currently unavailable
                    </h2>
                    <p className="text-sm text-muted max-w-xl leading-relaxed">
                      {!accountVerified
                        ? gates.kycEnabled
                          ? 'Complete seller identity and payout bank verification before generating buyer payment links.'
                          : 'Your seller account is registered. Identity verification and live payment link creation will unlock when Relyvora Nigeria launches.'
                        : 'Your seller account is verified. Live payment links will unlock when live payments launch.'}
                    </p>
                  </div>
                  {!accountVerified && gates.kycEnabled && (
                    <Link
                      href="/vendor/onboarding"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold"
                    >
                      <span>Continue verification</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                  {/* Link Form */}
                  <form
                    onSubmit={handleGenerateLink}
                    className="xl:col-span-7 bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-5"
                  >
                    <div className="space-y-1 border-b border-border pb-4">
                      <h2 className="!text-lg font-heading font-semibold text-main">
                        Create payment link
                      </h2>
                      <p className="text-xs text-muted">
                        Enter the agreed order details. The buyer pays the 3% protection fee (minimum {formatNaira(MINIMUM_PROTECTION_FEE)}) on top.
                      </p>
                    </div>

                    {linkError && (
                      <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{linkError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label htmlFor="pl-item-name" className="block text-xs font-semibold text-main">
                          Item name or description <span className="text-rose-600">*</span>
                        </label>
                        <input
                          id="pl-item-name"
                          type="text"
                          required
                          value={itemName}
                          onChange={(e) => setItemName(e.target.value)}
                          placeholder="e.g. Wireless Headphones"
                          className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="pl-item-price" className="block text-xs font-semibold text-main">
                          Agreed order amount (₦) <span className="text-rose-600">*</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted font-bold text-sm">₦</span>
                          <input
                            id="pl-item-price"
                            type="text"
                            inputMode="numeric"
                            required
                            value={itemPriceInput}
                            onChange={(e) => setItemPriceInput(formatAmountInput(e.target.value))}
                            placeholder="45,000"
                            className="w-full bg-site border border-border rounded-xl pl-8 pr-3.5 py-2.5 text-sm font-semibold tabular-nums text-main placeholder:text-muted placeholder:font-normal focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                          />
                        </div>
                        <p className="text-[11px] text-muted">
                          May already include delivery if agreed with the buyer.
                        </p>
                      </div>
                    </div>

                    {/* Collapsed-by-default Optional Separate Delivery Charge */}
                    {!showSeparateDelivery ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowSeparateDelivery(true)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline cursor-pointer py-1"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Add separate delivery charge (optional)</span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="pl-delivery-fee" className="block text-xs font-semibold text-main">
                            Separate delivery charge (₦)
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setShowSeparateDelivery(false);
                              setDeliveryFeeInput('');
                            }}
                            className="text-xs font-medium text-muted hover:text-main cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted font-bold text-sm">₦</span>
                          <input
                            id="pl-delivery-fee"
                            type="text"
                            inputMode="numeric"
                            value={deliveryFeeInput}
                            onChange={(e) => setDeliveryFeeInput(formatAmountInput(e.target.value))}
                            placeholder="e.g. 2,500"
                            className="w-full bg-site border border-border rounded-xl pl-8 pr-3.5 py-2.5 text-sm font-semibold tabular-nums text-main placeholder:text-muted placeholder:font-normal focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                          />
                        </div>
                        <p className="text-[11px] text-muted">
                          Add only if delivery is not already included in the agreed order amount above.
                        </p>
                      </div>
                    )}

                    {/* Dispatch Window */}
                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-main flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                        <span>Dispatch window</span>
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setDeliveryType('same_city')}
                          className={`p-3 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            deliveryType === 'same_city'
                              ? 'bg-accent/10 border-accent text-main'
                              : 'bg-site border-border text-muted hover:border-accent/40'
                          }`}
                        >
                          <span className="font-semibold text-main block">Same-city dispatch</span>
                          <span className="text-[11px] text-muted block mt-0.5">
                            3 calendar days dispatch deadline
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeliveryType('interstate')}
                          className={`p-3 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            deliveryType === 'interstate'
                              ? 'bg-accent/10 border-accent text-main'
                              : 'bg-site border-border text-muted hover:border-accent/40'
                          }`}
                        >
                          <span className="font-semibold text-main block">Interstate delivery</span>
                          <span className="text-[11px] text-muted block mt-0.5">
                            7 calendar days dispatch deadline
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Buyer Contact & Notes */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label htmlFor="pl-buyer-phone" className="block text-xs font-semibold text-main">
                          Buyer WhatsApp number (optional)
                        </label>
                        <input
                          id="pl-buyer-phone"
                          type="tel"
                          value={buyerPhone}
                          onChange={(e) => setBuyerPhone(e.target.value)}
                          placeholder="0800 000 0000"
                          className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="pl-notes" className="block text-xs font-semibold text-main">
                          Order notes (optional)
                        </label>
                        <input
                          id="pl-notes"
                          type="text"
                          value={buyerNotes}
                          onChange={(e) => setBuyerNotes(e.target.value)}
                          placeholder="Size, colour, or delivery area"
                          className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                        />
                      </div>
                    </div>

                    <div className="bg-site border border-border rounded-xl p-3.5 space-y-2">
                      <label htmlFor="buyerWhatsappConsent" className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          id="buyerWhatsappConsent"
                          type="checkbox"
                          checked={buyerWhatsappConsent}
                          onChange={(e) => setBuyerWhatsappConsent(e.target.checked)}
                          required={Boolean(buyerPhone.trim())}
                          className="mt-0.5 h-4 w-4 rounded border-border text-accent focus:ring-accent cursor-pointer shrink-0"
                        />
                        <span className="text-xs text-main leading-snug">
                          <span className="font-semibold">
                            The buyer asked for this payment link and agrees to receive it on WhatsApp.
                          </span>{' '}
                          <span className="text-muted block mt-0.5 text-[11px]">
                            Leave unticked if you prefer to copy and share the payment link yourself.
                          </span>
                        </span>
                      </label>
                      {gates.paymentsMode !== 'live' && (
                        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Test mode: Automated WhatsApp alerts are restricted to approved test numbers; you can copy the checkout link directly below.
                        </p>
                      )}
                    </div>

                    {/* Mobile Payment Breakdown directly above submit button */}
                    <div className="xl:hidden bg-site border border-border rounded-xl p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Agreed order amount</span>
                        <span className="font-semibold text-main tabular-nums">{formatNaira(itemOnlyPrice)}</span>
                      </div>
                      {showSeparateDelivery && separateDeliveryFee > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Separate delivery charge</span>
                          <span className="font-semibold text-main tabular-nums">{formatNaira(separateDeliveryFee)}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1.5 border-t border-border/70">
                        <span className="font-semibold text-main">Amount payable to seller</span>
                        <span className="font-heading font-bold text-accent tabular-nums">
                          {formatNaira(pricing.itemPrice)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Buyer protection fee (3%)</span>
                        <span className="font-semibold text-main tabular-nums">+{formatNaira(pricing.protectionFee)}</span>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-border">
                        <span className="font-semibold text-main text-sm">Total payable by buyer</span>
                        <span className="font-heading font-bold text-base text-main tabular-nums">
                          {formatNaira(pricing.totalAmount)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmittingLink || pricing.itemPrice <= 0}
                      className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer transition-opacity"
                    >
                      {isSubmittingLink ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Creating payment link...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                          <span>Create payment link</span>
                        </>
                      )}
                    </button>
                  </form>

                  {/* Right Column: Sticky Desktop Breakdown Preview + Authoritative Link Result */}
                  <div className="xl:col-span-5 space-y-5 xl:sticky xl:top-24">
                    <div className="hidden xl:block bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
                      <div className="flex items-center justify-between border-b border-border pb-3">
                        <h3 className="text-sm font-heading font-semibold text-main">
                          Payment breakdown
                        </h3>
                        <span className="text-[11px] font-medium text-muted">Live preview</span>
                      </div>

                      <div className="space-y-2.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Agreed order amount</span>
                          <span className="font-semibold text-main tabular-nums">{formatNaira(itemOnlyPrice)}</span>
                        </div>

                        {showSeparateDelivery && separateDeliveryFee > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-muted">Separate delivery charge</span>
                            <span className="font-semibold text-main tabular-nums">
                              {formatNaira(separateDeliveryFee)}
                            </span>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-2 border-t border-border/70">
                          <span className="font-semibold text-main">Amount payable to seller</span>
                          <span className="font-heading font-bold text-sm text-accent tabular-nums">
                            {formatNaira(pricing.itemPrice)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="text-muted inline-flex items-center gap-1">
                            <span>Buyer protection fee (3%)</span>
                            <span title={`Minimum fee is ${formatNaira(MINIMUM_PROTECTION_FEE)}`}>
                              <Info className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                            </span>
                          </span>
                          <span className="font-semibold text-main tabular-nums">
                            +{formatNaira(pricing.protectionFee)}
                          </span>
                        </div>

                        <div className="pt-3 border-t border-border flex items-center justify-between">
                          <span className="text-sm font-semibold text-main">Total payable by buyer</span>
                          <span className="text-lg font-heading font-bold text-main tabular-nums">
                            {formatNaira(pricing.totalAmount)}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-muted leading-relaxed bg-site border border-border rounded-xl p-3">
                        The buyer pays the 3% protection fee (minimum {formatNaira(MINIMUM_PROTECTION_FEE)}). Sellers receive the agreed order amount without fee deduction upon confirmed completion.
                      </p>
                    </div>

                    {generatedTx && (
                      <div className="bg-accent/10 border border-accent/30 rounded-2xl p-5 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-accent uppercase tracking-wide">
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            <span>Payment link ready</span>
                          </span>
                          <StatusBadge status={generatedTx.status} transaction={generatedTx} size="sm" />
                        </div>

                        {/* Authoritative Server Breakdown Snapshot */}
                        <div className="bg-surface border border-border rounded-xl p-3.5 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-muted">Order</span>
                            <span className="font-semibold text-main truncate max-w-[200px]">{generatedTx.item_name}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted">Amount payable to seller</span>
                            <span className="font-semibold text-accent tabular-nums">
                              {formatNaira(Number(generatedTx.item_price || 0) + Number(generatedTx.delivery_fee || 0))}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted">Buyer protection fee</span>
                            <span className="font-medium text-main tabular-nums">
                              +{formatNaira(Number(generatedTx.protection_fee || 0))}
                            </span>
                          </div>
                          <div className="flex items-center justify-between pt-1.5 border-t border-border">
                            <span className="font-semibold text-main">Buyer total</span>
                            <span className="font-heading font-bold text-main tabular-nums">
                              {formatNaira(Number(generatedTx.total_amount || 0))}
                            </span>
                          </div>
                        </div>

                        {whatsappNotice && (
                          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                            {whatsappNotice}
                          </p>
                        )}

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            aria-label="Created buyer payment link"
                            value={getPayUrl(generatedTx.id)}
                            className="flex-1 bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main select-all min-w-0"
                          />
                          <button
                            type="button"
                            onClick={() => copyLink(generatedTx.id)}
                            className="px-3.5 py-2 bg-accent hover:opacity-95 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            {copiedId === generatedTx.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedId === generatedTx.id ? 'Copied' : 'Copy link'}</span>
                          </button>
                        </div>

                        <Link
                          href={`/pay/${generatedTx.id}`}
                          target="_blank"
                          className="w-full py-2.5 px-3 rounded-xl bg-surface hover:bg-site border border-border text-main text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <span>Open buyer checkout</span>
                          <ExternalLink className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Open Unpaid Payment Links List */}
              {openPaymentLinks.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-border">
                    <h3 className="text-sm font-heading font-semibold text-main">
                      Active payment links ({openPaymentLinks.length})
                    </h3>
                  </div>
                  <div className="divide-y divide-border">{openPaymentLinks.map(renderOrderRow)}</div>
                </div>
              )}
            </div>
          )}

          {/* ===================== SETTLEMENTS SECTION ===================== */}
          {activeSection === 'settlements' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-surface border border-border rounded-2xl p-5 space-y-1.5">
                  <p className="text-xs font-medium text-muted">Total paid</p>
                  <p className="text-2xl font-heading font-bold text-accent tabular-nums">
                    {formatNaira(metrics.confirmedSettlements)}
                  </p>
                  <p className="text-[11px] text-muted">
                    Total value of completed orders with confirmed settlement.
                  </p>
                </div>

                <div className="bg-surface border border-border rounded-2xl p-5 space-y-1.5">
                  <p className="text-xs font-medium text-muted">Settlement processing</p>
                  <p className="text-2xl font-heading font-bold text-main tabular-nums">
                    {formatNaira(metrics.processingSettlements)}
                  </p>
                  <p className="text-[11px] text-muted">
                    Transfers initiated and awaiting final confirmation (not yet counted as completed).
                  </p>
                </div>
              </div>

              <div className="bg-surface border border-border rounded-2xl overflow-hidden">
                <div className="p-5 sm:p-6 border-b border-border">
                  <h2 className="!text-base font-heading font-semibold text-main">
                    Settlement history
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    Relyvora settles each completed order individually—there is no wallet balance or manual withdrawal step.
                  </p>
                </div>

                {settlementOrders.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Landmark className="w-8 h-8 text-muted mx-auto" aria-hidden="true" />
                    <h3 className="text-sm font-heading font-semibold text-main">No settlements recorded yet</h3>
                    <p className="text-xs text-muted max-w-sm mx-auto">
                      Once a buyer confirms delivery with their six-digit release code and settlement completes, it will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border">{settlementOrders.map(renderOrderRow)}</div>
                )}
              </div>
            </div>
          )}

          {/* ===================== DISPUTES SECTION ===================== */}
          {activeSection === 'disputes' && (
            <div className="bg-surface border border-border rounded-2xl overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="!text-base font-heading font-semibold text-main">
                    Disputes ({disputeOrders.length})
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    Review active disputes, respond within 2 business days, and upload dispatch or handover evidence.
                  </p>
                </div>
                <Link
                  href="/disputes"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-accent hover:underline inline-flex items-center gap-1"
                >
                  <span>Read dispute policy</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>

              {disputeOrders.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Scale className="w-8 h-8 text-muted mx-auto" aria-hidden="true" />
                  <h3 className="text-sm font-heading font-semibold text-main">No disputes on your account</h3>
                  <p className="text-xs text-muted max-w-sm mx-auto">
                    If a delivery issue is reported on any order, it will appear here so you can respond with evidence.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border">{disputeOrders.map(renderOrderRow)}</div>
              )}
            </div>
          )}

          {/* ===================== SETTINGS SECTION ===================== */}
          {activeSection === 'settings' && (
            <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-6">
              <div className="border-b border-border pb-4">
                <h2 className="!text-lg font-heading font-semibold text-main">Account settings</h2>
                <p className="text-xs text-muted mt-0.5">
                  Your registered seller details and verification status.
                </p>
              </div>

              <dl className="divide-y divide-border text-sm">
                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <dt className="text-xs font-medium text-muted">Store name</dt>
                  <dd className="font-semibold text-main">{storeName}</dd>
                </div>
                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <dt className="text-xs font-medium text-muted">Email address</dt>
                  <dd className="font-medium text-main">{sessionEmail}</dd>
                </div>
                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <dt className="text-xs font-medium text-muted">Identity verification</dt>
                  <dd className="font-semibold text-main">
                    {kycVerified
                      ? 'Verified'
                      : gates.kycEnabled
                        ? 'Action required'
                        : 'Opens at launch'}
                  </dd>
                </div>
                <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <dt className="text-xs font-medium text-muted">Settlement bank account</dt>
                  <dd className="font-medium text-main">
                    {payoutReady ? 'Bank account linked' : 'Not yet verified'}
                  </dd>
                </div>
              </dl>

              {!accountVerified && gates.kycEnabled && (
                <div className="pt-2">
                  <Link
                    href="/vendor/onboarding"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold"
                  >
                    <span>Complete verification</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* ===================== HELP SECTION ===================== */}
          {activeSection === 'help' && (
            <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="border-b border-border pb-4">
                <h2 className="!text-lg font-heading font-semibold text-main">Seller help &amp; support</h2>
                <p className="text-xs text-muted mt-0.5">
                  Key operational guidelines for dispatching orders and completing delivery confirmation.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-site border border-border space-y-1.5">
                  <h3 className="font-heading font-semibold text-main text-sm">Dispatch deadlines</h3>
                  <p className="text-muted leading-relaxed">
                    Dispatch within 3 calendar days for same-city orders and 7 calendar days for interstate orders after payment is confirmed. Always upload courier details and dispatch proof.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-site border border-border space-y-1.5">
                  <h3 className="font-heading font-semibold text-main text-sm">Six-digit release code</h3>
                  <p className="text-muted leading-relaxed">
                    Collect the buyer six-digit confirmation code only after they inspect the delivered item. Enter it on the order page to confirm delivery and initiate settlement.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-site border border-border space-y-1.5">
                  <h3 className="font-heading font-semibold text-main text-sm">Dispute review timelines</h3>
                  <p className="text-muted leading-relaxed">
                    Counterparties have 2 business days (Mon–Fri WAT, excluding public holidays) to respond with evidence. Keep waybills, packaging photos, and delivery handover records.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-site border border-border space-y-1.5">
                  <h3 className="font-heading font-semibold text-main text-sm">Need assistance?</h3>
                  <p className="text-muted leading-relaxed">
                    Email{' '}
                    <a href="mailto:support@relyvora.com" className="text-accent font-semibold underline">
                      support@relyvora.com
                    </a>{' '}
                    with your order reference. You can also review our{' '}
                    <Link href="/terms" target="_blank" className="text-accent underline">Terms</Link>,{' '}
                    <Link href="/disputes" target="_blank" className="text-accent underline">Dispute Policy</Link>, and{' '}
                    <Link href="/prohibited-items" target="_blank" className="text-accent underline">Prohibited Items</Link>.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
