'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { getTransactionById } from '@/lib/supabase';
import { isLiveMode } from '@/lib/paymentsMode';
import { isCheckoutEnabled } from '@/lib/safetyLimits';
import { Transaction } from '@/lib/types';
import { formatNaira } from '@/lib/pricing';
import { formatShortOrderRef, formatWatDateTime } from '@/lib/dateFormat';
import { Logo } from '@/components/brand/Logo';
import { StatusBadge } from '@/components/StatusBadge';
import { SimulatedPaymentModal } from '@/components/SimulatedPaymentModal';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';
import { BuyerSupportModal } from '@/components/common/BuyerSupportModal';
import { AgreedProductDetailsCard } from '@/components/orders/AgreedProductDetailsCard';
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
  MessageCircle,
  Clock,
  XCircle,
  KeyRound,
  Mail,
} from 'lucide-react';

type TransferCheckFeedback =
  | { kind: 'pending'; message: string }
  | { kind: 'partial'; message: string }
  | { kind: 'excess'; message: string }
  | { kind: 'error'; message: string }
  | null;

export default function BuyerCheckoutPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [transaction, setTransaction] = useState<(Transaction & Record<string, any>) | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorKind, setErrorKind] = useState<'unavailable' | 'temporary' | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);

  const [copiedAccount, setCopiedAccount] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [copiedSandboxCode, setCopiedSandboxCode] = useState(false);

  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<TransferCheckFeedback>(null);

  const [isResendingWhatsapp, setIsResendingWhatsapp] = useState(false);
  const [resendWhatsappNotice, setResendWhatsappNotice] = useState<string | null>(null);
  const [resendWhatsappError, setResendWhatsappError] = useState<string | null>(null);

  const [buyerTermsAccepted, setBuyerTermsAccepted] = useState(false);
  const [buyerAgeConfirmed, setBuyerAgeConfirmed] = useState(false);
  const [isSavingConsent, setIsSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  // Ephemeral in-memory sandbox test code ONLY for the active buyer tab (never persisted to browser storage or URL)
  const [sessionSandboxCode, setSessionSandboxCode] = useState<string | null>(null);

  const liveMode = isLiveMode() || transaction?.payments_mode === 'live';

  // Scrub any legacy client-stored release code from browser storage immediately
  useEffect(() => {
    if (typeof window !== 'undefined' && id) {
      try {
        window.localStorage.removeItem(`relyvora_buyer_escrow_${id}`);
      } catch {
        // ignore storage restrictions
      }
    }
  }, [id]);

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

  // Background polling while awaiting bank transfer or WhatsApp confirmation
  useEffect(() => {
    if (!id || !transaction || transaction.status !== 'AWAITING_PAYMENT') return;

    const interval = setInterval(async () => {
      try {
        const { data, code, transactionPreview } = await getTransactionById(id);
        if (data) {
          const changed =
            data.status !== transaction.status ||
            data.buyer_phone_verified !== transaction.buyer_phone_verified ||
            data.whatsapp_blocked !== transaction.whatsapp_blocked ||
            Number(data.amount_paid || 0) !== Number(transaction.amount_paid || 0);
          if (changed) {
            setTransaction(data);
          }
        } else if (code === 'AUTH_REQUIRED' && transactionPreview?.status === 'FUNDS_LOCKED') {
          router.push(`/order/${encodeURIComponent(id)}`);
        }
      } catch {
        // Silent background poll retry
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [
    id,
    transaction?.status,
    transaction?.buyer_phone_verified,
    transaction?.whatsapp_blocked,
    transaction?.amount_paid,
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
        setConsentError(json.error || 'Could not record your acceptance. Please try again.');
      }
    } catch {
      setConsentError('Network error while saving your acceptance. Please try again.');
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
    } catch {
      setConsentError('Network error confirming test order.');
    } finally {
      setIsSavingConsent(false);
    }
  };

  // Sandbox-only confirmation handler — never writes codes to URLs or browser storage
  const handleConfirmPayment = async (method: string) => {
    if (!transaction || liveMode) return;
    if ((!buyerTermsAccepted || !buyerAgeConfirmed) && !transaction.buyer_terms_accepted_at) {
      setConsentError('Please accept the Terms and confirm you are 18+ before continuing.');
      return;
    }

    const res = await fetch('/api/escrow/confirm-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactionId: transaction.id,
        paymentMethod: method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'SANDBOX_VIRTUAL_NUBAN',
      }),
    });

    const json = await res.json();
    if (!res.ok || !json.success || !json.transaction) {
      throw new Error(json.error || 'Failed to confirm test bank transfer.');
    }

    setSessionSandboxCode(!liveMode && json.sandbox_release_code ? String(json.sandbox_release_code) : null);
    setTransaction(json.transaction);
    setStatusFeedback(null);
    setIsPaymentModalOpen(false);
  };

  // Strict read-only status check — NEVER confirms payment without verified backend evidence
  const handleCheckStatus = async () => {
    if (!id) return;
    setIsCheckingStatus(true);
    setStatusFeedback(null);
    try {
      const { data, status, code, transactionPreview } = await getTransactionById(id);
      if (data) {
        setTransaction(data);
        const total = Number(data.total_amount || 0);
        const paid = Number(data.amount_paid || 0);
        const excess = Number(data.excess_amount || 0);

        if (data.status === 'EXPIRED' || data.status === 'CANCELLED') {
          setStatusFeedback(null);
        } else if (data.status !== 'AWAITING_PAYMENT') {
          if (excess > 0 || paid > total) {
            setStatusFeedback({
              kind: 'excess',
              message: `Payment confirmed. An excess transfer of ${formatNaira(excess || Math.max(0, paid - total))} was recorded for refund handling.`,
            });
          } else {
            setStatusFeedback(null);
          }
        } else if (paid > 0 && paid < total) {
          const remaining = Math.max(0, total - paid);
          setStatusFeedback({
            kind: 'partial',
            message: `Partial transfer of ${formatNaira(paid)} received. Transfer the remaining ${formatNaira(remaining)} to complete payment.`,
          });
        } else {
          setStatusFeedback({
            kind: 'pending',
            message:
              'Payment confirmation pending. We have not received bank settlement confirmation yet — transfers typically settle within a few moments. Tap again shortly to re-check.',
          });
        }
      } else if (code === 'AUTH_REQUIRED' && transactionPreview?.status) {
        router.push(`/order/${encodeURIComponent(id)}`);
      } else if (code === 'TEMPORARILY_UNAVAILABLE' || (typeof status === 'number' && status >= 500)) {
        setStatusFeedback({
          kind: 'error',
          message: 'Temporary payment verification issue. Please wait a moment and tap "I\'ve made the transfer" again.',
        });
      } else {
        setStatusFeedback({
          kind: 'error',
          message: 'We could not verify payment status right now. Please try again shortly.',
        });
      }
    } catch {
      setStatusFeedback({
        kind: 'error',
        message: 'Temporary network error while checking payment status. Please try again.',
      });
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleCopyAccount = async () => {
    if (!transaction?.virtual_account_number) return;
    try {
      await navigator.clipboard.writeText(transaction.virtual_account_number);
      setCopiedAccount(true);
      setTimeout(() => setCopiedAccount(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyAmount = async () => {
    if (!transaction?.total_amount) return;
    try {
      await navigator.clipboard.writeText(String(Number(transaction.total_amount)));
      setCopiedAmount(true);
      setTimeout(() => setCopiedAmount(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopySandboxCode = async () => {
    if (!sessionSandboxCode) return;
    try {
      await navigator.clipboard.writeText(sessionSandboxCode);
      setCopiedSandboxCode(true);
      setTimeout(() => setCopiedSandboxCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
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
          `Confirmation sent on WhatsApp to ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'your number'}. Tap Continue in WhatsApp to confirm this order.`
        );
      } else {
        setResendWhatsappError(json.error || 'Could not re-send WhatsApp confirmation.');
      }
    } catch {
      setResendWhatsappError('Network error re-sending WhatsApp confirmation.');
    } finally {
      setIsResendingWhatsapp(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-[65vh] flex flex-col items-center justify-center p-4 text-center">
        <div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-sm font-medium text-muted">Loading protected checkout...</p>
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
                className="px-5 py-2.5 bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold rounded-xl transition-opacity cursor-pointer"
              >
                Try again
              </button>
            ) : (
              <Link
                href="/"
                className="px-5 py-2.5 bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold rounded-xl transition-opacity text-center"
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

  const itemPrice = Number(transaction.item_price || 0);
  const deliveryFee = Number(transaction.delivery_fee || 0);
  const sellerSubtotal = itemPrice + deliveryFee;
  const protectionFee = Number(transaction.protection_fee || 0);
  const totalAmount = Number(transaction.total_amount || 0);
  const amountPaid = Number(transaction.amount_paid || 0);
  const excessAmount = Number(transaction.excess_amount || 0);
  const isPartialPayment =
    transaction.status === 'AWAITING_PAYMENT' && amountPaid > 0 && amountPaid < totalAmount;
  const remainingBalance = Math.max(0, totalAmount - amountPaid);
  const shortRef = formatShortOrderRef(transaction.id);
  const expiryDisplay = transaction.expires_at
    ? formatWatDateTime(transaction.expires_at)
    : transaction.created_at
      ? formatWatDateTime(new Date(new Date(transaction.created_at).getTime() + 24 * 60 * 60 * 1000).toISOString())
      : '24 hours from creation';

  const renderBankTransferPanel = (isSandboxPanel: boolean) => {
    const hasAccountNumber = Boolean(transaction.virtual_account_number);
    return (
      <div className="space-y-4">
        <div className="bg-site border border-border rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-wider text-accent">
                {isSandboxPanel ? 'Sandbox Bank Transfer Account' : 'Dedicated Bank Transfer Account'}
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                isPartialPayment
                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                  : 'bg-accent/10 text-accent border-accent/20'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isPartialPayment ? 'bg-amber-600' : 'bg-accent animate-pulse'
                }`}
              />
              <span>{isPartialPayment ? 'Partial payment received' : 'Awaiting payment'}</span>
            </span>
          </div>

          {isPartialPayment && (
            <div
              role="status"
              className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 space-y-1"
            >
              <p className="font-semibold">
                Partial transfer received: {formatNaira(amountPaid)} of {formatNaira(totalAmount)}
              </p>
              <p className="text-[11px] leading-relaxed">
                Transfer the remaining <strong>{formatNaira(remainingBalance)}</strong> to this same account to confirm your order.
              </p>
            </div>
          )}

          <div className="bg-surface border border-border rounded-xl divide-y divide-border">
            <div className="px-3.5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm">
              <span className="text-muted">Bank name</span>
              <span className="font-semibold text-main text-right">
                {transaction.virtual_bank_name || (isSandboxPanel ? 'Sandbox Virtual Bank' : 'Assigning bank...')}
              </span>
            </div>

            <div className="px-3.5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm">
              <span className="text-muted">Account name</span>
              <span className="font-semibold text-main text-right truncate max-w-[220px] sm:max-w-[260px]">
                {transaction.virtual_account_name || (isSandboxPanel ? `Relyvora Sandbox / ${transaction.vendor_handle}` : 'Assigning account...')}
              </span>
            </div>

            <div className="px-3.5 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] text-muted font-medium block">Account number</span>
                <span className="text-xl sm:text-2xl font-bold font-heading tabular-nums tracking-wider text-accent select-all block mt-0.5">
                  {transaction.virtual_account_number || 'Generating...'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyAccount}
                disabled={!hasAccountNumber}
                aria-label="Copy bank account number"
                className="min-h-[40px] px-3.5 py-2 bg-accent hover:opacity-95 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50 shrink-0"
              >
                {copiedAccount ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] text-muted font-medium block">
                  {isPartialPayment ? 'Remaining amount payable' : 'Exact amount payable'}
                </span>
                <span className="text-base sm:text-lg font-bold font-heading tabular-nums text-main">
                  {formatNaira(isPartialPayment ? remainingBalance : totalAmount)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyAmount}
                aria-label="Copy exact transfer amount"
                className="min-h-[36px] px-3 py-1.5 bg-site hover:bg-border/40 border border-border text-main text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {copiedAmount ? <Check className="w-3.5 h-3.5 text-accent" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5 text-muted" aria-hidden="true" />}
                <span>{copiedAmount ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="px-3.5 py-3 flex items-center justify-between gap-3 text-xs">
              <span className="text-muted">Payment deadline</span>
              <span className="font-heading tabular-nums font-medium text-main text-right">
                {expiryDisplay}
              </span>
            </div>
          </div>

          <p className="text-xs text-muted leading-relaxed">
            Pay by bank transfer from your bank app, internet banking or your bank&apos;s USSD code. Transfer the exact amount.
          </p>

          {statusFeedback && (
            <div
              role={statusFeedback.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-xl p-3.5 text-xs leading-relaxed border ${
                statusFeedback.kind === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : statusFeedback.kind === 'partial'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-surface border-border text-main'
              }`}
            >
              {statusFeedback.message}
            </div>
          )}

          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={isCheckingStatus}
            className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-surface hover:bg-border/25 text-main font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 border border-border transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 text-accent ${isCheckingStatus ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isCheckingStatus ? 'Checking transfer status...' : "I've made the transfer"}</span>
          </button>
          <p className="text-[11px] text-muted text-center">
            Checks bank settlement status automatically. Payments confirm only once funds arrive.
          </p>
        </div>

        {isSandboxPanel && (
          <div className="space-y-3 bg-amber-50 border border-amber-200 rounded-2xl p-4">
            <div className="flex items-start gap-2.5 text-xs text-amber-950">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                <strong>Sandbox mode:</strong> Use the isolated test control below to record a test bank transfer deposit without moving real money.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsPaymentModalOpen(true)}
              className="w-full min-h-[46px] py-3 px-5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-opacity cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 text-white" aria-hidden="true" />
              <span>Confirm Test Bank Transfer ({formatNaira(totalAmount)})</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-5 w-full">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* LEFT COLUMN: Focused Order Summary */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-surface rounded-2xl sm:rounded-3xl border border-border shadow-xs overflow-hidden">
            <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-border bg-site/60 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Logo variant="symbol" height={24} withLink={false} />
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-muted block">Seller</span>
                  <span className="text-xs sm:text-sm font-semibold text-main truncate block">
                    {transaction.vendor_handle}
                  </span>
                </div>
              </div>
              <StatusBadge status={transaction.status} transaction={transaction} size="sm" />
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                  <span className="font-semibold uppercase tracking-wider">Order Summary</span>
                  <span className="font-heading tabular-nums font-medium">{shortRef}</span>
                </div>
                <h1 className="text-lg sm:text-xl font-heading font-bold text-main tracking-tight">
                  {transaction.item_name}
                </h1>
                {transaction.buyer_notes && (
                  <p className="text-xs text-muted leading-relaxed">
                    Note: {transaction.buyer_notes}
                  </p>
                )}
              </div>

              {/* Authoritative Financial Breakdown */}
              <div className="bg-site border border-border rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs sm:text-sm text-muted">
                  <span>Agreed order amount</span>
                  <span className="font-semibold text-main font-heading tabular-nums">
                    {formatNaira(itemPrice)}
                  </span>
                </div>

                {deliveryFee > 0 && (
                  <div className="flex items-center justify-between text-xs sm:text-sm text-muted">
                    <span>Delivery charge</span>
                    <span className="font-semibold text-main font-heading tabular-nums">
                      {formatNaira(deliveryFee)}
                    </span>
                  </div>
                )}

                {deliveryFee > 0 && (
                  <div className="flex items-center justify-between text-xs sm:text-sm text-muted pt-2 border-t border-border">
                    <span>Amount payable to seller</span>
                    <span className="font-semibold text-main font-heading tabular-nums">
                      {formatNaira(sellerSubtotal)}
                    </span>
                  </div>
                )}

                <div className="flex items-start justify-between gap-2 text-xs sm:text-sm text-muted">
                  <div>
                    <span className="flex items-center gap-1 font-medium text-main">
                      <span>Buyer protection fee (3%)</span>
                      <span title="3% buyer protection fee (minimum ₦500), paid by the buyer">
                        <HelpCircle className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      </span>
                    </span>
                    <p className="text-[11px] text-muted">Minimum ₦500, paid by buyer</p>
                  </div>
                  <span className="font-semibold text-accent font-heading tabular-nums shrink-0">
                    +{formatNaira(protectionFee)}
                  </span>
                </div>

                <div className="pt-3 border-t border-border flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-xs sm:text-sm font-bold text-main block">
                      Total payable
                    </span>
                    <span className="text-[11px] text-muted">
                      Valid until {expiryDisplay}
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-heading font-bold tabular-nums text-main">
                    {formatNaira(totalAmount)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <AgreedProductDetailsCard
            transactionId={transaction.id}
            pricingSnapshot={transaction.pricing_snapshot}
            defaultOpen={true}
            title="Agreed product details"
          />

          {/* Desktop Concise Protection Summary */}
          <div className="hidden lg:block bg-surface rounded-3xl border border-border p-5 space-y-3.5 shadow-xs">
            <h2 className="text-xs font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-accent" aria-hidden="true" />
              <span>How Relyvora Protects This Order</span>
            </h2>
            <ol className="space-y-2.5 text-xs text-muted leading-relaxed">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-[11px] mt-0.5">
                  1
                </span>
                <span>
                  <strong className="text-main">Held before dispatch:</strong> Your bank transfer is held securely until delivery is verified.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-[11px] mt-0.5">
                  2
                </span>
                <span>
                  <strong className="text-main">Inspect on arrival:</strong> Check your package before authorising payment to the seller.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0 font-bold text-[11px] mt-0.5">
                  3
                </span>
                <span>
                  <strong className="text-main">6-digit release code:</strong> Share your private code only when satisfied. Giving the code releases the money.
                </span>
              </li>
            </ol>
          </div>
        </div>

        {/* RIGHT COLUMN: Focused Action Panel */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-surface rounded-2xl sm:rounded-3xl border border-border shadow-xs p-5 sm:p-7 space-y-5">
            {isExpired ? (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2.5">
                <Clock className="w-8 h-8 text-amber-700 mx-auto" aria-hidden="true" />
                <h2 className="text-base font-heading font-semibold text-main">Payment link expired</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-md mx-auto">
                  This unpaid payment link expired and its temporary virtual bank account has been closed. Ask {transaction.vendor_handle} for a new payment link before transferring any funds.
                </p>
              </div>
            ) : isCancelled ? (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-2.5">
                <XCircle className="w-8 h-8 text-rose-700 mx-auto" aria-hidden="true" />
                <h2 className="text-base font-heading font-semibold text-main">Order cancelled</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-md mx-auto">
                  This order was cancelled ({transaction.cancellation_reason || 'cancelled before dispatch'}). Do not transfer funds to any closed account.
                </p>
              </div>
            ) : isAlreadyPaid ? (
              /* Polished Buyer Payment Confirmation View (Section 7) */
              <div className="space-y-5">
                <div className="text-center space-y-2.5">
                  <div className="w-12 h-12 rounded-full bg-accent/15 text-accent flex items-center justify-center mx-auto border border-accent/25">
                    <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                  </div>
                  <span className="inline-block text-[11px] font-semibold uppercase tracking-wider text-accent bg-accent/10 border border-accent/20 px-3 py-0.5 rounded-full">
                    Payment Confirmed &amp; Protected
                  </span>
                  <h2 className="text-xl sm:text-2xl font-heading font-bold text-main">
                    {formatNaira(totalAmount)} received
                  </h2>
                  <p className="text-xs sm:text-sm text-muted max-w-md mx-auto leading-relaxed">
                    Your payment to <strong className="text-main">{transaction.vendor_handle}</strong> is securely held. The seller has been notified to dispatch your order.
                  </p>
                </div>

                {excessAmount > 0 && (
                  <div role="status" className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-950">
                    An excess transfer of <strong>{formatNaira(excessAmount)}</strong> was detected above the order total and is flagged for refund handling.
                  </div>
                )}

                <div className="bg-site border border-border rounded-2xl p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted">Order description</span>
                    <span className="font-semibold text-main text-right">{transaction.item_name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted">Seller</span>
                    <span className="font-semibold text-main text-right">{transaction.vendor_handle}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted">Reference</span>
                    <span className="font-heading tabular-nums font-semibold text-main">{shortRef}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted">Current status</span>
                    <StatusBadge status={transaction.status} transaction={transaction} size="sm" />
                  </div>
                  <div className="pt-2.5 border-t border-border">
                    <span className="font-semibold text-main block mb-0.5">What happens next</span>
                    <p className="text-muted leading-relaxed">
                      Wait for the seller to mark your order dispatched. When your package arrives, inspect it carefully before sharing your 6-digit release code.
                    </p>
                  </div>
                </div>

                {/* Private Release Code Guidance (Never in URL, never in browser storage) */}
                {liveMode ? (
                  <div className="bg-surface border border-accent/25 rounded-2xl p-4 space-y-2 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-main">
                      <KeyRound className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                      <span>Private 6-digit delivery release code</span>
                    </div>
                    <p className="text-muted leading-relaxed">
                      Your private release code is delivered only to {transaction.buyer_phone_masked || 'your verified WhatsApp number'}. Give the code only after inspecting your package.
                    </p>
                  </div>
                ) : (
                  <div className="bg-surface border border-accent/30 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-main">
                        <KeyRound className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                        <span>Delivery release code</span>
                      </span>
                      <span className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                        Test code: in live mode this is sent by WhatsApp.
                      </span>
                    </div>
                    {sessionSandboxCode ? (
                      <div className="flex items-center justify-between gap-3 bg-site border border-dashed border-accent rounded-xl px-4 py-3">
                        <span className="font-heading tabular-nums text-2xl sm:text-3xl font-bold tracking-widest text-accent select-all">
                          {sessionSandboxCode}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopySandboxCode}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-surface border border-border hover:bg-border/25 text-xs font-semibold text-main flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedSandboxCode ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedSandboxCode ? 'Copied' : 'Copy code'}</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-muted leading-relaxed">
                        For your security, release codes are not stored in page URLs or browser storage. Open your order tracker below if you need to issue a fresh test code.
                      </p>
                    )}
                    <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
                      <strong>Giving the code releases the money.</strong> Keep your release code private until you have opened and checked your package.
                    </p>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <Link
                    href={`/order/${transaction.id}`}
                    className="flex-1 min-h-[46px] py-3 px-5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-opacity shadow-card"
                  >
                    <span>Track your order</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setIsSupportModalOpen(true)}
                    className="min-h-[46px] py-3 px-4 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Mail className="w-4 h-4 text-muted" aria-hidden="true" />
                    <span>Contact support</span>
                  </button>
                </div>
              </div>
            ) : !isCheckoutEnabled() ? (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-amber-700 mx-auto" aria-hidden="true" />
                <h2 className="text-base font-heading font-semibold text-main">Checkout temporarily paused</h2>
                <p className="text-xs sm:text-sm text-muted">
                  Payment collection is temporarily paused for maintenance. Please try again shortly or contact the seller.
                </p>
              </div>
            ) : transaction.whatsapp_blocked ? (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-2.5">
                <ShieldAlert className="w-8 h-8 text-rose-700 mx-auto" aria-hidden="true" />
                <h2 className="text-base font-heading font-semibold text-main">Order blocked</h2>
                <p className="text-xs sm:text-sm text-muted leading-relaxed">
                  This payment link has been blocked because the recipient reported &quot;Not my order&quot; or opted out on WhatsApp. Bank transfer details are unavailable.
                </p>
              </div>
            ) : !transaction.buyer_phone_verified ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-heading font-bold text-main">
                      {liveMode
                        ? 'Confirm this order on WhatsApp to continue'
                        : 'Confirm your order to view test bank details'}
                    </h2>
                    <p className="text-xs sm:text-sm text-muted leading-relaxed">
                      {!liveMode
                        ? 'Test mode is active — no real money moves. Confirm this order below to view your sandbox virtual bank account details.'
                        : transaction.has_buyer_phone
                          ? `For your security, open WhatsApp on ${transaction.buyer_phone_masked || 'your number'} and tap "Continue" before viewing the bank transfer details.`
                          : 'This payment link requires a verified WhatsApp number from the seller before bank transfer details can be shown.'}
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
                      className="flex-1 min-h-[44px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-50 shadow-card"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>{isSavingConsent ? 'Confirming order...' : 'Confirm order (Test mode)'}</span>
                    </button>
                  )}
                  {transaction.has_buyer_phone && (
                    <button
                      type="button"
                      onClick={handleResendWhatsapp}
                      disabled={isResendingWhatsapp}
                      className={`flex-1 min-h-[44px] py-3 px-4 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-50 ${
                        liveMode
                          ? 'bg-accent hover:opacity-95 text-white shadow-card'
                          : 'bg-surface hover:bg-site border border-border text-main'
                      }`}
                    >
                      <MessageCircle className="w-4 h-4" aria-hidden="true" />
                      <span>{isResendingWhatsapp ? 'Sending on WhatsApp...' : 'Re-send WhatsApp confirmation'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCheckStatus}
                    disabled={isCheckingStatus}
                    className="flex-1 min-h-[44px] py-3 px-4 rounded-xl bg-surface hover:bg-site border border-border text-main font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-accent ${isCheckingStatus ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>{isCheckingStatus ? 'Checking...' : 'Refresh status'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="border-b border-border pb-4">
                  <h2 className="text-lg font-heading font-bold text-main">
                    Pay by Bank Transfer
                  </h2>
                  <p className="text-xs text-muted mt-0.5 leading-relaxed">
                    No buyer sign-up required. Confirm the order terms below to reveal your dedicated bank transfer details.
                  </p>
                </div>

                {/* Mandatory Legal Acceptance Gate */}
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
                    <strong className="text-main">Privacy Notice:</strong> Relyvora processes your WhatsApp number, order details, and verification logs to protect this transaction in accordance with our{' '}
                    <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-accent font-semibold underline">
                      Privacy Policy
                    </Link>
                    .
                  </p>

                  {consentError && (
                    <p role="alert" className="text-xs text-rose-700 font-medium">
                      {consentError}
                    </p>
                  )}
                </div>

                {!consentRecorded ? (
                  <div className="bg-site border border-dashed border-border rounded-2xl p-5 text-center text-xs text-muted">
                    Accept both checkboxes above to display your dedicated bank transfer details.
                  </div>
                ) : liveMode ? (
                  renderBankTransferPanel(false)
                ) : (
                  renderBankTransferPanel(true)
                )}

                {/* Footer trust + support row */}
                <div className="flex items-center justify-between gap-3 text-[11px] text-muted flex-wrap pt-2 border-t border-border">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                      <span>Protected bank transfer</span>
                    </span>
                    <span>&middot;</span>
                    <AnchorBrandText>Payments powered by Anchor</AnchorBrandText>
                  </div>
                  <a
                    href="mailto:support@relyvora.com"
                    className="inline-flex items-center gap-1 font-semibold text-main hover:text-accent transition-colors"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Need help?</span>
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Compact Mobile Protection Summary */}
          <details className="lg:hidden bg-surface rounded-2xl border border-border p-4 text-xs text-muted">
            <summary className="font-semibold text-main cursor-pointer flex items-center justify-between gap-2 list-none">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                <span>How Relyvora protects this order</span>
              </span>
              <span className="text-[11px] text-accent font-semibold">Details</span>
            </summary>
            <ol className="mt-3 pt-3 border-t border-border space-y-2.5 leading-relaxed">
              <li>
                <strong className="text-main">1. Held before dispatch:</strong> Your bank transfer is held securely until delivery is verified.
              </li>
              <li>
                <strong className="text-main">2. Inspect on arrival:</strong> Check your order when it arrives before authorising settlement.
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
          totalAmount={totalAmount}
          itemName={transaction.item_name}
          bankName={transaction.virtual_bank_name}
          accountName={transaction.virtual_account_name}
          accountNumber={transaction.virtual_account_number}
        />
      )}
      <BuyerSupportModal
        isOpen={isSupportModalOpen}
        onClose={() => setIsSupportModalOpen(false)}
        orderId={transaction?.id || id}
        orderStatus={transaction?.status || null}
        itemName={transaction?.item_name || null}
      />
    </div>
  );
}
