import React from 'react';
import { Transaction, TransactionStatus } from '@/lib/types';
import { deriveAccurateTransactionDisplay } from '@/lib/transactionStatus';
import {
  Check,
  ShieldCheck,
  Lock,
  Truck,
  KeyRound,
  AlertOctagon,
  Clock,
  RefreshCw,
  XCircle,
  AlertTriangle,
} from 'lucide-react';

interface EscrowStepperProps {
  status: TransactionStatus;
  transaction?: Partial<Transaction>;
}

export function EscrowStepper({ status, transaction }: EscrowStepperProps) {
  const derived = deriveAccurateTransactionDisplay({
    ...transaction,
    status,
  });

  // Exception / paused / terminal non-payout banners
  if (derived.stage === 'DISPUTED') {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 sm:p-5 shadow-xs text-main">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center shrink-0 border border-rose-200 text-rose-700">
            <AlertOctagon className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-heading font-semibold text-rose-900">
                Dispute Under Review
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white text-rose-800 border border-rose-200">
                Settlement paused
              </span>
            </div>
            <p className="text-xs sm:text-sm text-rose-950/80 mt-1 leading-relaxed">
              An issue was reported on this order. Payment remains held while Relyvora reviews evidence from both buyer and seller.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (derived.stage === 'SETTLEMENT_FAILURE') {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 sm:p-5 shadow-xs text-main">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center shrink-0 border border-rose-200 text-rose-700">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-heading font-semibold text-rose-900">
              Settlement Requires Review
            </h3>
            <p className="text-xs sm:text-sm text-rose-950/80 mt-1 leading-relaxed">
              The settlement transfer did not complete automatically. Funds remain protected while our operations team verifies and resolves the transfer.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (derived.stage === 'REFUND_PROCESSING' || derived.stage === 'REFUNDED') {
    const isCompletedRefund = derived.stage === 'REFUNDED';
    return (
      <div
        className={`rounded-2xl p-4 sm:p-5 shadow-xs border ${
          isCompletedRefund
            ? 'bg-surface border-border text-main'
            : 'bg-indigo-50 border-indigo-200 text-indigo-950'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              isCompletedRefund
                ? 'bg-site border-border text-accent'
                : 'bg-white border-indigo-200 text-indigo-700'
            }`}
          >
            {isCompletedRefund ? <Check className="w-5 h-5" /> : <RefreshCw className="w-5 h-5" />}
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-heading font-semibold text-main">
              {isCompletedRefund ? 'Refund Confirmed' : 'Refund Processing'}
            </h3>
            <p className="text-xs sm:text-sm text-muted mt-1 leading-relaxed">
              {isCompletedRefund
                ? 'The refund transfer to the buyer’s verified bank account has been confirmed.'
                : 'A refund transfer has been initiated and is awaiting bank confirmation.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (derived.stage === 'CANCELLED' || derived.stage === 'EXPIRED') {
    const isExpired = derived.stage === 'EXPIRED';
    return (
      <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 shadow-xs text-main">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-site border border-border flex items-center justify-center shrink-0 text-muted">
            {isExpired ? <Clock className="w-5 h-5" /> : <XCircle className="w-5 h-5 text-rose-600" />}
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-heading font-semibold text-main">
              {isExpired ? 'Payment Link Expired' : 'Order Cancelled'}
            </h3>
            <p className="text-xs sm:text-sm text-muted mt-1 leading-relaxed">
              {isExpired
                ? 'This payment link expired before full payment was received. Its temporary transfer account has been closed.'
                : 'This order was cancelled before delivery completion.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Standard 5-stage progressive timeline aligned with authoritative states:
  // 1: Payment confirmed (active when awaiting or partially received)
  // 2: Order dispatched (active when payment confirmed)
  // 3: Delivery confirmed (active when dispatched)
  // 4: Settlement processing (active during delivery confirmed / cooling / review / processing)
  // 5: Seller paid (completed only when settlement is confirmed)
  let completedUpTo = 0;
  let activeStep = 1;

  switch (derived.stage) {
    case 'AWAITING_PAYMENT':
    case 'PAYMENT_RECEIVED':
      completedUpTo = 0;
      activeStep = 1;
      break;
    case 'PAYMENT_CONFIRMED':
      completedUpTo = 1;
      activeStep = 2;
      break;
    case 'ORDER_DISPATCHED':
      completedUpTo = 2;
      activeStep = 3;
      break;
    case 'DELIVERY_CONFIRMED':
    case 'COOLING_OR_SECURITY_REVIEW':
    case 'SETTLEMENT_PROCESSING':
      completedUpTo = 3;
      activeStep = 4;
      break;
    case 'SELLER_PAID':
      completedUpTo = 5;
      activeStep = 5;
      break;
  }

  const steps = [
    {
      num: 1,
      title: derived.stage === 'PAYMENT_RECEIVED' ? 'Partial payment' : 'Payment confirmed',
      desc:
        derived.stage === 'AWAITING_PAYMENT'
          ? 'Awaiting buyer bank transfer'
          : derived.stage === 'PAYMENT_RECEIVED'
            ? 'Partial amount received'
            : 'Funds held securely before dispatch',
      icon: Lock,
    },
    {
      num: 2,
      title: 'Order dispatched',
      desc: 'Seller ships with dispatch details',
      icon: Truck,
    },
    {
      num: 3,
      title: 'Delivery confirmed',
      desc: 'Buyer inspects and shares 6-digit code',
      icon: KeyRound,
    },
    {
      num: 4,
      title:
        derived.stage === 'COOLING_OR_SECURITY_REVIEW'
          ? 'Cooling / review'
          : 'Settlement processing',
      desc:
        derived.stage === 'COOLING_OR_SECURITY_REVIEW'
          ? 'Standard hold or security review'
          : 'Transfer initiated to seller bank',
      icon: Clock,
    },
    {
      num: 5,
      title: 'Seller paid',
      desc: 'Settlement confirmed by banking partner',
      icon: ShieldCheck,
    },
  ];

  const progressPercent =
    completedUpTo >= 5 ? 100 : completedUpTo === 0 ? 0 : Math.min(100, (completedUpTo / 4) * 100);

  return (
    <div className="w-full bg-surface rounded-2xl p-5 sm:p-6 border border-border shadow-xs space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-xs font-heading font-bold uppercase tracking-wider text-muted">
          Order Timeline
        </h3>
        <span className="text-xs font-semibold text-accent bg-accent/10 px-2.5 py-1 rounded-full border border-accent/20">
          {derived.label}
        </span>
      </div>

      {derived.stage === 'COOLING_OR_SECURITY_REVIEW' && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
          <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            {transaction?.review_hold || transaction?.order_blocked
              ? 'This order is under a security or compliance review hold. Payout will proceed once review completes.'
              : 'Delivery has been authorised. Payout is completing its standard cooling hold before settlement transfer.'}
          </p>
        </div>
      )}

      {derived.stage === 'PAYMENT_RECEIVED' && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            A partial bank transfer was received. Full order confirmation requires the exact remaining balance.
          </p>
        </div>
      )}

      <div className="relative">
        <div className="hidden md:block absolute top-5 left-8 right-8 h-0.5 bg-border">
          <div
            className="h-full bg-accent transition-all duration-500 rounded-full"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <ol className="grid grid-cols-1 md:grid-cols-5 gap-4 md:gap-2 relative z-10">
          {steps.map((step) => {
            const isCompleted = completedUpTo >= step.num;
            const isCurrent = !isCompleted && activeStep === step.num;
            const Icon = step.icon;

            return (
              <li key={step.num} className="flex md:flex-col items-start md:items-center md:text-center gap-3 md:gap-2">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all ${
                    isCompleted
                      ? 'bg-accent text-white shadow-xs'
                      : isCurrent
                        ? 'bg-surface text-accent border-2 border-accent ring-4 ring-accent/15'
                        : 'bg-site text-muted border border-border'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="w-4 h-4 stroke-[2.5]" />
                  ) : (
                    <Icon className="w-4 h-4" />
                  )}
                </div>

                <div className="min-w-0">
                  <p className={`text-xs font-semibold ${isCurrent || isCompleted ? 'text-main' : 'text-muted'}`}>
                    {step.title}
                  </p>
                  <p className="text-[11px] text-muted md:max-w-[130px] md:mx-auto mt-0.5 leading-snug">
                    {step.desc}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
