'use client';

import React, { useState } from 'react';
import { 
  X, 
  CreditCard, 
  Building2, 
  PhoneCall, 
  ShieldCheck, 
  Lock, 
  CheckCircle,
  Copy,
  Check
} from 'lucide-react';
import { formatNaira } from '@/lib/pricing';

interface SimulatedPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmPayment: (method: string) => Promise<void>;
  totalAmount: number;
  itemName: string;
}

export function SimulatedPaymentModal({
  isOpen,
  onClose,
  onConfirmPayment,
  totalAmount,
  itemName,
}: SimulatedPaymentModalProps) {
  const [activeTab, setActiveTab] = useState<'card' | 'transfer' | 'ussd'>('card');
  const [isProcessing, setIsProcessing] = useState(false);
  const [copied, setCopied] = useState(false);

  // Card form mock state
  const [cardNumber, setCardNumber] = useState('4000 0000 0000 0000');
  const [expiry, setExpiry] = useState('MM/YY');
  const [cvv, setCvv] = useState('000');

  if (!isOpen) return null;

  const handleCopyAccount = () => {
    navigator.clipboard.writeText('Sandbox account');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePay = async () => {
    setIsProcessing(true);
    try {
      // Simulate network latency for realistic feel
      await new Promise(resolve => setTimeout(resolve, 1200));
      await onConfirmPayment(activeTab.toUpperCase());
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="test-payment-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A2540]/60 backdrop-blur-xs"
      onClick={() => !isProcessing && onClose()}
    >
      <div
        className="bg-surface rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-border"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-site text-main border-b border-border p-5 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-accent" />
              <span>Test Mode Payment Confirmation</span>
            </div>
            <h3 id="test-payment-modal-title" className="text-xl font-heading font-bold text-main tracking-tight">
              Pay {formatNaira(totalAmount)}
            </h3>
            <p className="text-xs text-muted mt-0.5 truncate max-w-[280px]">
              Order: {itemName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            aria-label="Close payment confirmation dialog"
            className="text-muted hover:text-main p-1.5 rounded-lg hover:bg-surface transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab selection */}
        <div className="grid grid-cols-3 bg-site p-1.5 border-b border-border text-xs font-semibold gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('transfer')}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'transfer'
                ? 'bg-surface text-main shadow-xs border border-border'
                : 'text-muted hover:text-main'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Bank Transfer</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('card')}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'card'
                ? 'bg-surface text-main shadow-xs border border-border'
                : 'text-muted hover:text-main'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Test Card</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ussd')}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'ussd'
                ? 'bg-surface text-main shadow-xs border border-border'
                : 'text-muted hover:text-main'
            }`}
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>USSD</span>
          </button>
        </div>

        {/* Tab content */}
        <div className="p-5 sm:p-6 space-y-4">
          {activeTab === 'card' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-main mb-1">
                  Test Card Number
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={cardNumber}
                    onChange={(e) => setCardNumber(e.target.value)}
                    className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm font-heading tabular-nums text-main focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold px-1.5 py-0.5 bg-accent/10 text-accent rounded">
                    TEST
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-main mb-1">
                    Valid Thru
                  </label>
                  <input
                    type="text"
                    value={expiry}
                    onChange={(e) => setExpiry(e.target.value)}
                    className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm font-heading tabular-nums text-main focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-main mb-1">
                    CVV
                  </label>
                  <input
                    type="text"
                    value={cvv}
                    onChange={(e) => setCvv(e.target.value)}
                    className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm font-heading tabular-nums text-main focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'transfer' && (
            <div className="bg-site border border-border rounded-2xl p-4 text-left space-y-3">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Bank Name</span>
                <span className="font-semibold text-main">Providus Bank (Test)</span>
              </div>
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Account Name</span>
                <span className="font-semibold text-main">Relyvora Protected Order</span>
              </div>
              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-muted block uppercase">Dedicated Virtual Account</span>
                  <span className="text-base font-heading tabular-nums font-bold text-main">Test Virtual Account</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyAccount}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-accent/10 text-accent hover:bg-accent/20 transition-colors flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="text-[11px] text-muted">
                Test transfers confirm automatically without moving real funds.
              </p>
            </div>
          )}

          {activeTab === 'ussd' && (
            <div className="bg-site border border-border rounded-2xl p-4 space-y-2 text-center">
              <span className="text-xs font-medium text-muted">Sample test USSD string</span>
              <div className="text-xl font-heading tabular-nums font-bold text-main tracking-wider">
                *737*000*45000#
              </div>
              <p className="text-[11px] text-muted">
                For test-mode walkthroughs only — no real bank charge occurs.
              </p>
            </div>
          )}

          {/* Test-mode disclosure */}
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2.5 text-left">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="text-[11px] text-amber-900 leading-relaxed">
              <strong>Test Mode:</strong> Clicking below records a test deposit for this virtual account without moving real money.
            </p>
          </div>

          {/* Action button */}
          <button
            type="button"
            onClick={handlePay}
            disabled={isProcessing}
            className="w-full py-3.5 px-4 rounded-xl bg-accent hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-card transition-all disabled:opacity-60 cursor-pointer"
          >
            {isProcessing ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Confirming Test Payment...</span>
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4 text-white/90" />
                <span>Confirm Test Payment ({formatNaira(totalAmount)})</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
