'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { getTransactionById } from '@/lib/supabase';
import { isLiveMode } from '@/lib/paymentsMode';
import { isCheckoutEnabled } from '@/lib/safetyLimits';
import { Transaction } from '@/lib/types';
import { formatNaira } from '@/lib/pricing';
import { Logo } from '@/components/brand/Logo';
import { StatusBadge } from '@/components/StatusBadge';
import { SimulatedPaymentModal } from '@/components/SimulatedPaymentModal';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import {
  ShieldCheck,
  Lock,
  CheckCircle2,
  ArrowRight,
  ShieldAlert,
  Check,
  HelpCircle,
  AlertCircle,
  Copy,
  Building2,
  RefreshCw,
  ArrowLeft,
  MessageCircle,
  Clock,
  XCircle,
} from 'lucide-react';

export default function BuyerCheckoutPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorKind, setErrorKind] = useState<'unavailable' | 'temporary' | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [isResendingWhatsapp, setIsResendingWhatsapp] = useState(false);
  const [resendWhatsappNotice, setResendWhatsappNotice] = useState<string | null>(null);
  const [resendWhatsappError, setResendWhatsappError] = useState<string | null>(null);
  const [buyerTermsAccepted, setBuyerTermsAccepted] = useState(false);
  const [buyerAgeConfirmed, setBuyerAgeConfirmed] = useState(false);
  const [isSavingConsent, setIsSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [storedReleaseCode, setStoredReleaseCode] = useState<string | null>(null);

  const liveMode = isLiveMode() || transaction?.payments_mode === 'live';

  useEffect(() => {
    if (liveMode) {
      setStoredReleaseCode(null);
      return;
    }
    if (typeof window !== 'undefined' && id) {
      const cached = localStorage.getItem(`relyvora_buyer_escrow_${id}`);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed.releaseCode) {
            setStoredReleaseCode(parsed.releaseCode);
          }
        } catch {
          // ignore
        }
      }
    }
  }, [id, liveMode]);

  const loadTransaction = async () => {
    if (!id) return;
    setIsLoading(true);
    setErrorKind(null);
    try {
      const { data, status, code, transactionPreview } = await getTransactionById(id);
      if (data) {
        setTransaction(data);
        if (data.buyer_terms_accepted_at) {
          setBuyerTermsAccepted(true);
        }
        if ((data as any).buyer_age_confirmed) {
          setBuyerAgeConfirmed(true);
        }
      } else if (code === 'AUTH_REQUIRED' && transactionPreview?.status) {
        router.push(`/order/${encodeURIComponent(id)}`);
      } else if (code === 'TEMPORARILY_UNAVAILABLE' || (typeof status === 'number' && status >= 500)) {
        setErrorKind('temporary');
      } else {
        setErrorKind('unavailable');
      }
    } catch {
      setErrorKind('temporary');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadTransaction();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, router]);

  // Real-time polling for incoming bank transfer and WhatsApp confirmation status
  useEffect(() => {
    if (!id || !transaction || transaction.status !== 'AWAITING_PAYMENT') return;

    const interval = setInterval(async () => {
      const { data, code, transactionPreview } = await getTransactionById(id);
      if (data) {
        if (
          data.status !== transaction.status ||
          data.buyer_phone_verified !== transaction.buyer_phone_verified ||
          data.whatsapp_blocked !== transaction.whatsapp_blocked
        ) {
          setTransaction(data);
        }
        if (data.status === 'FUNDS_LOCKED') {
          router.push(`/order/${data.id}?new_payment=true`);
        }
      } else if (code === 'AUTH_REQUIRED' && transactionPreview?.status === 'FUNDS_LOCKED') {
        router.push(`/order/${encodeURIComponent(id)}?new_payment=true`);
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [
    id,
    transaction?.status,
    transaction?.buyer_phone_verified,
    transaction?.whatsapp_blocked,
    router,
  ]);

  const submitBuyerConsent = async (termsChecked: boolean, ageChecked: boolean) => {
    setBuyerTermsAccepted(termsChecked);
    setBuyerAgeConfirmed(ageChecked);
    setConsentError(null);
    if (!termsChecked || !ageChecked || !transaction) return;

    setIsSavingConsent(true);
    try {
      const res = await fetch(`/api/escrow/${encodeURIComponent(transaction.id)}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'accept_terms',
          acceptedTerms: true,
          buyerAgeConfirmed: true,
          privacyAcknowledged: true,
        }),
      });
      const json = await res.json();
      if (json.success && json.acceptedAt) {
        setTransaction((prev) =>
          prev
            ? {
                ...prev,
                buyer_terms_accepted_at: json.acceptedAt,
                buyer_terms_version: json.termsVersion,
                buyer_age_confirmed: true,
                virtual_account_number: json.virtual_account_number || prev.virtual_account_number,
                virtual_bank_name: json.virtual_bank_name || prev.virtual_bank_name,
                virtual_account_name: json.virtual_account_name || prev.virtual_account_name,
              }
            : prev
        );
      } else if (!json.success) {
        setConsentError(json.error || 'Could not record consent.');
      }
    } catch (err: any) {
      setConsentError(err?.message || 'Network error saving terms consent.');
    } finally {
      setIsSavingConsent(false);
    }
  };

  const handleSandboxConfirmOrder = async () => {
    if (liveMode || !transaction) return;
    setIsSavingConsent(true);
    setConsentError(null);
    try {
      const res = await fetch(`/api/escrow/${encodeURIComponent(transaction.id)}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sandbox_confirm_phone' }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setTransaction((prev) =>
          prev
            ? {
                ...prev,
                buyer_phone_verified: true,
              }
            : prev
        );
      } else {
        setConsentError(json.error || 'Could not confirm order in test mode.');
      }
    } catch (err: any) {
      setConsentError(err?.message || 'Network error confirming test order.');
    } finally {
      setIsSavingConsent(false);
    }
  };

  const handleConfirmPayment = async (method: string) => {
    if (!transaction) return;
    if ((!buyerTermsAccepted || !buyerAgeConfirmed) && !transaction.buyer_terms_accepted_at) {
      setConsentError('Please accept the Terms and confirm you are 18+ before paying.');
      return;
    }

    try {
      const res = await fetch('/api/escrow/confirm-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: transaction.id,
          paymentMethod: method,
        }),
      });

      const json = await res.json();
      if (json.success && json.transaction) {
        const code = json.sandbox_release_code || '';
        const token = json.buyer_auth_token || '';

        if (typeof window !== 'undefined' && code) {
          localStorage.setItem(
            `relyvora_buyer_escrow_${transaction.id}`,
            JSON.stringify({
              transactionId: transaction.id,
              releaseCode: code,
              authToken: token,
              timestamp: Date.now(),
            })
          );
        }

        setStoredReleaseCode(code);
        setTransaction(json.transaction);
        setIsPaymentModalOpen(false);

        router.push(`/order/${transaction.id}?new_payment=true&code=${code}`);
      } else {
        alert(`Payment error: ${json.error || 'Failed to process payment'}`);
      }
    } catch (err: any) {
      alert(`Network error during payment confirmation: ${err.message}`);
    }
  };

  const handleCheckStatus = async () => {
    if (!id) return;
    setIsCheckingStatus(true);
    try {
      const { data } = await getTransactionById(id);
      if (data) {
        setTransaction(data);
        if (data.status !== 'AWAITING_PAYMENT' && data.status !== 'EXPIRED' && data.status !== 'CANCELLED') {
          router.push(`/order/${data.id}?new_payment=true`);
        }
      }
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleCopyAccount = () => {
    if (!transaction?.virtual_account_number) return;
    navigator.clipboard.writeText(transaction.virtual_account_number);
    setCopiedAccount(true);
    setTimeout(() => setCopiedAccount(false), 2000);
  };

  const handleResendWhatsapp = async () => {
    if (!transaction) return;
    setIsResendingWhatsapp(true);
    setResendWhatsappNotice(null);
    setResendWhatsappError(null);
    try {
      const res = await fetch(`/api/escrow/${encodeURIComponent(transaction.id)}/resend-whatsapp`, {
        method: 'POST',
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setResendWhatsappNotice(
          `Confirmation sent on WhatsApp to ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'your number'}. Tap "Confirm this is me" in WhatsApp.`
        );
      } else {
        setResendWhatsappError(json.error || 'Could not re-send WhatsApp confirmation message.');
      }
    } catch (err: any) {
      setResendWhatsappError(err?.message || 'Network error re-sending WhatsApp confirmation.');
    } finally {
      setIsResendingWhatsapp(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-4">
        <div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-sm font-medium text-muted">Loading secure checkout...</p>
      </div>
    );
  }

  if (errorKind || !transaction) {
    const isTemporary = errorKind === 'temporary';
    return (
      <div className="max-w-md mx-auto my-10 sm:my-16 px-4 w-full">
        <div className="p-6 sm:p-8 bg-surface rounded-3xl border border-border text-center space-y-4 shadow-card">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg sm:text-xl font-heading font-semibold text-main">
              {isTemporary ? 'Payment link temporarily unavailable' : 'Payment link unavailable'}
            </h1>
            <p className="text-xs sm:text-sm text-muted leading-relaxed">
              {isTemporary
                ? "We couldn't load this payment link right now. Please try again in a moment or contact support if the issue continues."
                : "We couldn't open this payment link. Please check the link or contact the seller for assistance."}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-2">
            {isTemporary ? (
              <button
                type="button"
                onClick={loadTransaction}
                className="px-5 py-2.5 bg-accent hover:opacity-90 text-white text-xs sm:text-sm font-semibold rounded-xl transition-opacity cursor-pointer"
              >
                Try again
              </button>
            ) : (
              <Link
                href="/"
                className="px-5 py-2.5 bg-accent hover:opacity-90 text-white text-xs sm:text-sm font-semibold rounded-xl transition-opacity text-center"
              >
                Return to Relyvora
              </Link>
            )}
            <a
              href="mailto:support@relyvora.com"
              className="px-5 py-2.5 bg-site hover:bg-border/30 text-main border border-border text-xs sm:text-sm font-semibold rounded-xl transition-colors text-center"
            >
              Contact support
            </a>
          </div>
        </div>
      </div>
    );
  }

  const isExpired = transaction.status === 'EXPIRED';
  const isCancelled = transaction.status === 'CANCELLED';
  const isAlreadyPaid = !isExpired && !isCancelled && transaction.status !== 'AWAITING_PAYMENT';
  const consentRecorded =
    (buyerTermsAccepted && buyerAgeConfirmed) ||
    Boolean(transaction.buyer_terms_accepted_at && (transaction as any).buyer_age_confirmed !== false);
  const sellerSubtotal =
    Number(transaction.item_price || 0) + Number(transaction.delivery_fee || 0);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-9 space-y-5 w-full">
      {/* Main 2-Column Desktop / Single-Column Mobile Checkout Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* LEFT COLUMN: Order Summary & Desktop Protection Guide */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-surface rounded-2xl sm:rounded-3xl border border-border shadow-xs overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-border bg-site/60 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Logo variant="symbol" height={26} withLink={false} />
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold text-muted block">
                    Seller
                  </span>
                  <span className="text-xs sm:text-sm font-semibold text-main truncate block">
                    {transaction.vendor_handle}
                  </span>
                </div>
              </div>
              <StatusBadge status={transaction.status} transaction={transaction} size="sm" />
            </div>

            <div className="p-4 sm:p-6 space-y-4">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted block mb-1">
                  Order Details
                </span>
                <h1 className="text-lg sm:text-2xl font-heading font-bold text-main tracking-tight">
                  {transaction.item_name}
                </h1>
                {transaction.buyer_notes && (
                  <p className="text-xs text-muted mt-1 leading-relaxed">
                    Note: {transaction.buyer_notes}
                  </p>
                )}
              </div>

              {/* Clean Payment Breakdown */}
              <div className="bg-site border border-border rounded-2xl p-3.5 sm:p-4 space-y-2">
                <div className="flex items-center justify-between text-xs sm:text-sm text-muted">
                  <span>Item price</span>
                  <span className="font-semibold text-main font-heading tabular-nums">
                    {formatNaira(Number(transaction.item_price))}
                  </span>
                </div>

                {Number(transaction.delivery_fee || 0) > 0 && (
                  <div className="flex items-center justify-between text-xs sm:text-sm text-muted">
                    <span>Delivery charges</span>
                    <span className="font-semibold text-main font-heading tabular-nums">
                      {formatNaira(Number(transaction.delivery_fee))}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between text-xs sm:text-sm text-muted pt-2 border-t border-border">
                  <span>Amount payable to seller</span>
                  <span className="font-semibold text-main font-heading tabular-nums">
                    {formatNaira(sellerSubtotal)}
                  </span>
                </div>

                <div className="flex items-start justify-between gap-2 text-xs sm:text-sm text-muted">
                  <div>
                    <span className="flex items-center gap-1 font-medium text-main">
                      <span>Buyer protection fee (3%)</span>
                      <span title="3% buyer protection fee (minimum ₦500), paid by the buyer">
                        <HelpCircle className="w-3.5 h-3.5 text-muted" />
                      </span>
                    </span>
                    <p className="text-[11px] text-muted">Paid by buyer (minimum ₦500)</p>
                  </div>
                  <span className="font-semibold text-accent font-heading tabular-nums shrink-0">
                    +{formatNaira(Number(transaction.protection_fee))}
                  </span>
                </div>

                <div className="pt-2.5 border-t border-border flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-xs sm:text-sm font-bold text-main block">
                      Total payable by buyer
                    </span>
                    <span className="text-[11px] text-muted">
                      Valid until{' '}
                      {transaction.expires_at
                        ? new Date(transaction.expires_at).toLocaleString('en-NG', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        : '24 hours from creation'}
                    </span>
                  </div>
                  <span className="text-lg sm:text-2xl font-heading font-bold tabular-nums text-main">
                    {formatNaira(Number(transaction.total_amount))}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Desktop How Protection Works Card */}
          <div className="hidden lg:block bg-surface rounded-3xl border border-border p-5 space-y-3.5 shadow-xs">
            <h2 className="text-xs font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-accent" />
              <span>How Relyvora Protects This Order</span>
            </h2>
            <ol className="space-y-3">
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-xs mt-0.5">
                  1
                </span>
                <div className="text-xs text-muted leading-relaxed">
                  <strong className="text-main block">Payment held before dispatch</strong>
                  Your bank transfer is held securely. The seller does not receive payout until delivery is verified.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-xs mt-0.5">
                  2
                </span>
                <div className="text-xs text-muted leading-relaxed">
                  <strong className="text-main block">Inspect at delivery</strong>
                  Check your package when the dispatch rider arrives before authorising settlement.
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-xs mt-0.5">
                  3
                </span>
                <div className="text-xs text-muted leading-relaxed">
                  <strong className="text-main block">Authorise with a six-digit code</strong>
                  Share your private six-digit release code only after checking the items. Giving the code releases the money.
                </div>
              </li>
            </ol>
          </div>
        </div>

        {/* RIGHT COLUMN: Payment / Consent / Bank Transfer Action Panel */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-surface rounded-2xl sm:rounded-3xl border border-border shadow-xs p-5 sm:p-7 space-y-5">
            {/* Terminal Unpaid States (EXPIRED / CANCELLED) */}
            {isExpired ? (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2.5">
                <Clock className="w-8 h-8 text-amber-700 mx-auto" />
                <h2 className="text-base font-heading font-semibold text-main">Payment Link Expired</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed">
                  This unpaid payment link expired and its temporary virtual bank account has been closed. Ask {transaction.vendor_handle} for a fresh payment link before transferring any funds.
                </p>
              </div>
            ) : isCancelled ? (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-2.5">
                <XCircle className="w-8 h-8 text-rose-700 mx-auto" />
                <h2 className="text-base font-heading font-semibold text-main">Order Cancelled</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed">
                  This order was cancelled ({transaction.cancellation_reason || 'pre-dispatch seller cancellation'}). Do not transfer funds to any closed account.
                </p>
              </div>
            ) : isAlreadyPaid ? (
              !liveMode && storedReleaseCode ? (
                <div className="bg-surface border-2 border-accent/35 rounded-2xl p-6 text-center space-y-4">
                  <div className="w-12 h-12 rounded-full bg-accent/15 text-accent flex items-center justify-center mx-auto border border-accent/30">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5">
                    <span className="inline-block text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
                      Test code: in live mode this is sent by WhatsApp.
                    </span>
                    <h2 className="text-lg sm:text-xl font-heading font-bold text-main pt-1">
                      Your Six-Digit Delivery Release Code
                    </h2>
                    <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                      Give the code to the dispatch rider only after you have opened the package and checked the items.
                    </p>
                  </div>
                  <div className="py-1">
                    <div className="bg-site border-2 border-dashed border-accent rounded-xl py-3 px-6 inline-block font-heading tabular-nums text-3xl font-bold tracking-widest text-accent select-all">
                      {storedReleaseCode}
                    </div>
                  </div>
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-left flex items-start gap-2.5 text-xs text-amber-900 max-w-md mx-auto">
                    <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>Giving the code releases the money.</strong> Keep this code private until inspection at delivery.
                    </span>
                  </div>
                  <div className="pt-1">
                    <Link
                      href={`/order/${transaction.id}?code=${storedReleaseCode}`}
                      className="inline-flex items-center gap-1.5 px-6 py-3 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-xs sm:text-sm transition-opacity shadow-card"
                    >
                      <span>Open Order Tracker</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="bg-surface border-2 border-accent/35 rounded-2xl p-6 text-center space-y-4">
                  <div className="w-12 h-12 rounded-full bg-accent/15 text-accent flex items-center justify-center mx-auto border border-accent/30">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div className="space-y-2">
                    <span className="inline-block text-[11px] font-semibold uppercase tracking-wider text-accent bg-accent/10 border border-accent/20 px-3 py-0.5 rounded-full">
                      Payment Confirmed &amp; Held
                    </span>
                    <h2 className="text-lg sm:text-xl font-heading font-bold text-main">
                      {liveMode
                        ? `Your release code was sent to ${transaction.buyer_phone_masked || 'your WhatsApp number'}`
                        : 'Protected order funded in test mode'}
                    </h2>
                    <p className="text-xs sm:text-sm text-muted max-w-md mx-auto leading-relaxed">
                      Give the code to the dispatch rider only after you have opened the package and checked the items.
                    </p>
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-left flex items-start gap-2.5 text-xs text-amber-900 max-w-md mx-auto">
                      <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        <strong>Giving the code releases the money.</strong>{' '}
                        {liveMode
                          ? 'The release code is sent only to the buyer — never share it before inspecting your package.'
                          : 'Test code: in live mode this is sent by WhatsApp. Open the order tracker below to manage delivery.'}
                      </span>
                    </div>
                  </div>
                  <Link
                    href={`/order/${transaction.id}`}
                    className="w-full py-3.5 px-4 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-opacity shadow-card"
                  >
                    <span>Go to Order Tracker</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              )
            ) : !isCheckoutEnabled() ? (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-amber-700 mx-auto" />
                <h2 className="text-base font-heading font-semibold text-main">Checkout Temporarily Paused</h2>
                <p className="text-xs sm:text-sm text-muted">
                  Payment collection is temporarily paused for maintenance. Please try again shortly or contact your seller.
                </p>
              </div>
            ) : transaction.whatsapp_blocked ? (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-2.5">
                <ShieldAlert className="w-8 h-8 text-rose-700 mx-auto" />
                <h2 className="text-base font-heading font-semibold text-main">Order Blocked</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed">
                  This payment link has been blocked because the recipient reported &quot;Not me&quot; or opted out on WhatsApp. Bank transfer details are unavailable.
                </p>
              </div>
            ) : !transaction.buyer_phone_verified ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-heading font-bold text-main">
                      {liveMode
                        ? 'Confirm your WhatsApp number to continue'
                        : 'Confirm your order to view test payment details'}
                    </h2>
                    <p className="text-xs sm:text-sm text-muted leading-relaxed">
                      {!liveMode
                        ? 'Test mode is active — no real money moves. Confirm this order below to view your test virtual bank account details.'
                        : transaction.has_buyer_phone
                          ? `For your security, open WhatsApp on ${transaction.buyer_phone_masked || 'your number'} and tap "Confirm this is me" before viewing the bank transfer details.`
                          : 'This payment link requires a verified WhatsApp number from your seller before bank transfer details can be shown.'}
                    </p>
                  </div>
                </div>

                {resendWhatsappNotice && (
                  <div role="status" className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900">
                    {resendWhatsappNotice}
                  </div>
                )}

                {resendWhatsappError && (
                  <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800">
                    {resendWhatsappError}
                  </div>
                )}

                {consentError && (
                  <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800">
                    {consentError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  {!liveMode && (
                    <button
                      type="button"
                      onClick={handleSandboxConfirmOrder}
                      disabled={isSavingConsent}
                      data-testid="sandbox-confirm-order-btn"
                      className="flex-1 py-3 px-4 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-50 shadow-card"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isSavingConsent ? 'Confirming test order...' : 'Confirm order (Test mode)'}</span>
                    </button>
                  )}
                  {transaction.has_buyer_phone && (
                    <button
                      type="button"
                      onClick={handleResendWhatsapp}
                      disabled={isResendingWhatsapp}
                      className={`flex-1 py-3 px-4 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-50 ${
                        liveMode
                          ? 'bg-accent hover:opacity-90 text-white shadow-card'
                          : 'bg-surface hover:bg-site border border-border text-main'
                      }`}
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>{isResendingWhatsapp ? 'Sending on WhatsApp...' : 'Re-send WhatsApp confirmation'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCheckStatus}
                    disabled={isCheckingStatus}
                    className="flex-1 py-3 px-4 rounded-xl bg-surface hover:bg-site border border-border text-main font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-accent ${isCheckingStatus ? 'animate-spin' : ''}`} />
                    <span>{isCheckingStatus ? 'Checking...' : 'Refresh status'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="border-b border-border pb-4">
                  <h2 className="text-lg font-heading font-bold text-main">
                    Complete Your Protected Payment
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    No buyer account is needed. Confirm the order terms below to reveal your dedicated bank transfer details.
                  </p>
                </div>

                {/* Mandatory Buyer Terms, Age Eligibility & Privacy Notice Gate */}
                <div className="bg-site border border-border rounded-2xl p-4 space-y-3">
                  <label htmlFor="buyerTermsConsent" className="flex items-start gap-2.5 cursor-pointer text-xs text-main">
                    <input
                      id="buyerTermsConsent"
                      type="checkbox"
                      checked={buyerTermsAccepted || Boolean(transaction.buyer_terms_accepted_at)}
                      disabled={isSavingConsent}
                      onChange={(e) => submitBuyerConsent(e.target.checked, buyerAgeConfirmed)}
                      className="mt-0.5 h-4 w-4 rounded border-border text-accent focus:ring-accent shrink-0 cursor-pointer"
                    />
                    <span className="leading-relaxed">
                      I agree to Relyvora&apos;s{' '}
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

                  <label htmlFor="buyerAgeEligibility" className="flex items-start gap-2.5 cursor-pointer text-xs text-main">
                    <input
                      id="buyerAgeEligibility"
                      type="checkbox"
                      checked={buyerAgeConfirmed || Boolean((transaction as any).buyer_age_confirmed)}
                      disabled={isSavingConsent}
                      onChange={(e) => submitBuyerConsent(buyerTermsAccepted, e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-border text-accent focus:ring-accent shrink-0 cursor-pointer"
                    />
                    <span className="leading-relaxed">
                      I confirm that I am at least 18 years old and legally able to enter this transaction.
                    </span>
                  </label>

                  <p className="text-[11px] text-muted leading-relaxed pt-2 border-t border-border">
                    <strong className="text-main">Privacy Notice:</strong> Relyvora processes your WhatsApp number, order details, and verification logs to deliver this protected transaction in accordance with our{' '}
                    <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                      Privacy Policy
                    </Link>
                    .
                  </p>

                  {consentError && (
                    <p role="alert" className="text-xs text-rose-700 font-medium">{consentError}</p>
                  )}
                </div>

                {!consentRecorded ? (
                  <div className="bg-site border border-dashed border-border rounded-2xl p-5 text-center text-xs text-muted">
                    Confirm both checkboxes above to display your dedicated bank transfer details.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {(liveMode || transaction.virtual_account_number) && (
                      <div className="bg-surface text-main rounded-2xl p-5 space-y-4 border border-border shadow-xs">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <Building2 className="w-5 h-5 text-accent" />
                            <span className="text-xs font-bold uppercase tracking-wider text-accent">
                              {liveMode ? 'Dedicated Bank Transfer Account' : 'Test Virtual Bank Account'}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-accent/10 text-accent border border-accent/20">
                            <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />
                            <span>Awaiting Transfer</span>
                          </span>
                        </div>

                        <div className="space-y-3 bg-site border border-border rounded-xl p-4">
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="text-muted font-medium">Bank</span>
                            <span className="font-semibold text-main">{transaction.virtual_bank_name || 'Providus Bank'}</span>
                          </div>

                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="text-muted font-medium">Account Name</span>
                            <span className="font-semibold text-main truncate max-w-[220px]">
                              {transaction.virtual_account_name || `Relyvora / ${transaction.vendor_handle}`}
                            </span>
                          </div>

                          <div className="pt-2.5 border-t border-border flex items-center justify-between gap-3">
                            <div>
                              <span className="text-[11px] text-muted font-medium block">Account Number</span>
                              <span className="text-2xl font-bold font-heading tabular-nums tracking-widest text-accent select-all">
                                {transaction.virtual_account_number || 'Generating...'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={handleCopyAccount}
                              disabled={!transaction.virtual_account_number}
                              className="px-3.5 py-2 bg-accent hover:opacity-90 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50"
                            >
                              {copiedAccount ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>

                          <div className="pt-2.5 border-t border-border flex items-center justify-between gap-3">
                            <span className="text-xs text-muted font-medium">Exact Transfer Amount</span>
                            <span className="text-base font-bold font-heading tabular-nums text-main">
                              {formatNaira(Number(transaction.total_amount))}
                            </span>
                          </div>

                          <div className="pt-2.5 border-t border-border flex items-center justify-between gap-3 text-xs">
                            <span className="text-muted font-medium">Link Expiry</span>
                            <span className="font-heading tabular-nums font-medium text-main text-right">
                              {transaction.expires_at
                                ? new Date(transaction.expires_at).toLocaleString('en-NG', {
                                    dateStyle: 'medium',
                                    timeStyle: 'short',
                                  })
                                : transaction.created_at
                                  ? `${new Date(new Date(transaction.created_at).getTime() + 24 * 60 * 60 * 1000).toLocaleString('en-NG', {
                                      dateStyle: 'medium',
                                      timeStyle: 'short',
                                    })} (24h window)`
                                  : '24 hours'}
                            </span>
                          </div>
                        </div>

                        <p className="text-xs text-muted leading-relaxed">
                          Pay by bank transfer from your bank app, internet banking, or USSD. Transfer the exact amount shown above.
                        </p>

                        <button
                          type="button"
                          onClick={handleCheckStatus}
                          disabled={isCheckingStatus}
                          className="w-full py-3 px-4 rounded-xl bg-site hover:bg-border/40 text-main font-semibold text-xs flex items-center justify-center gap-2 border border-border transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-accent ${isCheckingStatus ? 'animate-spin' : ''}`} />
                          <span>{isCheckingStatus ? 'Checking payment status...' : "I've Sent the Transfer — Check Status"}</span>
                        </button>
                      </div>
                    )}

                    {!liveMode && (
                      <div className="space-y-3 bg-amber-50 border border-amber-200 rounded-2xl p-4">
                        <p className="text-xs text-amber-950 font-medium leading-relaxed">
                          Test mode: confirm a test deposit below to walk through the protected order flow. No real money moves.
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsPaymentModalOpen(true)}
                          className="w-full py-3.5 px-5 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-opacity cursor-pointer"
                        >
                          <Lock className="w-4 h-4 text-white" />
                          <span>Confirm Test Payment ({formatNaira(Number(transaction.total_amount))})</span>
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-center gap-3 text-[11px] text-muted text-center flex-wrap pt-1">
                      <span className="flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-accent" />
                        Protected Custody
                      </span>
                      <span>&middot;</span>
                      <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
                      <span>&middot;</span>
                      <span>{liveMode ? 'Pay by Bank Transfer' : 'Test Mode'}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Compact Mobile Protection Summary (below primary action so mobile checkout stays focused) */}
          <details className="lg:hidden bg-surface rounded-2xl border border-border p-4 text-xs text-muted">
            <summary className="font-semibold text-main cursor-pointer flex items-center gap-2 list-none">
              <ShieldCheck className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              <span>How Relyvora protects this order</span>
            </summary>
            <ol className="mt-3 pt-3 border-t border-border space-y-2.5 leading-relaxed">
              <li>
                <strong className="text-main">1. Payment held before dispatch:</strong> The seller does not receive payout until delivery is verified.
              </li>
              <li>
                <strong className="text-main">2. Inspect at delivery:</strong> Check your order when it arrives before authorising settlement.
              </li>
              <li>
                <strong className="text-main">3. Six-digit release code:</strong> Share your private code only after checking the items.
              </li>
            </ol>
          </details>
        </div>
      </div>

      {!liveMode && (
        <SimulatedPaymentModal
          isOpen={isPaymentModalOpen}
          onClose={() => setIsPaymentModalOpen(false)}
          onConfirmPayment={handleConfirmPayment}
          totalAmount={Number(transaction.total_amount)}
          itemName={transaction.item_name}
        />
      )}
    </div>
  );
}
