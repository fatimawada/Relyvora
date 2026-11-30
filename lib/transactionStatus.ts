/**
 * Accurate Transaction Status Derivation (Phase B 5.3)
 *
 * Explicitly differentiates:
 * - Payment received (partial)
 * - Payment confirmed (funded)
 * - Order dispatched
 * - Delivery confirmed (code verified)
 * - Cooling period or security review
 * - Settlement processing
 * - Seller paid (only when confirmed, never merely on code verification or pending acceptance)
 * - Disputed
 * - Refund processing
 * - Refunded
 * - Settlement failure requiring review
 */

import type { Transaction, TransactionStatus } from './types';

export type AccurateDisplayStage =
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_RECEIVED'
  | 'PAYMENT_CONFIRMED'
  | 'ORDER_DISPATCHED'
  | 'DELIVERY_CONFIRMED'
  | 'COOLING_OR_SECURITY_REVIEW'
  | 'SETTLEMENT_PROCESSING'
  | 'SELLER_PAID'
  | 'DISPUTED'
  | 'REFUND_PROCESSING'
  | 'REFUNDED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'SETTLEMENT_FAILURE';

export interface AccurateStatusDisplay {
  stage: AccurateDisplayStage;
  label: string;
  tone: 'amber' | 'accent' | 'blue' | 'indigo' | 'rose' | 'muted';
}

export function deriveAccurateTransactionDisplay(
  tx: Partial<Transaction> & { status: TransactionStatus }
): AccurateStatusDisplay {
  if (tx.settlement_failure_reason || tx.transfer_status === 'FAILED' || tx.transfer_status === 'REVERSED') {
    return {
      stage: 'SETTLEMENT_FAILURE',
      label: 'Settlement Failure Requiring Review',
      tone: 'rose',
    };
  }

  switch (tx.status) {
    case 'AWAITING_PAYMENT':
      return { stage: 'AWAITING_PAYMENT', label: 'Awaiting Payment', tone: 'amber' };

    case 'PARTIALLY_FUNDED':
      return { stage: 'PAYMENT_RECEIVED', label: 'Payment Received (Partial)', tone: 'amber' };

    case 'FUNDS_LOCKED':
    case 'DISPATCHED': {
      if (tx.review_hold || tx.order_blocked) {
        return {
          stage: 'COOLING_OR_SECURITY_REVIEW',
          label: 'Security Review Hold',
          tone: 'amber',
        };
      }
      if (tx.code_verified_at) {
        const coolingPending =
          tx.payout_available_at && new Date(tx.payout_available_at).getTime() > Date.now();
        if (coolingPending) {
          return {
            stage: 'COOLING_OR_SECURITY_REVIEW',
            label: 'Delivery Confirmed — Cooling Period',
            tone: 'indigo',
          };
        }
        return {
          stage: 'DELIVERY_CONFIRMED',
          label: 'Delivery Confirmed',
          tone: 'indigo',
        };
      }
      if (tx.status === 'DISPATCHED') {
        return { stage: 'ORDER_DISPATCHED', label: 'Order Dispatched', tone: 'blue' };
      }
      return { stage: 'PAYMENT_CONFIRMED', label: 'Payment Confirmed', tone: 'accent' };
    }

    case 'RELEASING':
      return { stage: 'SETTLEMENT_PROCESSING', label: 'Settlement Processing', tone: 'indigo' };

    case 'VENDOR_PAID': {
      if (tx.transfer_status === 'ACCEPTED_PENDING' || tx.transfer_status === 'AMBIGUOUS') {
        return {
          stage: 'SETTLEMENT_PROCESSING',
          label: 'Settlement Processing',
          tone: 'indigo',
        };
      }
      return {
        stage: 'SELLER_PAID',
        label: 'Seller Paid (Fee Completing)',
        tone: 'accent',
      };
    }

    case 'RELEASED': {
      if (tx.transfer_status === 'ACCEPTED_PENDING' || tx.transfer_status === 'AMBIGUOUS') {
        return {
          stage: 'SETTLEMENT_PROCESSING',
          label: 'Settlement Processing',
          tone: 'indigo',
        };
      }
      if (tx.resolution_action && String(tx.resolution_action).includes('SPLIT')) {
        return { stage: 'SELLER_PAID', label: 'Dispute Settled', tone: 'accent' };
      }
      return { stage: 'SELLER_PAID', label: 'Seller Paid', tone: 'accent' };
    }

    case 'DISPUTED':
      return { stage: 'DISPUTED', label: 'Disputed', tone: 'rose' };

    case 'RESOLVING': {
      const act = String(tx.resolution_action || '');
      if (act.includes('REFUND') || act.includes('SPLIT')) {
        return { stage: 'REFUND_PROCESSING', label: 'Refund Processing', tone: 'indigo' };
      }
      return { stage: 'SETTLEMENT_PROCESSING', label: 'Settlement Processing', tone: 'indigo' };
    }

    case 'REFUNDED': {
      if (tx.refund_transfer_status === 'ACCEPTED_PENDING' || tx.refund_transfer_status === 'AMBIGUOUS') {
        return { stage: 'REFUND_PROCESSING', label: 'Refund Processing', tone: 'indigo' };
      }
      return { stage: 'REFUNDED', label: 'Refunded', tone: 'muted' };
    }

    case 'CANCELLED':
      return { stage: 'CANCELLED', label: 'Cancelled', tone: 'rose' };

    case 'EXPIRED':
      return { stage: 'EXPIRED', label: 'Payment Link Expired', tone: 'muted' };

    default:
      return { stage: 'AWAITING_PAYMENT', label: 'Awaiting Payment', tone: 'amber' };
  }
}
