'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { DisputeScenario } from '@/lib/disputeScenarios';
import { EvidenceUploadField } from '@/components/common/EvidenceUploadField';
import { formatShortOrderRef } from '@/lib/dateFormat';

export interface GuidedDisputeModalProps {
  isOpen: boolean;
  onClose: () => void;
  transactionId: string;
  role: 'BUYER' | 'VENDOR';
  eligibleScenarios: DisputeScenario[];
  maskedBuyerPhone?: string | null;
  authHeaders?: Record<string, string>;
  onSubmitted: () => Promise<void> | void;
}

type DisputeStep = 'issue' | 'details' | 'review' | 'verify' | 'confirmed';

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

export function GuidedDisputeModal({
  isOpen,
  onClose,
  transactionId,
  role,
  eligibleScenarios,
  maskedBuyerPhone,
  authHeaders = {},
  onSubmitted,
}: GuidedDisputeModalProps) {
  const [step, setStep] = useState<DisputeStep>('issue');
  const [selectedScenarioId, setSelectedScenarioId] = useState<number>(
    eligibleScenarios[0]?.id ?? 1
  );
  const [reason, setReason] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [confirmedCaseRef, setConfirmedCaseRef] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setStep('issue');
      setSelectedScenarioId(eligibleScenarios[0]?.id ?? 1);
      setReason('');
      setEvidenceFile(null);
      setOtpCode('');
      setOtpNotice(null);
      setErrorMsg(null);
      setConfirmedCaseRef(null);
    }
  }, [isOpen, eligibleScenarios]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isBusy, onClose]);

  if (!isOpen) return null;

  const activeScenario =
    eligibleScenarios.find((s) => s.id === selectedScenarioId) || eligibleScenarios[0];
  const shortOrderRef = formatShortOrderRef(transactionId);

  const stepNumber =
    step === 'issue' ? 1 : step === 'details' ? 2 : step === 'review' ? 3 : step === 'verify' ? 4 : 5;
  const totalSteps = role === 'BUYER' ? 4 : 3;

  const handleRequestBuyerOtp = async () => {
    setErrorMsg(null);
    setOtpNotice(null);
    setIsBusy(true);
    try {
      const res = await fetch('/api/escrow/dispute/send-otp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not send phone verification code. Please try again.');
        return;
      }
      setOtpNotice(
        json.sandbox_otp
          ? `Test verification code: ${json.sandbox_otp} (authorises opening this dispute; not your delivery release code).`
          : `A 6-digit verification code was sent to ${json.maskedPhone || maskedBuyerPhone || 'your WhatsApp'}.`
      );
      setStep('verify');
    } catch {
      setErrorMsg('Network error while sending verification code. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleFinalSubmit = async () => {
    setErrorMsg(null);
    if (role === 'BUYER' && otpCode.trim().length !== 6) {
      setErrorMsg('Enter the 6-digit phone verification code sent to your WhatsApp.');
      return;
    }

    setIsBusy(true);
    try {
      const evidenceFiles = evidenceFile ? [await fileToBase64Payload(evidenceFile)] : [];
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(role === 'VENDOR' ? authHeaders : {}),
      };
      const res = await fetch('/api/escrow/dispute', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          transactionId,
          actorContext: role === 'VENDOR' ? 'vendor' : 'buyer',
          scenarioId: activeScenario?.id ?? selectedScenarioId,
          disputeReason: reason.trim(),
          ...(role === 'BUYER' ? { otp: otpCode.trim() } : {}),
          evidenceFiles,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not submit your dispute. Please review and try again.');
        return;
      }

      setConfirmedCaseRef(`CASE-${transactionId.slice(0, 8).toUpperCase()}`);
      setStep('confirmed');
      await onSubmitted();
    } catch {
      setErrorMsg('Network error while submitting your dispute. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="guided-dispute-title"
      data-testid="guided-dispute-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0A1B3D]/55 backdrop-blur-xs"
      onClick={() => !isBusy && onClose()}
    >
      <div
        className="bg-surface rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-border max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 bg-surface shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center shrink-0">
              <AlertOctagon className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="guided-dispute-title" className="text-sm sm:text-base font-heading font-semibold text-main truncate">
                {step === 'confirmed' ? 'Dispute submitted' : 'Report a problem'}
              </h2>
              <p className="text-[11px] text-muted">
                {step === 'confirmed'
                  ? `Order ${shortOrderRef}`
                  : `Step ${Math.min(stepNumber, totalSteps)} of ${totalSteps} · Order ${shortOrderRef}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close dispute dialog"
            className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {errorMsg && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
              {errorMsg}
            </div>
          )}

          {/* STEP 1: SELECT ELIGIBLE ISSUE */}
          {step === 'issue' && (
            <div className="space-y-3">
              <p className="text-xs text-muted leading-relaxed">
                Select the issue that best describes what happened. Only categories eligible for this order stage are shown.
              </p>
              <div className="space-y-2">
                {eligibleScenarios.map((sc) => {
                  const selected = sc.id === selectedScenarioId;
                  return (
                    <label
                      key={sc.id}
                      className={`block p-3.5 rounded-2xl border cursor-pointer transition-all ${
                        selected
                          ? 'bg-accent/5 border-accent ring-1 ring-accent/20'
                          : 'bg-site border-border hover:border-muted/40'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="radio"
                          name="dispute-issue"
                          checked={selected}
                          onChange={() => {
                            setSelectedScenarioId(sc.id);
                            setErrorMsg(null);
                          }}
                          className="mt-0.5 text-accent focus:ring-accent"
                        />
                        <div className="space-y-0.5">
                          <span className="font-semibold text-main block">{sc.plainTitle}</span>
                          <span className="text-[11px] text-muted leading-relaxed block">
                            {sc.description}
                          </span>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: DESCRIBE & ATTACH EVIDENCE */}
          {step === 'details' && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-site border border-border">
                <span className="text-[11px] text-muted block">Selected issue</span>
                <strong className="text-main">{activeScenario?.plainTitle}</strong>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="guided-dispute-reason" className="block text-xs font-semibold text-main">
                  Describe what happened *
                </label>
                <textarea
                  id="guided-dispute-reason"
                  rows={4}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="Share clear details (dates, item condition, or delivery issue) to help our team review fairly..."
                  className="w-full bg-site border border-border rounded-xl p-3 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                />
              </div>

              <EvidenceUploadField
                label="Attach supporting evidence (photos, video, or receipt — optional)"
                file={evidenceFile}
                onFileChange={(f) => setEvidenceFile(f)}
                disabled={isBusy}
                compact
              />
            </div>
          )}

          {/* STEP 3: REVIEW & CONSEQUENCES */}
          {step === 'review' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1.5">
                <p className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>What happens when you submit</span>
                </p>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-amber-900 leading-relaxed">
                  <li>Opening an eligible formal dispute pauses settlement while Relyvora reviews evidence from both sides.</li>
                  <li>The other party is given 2 business days to respond with their evidence.</li>
                  <li>Funds are never awarded automatically without review.</li>
                </ul>
              </div>

              <div className="p-4 rounded-2xl bg-site border border-border space-y-2.5">
                <div>
                  <span className="text-[11px] text-muted block">Issue</span>
                  <strong className="text-main">{activeScenario?.plainTitle}</strong>
                </div>
                <div>
                  <span className="text-[11px] text-muted block">Your description</span>
                  <p className="text-main leading-relaxed whitespace-pre-wrap">{reason.trim()}</p>
                </div>
                {evidenceFile && (
                  <div>
                    <span className="text-[11px] text-muted block">Attachment</span>
                    <strong className="text-main">{evidenceFile.name}</strong>
                  </div>
                )}
              </div>

              {role === 'BUYER' && (
                <div className="p-3.5 rounded-2xl bg-surface border border-border text-[11px] text-muted space-y-1">
                  <p className="font-semibold text-main flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-accent" />
                    <span>Next: Confirm via phone verification code</span>
                  </p>
                  <p className="leading-relaxed">
                    To protect your order, we will send a 6-digit verification code to{' '}
                    <strong className="text-main">{maskedBuyerPhone || 'your WhatsApp number'}</strong>{' '}
                    to confirm you want to open this dispute. This code is separate from your delivery release code.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: BUYER PHONE VERIFICATION */}
          {step === 'verify' && (
            <div className="space-y-4">
              {otpNotice && (
                <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium leading-relaxed">
                  {otpNotice}
                </div>
              )}
              <div className="space-y-1.5">
                <label htmlFor="guided-dispute-otp" className="block text-xs font-semibold text-main">
                  Enter 6-digit phone verification code
                </label>
                <p className="text-[11px] text-muted">
                  This code authorises opening your dispute and is separate from your delivery release code.
                </p>
                <input
                  id="guided-dispute-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={otpCode}
                  onChange={(e) => {
                    setOtpCode(e.target.value.replace(/\D/g, ''));
                    setErrorMsg(null);
                  }}
                  className="w-full bg-site border border-border rounded-xl p-3 text-center text-xl font-heading tabular-nums font-bold tracking-[0.25em] text-main"
                />
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRequestBuyerOtp}
                className="text-xs font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50"
              >
                Send a new verification code
              </button>
            </div>
          )}

          {/* STEP 5: CONFIRMED */}
          {step === 'confirmed' && (
            <div className="py-4 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-heading font-semibold text-main">
                  Dispute confirmed &amp; settlement paused
                </h3>
                <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                  Your dispute has been logged on the server. Settlement is now paused while Relyvora reviews evidence from both sides.
                </p>
              </div>
              {confirmedCaseRef && (
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-site border border-border text-xs">
                  <span className="text-muted">Case reference:</span>
                  <strong className="font-heading tabular-nums text-main">{confirmedCaseRef}</strong>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-border bg-surface flex items-center justify-between gap-2 shrink-0">
          {step === 'confirmed' ? (
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs cursor-pointer"
            >
              Return to order
            </button>
          ) : (
            <>
              {step === 'issue' ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-muted hover:text-main cursor-pointer"
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setErrorMsg(null);
                    if (step === 'details') setStep('issue');
                    else if (step === 'review') setStep('details');
                    else if (step === 'verify') setStep('review');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border text-xs font-semibold text-main hover:bg-site cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
              )}

              {step === 'issue' && (
                <button
                  type="button"
                  onClick={() => setStep('details')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {step === 'details' && (
                <button
                  type="button"
                  onClick={() => {
                    if (reason.trim().length < 10) {
                      setErrorMsg('Please describe the issue in at least 10 characters.');
                      return;
                    }
                    setErrorMsg(null);
                    setStep('review');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs cursor-pointer"
                >
                  <span>Review dispute</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {step === 'review' && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={role === 'BUYER' ? handleRequestBuyerOtp : handleFinalSubmit}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                >
                  {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{role === 'BUYER' ? 'Send verification code' : 'Submit dispute'}</span>
                </button>
              )}

              {step === 'verify' && (
                <button
                  type="button"
                  disabled={isBusy || otpCode.trim().length !== 6}
                  onClick={handleFinalSubmit}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                >
                  {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isBusy ? 'Submitting dispute...' : 'Submit dispute'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
