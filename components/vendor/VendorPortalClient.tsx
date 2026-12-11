'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  supabase,
  getTransactions,
} from '@/lib/supabase';
import { Transaction } from '@/lib/types';
import { calculatePricing, formatNaira, MINIMUM_PROTECTION_FEE } from '@/lib/pricing';
import { isExplicitSandboxUiMode } from '@/lib/appUrls';
import { StatusBadge } from '@/components/StatusBadge';
import { Logo } from '@/components/brand/Logo';
import { SellerAuthScreen } from '@/components/auth/SellerAuthScreen';
import { SellerWelcomeTour } from '@/components/vendor/SellerWelcomeTour';
import { VendorSecuritySettings } from '@/components/vendor/VendorSecuritySettings';
import { BuyerSupportModal } from '@/components/common/BuyerSupportModal';
import { RelyvoraAiDrawer } from '@/components/ai/RelyvoraAiDrawer';
import {
  ProductDetailsBuilder,
  EMPTY_PRODUCT_DETAILS_DRAFT,
  type ProductDetailsDraft,
} from '@/components/vendor/ProductDetailsBuilder';
import { sanitizeOtpDigits } from '@/lib/emailOtpAuth';
import type { VendorGateSnapshot } from '@/lib/launchGates';
import type { WelcomeTourState } from '@/lib/welcomeTour';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  HelpCircle,
  Home,
  Info,
  Landmark,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MoreHorizontal,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Truck,
  X,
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
  welcomeTour?: WelcomeTourState;
  security?: {
    passwordConfigured: boolean;
    passwordUpdatedAt: string | null;
    mfaEnrolled: boolean;
    currentAal: 'aal1' | 'aal2';
    nextAal: 'aal1' | 'aal2';
    mfaChallengeRequired: boolean;
    needsPasswordMigration: boolean;
  };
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [orderFilter, setOrderFilter] = useState<'all' | 'attention' | 'active' | 'completed' | 'closed'>('all');
  const [orderQuery, setOrderQuery] = useState('');

  // First-time seller welcome tour state
  const [welcomeTourOpen, setWelcomeTourOpen] = useState(false);
  const [welcomeTourReplay, setWelcomeTourReplay] = useState(false);
  const [welcomeTourSaving, setWelcomeTourSaving] = useState(false);
  const [sellerSupportOpen, setSellerSupportOpen] = useState(false);
  const [sellerAiOpen, setSellerAiOpen] = useState(false);
  const tourAutoEvaluatedRef = useRef(false);

  // MFA challenge gate state (blocks AAL1 sessions when seller has TOTP MFA enrolled)
  const [portalMfaCode, setPortalMfaCode] = useState('');
  const [portalMfaError, setPortalMfaError] = useState<string | null>(null);
  const [verifyingPortalMfa, setVerifyingPortalMfa] = useState(false);

  // Authenticated seller session email
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);

  // Payment link creation state
  const [itemName, setItemName] = useState('');
  const [itemPriceInput, setItemPriceInput] = useState('');
  const [productDetailsDraft, setProductDetailsDraft] = useState<ProductDetailsDraft>(
    EMPTY_PRODUCT_DETAILS_DRAFT
  );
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

  const formatAmountInput = (raw: string): string => {
    const digitsOnly = raw.replace(/[^\d]/g, '');
    if (!digitsOnly) return '';
    return Number(digitsOnly).toLocaleString('en-NG');
  };

  // Sync section with URL query (?section=...) and desktop sidebar collapse preference
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sec = params.get('section') as DashboardSection | null;
    if (sec && VALID_SECTIONS.includes(sec)) {
      setActiveSection(sec);
    }
    try {
      const savedCollapsed = window.localStorage.getItem('relyvora_sidebar_collapsed');
      if (savedCollapsed === '1') {
        setSidebarCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('relyvora_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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
        if (
          !tourAutoEvaluatedRef.current &&
          statusJson?.welcomeTour?.shouldShowAutomatically
        ) {
          tourAutoEvaluatedRef.current = true;
          setWelcomeTourReplay(false);
          setWelcomeTourOpen(true);
        } else if (statusJson?.welcomeTour) {
          tourAutoEvaluatedRef.current = true;
        }
        const { data } = await getTransactions();
        setTransactions(data || []);
      } else {
        tourAutoEvaluatedRef.current = false;
        setWelcomeTourOpen(false);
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

  const persistWelcomeTourPreference = async (nextStatus: 'completed' | 'dismissed') => {
    setWelcomeTourSaving(true);
    try {
      const authHeaders = await getVendorAuthHeaders();
      await fetch('/api/vendor/preferences', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ welcomeTourStatus: nextStatus }),
      });
      setVendorStatus((prev) =>
        prev
          ? {
              ...prev,
              welcomeTour: {
                status: nextStatus,
                updatedAt: new Date().toISOString(),
                isEstablishedAccount: Boolean(prev.welcomeTour?.isEstablishedAccount),
                shouldShowAutomatically: false,
              },
            }
          : prev
      );
    } catch {
      // Even on transient network errors, do not trap the seller inside the modal
    } finally {
      setWelcomeTourSaving(false);
    }
  };

  const handleWelcomeTourSkip = async () => {
    const isReplay = welcomeTourReplay;
    setWelcomeTourOpen(false);
    setWelcomeTourReplay(false);
    if (!isReplay) {
      await persistWelcomeTourPreference('dismissed');
    }
  };

  const handleWelcomeTourComplete = async () => {
    const isReplay = welcomeTourReplay;
    setWelcomeTourOpen(false);
    setWelcomeTourReplay(false);
    if (!isReplay) {
      await persistWelcomeTourPreference('completed');
      if (gates.canCreateLinks) {
        navigateSection('links');
      } else {
        navigateSection('overview');
      }
    }
  };

  const openWelcomeTourReplay = () => {
    setMobileMoreOpen(false);
    setWelcomeTourReplay(true);
    setWelcomeTourOpen(true);
  };

  const handleVendorSignOut = async () => {
    setMobileMoreOpen(false);
    try {
      window.localStorage.removeItem('relyvora_pending_onboarding_profile');
    } catch {
      // ignore storage errors
    }
    await supabase.auth.signOut().catch(() => {});
    setSessionEmail(null);
    setVendorStatus(null);
    setTransactions([]);
    setGeneratedTx(null);
    if (typeof window !== 'undefined') {
      const target =
        window.location.hostname.startsWith('ng.') || window.location.hostname.startsWith('staging.')
          ? '/'
          : '/ng';
      window.location.assign(target);
    }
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
          productDescription: productDetailsDraft.description.trim() || null,
          productCondition: productDetailsDraft.condition || null,
          productSpecifications: productDetailsDraft.specifications.filter(
            (s) => s.label.trim() && s.value.trim()
          ),
          productPhotos: productDetailsDraft.photos.map(({ fileName, mimeType, base64Data }) => ({
            fileName,
            mimeType,
            base64Data,
          })),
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
        setProductDetailsDraft(EMPTY_PRODUCT_DETAILS_DRAFT);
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

  // LOGGED-OUT VIEW: Shared application-first seller sign-in screen (zero order form or orders list rendered)
  if (!sessionEmail) {
    return <SellerAuthScreen onAuthenticated={refreshVendorPortal} />;
  }

  // MFA CHALLENGE GATE: If seller has TOTP MFA enrolled and current session is still AAL1, require AAL2 verification
  if (vendorStatus?.security?.mfaChallengeRequired) {
    const handlePortalMfaVerify = async (e: React.FormEvent) => {
      e.preventDefault();
      setPortalMfaError(null);
      const clean = sanitizeOtpDigits(portalMfaCode);
      if (clean.length !== 6) {
        setPortalMfaError('Enter the 6-digit code from your authenticator app.');
        return;
      }
      setVerifyingPortalMfa(true);
      try {
        const { data: currentSess } = await supabase.auth.getSession();
        const currentAccessToken = currentSess?.session?.access_token;
        if (!currentAccessToken) {
          setPortalMfaError('Your session expired. Sign out and sign in again.');
          return;
        }
        const verRes = await fetch('/api/vendor/security/mfa-verify', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${currentAccessToken}`,
          },
          body: JSON.stringify({
            totpCode: clean,
            context: 'portal_aal2_gate',
          }),
        });
        const verJson = await verRes.json().catch(() => ({}));
        if (!verRes.ok || !verJson.success) {
          setPortalMfaError(
            verJson.error || 'That authenticator code is invalid or expired. Try the next code.'
          );
          return;
        }
        if (verJson.session?.access_token && verJson.session?.refresh_token) {
          await supabase.auth.setSession({
            access_token: verJson.session.access_token,
            refresh_token: verJson.session.refresh_token,
          });
        }
        setPortalMfaCode('');
        await refreshVendorPortal();
      } catch {
        setPortalMfaError('Unable to verify authenticator code right now.');
      } finally {
        setVerifyingPortalMfa(false);
      }
    };

    return (
      <div className="min-h-dvh w-full bg-site flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-surface border border-border rounded-3xl p-6 sm:p-8 shadow-card space-y-5">
          <div className="flex items-center justify-between">
            <Logo variant="full" height={24} withLink={false} />
            <button
              type="button"
              onClick={handleVendorSignOut}
              className="text-xs font-semibold text-muted hover:text-main cursor-pointer"
            >
              Sign out
            </button>
          </div>
          <div className="space-y-1.5">
            <h1 className="!text-xl font-heading font-semibold text-main">
              Verify your authenticator
            </h1>
            <p className="text-xs text-muted leading-relaxed">
              Enter the 6-digit code from your authenticator app to access <strong className="text-main">{sessionEmail}</strong>.
            </p>
          </div>
          {portalMfaError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {portalMfaError}
            </div>
          )}
          <form onSubmit={handlePortalMfaVerify} className="space-y-4">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={portalMfaCode}
              onChange={(e) => setPortalMfaCode(sanitizeOtpDigits(e.target.value))}
              placeholder="000000"
              className="w-full min-h-[48px] bg-site border border-border rounded-xl px-4 py-3 text-center text-lg font-heading tabular-nums font-bold tracking-[0.25em] text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
            />
            <button
              type="submit"
              disabled={verifyingPortalMfa || portalMfaCode.length !== 6}
              className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {verifyingPortalMfa ? 'Verifying...' : 'Verify and continue'}
            </button>
          </form>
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

  const workspaceNavItems: Array<{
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
  ];

  const accountNavItems: Array<{
    id: DashboardSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Help', icon: HelpCircle },
  ];

  const sidebarItems = [...workspaceNavItems, ...accountNavItems];
  const currentSectionLabel =
    sidebarItems.find((s) => s.id === activeSection)?.label || 'Overview';
  const sandboxMode = isExplicitSandboxUiMode();
  const shellHeightClass = sandboxMode
    ? 'min-h-[calc(100dvh-1.75rem)] lg:h-[calc(100dvh-1.75rem)]'
    : 'min-h-dvh lg:h-dvh';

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
            href={tx.status === 'AWAITING_PAYMENT' ? `/pay/${tx.id}` : `/vendor/orders/${tx.id}`}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-surface text-main border border-border hover:border-accent/50 hover:text-accent inline-flex items-center gap-1 transition-colors"
          >
            <span>{tx.status === 'AWAITING_PAYMENT' ? 'Open checkout' : 'Manage order'}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    );
  };

  const renderSidebarNavButton = (item: {
    id: DashboardSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }) => {
    const Icon = item.icon;
    const isActive = activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => navigateSection(item.id)}
        aria-current={isActive ? 'page' : undefined}
        aria-label={item.label}
        title={sidebarCollapsed ? item.label : undefined}
        className={`relative w-full flex items-center ${
          sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
        } gap-2.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
          isActive
            ? 'bg-accent/10 text-accent font-semibold'
            : 'text-muted hover:text-main hover:bg-site'
        }`}
      >
        <span className={`inline-flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'justify-center' : ''}`}>
          <span className="relative inline-flex shrink-0">
            <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
            {sidebarCollapsed && item.badge !== undefined && item.badge > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-accent ring-2 ring-surface"
              />
            )}
          </span>
          {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
        </span>
        {!sidebarCollapsed && item.badge !== undefined && (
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
  };

  return (
    <div
      data-testid="seller-app-shell"
      className={`flex w-full ${shellHeightClass} lg:overflow-hidden bg-site`}
    >
      {/* Extreme-Left Full-Height Collapsible Desktop Application Sidebar */}
      <aside
        aria-label="Seller navigation"
        data-testid="desktop-sidebar"
        data-collapsed={sidebarCollapsed ? 'true' : 'false'}
        className={`hidden lg:flex flex-col shrink-0 bg-surface border-r border-border transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[74px]' : 'w-[252px]'
        }`}
      >
        {/* Top Brand + Collapse Control */}
        <div
          className={`h-16 border-b border-border flex items-center shrink-0 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => navigateSection('overview')}
            aria-label="Relyvora Nigeria Overview"
            className="inline-flex items-center gap-2 min-w-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {sidebarCollapsed ? (
              <Logo variant="symbol" height={26} withLink={false} />
            ) : (
              <>
                <Logo variant="full" height={22} withLink={false} />
                <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-site border border-border text-muted shrink-0">
                  Nigeria
                </span>
              </>
            )}
          </button>

          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Independently Scrollable Sidebar Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {sidebarCollapsed && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="p-2 rounded-xl text-muted hover:text-main hover:bg-site transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Workspace
              </p>
            )}
            {workspaceNavItems.map(renderSidebarNavButton)}
          </div>

          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Account
              </p>
            )}
            {accountNavItems.map(renderSidebarNavButton)}
          </div>
        </nav>

        {/* Bottom-Anchored Seller Profile & Sign Out */}
        <div className="p-3 border-t border-border shrink-0 space-y-2 bg-surface">
          <div
            className={`flex items-center ${
              sidebarCollapsed ? 'justify-center' : 'gap-2.5 px-2 py-1'
            }`}
            title={sidebarCollapsed ? `${storeName} (${sessionEmail})` : undefined}
          >
            <div className="w-9 h-9 rounded-xl bg-[#0A1B3D] text-white flex items-center justify-center font-heading font-bold text-xs shrink-0">
              {avatarInitials}
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-heading font-semibold text-main truncate">{storeName}</p>
                <p className="text-[11px] text-muted truncate">{sessionEmail}</p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleVendorSignOut}
            aria-label="Sign out"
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

      {/* Main Application Workspace */}
      <div className="flex-1 flex flex-col min-w-0 lg:h-full lg:overflow-hidden bg-site">
        {/* Compact Application Toolbar */}
        <header
          data-testid="workspace-toolbar"
          className={`h-14 sm:h-16 shrink-0 bg-surface border-b border-border px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 sticky ${
            sandboxMode ? 'top-7' : 'top-0'
          } lg:static z-30`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Mobile compact brand mark */}
            <button
              type="button"
              onClick={() => navigateSection('overview')}
              aria-label="Relyvora Overview"
              className="lg:hidden shrink-0 inline-flex items-center cursor-pointer"
            >
              <Logo variant="symbol" height={24} withLink={false} />
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-sm sm:text-base font-heading font-semibold text-main truncate">
                {currentSectionLabel}
              </span>
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${
                  accountVerified
                    ? 'bg-accent/10 text-accent border-accent/20'
                    : 'bg-site text-muted border-border'
                }`}
              >
                {accountVerified ? (
                  <>
                    <CheckCircle2 className="w-3 h-3 text-accent" aria-hidden="true" />
                    <span>Bank account linked</span>
                  </>
                ) : (
                  <>
                    <Clock className="w-3 h-3 text-muted" aria-hidden="true" />
                    <span>{gates.kycEnabled ? 'Verification required' : 'Account registered'}</span>
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSellerAiOpen(true)}
              aria-label="Ask Relyvora AI"
              className="px-2.5 sm:px-3 py-2 text-xs font-semibold text-accent bg-accent/10 hover:bg-accent/15 rounded-xl transition-colors inline-flex items-center gap-1.5 border border-accent/20 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Ask AI</span>
            </button>
            <button
              type="button"
              onClick={refreshVendorPortal}
              disabled={isLoading}
              aria-label="Refresh workspace"
              className="px-2.5 sm:px-3 py-2 text-xs font-semibold text-main bg-site hover:bg-border/30 rounded-xl transition-colors inline-flex items-center gap-1.5 border border-border cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-accent' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {activeSection !== 'links' && (
              <button
                type="button"
                disabled={!gates.canCreateLinks}
                onClick={() => navigateSection('links')}
                className="px-3 sm:px-4 py-2 rounded-xl bg-accent hover:opacity-95 disabled:bg-slate-200 disabled:text-slate-500 text-white font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-xs transition-opacity cursor-pointer disabled:cursor-not-allowed"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Create payment link</span>
                <span className="sm:hidden">Create link</span>
              </button>
            )}
          </div>
        </header>

        {/* Independently Scrollable Workspace Content */}
        <div
          data-testid="workspace-scroll-region"
          className="flex-1 lg:overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 lg:pb-10"
        >
          <div className="max-w-[1160px] mx-auto space-y-6">
            {actionFeedback && (
              <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{actionFeedback}</span>
              </div>
            )}

            {/* ===================== OVERVIEW SECTION ===================== */}
            {activeSection === 'overview' && (
              <div className="space-y-6">
                {/* Prominent Workspace Greeting & Context Header */}
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <h1 className="!text-2xl sm:!text-3xl font-heading font-semibold text-main tracking-tight truncate">
                      {storeName}
                    </h1>
                    <p className="text-xs sm:text-sm text-muted">
                      {accountVerified
                        ? metrics.attentionOrders > 0
                          ? `You have ${metrics.attentionOrders} ${metrics.attentionOrders === 1 ? 'order' : 'orders'} waiting for seller action.`
                          : 'Track protected orders, dispatch milestones, and confirmed bank settlements.'
                        : gates.kycEnabled
                          ? 'Complete seller identity and payout bank verification to start creating buyer payment links.'
                          : 'Your seller account is registered. Verification and live payment links open at launch.'}
                    </p>
                  </div>
                </div>

                {/* State-Adaptive Priority Area #1: Unverified / Pre-Launch Setup */}
                {(!accountVerified || !gates.canCreateLinks) && (
                  <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Account setup</span>
                        </span>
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

                {/* One-Time Password Setup Prompt for Existing OTP-Only Seller Accounts */}
                {vendorStatus?.security?.needsPasswordMigration && (
                  <div className="bg-surface border border-accent/30 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
                        <Lock className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-heading font-semibold text-main">
                          Set up your password for faster sign-in
                        </p>
                        <p className="text-xs text-muted leading-snug">
                          Relyvora now supports email and password sign-in with authenticator-app protection. Your store profile, verification, and orders remain unchanged.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateSection('settings')}
                      className="shrink-0 px-3.5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-opacity"
                    >
                      <span>Set up password</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {/* State-Adaptive Priority Area #2: Verified Seller Attention Banner */}
                {accountVerified && gates.canCreateLinks && metrics.attentionOrders > 0 && (
                  <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                        <AlertCircle className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-heading font-semibold text-amber-950">
                          {metrics.attentionOrders}{' '}
                          {metrics.attentionOrders === 1 ? 'order needs' : 'orders need'} attention
                        </p>
                        <p className="text-xs text-amber-900 leading-snug">
                          Review funded orders ready for dispatch, partial payments, or open disputes.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOrderFilter('attention');
                        navigateSection('orders');
                      }}
                      className="shrink-0 px-3.5 py-2 rounded-xl bg-[#0A1B3D] hover:opacity-95 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-opacity"
                    >
                      <span>Review orders</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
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

                    {/* Progressive Disclosure: Optional Product Description, Specs & Photos */}
                    <ProductDetailsBuilder
                      value={productDetailsDraft}
                      onChange={setProductDetailsDraft}
                    />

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
                  <div className="xl:col-span-5 space-y-5 xl:sticky xl:top-6">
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
            <div className="space-y-6">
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

                <div className="pt-4 border-t border-border space-y-2">
                  <p className="text-xs font-semibold text-main">Legal &amp; platform resources</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
                    <Link href="/about" className="hover:text-main transition-colors">About Relyvora</Link>
                    <Link href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">Terms</Link>
                    <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">Privacy</Link>
                    <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">Dispute Policy</Link>
                    <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="hover:text-main transition-colors">Prohibited Items</Link>
                    <a href="mailto:support@relyvora.com" className="text-accent hover:underline font-medium">support@relyvora.com</a>
                  </div>
                </div>
              </div>

              {/* Account Security Section (Password, TOTP MFA, Sessions, Security Activity) */}
              <VendorSecuritySettings
                storeName={storeName}
                onSecurityChanged={refreshVendorPortal}
                onSignedOutAll={handleVendorSignOut}
              />
            </div>
          )}

          {/* ===================== HELP SECTION ===================== */}
          {activeSection === 'help' && (
            <div className="space-y-5">
              {/* Replay First-Time Seller Welcome Tour */}
              <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center shrink-0">
                    <BookOpen className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <h2 className="!text-base sm:!text-lg font-heading font-semibold text-main">
                      Seller welcome tour
                    </h2>
                    <p className="text-xs text-muted leading-relaxed max-w-xl">
                      Review how payment links, pre-dispatch payment confirmation, delivery release codes, and bank settlements work in Relyvora Nigeria.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={openWelcomeTourReplay}
                  className="shrink-0 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-opacity"
                >
                  <span>Replay welcome tour</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="border-b border-border pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="!text-lg font-heading font-semibold text-main">Seller help &amp; support</h2>
                    <p className="text-xs text-muted mt-0.5">
                      Operational guidelines for dispatching orders and completing delivery confirmation.
                    </p>
                  </div>
                  <Link
                    href="/about"
                    className="text-xs font-semibold text-accent hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    <span>About Relyvora</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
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
                  <div className="p-4 rounded-xl bg-site border border-border space-y-2.5">
                    <h3 className="font-heading font-semibold text-main text-sm">Need assistance?</h3>
                    <p className="text-muted leading-relaxed">
                      Submit a tracked support ticket in-app or email{' '}
                      <a href="mailto:support@relyvora.com" className="text-accent font-semibold underline">
                        support@relyvora.com
                      </a>{' '}
                      with your order reference. Review{' '}
                      <Link href="/terms" target="_blank" rel="noopener noreferrer" className="text-accent underline">Terms</Link>,{' '}
                      <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-accent underline">Privacy</Link>,{' '}
                      <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="text-accent underline">Dispute Policy</Link>, and{' '}
                      <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="text-accent underline">Prohibited Items</Link>.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setSellerAiOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-accent/10 hover:bg-accent/15 border border-accent/20 text-accent text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ask Relyvora AI</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSellerSupportOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-opacity"
                      >
                        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Open support ticket</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* First-Time Seller 3-Slide Welcome Tour */}
      <SellerWelcomeTour
        isOpen={welcomeTourOpen}
        isReplay={welcomeTourReplay}
        isSaving={welcomeTourSaving}
        onComplete={handleWelcomeTourComplete}
        onSkip={handleWelcomeTourSkip}
      />

      {/* Persistent Seller Support Ticket Drawer */}
      <BuyerSupportModal
        isOpen={sellerSupportOpen}
        onClose={() => setSellerSupportOpen(false)}
        actorContext="seller"
        onOpenAiAssistant={() => {
          setSellerSupportOpen(false);
          setSellerAiOpen(true);
        }}
      />

      {/* Relyvora AI Advisory Drawer (Seller Context) */}
      <RelyvoraAiDrawer
        isOpen={sellerAiOpen}
        onClose={() => setSellerAiOpen(false)}
        surface="seller"
        onOpenHumanSupport={() => {
          setSellerAiOpen(false);
          setSellerSupportOpen(true);
        }}
      />

      {/* Mobile Bottom Sheet Drawer ("More" -> Disputes, Settings, Help, Account, Legal, Sign out) */}
      {mobileMoreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More seller options"
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-[#0A1B3D]/50 backdrop-blur-xs"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="bg-surface rounded-t-3xl border-t border-border p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 shadow-2xl max-h-[82vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#0A1B3D] text-white flex items-center justify-center font-heading font-bold text-sm shrink-0">
                  {avatarInitials}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-heading font-semibold text-main truncate">{storeName}</p>
                  <p className="text-[11px] text-muted truncate">{sessionEmail}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close menu"
                className="p-2 rounded-xl text-muted hover:text-main hover:bg-site cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1">
              {[
                {
                  id: 'disputes' as DashboardSection,
                  label: 'Disputes',
                  icon: Scale,
                  badge: disputeOrders.filter((d) => d.status === 'DISPUTED').length || undefined,
                },
                { id: 'settings' as DashboardSection, label: 'Account settings', icon: Settings },
                { id: 'help' as DashboardSection, label: 'Help & support', icon: HelpCircle },
              ].map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateSection(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium cursor-pointer transition-colors ${
                      isActive ? 'bg-accent/10 text-accent font-semibold' : 'text-main hover:bg-site'
                    }`}
                  >
                    <span className="inline-flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={openWelcomeTourReplay}
                className="w-full min-h-[44px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-main hover:bg-site cursor-pointer transition-colors"
              >
                <span className="inline-flex items-center gap-3">
                  <BookOpen className="w-4 h-4 shrink-0 text-accent" aria-hidden="true" />
                  <span>Replay welcome tour</span>
                </span>
              </button>
            </div>

            <div className="pt-3 border-t border-border flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted px-1">
              <Link href="/about" onClick={() => setMobileMoreOpen(false)} className="hover:text-main">
                About Relyvora
              </Link>
              <Link href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-main">
                Terms
              </Link>
              <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-main">
                Privacy
              </Link>
              <Link href="/disputes" target="_blank" rel="noopener noreferrer" className="hover:text-main">
                Dispute Policy
              </Link>
              <Link href="/prohibited-items" target="_blank" rel="noopener noreferrer" className="hover:text-main">
                Prohibited Items
              </Link>
            </div>

            <div className="pt-2 border-t border-border">
              <button
                type="button"
                onClick={handleVendorSignOut}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-sm font-semibold cursor-pointer transition-colors"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Application-Style Fixed Bottom Navigation (Home, Orders, Create, Payments, More) */}
      <nav
        aria-label="Mobile seller navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur-md border-t border-border pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(10,27,61,0.06)]"
      >
        <div className="grid grid-cols-5 h-16 max-w-lg mx-auto px-1">
          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              navigateSection('overview');
            }}
            aria-current={activeSection === 'overview' && !mobileMoreOpen ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              activeSection === 'overview' && !mobileMoreOpen ? 'text-accent' : 'text-muted hover:text-main'
            }`}
          >
            <Home className="w-5 h-5" aria-hidden="true" />
            <span>Home</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              navigateSection('orders');
            }}
            aria-current={activeSection === 'orders' && !mobileMoreOpen ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              activeSection === 'orders' && !mobileMoreOpen ? 'text-accent' : 'text-muted hover:text-main'
            }`}
          >
            <span className="relative">
              <Package className="w-5 h-5" aria-hidden="true" />
              {metrics.attentionOrders > 0 && (
                <span
                  aria-label={`${metrics.attentionOrders} orders need attention`}
                  className="absolute -top-1 -right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center"
                >
                  {metrics.attentionOrders > 9 ? '9+' : metrics.attentionOrders}
                </span>
              )}
            </span>
            <span>Orders</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              navigateSection('links');
            }}
            aria-current={activeSection === 'links' && !mobileMoreOpen ? 'page' : undefined}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer"
          >
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shadow-xs ${
                activeSection === 'links' && !mobileMoreOpen
                  ? 'bg-[#0A1B3D] text-white'
                  : 'bg-accent text-white'
              }`}
            >
              <Plus className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className={activeSection === 'links' && !mobileMoreOpen ? 'text-main' : 'text-accent'}>
              Create
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              navigateSection('settlements');
            }}
            aria-current={activeSection === 'settlements' && !mobileMoreOpen ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              activeSection === 'settlements' && !mobileMoreOpen ? 'text-accent' : 'text-muted hover:text-main'
            }`}
          >
            <Landmark className="w-5 h-5" aria-hidden="true" />
            <span>Payments</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMoreOpen((open) => !open)}
            aria-expanded={mobileMoreOpen}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              mobileMoreOpen || ['disputes', 'settings', 'help'].includes(activeSection)
                ? 'text-accent'
                : 'text-muted hover:text-main'
            }`}
          >
            <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
            <span>More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
