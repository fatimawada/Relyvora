'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { isLiveMode } from '@/lib/paymentsMode';
import { supabase } from '@/lib/supabase';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  extractCooldownSecondsFromError,
  formatOtpSendError,
  formatOtpVerifyError,
  getNeutralSignInOtpNotice,
  isNonExistentAccountOtpError,
  sanitizeOtpDigits,
} from '@/lib/emailOtpAuth';
import { Transaction } from '@/lib/types';
import { formatNaira } from '@/lib/pricing';
import { formatShortOrderRef, formatWatDate, formatWatDateTime } from '@/lib/dateFormat';
import { DISPUTE_SCENARIOS, getEligibleDisputeScenarios } from '@/lib/disputeScenarios';
import { resolveOrderPresentation } from '@/lib/transactionPresentation';
import { StatusBadge } from '@/components/StatusBadge';
import { EscrowStepper } from '@/components/EscrowStepper';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';
import { EvidenceUploadField } from '@/components/common/EvidenceUploadField';
import { BuyerSupportModal } from '@/components/common/BuyerSupportModal';
import { GuidedDisputeModal } from '@/components/orders/GuidedDisputeModal';
import { RelyvoraAiDrawer } from '@/components/ai/RelyvoraAiDrawer';
import { AgreedProductDetailsCard } from '@/components/orders/AgreedProductDetailsCard';
import { SellerWorkspaceShell } from '@/components/vendor/SellerWorkspaceShell';
import { NIGERIAN_BANKS } from '@/components/vendor/VendorOnboardingFlow';
import confetti from 'canvas-confetti';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  Truck,
  AlertTriangle,
  Copy,
  Check,
  Eye,
  RefreshCw,
  CheckCircle2,
  Store,
  User,
  ArrowLeft,
  X,
  Sparkles,
  AlertOctagon,
  XCircle,
  Upload,
  FileText,
  Clock,
  Landmark,
  ExternalLink,
} from 'lucide-react';

async function fileToBase64Payload(file: File): Promise<{
  fileName: string;
  mimeType: string;
  base64Data: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data: String(reader.result || ''),
      });
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function EscrowTrackerContent({
  surfaceMode = 'buyer',
}: {
  surfaceMode?: 'buyer' | 'seller';
}) {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params?.id as string;
  const isNewPayment = searchParams?.get('new_payment') === 'true';

  const [transaction, setTransaction] = useState<(Transaction & Record<string, any>) | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [perspective, setPerspective] = useState<'buyer' | 'vendor'>(
    surfaceMode === 'seller' ? 'vendor' : 'buyer'
  );
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [authenticatedRole, setAuthenticatedRole] = useState<'BUYER' | 'VENDOR' | 'ADMIN' | null>(null);
  const [authGate, setAuthGate] = useState<{
    code: string;
    error: string;
    preview?: Record<string, any> | null;
  } | null>(null);
  const [authTab, setAuthTab] = useState<'buyer' | 'vendor'>('buyer');
  const [buyerSignInCodeSent, setBuyerSignInCodeSent] = useState(false);
  const [buyerSignInOtp, setBuyerSignInOtp] = useState('');
  const [buyerSignInMask, setBuyerSignInMask] = useState<string | null>(null);
  const [buyerSignInMsg, setBuyerSignInMsg] = useState<string | null>(null);
  const [buyerSignInErr, setBuyerSignInErr] = useState<string | null>(null);
  const [isBuyerAuthBusy, setIsBuyerAuthBusy] = useState(false);
  const [vendorLoginEmail, setVendorLoginEmail] = useState('');
  const [vendorLoginPhase, setVendorLoginPhase] = useState<'email' | 'otp'>('email');
  const [vendorLoginOtp, setVendorLoginOtp] = useState('');
  const [vendorLoginCaptchaToken, setVendorLoginCaptchaToken] = useState('');
  const [vendorLoginCaptchaResetKey, setVendorLoginCaptchaResetKey] = useState(0);
  const [vendorLoginMsg, setVendorLoginMsg] = useState<string | null>(null);
  const [vendorLoginErr, setVendorLoginErr] = useState<string | null>(null);
  const [vendorResendCooldown, setVendorResendCooldown] = useState<number>(0);

  useEffect(() => {
    if (vendorResendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setVendorResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [vendorResendCooldown]);
  const [isVendorSigningIn, setIsVendorSigningIn] = useState(false);
  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  // Vendor code entry
  const [enteredCode, setEnteredCode] = useState('');
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [coolingNotice, setCoolingNotice] = useState<{
    message: string;
    payoutAvailableAt?: string | null;
    coolingWindowHours?: number;
  } | null>(null);
  const [sandboxSkipCoolingHold, setSandboxSkipCoolingHold] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  // Vendor dispatch proof state
  const [carrierName, setCarrierName] = useState('');
  const [carrierPhone, setCarrierPhone] = useState('');
  const [trackingReference, setTrackingReference] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [dispatchProofFile, setDispatchProofFile] = useState<File | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [isDispatching, setIsDispatching] = useState(false);

  // Handover proof upload
  const [handoverFile, setHandoverFile] = useState<File | null>(null);
  const [isUploadingHandover, setIsUploadingHandover] = useState(false);
  const [handoverNotice, setHandoverNotice] = useState<string | null>(null);
  const [handoverError, setHandoverError] = useState<string | null>(null);

  // Dispute modal state (buyer & vendor)
  const [isDisputeModalOpen, setIsDisputeModalOpen] = useState(false);
  const [disputeRole, setDisputeRole] = useState<'BUYER' | 'VENDOR'>('BUYER');
  const [selectedScenarioId, setSelectedScenarioId] = useState<number>(1);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeFile, setDisputeFile] = useState<File | null>(null);
  const [disputeOtp, setDisputeOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [maskedPhone, setMaskedPhone] = useState<string | null>(null);
  const [disputeOtpNotice, setDisputeOtpNotice] = useState<string | null>(null);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [isSubmittingDispute, setIsSubmittingDispute] = useState(false);

  // Post-dispute evidence & response
  const [extraEvidenceFile, setExtraEvidenceFile] = useState<File | null>(null);
  const [extraEvidenceNote, setExtraEvidenceNote] = useState('');
  const [isUploadingEvidence, setIsUploadingEvidence] = useState(false);
  const [evidenceNotice, setEvidenceNotice] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [responseText, setResponseText] = useState('');
  const [isSendingResponse, setIsSendingResponse] = useState(false);
  const [responseNotice, setResponseNotice] = useState<string | null>(null);

  // Refund destination verification state (Buyer OTP)
  const [refundBankCode, setRefundBankCode] = useState('');
  const [refundAccNum, setRefundAccNum] = useState('');
  const [refundOtpSent, setRefundOtpSent] = useState(false);
  const [refundOtpInput, setRefundOtpInput] = useState('');
  const [refundStatusMsg, setRefundStatusMsg] = useState<string | null>(null);
  const [refundErrorMsg, setRefundErrorMsg] = useState<string | null>(null);
  const [isSubmittingRefund, setIsSubmittingRefund] = useState(false);

  // Ephemeral in-memory sandbox test release code (never stored in URL or browser storage)
  const [buyerReleaseCode, setBuyerReleaseCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Resend Release Code modal
  const [isResendModalOpen, setIsResendModalOpen] = useState(false);
  const [resendOtpSent, setResendOtpSent] = useState(false);
  const [resendOtpInput, setResendOtpInput] = useState('');
  const [resendMaskedPhone, setResendMaskedPhone] = useState<string | null>(null);
  const [resendOtpNotice, setResendOtpNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState<string | null>(null);
  const [isSendingResendOtp, setIsSendingResendOtp] = useState(false);
  const [isVerifyingResendOtp, setIsVerifyingResendOtp] = useState(false);

  // Cooling settlement continuation & Post-settlement complaint
  const [isSettlingCooling, setIsSettlingCooling] = useState(false);
  const [coolingSettleError, setCoolingSettleError] = useState<string | null>(null);
  const [complaintText, setComplaintText] = useState('');
  const [isSubmittingComplaint, setIsSubmittingComplaint] = useState(false);
  const [complaintSuccess, setComplaintSuccess] = useState<string | null>(null);
  const [complaintError, setComplaintError] = useState<string | null>(null);

  const liveMode = isLiveMode() || transaction?.payments_mode === 'live';

  // Defense-in-depth: scrub any legacy stored release code or stray ?code= URL parameter
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (id) {
      try {
        window.localStorage.removeItem(`relyvora_buyer_escrow_${id}`);
      } catch {
        // ignore storage errors
      }
    }
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('code')) {
      currentUrl.searchParams.delete('code');
      window.history.replaceState({}, '', currentUrl.pathname + currentUrl.search + currentUrl.hash);
    }
  }, [id]);

  const getOrderAuthHeaders = async (): Promise<Record<string, string>> => {
    if (surfaceMode === 'buyer') {
      return {};
    }
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
      return {};
    }
  };

  const loadTransaction = async () => {
    if (!id) return;
    setIsLoading(true);
    try {
      const contextParam = surfaceMode === 'seller' ? 'vendor' : 'buyer';
      const authHeaders = surfaceMode === 'seller' ? await getOrderAuthHeaders() : {};
      const res = await fetch(`/api/escrow/${encodeURIComponent(id)}?context=${contextParam}`, {
        headers: authHeaders,
        credentials: 'include',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && json.transaction) {
        const txData = json.transaction;
        const role = (json.authenticated_role || txData.authenticated_role || null) as
          | 'BUYER'
          | 'VENDOR'
          | 'ADMIN'
          | null;
        setTransaction(txData);
        setAuthGate(null);
        setAuthenticatedRole(role);
        const derivedPerspective: 'buyer' | 'vendor' =
          surfaceMode === 'seller' ? 'vendor' : 'buyer';
        setPerspective(derivedPerspective);
        setDisputeRole(surfaceMode === 'seller' ? 'VENDOR' : 'BUYER');
      } else {
        setTransaction(null);
        setAuthenticatedRole(null);
        setAuthGate({
          code: json.code || (res.status === 404 ? 'NOT_FOUND' : 'AUTH_REQUIRED'),
          error: json.error || 'Authentication required to access order tracker.',
          preview: json.transactionPreview || null,
        });
      }
    } catch {
      // ignore network error cleanly
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadTransaction();
  }, [id]);

  const handleRequestBuyerSessionOtp = async () => {
    if (!id) return;
    setIsBuyerAuthBusy(true);
    setBuyerSignInErr(null);
    setBuyerSignInMsg(null);
    try {
      const res = await fetch('/api/escrow/buyer-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: id, action: 'request_code' }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setBuyerSignInCodeSent(true);
        setBuyerSignInMask(json.maskedPhone || null);
        if (!liveMode && json.sandbox_otp) {
          setBuyerSignInOtp(json.sandbox_otp);
        }
        setBuyerSignInMsg(
          json.whatsappSent === true
            ? `Enter the 6-digit WhatsApp sign-in code sent to ${json.maskedPhone || 'your WhatsApp'}.`
            : !liveMode && json.sandbox_otp
              ? 'Test sign-in code displayed below for test-mode walkthroughs.'
              : `Enter the 6-digit sign-in code for ${json.maskedPhone || 'your order'}.`
        );
      } else {
        setBuyerSignInErr(json.error || 'Could not send WhatsApp sign-in code.');
      }
    } catch (err: any) {
      setBuyerSignInErr(err?.message || 'Network error requesting WhatsApp code.');
    } finally {
      setIsBuyerAuthBusy(false);
    }
  };

  const handleVerifyBuyerSessionOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || buyerSignInOtp.trim().length !== 6) return;
    setIsBuyerAuthBusy(true);
    setBuyerSignInErr(null);
    try {
      const res = await fetch('/api/escrow/buyer-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: id,
          action: 'verify_code',
          code: buyerSignInOtp.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setBuyerSignInCodeSent(false);
        setBuyerSignInOtp('');
        setBuyerSignInMsg(null);
        await loadTransaction();
      } else {
        setBuyerSignInErr(json.error || 'Incorrect verification code.');
      }
    } catch (err: any) {
      setBuyerSignInErr(err?.message || 'Network error verifying code.');
    } finally {
      setIsBuyerAuthBusy(false);
    }
  };

  const handleSendVendorOrderOtp = async (e?: React.FormEvent, asFallbackLink = false) => {
    if (e) e.preventDefault();
    if (vendorResendCooldown > 0) return;
    setVendorLoginErr(null);
    setVendorLoginMsg(null);
    const targetEmail = vendorLoginEmail.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setVendorLoginErr('Enter a valid seller email address.');
      return;
    }
    if (turnstileSiteKey && !vendorLoginCaptchaToken.trim()) {
      setVendorLoginErr('Security check is still loading. Please try again in a moment.');
      return;
    }
    setIsVendorSigningIn(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: targetEmail,
        options: {
          shouldCreateUser: false,
          ...(vendorLoginCaptchaToken.trim() ? { captchaToken: vendorLoginCaptchaToken.trim() } : {}),
        },
      });
      setVendorLoginCaptchaToken('');
      setVendorLoginCaptchaResetKey((k) => k + 1);
      if (error) {
        if (isNonExistentAccountOtpError(error.message)) {
          setVendorLoginEmail(targetEmail);
          setVendorLoginOtp('');
          setVendorLoginPhase('otp');
          setVendorResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
          setVendorLoginMsg(getNeutralSignInOtpNotice(targetEmail));
        } else {
          const serverWait = extractCooldownSecondsFromError(error.message);
          if (serverWait) {
            setVendorResendCooldown(serverWait);
          }
          setVendorLoginErr(formatOtpSendError(error.message));
        }
      } else {
        setVendorLoginEmail(targetEmail);
        setVendorLoginOtp('');
        setVendorLoginPhase('otp');
        setVendorResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        setVendorLoginMsg(getNeutralSignInOtpNotice(targetEmail));
      }
    } catch {
      setVendorLoginErr('Unable to send a verification code right now. Please try again.');
      setVendorLoginCaptchaToken('');
      setVendorLoginCaptchaResetKey((k) => k + 1);
    } finally {
      setIsVendorSigningIn(false);
    }
  };

  const handleVendorOrderSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setVendorLoginErr(null);
    setVendorLoginMsg(null);
    const cleanOtp = sanitizeOtpDigits(vendorLoginOtp);
    if (cleanOtp.length !== 6) {
      setVendorLoginErr('Enter the 6-digit code sent to your email.');
      return;
    }
    setIsVendorSigningIn(true);
    try {
      const targetEmail = vendorLoginEmail.trim().toLowerCase();
      let res = await supabase.auth.verifyOtp({
        email: targetEmail,
        token: cleanOtp,
        type: 'email',
      });
      if (res.error) {
        const signupFallback = await supabase.auth.verifyOtp({
          email: targetEmail,
          token: cleanOtp,
          type: 'signup',
        });
        if (!signupFallback.error && signupFallback.data?.session) {
          res = signupFallback;
        }
      }
      if (res.error || !res.data?.session) {
        setVendorLoginErr(formatOtpVerifyError());
      } else {
        setVendorLoginOtp('');
        setVendorLoginPhase('email');
        setVendorResendCooldown(0);
        await loadTransaction();
      }
    } catch {
      setVendorLoginErr('Unable to verify that code. Send a new code and try again.');
    } finally {
      setIsVendorSigningIn(false);
    }
  };

  const handleSwitchOrderSession = async () => {
    await fetch('/api/escrow/buyer-session', { method: 'DELETE' }).catch(() => {});
    await supabase.auth.signOut().catch(() => {});
    setTransaction(null);
    setAuthenticatedRole(null);
    await loadTransaction();
  };

  useEffect(() => {
    if (isNewPayment && transaction?.status === 'FUNDS_LOCKED') {
      try {
        confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
      } catch {
        // ignore
      }
    }
  }, [isNewPayment, transaction?.status]);

  const activeReleaseCode = liveMode ? null : buyerReleaseCode || transaction?.release_code || null;

  const handleCopyCode = () => {
    if (!activeReleaseCode) return;
    navigator.clipboard.writeText(activeReleaseCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleStartResendCode = async () => {
    if (!transaction) return;
    setIsResendModalOpen(true);
    setResendError(null);
    setResendSuccess(null);
    setResendOtpInput('');
    setIsSendingResendOtp(true);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/reissue-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ transactionId: transaction.id, action: 'send_otp' }),
      });
      const json = await res.json();
      if (json.success) {
        setResendOtpSent(true);
        setResendMaskedPhone(json.buyer_phone_masked || transaction.buyer_phone_masked || '******');
        if (!liveMode && json.sandbox_otp) {
          setResendOtpInput(json.sandbox_otp);
        }
        setResendOtpNotice(
          json.whatsappSent === true
            ? `6-digit verification code sent via WhatsApp to ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'your WhatsApp'}.`
            : !liveMode && json.sandbox_otp
              ? `Test verification code: ${json.sandbox_otp} (displayed on screen in test mode).`
              : `Enter the 6-digit verification code for ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'this order'}.`
        );
      } else {
        setResendError(json.error || 'Could not send verification code.');
      }
    } catch (err: any) {
      setResendError(err?.message || 'Network error while sending verification code.');
    } finally {
      setIsSendingResendOtp(false);
    }
  };

  const handleConfirmResendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction) return;
    if (resendOtpInput.trim().length !== 6) {
      setResendError('Please enter the 6-digit verification code sent to your phone.');
      return;
    }

    setIsVerifyingResendOtp(true);
    setResendError(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/reissue-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          action: 'verify_and_reissue',
          otp: resendOtpInput.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        if (!liveMode && json.sandbox_release_code) {
          setBuyerReleaseCode(json.sandbox_release_code);
        }
        setResendSuccess(
          json.whatsappSent === true
            ? json.message ||
                `A new release code was sent to ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'your WhatsApp number'}.`
            : !liveMode && json.sandbox_release_code
              ? `Test code: ${json.sandbox_release_code} — in live mode this is sent by WhatsApp.`
              : json.message || 'A new release code has been issued.'
        );
        setResendOtpSent(false);
        setResendOtpInput('');
        await loadTransaction();
      } else {
        setResendError(json.error || 'Failed to verify one-time code.');
      }
    } catch (err: any) {
      setResendError(err?.message || 'Network error verifying code.');
    } finally {
      setIsVerifyingResendOtp(false);
    }
  };

  // Seller Action: Mark Dispatched with mandatory Dispatch details & proof
  const handleMarkDispatched = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || transaction.status !== 'FUNDS_LOCKED') return;
    if (!dispatchProofFile) {
      setDispatchError('Please attach a package photo, video, or waybill receipt before marking dispatched.');
      return;
    }
    setDispatchError(null);
    setIsDispatching(true);
    try {
      let proofFilePayload = undefined;
      if (dispatchProofFile) {
        proofFilePayload = await fileToBase64Payload(dispatchProofFile);
      }

      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          carrierName: carrierName.trim(),
          carrierPhone: carrierPhone.trim(),
          trackingReference: trackingReference.trim(),
          dispatchNotes: dispatchNotes.trim(),
          proofFile: proofFilePayload,
        }),
      });
      const json = await res.json();
      if (json.success && json.transaction) {
        setDispatchProofFile(null);
        await loadTransaction();
      } else {
        setDispatchError(json.error || 'Failed to mark order dispatched.');
      }
    } catch (err: any) {
      setDispatchError(err?.message || 'Network error during dispatch submission.');
    } finally {
      setIsDispatching(false);
    }
  };

  // Seller Action: Upload Delivery Handover Proof
  const handleUploadHandoverProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || !handoverFile) return;
    setIsUploadingHandover(true);
    setHandoverNotice(null);
    setHandoverError(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const fd = new FormData();
      fd.append('transactionId', transaction.id);
      fd.append('evidenceCategory', 'DELIVERY_HANDOVER_PROOF');
      fd.append('description', 'Delivery rider handover proof / signed waybill');
      fd.append('file', handoverFile);
      const res = await fetch('/api/escrow/evidence/upload', {
        method: 'POST',
        headers: authHeaders,
        body: fd,
      });
      const json = await res.json();
      if (json.success) {
        setHandoverNotice('Handover proof uploaded securely to private storage.');
        setHandoverFile(null);
        await loadTransaction();
      } else {
        setHandoverError(json.error || 'Failed to upload handover proof.');
      }
    } catch (err: any) {
      setHandoverError(err?.message || 'Network error uploading handover proof.');
    } finally {
      setIsUploadingHandover(false);
    }
  };

  // Vendor Action: Verify 6-digit Code to Release Funds
  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction) return;
    setVerificationError(null);

    if (transaction.status === 'DISPUTED') {
      setVerificationError('Transaction is in dispute. Release code verification is disabled.');
      return;
    }

    if (transaction.code_locked || (transaction.failed_code_attempts || 0) >= 5) {
      setVerificationError('SECURITY LOCKOUT: Maximum verification attempts exceeded. Escrow is locked.');
      return;
    }

    const cleanInput = enteredCode.trim();
    if (cleanInput.length !== 6) {
      setVerificationError('Please enter a complete 6-digit release code.');
      return;
    }

    setIsVerifying(true);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          releaseCode: cleanInput,
          ...(!liveMode ? { sandboxSkipCoolingHold } : {}),
        }),
      });

      const json = await res.json();
      if (res.status === 202 || json.coolingActive) {
        setVerificationError(null);
        setCoolingNotice({
          message:
            json.message ||
            'Release code verified. Giving the code releases the money; payout enters a short cooling hold.',
          payoutAvailableAt: json.payoutAvailableAt || null,
          coolingWindowHours: json.coolingWindowHours,
        });
        setEnteredCode('');
      } else if (json.success && json.transaction) {
        setCoolingNotice(null);
        setTransaction(json.transaction);
        setEnteredCode('');
        try {
          confetti({ particleCount: 100, spread: 90, origin: { y: 0.5 } });
        } catch {
          // ignore
        }
      } else {
        if (json.isLocked) {
          setVerificationError('SECURITY LOCKOUT: 5 incorrect attempts exceeded. Escrow is now locked.');
          setTransaction((prev) => (prev ? { ...prev, code_locked: true, failed_code_attempts: 5 } : null));
        } else if (json.remainingAttempts !== undefined) {
          setVerificationError(`Invalid 6-digit release code. ${json.remainingAttempts} attempt(s) remaining.`);
        } else {
          setVerificationError(json.error || 'Invalid 6-digit release code.');
        }
      }
    } catch (err: any) {
      setVerificationError(`Network error during code verification: ${err.message}`);
    } finally {
      setIsVerifying(false);
    }
  };

  // Buyer Action: Send Dispute OTP
  const handleSendDisputeOtp = async () => {
    if (!transaction || !disputeReason.trim()) {
      setDisputeError('Please describe the reason for your dispute first.');
      return;
    }

    setIsSendingOtp(true);
    setDisputeError(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/dispute/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ transactionId: transaction.id }),
      });

      const json = await res.json();
      if (json.success) {
        setOtpSent(true);
        setMaskedPhone(json.maskedPhone || 'your registered phone');
        if (json.sandbox_otp) {
          setDisputeOtp(json.sandbox_otp);
        }
        setDisputeOtpNotice(
          json.whatsappSent === true
            ? `Enter 6-Digit Verification Code sent to ${json.maskedPhone || 'your WhatsApp'}:`
            : !liveMode && json.sandbox_otp
              ? `Test dispute verification code: ${json.sandbox_otp} (displayed on screen in test mode).`
              : `Enter 6-Digit Verification Code for ${json.maskedPhone || 'this order'}:`
        );
      } else {
        setDisputeError(json.error || 'Failed to send verification code.');
      }
    } catch (err: any) {
      setDisputeError(`Network error sending code: ${err.message}`);
    } finally {
      setIsSendingOtp(false);
    }
  };

  // Buyer or Vendor: Open Dispute with Scenario + Optional Evidence
  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || !disputeReason.trim()) return;

    if (disputeRole === 'BUYER' && !otpSent) {
      await handleSendDisputeOtp();
      return;
    }

    if (disputeRole === 'BUYER' && disputeOtp.trim().length !== 6) {
      setDisputeError('Please enter the 6-digit verification code sent to your phone.');
      return;
    }

    setIsSubmittingDispute(true);
    setDisputeError(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const evidenceFiles = disputeFile ? [await fileToBase64Payload(disputeFile)] : [];
      const res = await fetch('/api/escrow/dispute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          disputeReason: disputeReason.trim(),
          scenarioId: selectedScenarioId,
          otp: disputeRole === 'BUYER' ? disputeOtp.trim() : undefined,
          evidenceFiles,
        }),
      });

      const json = await res.json();
      if (json.success) {
        setIsDisputeModalOpen(false);
        setOtpSent(false);
        setDisputeOtp('');
        setDisputeFile(null);
        await loadTransaction();
      } else {
        setDisputeError(json.error || 'Dispute submission failed.');
        if (json.requiresOtpRequest) {
          setOtpSent(false);
        }
      }
    } catch (err: any) {
      setDisputeError(`Network error during dispute submission: ${err.message}`);
    } finally {
      setIsSubmittingDispute(false);
    }
  };

  const handleCompleteCoolingSettle = async () => {
    if (!transaction) return;
    setIsSettlingCooling(true);
    setCoolingSettleError(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/settle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ transactionId: transaction.id }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCoolingSettleError(json.error || 'Could not settle cooling order yet.');
      } else {
        await loadTransaction();
      }
    } catch (err: any) {
      setCoolingSettleError(err?.message || 'Network error completing cooling settlement.');
    } finally {
      setIsSettlingCooling(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || complaintText.trim().length < 10) return;
    setIsSubmittingComplaint(true);
    setComplaintError(null);
    setComplaintSuccess(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/complaint', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          actorContext: surfaceMode === 'seller' ? 'vendor' : 'buyer',
          complaintDetails: complaintText.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setComplaintSuccess(json.message || 'Support complaint recorded.');
        setComplaintText('');
        await loadTransaction();
      } else {
        setComplaintError(json.error || 'Failed to record support complaint.');
      }
    } catch (err: any) {
      setComplaintError(err?.message || 'Network error recording complaint.');
    } finally {
      setIsSubmittingComplaint(false);
    }
  };

  // Post-Dispute Evidence Upload
  const handleUploadDisputeEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || !extraEvidenceFile) return;
    setIsUploadingEvidence(true);
    setEvidenceError(null);
    setEvidenceNotice(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const fd = new FormData();
      fd.append('transactionId', transaction.id);
      fd.append('actorContext', surfaceMode === 'seller' ? 'vendor' : 'buyer');
      fd.append('evidenceCategory', 'DISPUTE_EVIDENCE');
      if (transaction.dispute_scenario) fd.append('scenarioId', String(transaction.dispute_scenario));
      if (extraEvidenceNote.trim()) fd.append('description', extraEvidenceNote.trim());
      fd.append('file', extraEvidenceFile);

      const res = await fetch('/api/escrow/evidence/upload', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders,
        body: fd,
      });
      const json = await res.json();
      if (json.success) {
        setEvidenceNotice('Evidence uploaded securely to private storage.');
        setExtraEvidenceFile(null);
        setExtraEvidenceNote('');
        await loadTransaction();
      } else {
        setEvidenceError(json.error || 'Upload rejected.');
      }
    } catch (err: any) {
      setEvidenceError(err?.message || 'Network error uploading evidence.');
    } finally {
      setIsUploadingEvidence(false);
    }
  };

  const handleOpenOwnEvidenceFile = async (fileId: string) => {
    if (!transaction) return;
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch(
        `/api/escrow/evidence/signed-url?transactionId=${encodeURIComponent(transaction.id)}&fileId=${encodeURIComponent(fileId)}&context=${surfaceMode === 'seller' ? 'vendor' : 'buyer'}`,
        { headers: authHeaders, credentials: 'include' }
      );
      const json = await res.json();
      if (json.success && json.signedUrl) {
        window.open(json.signedUrl, '_blank', 'noopener,noreferrer');
      } else {
        alert(json.error || 'Unable to generate temporary download link.');
      }
    } catch (err: any) {
      alert(err?.message || 'Network error opening evidence file.');
    }
  };

  const handleSubmitDisputeResponse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || responseText.trim().length < 3) return;
    setIsSendingResponse(true);
    setResponseNotice(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/dispute/respond', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          actorContext: surfaceMode === 'seller' ? 'vendor' : 'buyer',
          responseText: responseText.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setResponseNotice('Response submitted and logged for Trust & Safety review.');
        setResponseText('');
        await loadTransaction();
      } else {
        alert(json.error || 'Failed to record dispute response.');
      }
    } catch (err: any) {
      alert(err?.message || 'Network error submitting response.');
    } finally {
      setIsSendingResponse(false);
    }
  };

  const handleSendRefundDestOtp = async () => {
    if (!transaction) return;
    setIsSubmittingRefund(true);
    setRefundErrorMsg(null);
    setRefundStatusMsg(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/refund-destination', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ transactionId: transaction.id, action: 'send_otp' }),
      });
      const json = await res.json();
      if (json.success) {
        setRefundOtpSent(true);
        setRefundStatusMsg(
          json.whatsappSent === true
            ? `OTP sent on WhatsApp to ${json.buyer_phone_masked || transaction.buyer_phone_masked || 'your WhatsApp'}.`
            : !liveMode && json.sandbox_otp
              ? `Test refund verification code: ${json.sandbox_otp} (displayed on screen in test mode).`
              : 'Enter your 6-digit refund verification code.'
        );
        if (!liveMode && json.sandbox_otp) {
          setRefundOtpInput(json.sandbox_otp);
        }
      } else {
        setRefundErrorMsg(json.error || 'Could not send refund verification OTP.');
      }
    } catch (err: any) {
      setRefundErrorMsg(err?.message || 'Network error requesting OTP.');
    } finally {
      setIsSubmittingRefund(false);
    }
  };

  const handleSaveRefundDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction) return;
    setIsSubmittingRefund(true);
    setRefundErrorMsg(null);
    try {
      const authHeaders = await getOrderAuthHeaders();
      const res = await fetch('/api/escrow/refund-destination', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          transactionId: transaction.id,
          action: 'verify_and_save',
          otp: refundOtpInput.trim(),
          bankCode: refundBankCode,
          accountNumber: refundAccNum.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setRefundStatusMsg(
          `Refund destination verified (${json.destination?.maskedAccount || json.maskedAccount || 'saved'}).`
        );
        setRefundOtpSent(false);
        setRefundOtpInput('');
        await loadTransaction();
      } else {
        setRefundErrorMsg(json.error || 'Failed to verify refund bank account.');
      }
    } catch (err: any) {
      setRefundErrorMsg(err?.message || 'Network error verifying refund bank account.');
    } finally {
      setIsSubmittingRefund(false);
    }
  };

  if (isLoading && !transaction) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-4">
        <div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-sm font-medium text-muted">Loading order details...</p>
      </div>
    );
  }

  if (authGate && !transaction && authGate.code !== 'NOT_FOUND') {
    const preview = authGate.preview || {};
    const buyerPhoneVerified = Boolean(preview.buyer_phone_verified);

    if (surfaceMode === 'seller') {
      return (
        <SellerWorkspaceShell pageTitle="Order Management" pageSubtitle="Seller authorization required">
          <div className="max-w-lg mx-auto my-10 px-4 w-full">
            <div className="bg-surface rounded-3xl border border-border p-6 sm:p-8 shadow-card space-y-5">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-accent/15 text-accent border border-accent/25">
                  <Lock className="w-3 h-3" />
                  <span>Seller Workspace</span>
                </span>
                <h2 className="text-xl font-heading font-semibold text-main">
                  Sign in to manage this order
                </h2>
                <p className="text-xs text-muted leading-relaxed">
                  {authGate.error || 'Only the owning seller account can view dispatch controls, evidence, and settlement details for this order.'}
                </p>
              </div>
              <Link
                href="/vendor"
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-opacity"
              >
                <Store className="w-4 h-4" />
                <span>Go to Seller Sign-In</span>
              </Link>
            </div>
          </div>
        </SellerWorkspaceShell>
      );
    }

    return (
      <div className="max-w-lg mx-auto my-10 px-4 w-full">
        <div
          data-testid="buyer-order-verification-gate"
          className="bg-surface rounded-3xl border border-border p-6 sm:p-8 shadow-card space-y-5"
        >
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-accent/15 text-accent border border-accent/25">
              <Lock className="w-3 h-3" />
              <span>Protected Order Tracking</span>
            </span>
            <h1 className="text-xl sm:text-2xl font-heading font-semibold text-main">
              Track your order
            </h1>
            <p className="text-xs text-muted leading-relaxed">
              Verify your WhatsApp number to securely view and track{' '}
              {preview.item_name ? <strong className="text-main">{preview.item_name}</strong> : 'this order'}
              {preview.vendor_handle ? <> from <strong className="text-main">{preview.vendor_handle}</strong></> : null}.{' '}
              <strong className="text-main">No Relyvora account is required.</strong>
            </p>
          </div>

          <div className="space-y-4">
            {!buyerPhoneVerified ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                <p className="font-bold">WhatsApp confirmation required first</p>
                <p className="leading-relaxed">
                  Order tracking becomes available after you confirm your WhatsApp number on the checkout page or Relyvora&apos;s WhatsApp confirmation message.
                </p>
                <Link
                  href={`/pay/${encodeURIComponent(id)}`}
                  className="inline-flex items-center gap-1 font-bold text-accent hover:underline"
                >
                  Return to checkout page →
                </Link>
              </div>
            ) : (
              <>
                {buyerSignInErr && (
                  <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                    {buyerSignInErr}
                  </div>
                )}
                {buyerSignInMsg && (
                  <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                    {buyerSignInMsg}
                  </div>
                )}
                <div className="p-3.5 rounded-2xl bg-site border border-border text-xs text-muted flex items-center justify-between gap-2">
                  <span>Buyer WhatsApp number</span>
                  <strong className="text-main font-heading tabular-nums">
                    {buyerSignInMask || preview.buyer_phone_masked || '******'}
                  </strong>
                </div>
                {!buyerSignInCodeSent ? (
                  <button
                    type="button"
                    onClick={handleRequestBuyerSessionOtp}
                    disabled={isBuyerAuthBusy}
                    className="w-full min-h-[46px] py-3 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs sm:text-sm cursor-pointer disabled:opacity-50 transition-opacity"
                  >
                    {isBuyerAuthBusy ? 'Sending verification code...' : 'Send verification code'}
                  </button>
                ) : (
                  <form onSubmit={handleVerifyBuyerSessionOtp} className="space-y-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      placeholder="Enter 6-digit code"
                      value={buyerSignInOtp}
                      onChange={(e) => setBuyerSignInOtp(e.target.value.replace(/\D/g, ''))}
                      className="w-full bg-site border border-border rounded-xl p-3 text-center text-xl font-heading tabular-nums font-bold tracking-widest text-main"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleRequestBuyerSessionOtp}
                        disabled={isBuyerAuthBusy}
                        className="px-3.5 py-2.5 rounded-xl border border-border text-xs font-semibold text-muted hover:text-main cursor-pointer"
                      >
                        Send a new code
                      </button>
                      <button
                        type="submit"
                        disabled={isBuyerAuthBusy || buyerSignInOtp.trim().length !== 6}
                        className="flex-1 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {isBuyerAuthBusy ? 'Verifying...' : 'Verify & track order'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>

          <div className="pt-4 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>Need help with this order?</span>
            <button
              type="button"
              onClick={() => setIsSupportModalOpen(true)}
              className="font-semibold text-accent hover:underline cursor-pointer"
            >
              Contact support
            </button>
          </div>
        </div>

        <BuyerSupportModal
          isOpen={isSupportModalOpen}
          onClose={() => setIsSupportModalOpen(false)}
          orderId={preview.id || id}
          orderStatus={preview.status || null}
          itemName={preview.item_name || null}
        />
      </div>
    );
  }

  if (!transaction) {
    return (
      <div className="max-w-md mx-auto my-12 p-6 bg-surface rounded-3xl border border-border text-center space-y-4 shadow-card">
        <h2 className="text-lg font-heading font-semibold text-main">Order Not Found</h2>
        <Link
          href="/vendor"
          className="inline-block px-4 py-2 bg-surface hover:bg-site border border-border text-main text-xs font-semibold rounded-xl transition-colors"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const isDisputed = transaction.status === 'DISPUTED' || transaction.status === 'RESOLVING';
  const isReleased = transaction.status === 'RELEASED';
  const isTerminated = ['EXPIRED', 'CANCELLED', 'REFUNDED'].includes(transaction.status);
  const isAwaitingPayment = transaction.status === 'AWAITING_PAYMENT';
  const isCodeLocked = Boolean(transaction.code_locked || (transaction.failed_code_attempts || 0) >= 5);
  const activeScenario = DISPUTE_SCENARIOS.find((s) => s.id === Number(transaction.dispute_scenario));
  const showResendPromptBanner =
    (transaction.whatsapp_delivery_status === 'failed' || Boolean(transaction.code_expired)) &&
    ['FUNDS_LOCKED', 'DISPATCHED'].includes(transaction.status);

  const isInterstate = transaction.delivery_type === 'interstate';
  const deliveryWindowDays = Number(transaction.delivery_window_days) || (isInterstate ? 7 : 3);
  const graceDays = Number(transaction.grace_days ?? 3);
  const dispatchWindowDays = Number(transaction.dispatch_window_days) || (isInterstate ? 7 : 3);
  const shortOrderRef = formatShortOrderRef(transaction.id);

  const sellerEvidenceFiles = Array.isArray(transaction.evidence_summary?.ownFiles)
    ? transaction.evidence_summary.ownFiles.filter(
        (f: any) =>
          f.evidence_category === 'DISPATCH_PROOF' || f.evidence_category === 'DELIVERY_HANDOVER_PROOF'
      )
    : [];

  const eligibleBuyerDisputes = getEligibleDisputeScenarios('BUYER', transaction.status);
  const eligibleVendorDisputes = getEligibleDisputeScenarios('VENDOR', transaction.status);
  const activeModalDisputeScenarios =
    disputeRole === 'VENDOR' ? eligibleVendorDisputes : eligibleBuyerDisputes;
  const presentation = resolveOrderPresentation(
    transaction,
    surfaceMode === 'seller' ? 'VENDOR' : 'BUYER'
  );
  const agreedSellerAmount =
    Number(transaction.item_price || 0) + Number(transaction.delivery_fee || 0);
  const buyerTotalAmount = Number(transaction.total_amount || 0);
  const protectionFeeAmount = Number(transaction.protection_fee || 0);

  const openBuyerDisputeModal = () => {
    setDisputeRole('BUYER');
    setSelectedScenarioId(eligibleBuyerDisputes[0]?.id ?? 1);
    setOtpSent(false);
    setDisputeError(null);
    setIsDisputeModalOpen(true);
  };

  const mainOrderContent = (
    <div
      data-testid={surfaceMode === 'seller' ? 'seller-order-management-view' : 'buyer-order-tracking-view'}
      className="max-w-3xl mx-auto px-4 py-6 sm:py-8 space-y-5 w-full"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Link
          href={perspective === 'vendor' ? '/vendor' : '/'}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-main transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{perspective === 'vendor' ? 'Back to Seller Dashboard' : 'Return to Relyvora'}</span>
        </Link>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          {authenticatedRole === 'ADMIN' && (
            <div className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-surface text-main border border-border">
              <ShieldCheck className="w-3.5 h-3.5 text-accent" />
              <span>Operations Review</span>
            </div>
          )}
          {authenticatedRole === 'BUYER' && (
            <div className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-surface text-main border border-border">
              <User className="w-3.5 h-3.5 text-accent" />
              <span>Verified Buyer</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setIsAiDrawerOpen(true)}
            className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold text-accent hover:bg-accent/15 bg-accent/10 border border-accent/20 flex items-center gap-1.5 cursor-pointer"
            title="Ask Relyvora AI"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            onClick={loadTransaction}
            className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold text-main hover:bg-site bg-surface border border-border flex items-center gap-1.5 cursor-pointer"
            title="Refresh order status"
          >
            <RefreshCw className="w-3.5 h-3.5 text-accent" />
            <span>Refresh</span>
          </button>
          {authenticatedRole === 'BUYER' && (
            <button
              type="button"
              onClick={handleSwitchOrderSession}
              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold text-muted hover:text-main bg-site border border-border cursor-pointer"
            >
              Sign out
            </button>
          )}
        </div>
      </div>

      {!liveMode && perspective === 'vendor' && isNewPayment && (
        <div
          role="status"
          className="bg-surface border border-border rounded-2xl p-3.5 text-xs text-muted flex items-start gap-2.5"
        >
          <Store className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong className="text-main">Seller view active:</strong> You are signed in as the seller for this order in this browser. To preview the buyer tracking view, open this link in a private window or another browser.
          </p>
        </div>
      )}

      <EscrowStepper status={transaction.status} transaction={transaction} />

      {/* Authoritative Role- & State-Focused Guidance Card */}
      <div
        data-testid="order-primary-guidance"
        className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="space-y-1 min-w-0">
          <p className="text-sm sm:text-base font-heading font-semibold text-main">
            {presentation.primaryHeading}
          </p>
          <p className="text-xs text-muted leading-relaxed">{presentation.primaryMessage}</p>
        </div>
        <div className="shrink-0">
          <StatusBadge status={transaction.status} transaction={transaction} size="sm" />
        </div>
      </div>

      {/* Failed Delivery / Expired Code Recovery Banner (Buyer only) */}
      {perspective === 'buyer' && showResendPromptBanner && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">
                {transaction.code_expired
                  ? 'Your release code expired — your money stays safely held.'
                  : "Didn't receive your code? Send it again."}
              </p>
              <p className="text-[11px] opacity-90">
                Request a fresh 6-digit release code via verified WhatsApp OTP. Your previous code is disabled immediately. Payment is never released automatically solely because a deadline passed.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleStartResendCode}
            className="shrink-0 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
          >
            Send a new code
          </button>
        </div>
      )}

      {/* Active Risk Hold Banner */}
      {(transaction.order_blocked || transaction.review_hold) && (
        <div
          role="status"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-rose-900"
        >
          <AlertOctagon className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">
              {transaction.order_blocked
                ? 'Order Blocked Pending Security Investigation'
                : 'Trust & Safety Review Hold Active — Payout Paused'}
            </p>
            <p className="opacity-90">
              {transaction.order_block_reason ||
                transaction.review_hold_reason ||
                'Our risk desk is reviewing this order before payout can be released. Buyer funds remain protected.'}
            </p>
          </div>
        </div>
      )}

      {(coolingNotice ||
        (transaction.code_verified_at &&
          transaction.payout_available_at &&
          !isReleased &&
          !isDisputed &&
          !isTerminated)) && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900"
        >
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">
                {transaction.payout_available_at && new Date(transaction.payout_available_at).getTime() <= Date.now()
                  ? 'Cooling hold finished — ready for settlement'
                  : 'Delivery confirmed — cooling hold active'}
              </p>
              <p>
                {coolingNotice?.message ||
                  `Release code verified (${transaction.payout_available_at ? `payout scheduled after ${formatWatDateTime(transaction.payout_available_at)}` : 'cooling period active'}). Buyer may still report a security issue before payout completes.`}
              </p>
              {coolingSettleError && <p className="text-rose-700 font-semibold">{coolingSettleError}</p>}
            </div>
          </div>
          {transaction.payout_available_at && new Date(transaction.payout_available_at).getTime() <= Date.now() && (
            <button
              type="button"
              onClick={handleCompleteCoolingSettle}
              disabled={isSettlingCooling}
              className="px-4 py-2 rounded-xl bg-accent hover:opacity-90 text-white font-bold text-xs shrink-0 cursor-pointer disabled:opacity-50"
            >
              {isSettlingCooling ? 'Settling...' : 'Complete Settlement'}
            </button>
          )}
        </div>
      )}

      {/* Order Overview & Authoritative WAT Schedule */}
      <div className="bg-surface rounded-3xl border border-border p-5 sm:p-6 shadow-xs space-y-5 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted block">
              Order Reference &middot; {shortOrderRef}
            </span>
            <h2 className="text-xl sm:text-2xl font-heading font-semibold text-main tracking-tight">
              {transaction.item_name}
            </h2>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-muted">
              <span>Seller: <strong className="text-main">{transaction.vendor_handle}</strong></span>
              <span>&middot;</span>
              <span>
                {isInterstate
                  ? `Interstate (${deliveryWindowDays}d delivery + ${graceDays}d grace)`
                  : `Same-City (${deliveryWindowDays}d delivery + ${graceDays}d grace)`}
              </span>
            </div>
          </div>
          <div className="self-start sm:self-auto flex flex-col sm:items-end shrink-0">
            <span className="text-xl sm:text-2xl font-heading font-bold tabular-nums text-main">
              {formatNaira(Number(transaction.total_amount))}
            </span>
            <div className="mt-1">
              <StatusBadge status={transaction.status} transaction={transaction} size="sm" />
            </div>
          </div>
        </div>

        {/* Role-Differentiated Financial Summary */}
        {surfaceMode === 'buyer' ? (
          <div data-testid="buyer-financial-summary" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Order amount</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(agreedSellerAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Protection fee</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(protectionFeeAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Total paid</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(buyerTotalAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">
                {presentation.hasExcessPayment || presentation.hasUnreconciledFunds || presentation.stateKey === 'REFUND_PENDING' || presentation.stateKey === 'REFUNDED'
                  ? 'Refund & protection status'
                  : 'Protection status'}
              </span>
              <strong className="font-heading tabular-nums text-accent text-sm block mt-0.5">
                {presentation.hasExcessPayment
                  ? `${formatNaira(Number(transaction.excess_amount || 0))} excess return`
                  : presentation.statusLabel}
              </strong>
            </div>
          </div>
        ) : (
          <div data-testid="seller-financial-summary" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Agreed seller amount</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(agreedSellerAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Expected settlement</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(agreedSellerAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Buyer-paid protection fee</span>
              <strong className="font-heading tabular-nums text-main text-sm block mt-0.5">
                {formatNaira(protectionFeeAmount)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-site border border-border">
              <span className="text-[11px] text-muted block">Confirmed payout</span>
              <strong className="font-heading tabular-nums text-accent text-sm block mt-0.5">
                {isReleased ? `${formatNaira(agreedSellerAmount)} paid` : presentation.statusLabel}
              </strong>
            </div>
          </div>
        )}

        {/* Frozen Agreed Product Details (Progressive Disclosure) */}
        <AgreedProductDetailsCard
          transactionId={transaction.id}
          pricingSnapshot={transaction.pricing_snapshot}
          collapsible={true}
          defaultOpen={false}
          title="Agreed product details & photos"
        />

        {/* Authoritative Nigerian WAT Schedule Breakdown (Progressive Disclosure) */}
        {presentation.showDeadlinesGrid && !isAwaitingPayment && !isTerminated && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
              <div
                className={`p-3 rounded-xl border ${
                  transaction.is_dispatch_overdue
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-site border-border text-muted'
                }`}
              >
                <span className="font-bold block text-main">Dispatch deadline</span>
                <span className="font-heading tabular-nums block mt-0.5">
                  {transaction.dispatch_deadline_at
                    ? formatWatDateTime(transaction.dispatch_deadline_at)
                    : `Within ${dispatchWindowDays} days of payment`}
                </span>
              </div>

              <div className="p-3 rounded-xl border bg-site border-border text-muted">
                <span className="font-bold block text-main">Actual dispatch date</span>
                <span className="font-heading tabular-nums block mt-0.5">
                  {transaction.dispatched_at
                    ? formatWatDateTime(transaction.dispatched_at)
                    : 'Not yet dispatched'}
                </span>
              </div>

              <div className="p-3 rounded-xl border bg-site border-border text-muted">
                <span className="font-bold block text-main">Agreed delivery target</span>
                <span className="font-heading tabular-nums block mt-0.5">
                  {transaction.delivery_deadline_at
                    ? formatWatDate(transaction.delivery_deadline_at)
                    : `${deliveryWindowDays} days from payment`}
                </span>
                <span className="text-[10px] opacity-80 block mt-0.5">
                  {deliveryWindowDays}-day {isInterstate ? 'interstate' : 'same-city'} window
                </span>
              </div>

              <div className="p-3 rounded-xl border bg-site border-border text-muted">
                <span className="font-bold block text-main">Release code expiry</span>
                <span className="font-heading tabular-nums block mt-0.5">
                  {transaction.code_expires_at
                    ? formatWatDateTime(transaction.code_expires_at)
                    : 'Active while order is protected'}
                </span>
                <span className="text-[10px] opacity-80 block mt-0.5">
                  Includes {graceDays}-day grace period
                </span>
              </div>
            </div>

            <p className="text-[11px] text-muted bg-site border border-border rounded-xl px-3 py-2 leading-relaxed">
              Payment link expiry only applies before payment. Once funded, your order stays protected through delivery — expired codes or missed deadlines never release funds automatically.
            </p>

            {transaction.is_dispatch_overdue && (
              <p className="text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                Dispatch deadline has passed. Buyer funds remain protected and are never released automatically when a deadline expires.
              </p>
            )}
          </div>
        )}

        {isAwaitingPayment && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-center space-y-2">
            <p className="text-xs text-amber-900 font-medium">
              This order has not been paid yet. The buyer must first pay into escrow.
            </p>
            <Link
              href={`/pay/${transaction.id}`}
              className="inline-block px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl shadow-xs"
            >
              Go to Buyer Checkout Page
            </Link>
          </div>
        )}

        {isTerminated && (
          <div className="bg-site border border-border rounded-2xl p-5 text-center space-y-2">
            <XCircle className="w-8 h-8 text-muted mx-auto" />
            <h3 className="text-sm font-heading font-semibold text-main">
              Order Status: {transaction.status}
            </h3>
            <p className="text-xs text-muted">
              {transaction.cancellation_reason || 'This escrow order has closed.'}
            </p>
          </div>
        )}

        {/* Shared Dispute Arbitration, Evidence & Response Section */}
        {isDisputed && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-800 font-bold text-sm">
                <AlertOctagon className="w-5 h-5 shrink-0" />
                <span>
                  Dispute Open
                  {activeScenario ? ` — ${activeScenario.plainTitle}` : ''}
                </span>
              </div>
              {transaction.dispute_sla && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 border border-rose-200 text-[11px] font-heading tabular-nums font-bold text-rose-800">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Response window remaining: {transaction.dispute_sla.formattedRemaining}</span>
                </div>
              )}
            </div>

            <div className="bg-surface p-3.5 rounded-xl border border-rose-500/20 text-xs space-y-1">
              <span className="font-bold text-main block">
                Opened by {transaction.dispute_raised_by || 'BUYER'}:
              </span>
              <p className="text-muted">&quot;{transaction.dispute_reason || 'Order disputed'}&quot;</p>
              {transaction.counterparty_response_text && (
                <p className="pt-2 border-t border-border text-main font-medium">
                  {transaction.counterparty_response_text}
                </p>
              )}
            </div>

            {/* Private Evidence Summary — Counterparty Count Only */}
            <div className="bg-surface p-3.5 rounded-xl border border-border text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-main flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-accent" />
                  <span>Private Dispute Evidence</span>
                </span>
                <span className="text-[11px] font-semibold text-muted">
                  Counterparty evidence files submitted:{' '}
                  <strong className="text-main">
                    {transaction.evidence_summary?.counterpartyDisputeEvidenceCount ?? 0}
                  </strong>{' '}
                  (private to Relyvora Trust &amp; Safety admins)
                </span>
              </div>

              {Array.isArray(transaction.evidence_summary?.ownFiles) &&
                transaction.evidence_summary.ownFiles.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-muted block">Your uploaded files:</span>
                    {transaction.evidence_summary.ownFiles.map((f: any) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 bg-site px-3 py-1.5 rounded-lg border border-border"
                      >
                        <span className="truncate text-[11px] font-medium text-main">
                          {f.original_filename || f.evidence_category} ({f.mime_type})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenOwnEvidenceFile(f.id)}
                          className="text-[11px] font-semibold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <span>View</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

              <form onSubmit={handleUploadDisputeEvidence} className="pt-2 border-t border-border space-y-2.5">
                <EvidenceUploadField
                  label={`Add dispute evidence (${perspective === 'vendor' ? 'Seller' : 'Buyer'})`}
                  file={extraEvidenceFile}
                  onFileChange={(f) => {
                    setExtraEvidenceFile(f);
                    setEvidenceError(null);
                  }}
                  isUploading={isUploadingEvidence}
                  successMessage={evidenceNotice}
                  errorMessage={evidenceError}
                  compact
                />
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    placeholder="Short caption (optional)"
                    value={extraEvidenceNote}
                    onChange={(e) => setExtraEvidenceNote(e.target.value)}
                    className="flex-1 bg-site border border-border rounded-xl px-3 py-2 text-xs text-main"
                  />
                  <button
                    type="submit"
                    disabled={isUploadingEvidence || !extraEvidenceFile}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-accent text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingEvidence ? 'Uploading...' : 'Upload evidence'}
                  </button>
                </div>
              </form>

              <form onSubmit={handleSubmitDisputeResponse} className="pt-2 border-t border-border space-y-2">
                <label className="text-[11px] font-bold text-main block">
                  Submit Written Response ({perspective === 'vendor' ? 'Seller' : 'Buyer'}):
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add your explanation or tracking confirmation..."
                    value={responseText}
                    onChange={(e) => setResponseText(e.target.value)}
                    className="flex-1 bg-site border border-border rounded-lg px-3 py-1.5 text-xs text-main"
                  />
                  <button
                    type="submit"
                    disabled={isSendingResponse || responseText.trim().length < 3}
                    className="px-3.5 py-1.5 rounded-lg bg-surface border border-border hover:bg-site text-main font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isSendingResponse ? 'Saving...' : 'Submit Response'}
                  </button>
                </div>
                {responseNotice && <p className="text-[11px] text-emerald-600 font-semibold">{responseNotice}</p>}
              </form>
            </div>
          </div>
        )}

        {/* PERSPECTIVE 1: BUYER VIEW */}
        {perspective === 'buyer' && !isAwaitingPayment && !isTerminated && (
          <div className="space-y-5 pt-2">
            {/* Buyer Dispatch Summary (shown once seller has dispatched) */}
            {transaction.dispatched_at && (
              <div className="bg-site border border-border rounded-2xl p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-sm font-heading font-semibold text-main flex items-center gap-2">
                    <Truck className="w-4 h-4 text-accent" aria-hidden="true" />
                    <span>Dispatch details</span>
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent/10 text-accent border border-accent/20">
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>Dispatched {formatWatDateTime(transaction.dispatched_at)}</span>
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs pt-1">
                  <div className="bg-surface border border-border rounded-xl p-3">
                    <span className="text-[11px] text-muted block">Courier / rider</span>
                    <span className="font-semibold text-main">{transaction.courier_name || 'Logged by seller'}</span>
                  </div>
                  {transaction.courier_phone && (
                    <div className="bg-surface border border-border rounded-xl p-3">
                      <span className="text-[11px] text-muted block">Rider phone</span>
                      <span className="font-semibold text-main font-heading tabular-nums">{transaction.courier_phone}</span>
                    </div>
                  )}
                  {transaction.tracking_number && (
                    <div className="bg-surface border border-border rounded-xl p-3">
                      <span className="text-[11px] text-muted block">Waybill / reference</span>
                      <span className="font-semibold text-main font-heading tabular-nums">{transaction.tracking_number}</span>
                    </div>
                  )}
                </div>
                {transaction.dispatch_notes && (
                  <p className="text-xs text-muted">Note from seller: {transaction.dispatch_notes}</p>
                )}
              </div>
            )}

            {!isReleased && !isDisputed && (
              <div className="bg-surface text-main rounded-3xl p-5 sm:p-6 shadow-card relative overflow-hidden border-2 border-accent/30">
                <div className="relative z-10 space-y-4 text-center sm:text-left">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-accent/10 text-accent border border-accent/25 self-center sm:self-auto">
                      <KeyRound className="w-3.5 h-3.5 text-accent" />
                      <span>Delivery Release Code</span>
                    </div>
                    <span className="text-xs text-muted">Inspect package before sharing</span>
                  </div>

                  {liveMode ? (
                    <div className="space-y-4 pt-1">
                      <div className="space-y-2">
                        <h3 className="text-lg sm:text-xl font-heading font-bold text-main">
                          Your release code was sent to {transaction.buyer_phone_masked || 'your WhatsApp number'}
                        </h3>
                        <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-xl">
                          Give the code to the dispatch rider only after you have opened the package and checked the items.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
                        <button
                          type="button"
                          onClick={handleStartResendCode}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-site hover:bg-border/40 text-main text-xs font-bold flex items-center gap-2 border border-border transition-all cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-accent" />
                          <span>Didn&apos;t receive your code? Send it again</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                        <div>
                          <h3 className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 inline-block">
                            Test code: in live mode this is sent by WhatsApp.
                          </h3>
                          {activeReleaseCode ? (
                            <div className="text-4xl sm:text-5xl font-heading tabular-nums font-bold tracking-widest text-accent mt-2 select-all">
                              {activeReleaseCode}
                            </div>
                          ) : (
                            <p className="text-xs text-muted mt-2 max-w-md leading-relaxed">
                              Release codes are never stored in browser storage or page URLs. Tap &ldquo;Issue new test code&rdquo; if you need a fresh sandbox code for this order.
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2">
                          {activeReleaseCode && (
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              className="min-h-[40px] px-4 py-2 rounded-xl bg-site hover:bg-border/40 text-main text-xs font-bold flex items-center justify-center gap-2 border border-border transition-all cursor-pointer"
                            >
                              {copiedCode ? <Check className="w-4 h-4 text-accent" /> : <Copy className="w-4 h-4" />}
                              <span>{copiedCode ? 'Copied' : 'Copy code'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleStartResendCode}
                            className="min-h-[40px] px-4 py-2 rounded-xl bg-site hover:bg-border/40 text-main text-xs font-bold flex items-center justify-center gap-2 border border-border transition-all cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-accent" />
                            <span>Issue new test code</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  {isCodeLocked && (
                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <strong>Security Notice:</strong> Escrow release locked after 5 incorrect attempts. Your funds remain safe.
                      </div>
                    </div>
                  )}

                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-left flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-xs text-amber-950 leading-relaxed font-semibold">
                        IMPORTANT DELIVERY CHECK: Giving the code releases the money
                      </p>
                      <p className="text-xs text-amber-900 leading-relaxed">
                        {liveMode
                          ? 'The release code is sent only to the buyer. Give the code to the dispatch rider only after you have opened the package and checked the items.'
                          : 'In live mode the release code is sent only to the buyer on WhatsApp. Give it only after opening and checking the package.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {isReleased && (
              <div className="bg-accent/10 border border-accent/30 rounded-2xl p-5 text-center space-y-3">
                <CheckCircle2 className="w-10 h-10 text-accent mx-auto" />
                <h3 className="text-base font-heading font-semibold text-main">Order Completed &amp; Funds Released</h3>
                <p className="text-xs text-muted max-w-md mx-auto">
                  The delivery release code was verified and funds of {formatNaira(Number(transaction.item_price))} were moved to the seller.
                </p>
                <div className="bg-surface border border-border rounded-xl p-3 text-left text-xs space-y-1.5 max-w-md mx-auto">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Seller Payout Transfer:</span>
                    <span className="font-semibold text-main">
                      {formatNaira(Number(transaction.item_price))} • {transaction.anchor_vendor_transfer_id || transaction.payout_transfer_id || 'Recorded'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Protection fee:</span>
                    <span className="font-semibold text-main">
                      {formatNaira(Number(transaction.protection_fee))} • {transaction.anchor_fee_transfer_id || 'Recorded'}
                    </span>
                  </div>
                </div>

                {/* Post-Settlement Support Complaint Pathway */}
                <div className="bg-surface border border-border rounded-xl p-4 text-left space-y-2.5 max-w-md mx-auto mt-3">
                  <h4 className="text-xs font-bold text-main">Need help after settlement? Log a Support Complaint</h4>
                  <p className="text-[11px] text-muted leading-snug">
                    Once seller payout has settled, funds cannot be clawed back automatically through in-escrow disputes. You can still log a post-settlement support complaint for Trust &amp; Safety review.
                  </p>
                  {complaintSuccess && <p className="text-xs font-semibold text-emerald-700">{complaintSuccess}</p>}
                  {complaintError && <p className="text-xs font-semibold text-rose-700">{complaintError}</p>}
                  <form onSubmit={handleSubmitComplaint} className="space-y-2">
                    <textarea
                      rows={2}
                      minLength={10}
                      required
                      placeholder="Describe the post-settlement issue (min 10 characters)..."
                      value={complaintText}
                      onChange={(e) => setComplaintText(e.target.value)}
                      className="w-full bg-site border border-border rounded-xl p-2.5 text-xs text-main"
                    />
                    <button
                      type="submit"
                      disabled={isSubmittingComplaint || complaintText.trim().length < 10}
                      className="px-4 py-2 rounded-xl bg-site hover:bg-border/40 border border-border text-main font-bold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {isSubmittingComplaint ? 'Submitting...' : 'Submit Post-Settlement Complaint'}
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* Contextual Buyer Refund Account Section (ONLY shown when a refund, dispute, or excess payment applies) */}
            {presentation.showRefundDestinationPanel && (
              <div
                data-testid="buyer-refund-destination-panel"
                className="bg-site border border-border rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-accent" />
                    <h3 className="text-sm font-heading font-semibold text-main">
                      Refund bank account
                    </h3>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                      transaction.refund_destination_verified
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {transaction.refund_destination_verified
                      ? `Confirmed: ${transaction.refund_destination_masked || 'On file'}`
                      : 'Originating account preferred'}
                  </span>
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  Where supported, eligible refunds return to the originating payment account. If an alternative Nigerian bank account is required, confirm your bank details below via WhatsApp verification (subject to ownership and compliance checks).
                </p>

                {refundStatusMsg && (
                  <p className="text-xs text-emerald-800 font-semibold">{refundStatusMsg}</p>
                )}
                {refundErrorMsg && (
                  <p className="text-xs text-rose-700 font-semibold">{refundErrorMsg}</p>
                )}

                <form onSubmit={handleSaveRefundDestination} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                  <div>
                    <label className="block text-[11px] font-bold text-main mb-1">Bank</label>
                    <select
                      value={refundBankCode}
                      onChange={(e) => setRefundBankCode(e.target.value)}
                      className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main"
                    >
                      <option value="">Select bank...</option>
                      {NIGERIAN_BANKS.map((b) => (
                        <option key={b.code} value={b.code}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-main mb-1">10-digit account number</label>
                    <input
                      type="text"
                      maxLength={10}
                      placeholder="10-digit account number"
                      value={refundAccNum}
                      onChange={(e) => setRefundAccNum(e.target.value.replace(/\D/g, ''))}
                      className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs font-heading tabular-nums text-main"
                    />
                  </div>
                  {!refundOtpSent ? (
                    <button
                      type="button"
                      onClick={handleSendRefundDestOtp}
                      disabled={isSubmittingRefund || !refundBankCode || refundAccNum.length !== 10}
                      className="py-2 px-3 rounded-xl bg-accent text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {isSubmittingRefund ? 'Sending OTP...' : 'Confirm via WhatsApp OTP'}
                    </button>
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        maxLength={6}
                        placeholder="OTP"
                        value={refundOtpInput}
                        onChange={(e) => setRefundOtpInput(e.target.value.replace(/\D/g, ''))}
                        className="w-24 bg-surface border border-border rounded-xl px-2 py-2 text-xs font-heading tabular-nums text-center text-main"
                      />
                      <button
                        type="submit"
                        disabled={isSubmittingRefund || refundOtpInput.length !== 6}
                        className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}

            {/* Buyer Report a Problem / Support Row */}
            {!isReleased && !isDisputed && (
              <div className="pt-3 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-muted text-center sm:text-left">
                  <span>Need general help with this order?</span>{' '}
                  <button
                    type="button"
                    onClick={() => setIsSupportModalOpen(true)}
                    className="text-accent font-semibold hover:underline cursor-pointer"
                  >
                    Contact support
                  </button>
                </div>
                {eligibleBuyerDisputes.length > 0 && (
                  <button
                    type="button"
                    onClick={openBuyerDisputeModal}
                    className="w-full sm:w-auto min-h-[42px] px-5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-700" />
                    <span>Report a problem</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* PERSPECTIVE 2: SELLER VIEW (State-prioritised actions, consistent terminology) */}
        {perspective === 'vendor' && !isAwaitingPayment && !isTerminated && (
          <div className="space-y-5 pt-2">
            {/* Primary Action when DISPATCHED: Confirm Delivery first; when FUNDS_LOCKED: Dispatch Details first */}
            {(() => {
              const confirmDeliverySection = (
                <div key="confirm-delivery" className="bg-site border border-border rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-sm font-heading font-semibold text-main">
                        Confirm delivery
                      </h3>
                      <p className="text-xs text-muted mt-0.5 leading-relaxed">
                        Enter the 6-digit release code shared by the buyer or dispatch rider after order inspection.
                      </p>
                    </div>
                    {transaction.status === 'DISPATCHED' && !isDisputed && !isReleased && (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent/10 text-accent border border-accent/20">
                        Next step
                      </span>
                    )}
                  </div>

                  {isDisputed ? (
                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-rose-800">
                      <AlertOctagon className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                      <div>
                        <strong>Code entry paused:</strong> This order is under dispute review. Payout cannot be released until resolved.
                      </div>
                    </div>
                  ) : isCodeLocked ? (
                    <div className="bg-rose-50 border-2 border-rose-200 rounded-2xl p-5 space-y-2">
                      <div className="flex items-center gap-2 text-rose-800 font-bold text-sm">
                        <AlertOctagon className="w-5 h-5 text-rose-700" />
                        <span>Security lockout active</span>
                      </div>
                      <p className="text-xs text-rose-800 leading-relaxed">
                        Code verification locked after 5 incorrect attempts. Please contact Relyvora Support.
                      </p>
                    </div>
                  ) : isReleased ? (
                    <div className="bg-accent/10 border border-accent/20 rounded-xl p-4 space-y-2.5">
                      <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-accent">
                        <span>Settlement confirmed ({formatNaira(Number(transaction.item_price))})</span>
                        <Sparkles className="w-4 h-4 text-accent" />
                      </div>
                      <div className="bg-surface border border-border rounded-lg p-3 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Seller payout transfer:</span>
                          <span className="font-semibold text-main">
                            {formatNaira(Number(transaction.item_price))} &middot; {transaction.anchor_vendor_transfer_id || transaction.payout_transfer_id || 'Recorded'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Protection fee transfer:</span>
                          <span className="font-semibold text-main">
                            {formatNaira(Number(transaction.protection_fee))} &middot; {transaction.anchor_fee_transfer_id || 'Recorded'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : transaction.status !== 'DISPATCHED' ? (
                    <div className="bg-surface border border-border rounded-xl p-4 text-xs text-muted flex items-start gap-2.5">
                      <Truck className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        <strong className="text-main">Dispatch required first:</strong> Submit your courier details and dispatch proof above before entering the buyer&apos;s 6-digit delivery release code.
                      </p>
                    </div>
                  ) : (
                    <form onSubmit={handleVerifyCode} className="space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          id="vendor-release-code-input"
                          name="releaseCode"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="6-digit release code"
                          value={enteredCode}
                          onChange={(e) => {
                            setEnteredCode(e.target.value.replace(/\D/g, ''));
                            setVerificationError(null);
                          }}
                          className="flex-1 min-h-[48px] bg-surface border border-border rounded-xl px-4 py-3 text-lg font-heading tabular-nums font-bold tracking-widest text-main text-center focus:outline-none focus:ring-2 focus:ring-accent"
                        />
                        <button
                          type="submit"
                          disabled={isVerifying || enteredCode.trim().length !== 6}
                          className="min-h-[48px] px-5 py-3 rounded-xl bg-accent hover:opacity-95 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-card disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{isVerifying ? 'Verifying...' : 'Verify release code'}</span>
                        </button>
                      </div>

                      {verificationError && (
                        <div role="status" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>{verificationError}</span>
                        </div>
                      )}

                      {/* Isolated Sandbox Cooling-Hold Testing Drawer (Default OFF, hidden in production/live) */}
                      {!liveMode && (
                        <details className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                          <summary className="cursor-pointer font-semibold text-amber-950 select-none">
                            Sandbox testing options (standard cooling hold active by default)
                          </summary>
                          <div className="mt-2.5 pt-2.5 border-t border-amber-200/80 space-y-2">
                            <p className="text-[11px] text-amber-900 leading-relaxed">
                              By default, delivery verification follows the real cooling-hold rule. Enable accelerated settlement below only when testing post-cooling settlement in sandbox. This option is unavailable and rejected in live/production mode.
                            </p>
                            <label className="flex items-start gap-2 text-xs text-amber-950 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={sandboxSkipCoolingHold}
                                onChange={(e) => setSandboxSkipCoolingHold(e.target.checked)}
                                className="mt-0.5 rounded border-amber-400 text-accent focus:ring-accent cursor-pointer"
                              />
                              <span>Accelerate sandbox settlement (skip cooling hold for this test run)</span>
                            </label>
                          </div>
                        </details>
                      )}
                    </form>
                  )}
                </div>
              );

              const dispatchDetailsSection = (
                <div key="dispatch-details" className="bg-site border border-border rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-sm font-heading font-semibold text-main">
                        Dispatch details
                      </h3>
                      <p className="text-xs text-muted mt-0.5 leading-relaxed">
                        {transaction.status === 'FUNDS_LOCKED'
                          ? 'Upload a package photo, video, or waybill receipt and enter courier details to mark this order dispatched.'
                          : 'Recorded courier details and private dispatch evidence for this order.'}
                      </p>
                    </div>
                    {transaction.status === 'DISPATCHED' || isReleased ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-accent/10 text-accent border border-accent/20">
                        <Check className="w-3.5 h-3.5 text-accent" />
                        <span>Dispatched</span>
                      </span>
                    ) : transaction.status === 'FUNDS_LOCKED' ? (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent/10 text-accent border border-accent/20">
                        Next step
                      </span>
                    ) : null}
                  </div>

                  {transaction.status === 'FUNDS_LOCKED' && (
                    <form onSubmit={handleMarkDispatched} className="space-y-3.5">
                      {dispatchError && (
                        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                          {dispatchError}
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          placeholder="Courier or dispatch rider name *"
                          value={carrierName}
                          onChange={(e) => setCarrierName(e.target.value)}
                          className="min-h-[42px] bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main"
                        />
                        <input
                          type="tel"
                          required
                          placeholder="Rider or courier phone *"
                          value={carrierPhone}
                          onChange={(e) => setCarrierPhone(e.target.value)}
                          className="min-h-[42px] bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required={isInterstate}
                          placeholder={
                            isInterstate
                              ? 'Waybill or tracking number (required for interstate) *'
                              : 'Tracking or waybill reference (optional)'
                          }
                          value={trackingReference}
                          onChange={(e) => setTrackingReference(e.target.value)}
                          className="min-h-[42px] bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main"
                        />
                        <input
                          type="text"
                          placeholder="Dispatch notes (optional)"
                          value={dispatchNotes}
                          onChange={(e) => setDispatchNotes(e.target.value)}
                          className="min-h-[42px] bg-surface border border-border rounded-xl px-3 py-2 text-xs text-main"
                        />
                      </div>

                      <EvidenceUploadField
                        label="Package photo, video, or waybill receipt"
                        file={dispatchProofFile}
                        onFileChange={(f) => {
                          setDispatchProofFile(f);
                          setDispatchError(null);
                        }}
                        required
                        isUploading={isDispatching}
                      />

                      <button
                        type="submit"
                        disabled={isDispatching}
                        className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-card disabled:opacity-60 cursor-pointer"
                      >
                        <Truck className="w-4 h-4 text-white" />
                        <span>{isDispatching ? 'Uploading & marking dispatched...' : 'Submit dispatch details'}</span>
                      </button>
                    </form>
                  )}

                  {(transaction.status === 'DISPATCHED' || isReleased || isDisputed) && (
                    <div className="space-y-3 text-xs">
                      <div className="bg-surface border border-border rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-muted">
                        <div>
                          <span className="text-[11px] block">Courier / rider</span>
                          <strong className="text-main">{transaction.courier_name || 'Logged'}</strong>
                        </div>
                        {transaction.courier_phone && (
                          <div>
                            <span className="text-[11px] block">Courier phone</span>
                            <strong className="text-main font-heading tabular-nums">{transaction.courier_phone}</strong>
                          </div>
                        )}
                        {transaction.tracking_number && (
                          <div>
                            <span className="text-[11px] block">Waybill / tracking</span>
                            <strong className="text-main font-heading tabular-nums">{transaction.tracking_number}</strong>
                          </div>
                        )}
                        <div>
                          <span className="text-[11px] block">Dispatched at</span>
                          <strong className="text-main font-heading tabular-nums">
                            {formatWatDateTime(transaction.dispatched_at, 'Recorded')}
                          </strong>
                        </div>
                      </div>

                      {sellerEvidenceFiles.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-muted block">
                            Uploaded dispatch &amp; handover files ({sellerEvidenceFiles.length}):
                          </span>
                          <div className="space-y-1.5">
                            {sellerEvidenceFiles.map((f: any) => (
                              <div
                                key={f.id}
                                className="flex items-center justify-between gap-2 bg-surface px-3 py-2 rounded-xl border border-border"
                              >
                                <span className="truncate text-[11px] font-medium text-main">
                                  {f.original_filename || f.evidence_category}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleOpenOwnEvidenceFile(f.id)}
                                  className="text-[11px] font-semibold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <span>View</span>
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {transaction.status === 'DISPATCHED' && !isReleased && !isDisputed && (
                        <details className="rounded-xl border border-border bg-surface p-3.5">
                          <summary className="cursor-pointer text-xs font-semibold text-main select-none">
                            Add delivery handover proof (optional)
                          </summary>
                          <form onSubmit={handleUploadHandoverProof} className="mt-3 pt-3 border-t border-border space-y-3">
                            <EvidenceUploadField
                              label="Delivery handover photo or signed waybill"
                              file={handoverFile}
                              onFileChange={(f) => {
                                setHandoverFile(f);
                                setHandoverError(null);
                              }}
                              isUploading={isUploadingHandover}
                              successMessage={handoverNotice}
                              errorMessage={handoverError}
                              compact
                            />
                            <button
                              type="submit"
                              disabled={isUploadingHandover || !handoverFile}
                              className="min-h-[38px] px-4 py-2 rounded-xl bg-site border border-border hover:bg-border/35 text-main font-bold text-xs cursor-pointer disabled:opacity-50"
                            >
                              {isUploadingHandover ? 'Uploading...' : 'Upload handover proof'}
                            </button>
                          </form>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );

              return transaction.status === 'FUNDS_LOCKED'
                ? [dispatchDetailsSection, confirmDeliverySection]
                : [confirmDeliverySection, dispatchDetailsSection];
            })()}

            {/* Seller Report a Problem Row (only available when seller-eligible dispute categories apply) */}
            {!isReleased && !isDisputed && eligibleVendorDisputes.length > 0 && (
              <div className="pt-3 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-muted text-center sm:text-left">
                  <span>Buyer refusing delivery or withholding release code after receiving the order?</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDisputeRole('VENDOR');
                    setSelectedScenarioId(eligibleVendorDisputes[0].id);
                    setOtpSent(false);
                    setDisputeError(null);
                    setIsDisputeModalOpen(true);
                  }}
                  className="w-full sm:w-auto min-h-[40px] px-4 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer shrink-0"
                >
                  <AlertTriangle className="w-4 h-4" />
                  <span>Report a problem</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Resend Release Code Modal */}
      {isResendModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
          <div className="bg-surface rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-border">
            <div className="bg-surface text-main p-5 flex items-center justify-between border-b border-border">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-accent" />
                <h3 className="font-heading font-semibold text-base text-main">Resend Release Code</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsResendModalOpen(false);
                  setResendError(null);
                }}
                className="text-muted hover:text-main cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmResendCode} className="p-5 sm:p-6 space-y-4">
              {resendSuccess ? (
                <div className="space-y-4 text-center py-2">
                  <CheckCircle2 className="w-10 h-10 text-accent mx-auto" />
                  <p className="text-xs sm:text-sm text-main font-medium leading-relaxed">{resendSuccess}</p>
                  <button
                    type="button"
                    onClick={() => setIsResendModalOpen(false)}
                    className="w-full py-2.5 rounded-xl bg-accent text-white font-bold text-xs sm:text-sm cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-xs text-muted leading-relaxed">
                    {resendOtpNotice ||
                      (liveMode
                        ? `We will send a 6-digit phone verification code to ${resendMaskedPhone || transaction.buyer_phone_masked || 'your WhatsApp number'} to authorise this request. That verification code is not your delivery release code. Once verified, a new delivery release code is issued and your previous code is permanently invalidated.`
                        : 'Test mode: enter the 6-digit phone verification code below to authorise issuing a new delivery release code (the verification code is separate from the delivery release code). Your previous delivery release code stops working immediately.')}
                  </p>
                  {resendError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                      {resendError}
                    </div>
                  )}
                  {isSendingResendOtp ? (
                    <div className="py-4 text-center text-xs text-muted">Sending one-time verification code...</div>
                  ) : resendOtpSent ? (
                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-main uppercase">
                        Enter 6-Digit Phone Verification Code:
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        placeholder="6-digit code"
                        value={resendOtpInput}
                        onChange={(e) => setResendOtpInput(e.target.value.replace(/\D/g, ''))}
                        className="w-full bg-site border border-border rounded-xl p-3 text-center text-xl font-heading tabular-nums font-bold tracking-widest text-main"
                      />
                    </div>
                  ) : null}
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsResendModalOpen(false)}
                      className="px-4 py-2 text-xs font-semibold text-muted hover:text-main cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isVerifyingResendOtp || !resendOtpSent || resendOtpInput.trim().length !== 6}
                      className="px-4 py-2.5 rounded-xl bg-accent text-white font-bold text-xs disabled:opacity-50 cursor-pointer"
                    >
                      {isVerifyingResendOtp ? 'Generating New Code...' : 'Verify & Issue New Code'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Guided Multi-Step Dispute Flow */}
      <GuidedDisputeModal
        isOpen={isDisputeModalOpen}
        onClose={() => setIsDisputeModalOpen(false)}
        transactionId={transaction.id}
        role={disputeRole}
        eligibleScenarios={activeModalDisputeScenarios}
        maskedBuyerPhone={maskedPhone}
        onSubmitted={loadTransaction}
      />
      <BuyerSupportModal
        isOpen={isSupportModalOpen}
        onClose={() => setIsSupportModalOpen(false)}
        actorContext={surfaceMode}
        orderId={transaction.id}
        orderStatus={transaction.status}
        itemName={transaction.item_name}
        onOpenAiAssistant={() => {
          setIsSupportModalOpen(false);
          setIsAiDrawerOpen(true);
        }}
        onOpenDispute={
          surfaceMode === 'buyer' && !isReleased && !isDisputed && eligibleBuyerDisputes.length > 0
            ? openBuyerDisputeModal
            : undefined
        }
      />
      <RelyvoraAiDrawer
        isOpen={isAiDrawerOpen}
        onClose={() => setIsAiDrawerOpen(false)}
        surface={surfaceMode}
        orderId={transaction.id}
        itemName={transaction.item_name}
        onOpenHumanSupport={() => {
          setIsAiDrawerOpen(false);
          setIsSupportModalOpen(true);
        }}
      />
    </div>
  );

  if (surfaceMode === 'seller') {
    return (
      <SellerWorkspaceShell
        pageTitle={transaction.item_name || 'Order Management'}
        pageSubtitle={`Order ${shortOrderRef}`}
        storeName={transaction.vendor_handle}
      >
        {mainOrderContent}
      </SellerWorkspaceShell>
    );
  }

  return mainOrderContent;
}

export function OrderExperienceView({
  surfaceMode = 'buyer',
}: {
  surfaceMode?: 'buyer' | 'seller';
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex flex-col items-center justify-center p-4">
          <div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin mb-3" />
          <p className="text-sm font-medium text-muted">Loading order...</p>
        </div>
      }
    >
      <EscrowTrackerContent surfaceMode={surfaceMode} />
    </Suspense>
  );
}

export default function EscrowTrackerPage() {
  return <OrderExperienceView surfaceMode="buyer" />;
}
