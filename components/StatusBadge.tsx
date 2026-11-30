import React from 'react';
import { Transaction, TransactionStatus } from '@/lib/types';
import { deriveAccurateTransactionDisplay } from '@/lib/transactionStatus';
import {
  Clock,
  Lock,
  Truck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from 'lucide-react';

interface StatusBadgeProps {
  status: TransactionStatus;
  transaction?: Partial<Transaction>;
  size?: 'sm' | 'md' | 'lg';
}

export function StatusBadge({ status, transaction, size = 'md' }: StatusBadgeProps) {
  const derived = deriveAccurateTransactionDisplay({
    ...transaction,
    status,
  });

  const toneStyles = {
    amber: {
      bg: 'bg-amber-50',
      text: 'text-amber-800',
      border: 'border-amber-200',
      icon: <Clock className="w-3.5 h-3.5 text-amber-700" />,
    },
    accent: {
      bg: 'bg-accent/10',
      text: 'text-accent',
      border: 'border-accent/20',
      icon: derived.stage === 'SELLER_PAID' ? (
        <CheckCircle2 className="w-3.5 h-3.5 text-accent" />
      ) : (
        <Lock className="w-3.5 h-3.5 text-accent" />
      ),
    },
    blue: {
      bg: 'bg-blue-50',
      text: 'text-blue-800',
      border: 'border-blue-200',
      icon: <Truck className="w-3.5 h-3.5 text-blue-700" />,
    },
    indigo: {
      bg: 'bg-indigo-50',
      text: 'text-indigo-800',
      border: 'border-indigo-200',
      icon: <Clock className="w-3.5 h-3.5 text-indigo-700" />,
    },
    rose: {
      bg: 'bg-rose-50',
      text: 'text-rose-800',
      border: 'border-rose-200',
      icon:
        derived.stage === 'CANCELLED' ? (
          <XCircle className="w-3.5 h-3.5 text-rose-700" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
        ),
    },
    muted: {
      bg: 'bg-site',
      text: 'text-muted',
      border: 'border-border',
      icon:
        derived.stage === 'REFUNDED' ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-muted" />
        ) : (
          <Clock className="w-3.5 h-3.5 text-muted" />
        ),
    },
  }[derived.tone];

  const sizeClasses = {
    sm: 'px-2 py-0.5 text-xs gap-1',
    md: 'px-2.5 py-1 text-xs sm:text-sm gap-1.5',
    lg: 'px-3 py-1.5 text-sm sm:text-base gap-2 font-semibold',
  };

  return (
    <span
      className={`inline-flex items-center font-medium rounded-full border shadow-xs ${toneStyles.bg} ${toneStyles.text} ${toneStyles.border} ${sizeClasses[size]}`}
    >
      {toneStyles.icon}
      <span>{derived.label}</span>
    </span>
  );
}
