'use client';

import React, { useState } from 'react';
import {
  X,
  Building2,
  ShieldCheck,
  Lock,
  CheckCircle2,
  Copy,
  Check,
} from 'lucide-react';
import { formatNaira } from '@/lib/pricing';

interface SimulatedPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmPayment: (method: string) => Promise<void>;
  totalAmount: number;
  itemName: string;
  bankName?: string | null;
  accountName?: string | null;
  accountNumber?: string | null;
}

export function SimulatedPaymentModal({
  isOpen,
  onClose,
  onConfirmPayment,
  totalAmount,
  itemName,
  bankName,
  accountName,
  accountNumber,
}: SimulatedPaymentModalProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const displayBank = bankName?.trim() || 'Sandbox Virtual Bank';
  const displayAccountName = accountName?.trim() || 'Relyvora Sandbox Escrow';
  const displayAccountNumber = accountNumber?.trim() || '';

  const handleCopyAccount = async () => {
    if (!displayAccountNumber) return;
    try {
      await navigator.clipboard.writeText(displayAccountNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handlePay = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      await onConfirmPayment('SANDBOX_VIRTUAL_NUBAN');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to confirm test bank transfer.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="test-payment-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A1B3D]/60 backdrop-blur-xs"
      onClick={() => !isProcessing && onClose()}
    >
      <div
        className="bg-surface rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-border"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-site text-main border-b border-border p-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
              <span>Sandbox Bank Transfer Test</span>
            </div>
            <h3
              id="test-payment-modal-title"
              className="text-xl font-heading font-bold text-main tracking-tight tabular-nums"
            >
              {formatNaira(totalAmount)}
            </h3>
            <p className="text-xs text-muted mt-0.5 truncate">{itemName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            aria-label="Close test bank transfer dialog"
            className="text-muted hover:text-main p-2 rounded-xl hover:bg-surface transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Bank Transfer Only Content */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="bg-site border border-border rounded-2xl p-4 text-left space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-main">
              <Building2 className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              <span>Sandbox Virtual Bank Account</span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Bank</span>
                <span className="font-semibold text-main text-right">{displayBank}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Account name</span>
                <span className="font-semibold text-main text-right truncate max-w-[210px]">
                  {displayAccountName}
                </span>
              </div>
              <div className="pt-2 border-t border-border flex items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-medium text-muted block">Account number</span>
                  <span className="text-base font-heading tabular-nums font-bold tracking-wider text-main">
                    {displayAccountNumber || 'Assigned on sandbox record'}
                  </span>
                </div>
                {displayAccountNumber && (
                  <button
                    type="button"
                    onClick={handleCopyAccount}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-accent/10 text-accent hover:bg-accent/20 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] text-muted leading-relaxed pt-1">
              Relyvora accepts bank transfers only. Buyers pay from their bank app, internet banking, or their bank&apos;s USSD code.
            </p>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-2.5 text-left">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-[11px] text-amber-950 leading-relaxed">
              <strong>Sandbox mode only:</strong> Confirming below records a test bank transfer deposit for this order. No real money moves, and this control is disabled in production.
            </p>
          </div>

          {errorMessage && (
            <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs font-medium text-rose-800">
              {errorMessage}
            </div>
          )}

          <button
            type="button"
            onClick={handlePay}
            disabled={isProcessing}
            className="w-full py-3.5 px-4 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-opacity disabled:opacity-60 cursor-pointer"
          >
            {isProcessing ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Confirming test transfer...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-white/95" aria-hidden="true" />
                <span>Confirm Test Bank Transfer ({formatNaira(totalAmount)})</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
