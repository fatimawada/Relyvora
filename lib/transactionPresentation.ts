/**
 * Authoritative Transaction-State & Role-Based Presentation Model
 *
 * Centralizes progressive disclosure across all 16+ Relyvora transaction states
 * for both BUYER and VENDOR roles without inventing new backend statuses.
 */

import type { Transaction, TransactionStatus } from '@/lib/types';
import { deriveAccurateTransactionDisplay, type AccurateDisplayStage } from '@/lib/transactionStatus';

export type OrderSurfaceRole = 'BUYER' | 'VENDOR';

export type PresentationStateKey =
  | 'AWAITING_PAYMENT'
  | 'PARTIAL_PAYMENT'
  | 'EXCESS_PAYMENT'
  | 'PAYMENT_EXPIRED'
  | 'AWAITING_DISPATCH'
  | 'DISPATCHED'
  | 'DELIVERY_CONFIRMED'
  | 'COOLING_HOLD'
  | 'SETTLEMENT_PROCESSING'
  | 'SETTLEMENT_FAILURE'
  | 'SELLER_PAID'
  | 'DISPUTED'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'PARTIALLY_RESOLVED'
  | 'CANCELLED';

export interface OrderPresentationModel {
  stateKey: PresentationStateKey;
  displayStage: AccurateDisplayStage;
  statusLabel: string;
  tone: 'amber' | 'accent' | 'blue' | 'indigo' | 'rose' | 'muted';
  primaryHeading: string;
  primaryMessage: string;
  nextStepHint: string;
  showReleaseCodeCard: boolean;
  showDispatchForm: boolean;
  showSellerReleaseForm: boolean;
  showRefundDestinationPanel: boolean;
  showDisputeActions: boolean;
  showPostSettlementSupportNote: boolean;
  showDeadlinesGrid: boolean;
  showPaymentLinkExpiry: boolean;
}

export function resolveOrderPresentation(
  tx: Partial<Transaction> & { status: TransactionStatus },
  role: OrderSurfaceRole
): OrderPresentationModel {
  const derived = deriveAccurateTransactionDisplay(tx);
  const hasExcess = Number(tx.excess_amount || 0) > 0;
  const isSplitResolution = Boolean(
    tx.resolution_action && String(tx.resolution_action).toUpperCase().includes('SPLIT')
  );

  // 1. Settlement failure
  if (derived.stage === 'SETTLEMENT_FAILURE') {
    return {
      stateKey: 'SETTLEMENT_FAILURE',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading:
        role === 'VENDOR' ? 'Settlement transfer under review' : 'Delivery completed — settlement under review',
      primaryMessage:
        role === 'VENDOR'
          ? 'The bank transfer did not complete automatically. Your payout remains protected while our operations team verifies and retries settlement.'
          : 'Your delivery confirmation is complete. Relyvora is resolving the bank payout transfer with the seller.',
      nextStepHint:
        role === 'VENDOR'
          ? 'Contact support if you need an update on your payout transfer.'
          : 'No action is required from you.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: true,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 2. Awaiting payment
  if (tx.status === 'AWAITING_PAYMENT') {
    return {
      stateKey: 'AWAITING_PAYMENT',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: role === 'VENDOR' ? 'Waiting for buyer payment' : 'Complete your bank transfer',
      primaryMessage:
        role === 'VENDOR'
          ? 'Share your checkout link with the buyer. Do not dispatch the order until payment is confirmed.'
          : 'Review the order details and transfer the exact total on the checkout page to protect your order.',
      nextStepHint: role === 'VENDOR' ? 'Copy and share the payment link.' : 'Return to the checkout page to pay.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: true,
    };
  }

  // 3. Partial payment
  if (tx.status === 'PARTIALLY_FUNDED') {
    return {
      stateKey: 'PARTIAL_PAYMENT',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading:
        role === 'VENDOR' ? 'Partial payment received — do not dispatch yet' : 'Partial transfer received',
      primaryMessage:
        role === 'VENDOR'
          ? 'The buyer has not yet transferred the full order total. Wait for full payment confirmation before dispatching.'
          : 'We received part of the order total. Complete the remaining transfer balance before the payment link expires.',
      nextStepHint: role === 'VENDOR' ? 'Wait for full payment confirmation.' : 'Transfer the remaining balance on checkout.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: true,
    };
  }

  // 4. Expired
  if (tx.status === 'EXPIRED') {
    return {
      stateKey: 'PAYMENT_EXPIRED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Payment link expired',
      primaryMessage:
        role === 'VENDOR'
          ? 'This payment link expired before full payment was received. Create a new link if the buyer still wishes to pay.'
          : 'This payment link expired before full payment was received. Ask the seller for a new payment link.',
      nextStepHint: role === 'VENDOR' ? 'Create a new payment link from your workspace.' : 'Ask the seller for a fresh link.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: true,
    };
  }

  // 5. Cancelled
  if (tx.status === 'CANCELLED') {
    const wasFunded = Number(tx.amount_paid || 0) > 0;
    return {
      stateKey: 'CANCELLED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Order cancelled',
      primaryMessage:
        tx.cancellation_reason ||
        (wasFunded
          ? 'This order was cancelled after payment. Any eligible refund is returned to your verified payment account.'
          : 'This order was cancelled before completion.'),
      nextStepHint: 'Contact support if you have any questions about this cancellation.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && wasFunded,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 6. Disputed
  if (tx.status === 'DISPUTED') {
    return {
      stateKey: 'DISPUTED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Dispute open — settlement paused',
      primaryMessage:
        role === 'VENDOR'
          ? 'A formal dispute is under review. Submit your response and supporting evidence before the response deadline.'
          : 'A formal dispute is under review. Settlement is paused while Relyvora reviews evidence from both sides.',
      nextStepHint:
        role === 'VENDOR'
          ? 'Respond and attach evidence below before the deadline.'
          : 'Add supporting evidence or confirm your refund account if requested.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER',
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 7. Refund pending / processing
  if (derived.stage === 'REFUND_PROCESSING') {
    return {
      stateKey: 'REFUND_PENDING',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Refund processing',
      primaryMessage:
        role === 'BUYER'
          ? 'Your refund has been approved and is being processed to your verified bank account.'
          : 'A refund transfer for this resolved order is currently processing to the buyer.',
      nextStepHint: role === 'BUYER' ? 'Confirm your refund bank details below if not yet verified.' : 'No further action is required.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && !(tx as any).refund_transfer_id,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 8. Refunded
  if (derived.stage === 'REFUNDED') {
    return {
      stateKey: 'REFUNDED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Refund confirmed',
      primaryMessage:
        role === 'BUYER'
          ? 'The refund transfer to your verified bank account has been confirmed.'
          : 'This order was refunded to the buyer following review.',
      nextStepHint: 'Review your receipt details below or contact support if needed.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 9. Cooling hold / Security review
  if (derived.stage === 'COOLING_OR_SECURITY_REVIEW') {
    const isSecurityReview = Boolean(tx.review_hold || tx.order_blocked);
    return {
      stateKey: 'COOLING_HOLD',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: isSecurityReview
        ? 'Security review hold active'
        : 'Delivery confirmed — cooling hold active',
      primaryMessage: isSecurityReview
        ? 'Our risk desk is reviewing this order before settlement can proceed. Funds remain protected.'
        : role === 'VENDOR'
          ? 'The buyer release code is verified. Settlement will proceed once the standard cooling hold finishes.'
          : 'Your delivery release code has been verified. A short cooling hold is active before final bank settlement.',
      nextStepHint:
        role === 'BUYER' && !isSecurityReview
          ? 'If there is an urgent issue before payout completes, you can still open a formal dispute.'
          : 'No immediate action required.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: role === 'BUYER' && !isSecurityReview,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 10. Delivery confirmed (cooling elapsed, awaiting settle trigger)
  if (derived.stage === 'DELIVERY_CONFIRMED') {
    return {
      stateKey: 'DELIVERY_CONFIRMED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Delivery confirmed — ready for settlement',
      primaryMessage:
        role === 'VENDOR'
          ? 'The cooling hold has elapsed and your verified bank settlement is ready to complete.'
          : 'Delivery has been confirmed and settlement to the seller is being prepared.',
      nextStepHint: role === 'VENDOR' ? 'Complete settlement or check back shortly.' : 'No action is required from you.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 11. Settlement processing
  if (derived.stage === 'SETTLEMENT_PROCESSING') {
    return {
      stateKey: 'SETTLEMENT_PROCESSING',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Settlement processing',
      primaryMessage:
        role === 'VENDOR'
          ? 'Bank settlement has been initiated to your verified payout account and is awaiting bank confirmation.'
          : 'Delivery is complete and the seller bank payout is currently processing.',
      nextStepHint: 'No action is required. Status updates automatically once confirmed.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: true,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 12. Seller paid / Partially resolved
  if (derived.stage === 'SELLER_PAID') {
    if (isSplitResolution) {
      return {
        stateKey: 'PARTIALLY_RESOLVED',
        displayStage: derived.stage,
        statusLabel: 'Dispute Settled (Partial Split)',
        tone: derived.tone,
        primaryHeading: 'Dispute resolved with partial split',
        primaryMessage:
          role === 'VENDOR'
            ? 'The dispute resolution has settled your agreed portion to your verified bank account.'
            : 'The dispute resolution has been completed with an evidence-based partial split.',
        nextStepHint: 'Review your resolution summary below or open a support ticket if you need help.',
        showReleaseCodeCard: false,
        showDispatchForm: false,
        showSellerReleaseForm: false,
        showRefundDestinationPanel: false,
        showDisputeActions: false,
        showPostSettlementSupportNote: true,
        showDeadlinesGrid: false,
        showPaymentLinkExpiry: false,
      };
    }

    return {
      stateKey: 'SELLER_PAID',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: role === 'VENDOR' ? 'Settlement confirmed' : 'Order completed & seller paid',
      primaryMessage:
        role === 'VENDOR'
          ? 'Delivery was confirmed and your settlement transfer has been completed to your verified bank account.'
          : 'Delivery was confirmed with your release code and the seller has been paid.',
      nextStepHint: 'Review your receipt below. If an issue arises after settlement, you can submit a support ticket.',
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: true,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 13. Dispatched
  if (tx.status === 'DISPATCHED') {
    return {
      stateKey: hasExcess ? 'EXCESS_PAYMENT' : 'DISPATCHED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading:
        role === 'VENDOR'
          ? 'Order dispatched — enter release code after handover'
          : 'Order dispatched — inspect before sharing your release code',
      primaryMessage:
        role === 'VENDOR'
          ? 'Once the buyer inspects the package and shares their 6-digit delivery release code, enter it below to confirm delivery.'
          : 'Your order is on the way. Open and inspect your package before sharing your private 6-digit delivery release code.',
      nextStepHint:
        role === 'VENDOR'
          ? 'Enter the buyer’s 6-digit delivery release code after handover.'
          : 'Keep your delivery release code private until you have checked your item.',
      showReleaseCodeCard: role === 'BUYER',
      showDispatchForm: false,
      showSellerReleaseForm: role === 'VENDOR',
      showRefundDestinationPanel: role === 'BUYER' && hasExcess,
      showDisputeActions: true,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 14. Default: FUNDS_LOCKED (Payment confirmed / Awaiting dispatch)
  return {
    stateKey: hasExcess ? 'EXCESS_PAYMENT' : 'AWAITING_DISPATCH',
    displayStage: derived.stage,
    statusLabel: derived.label,
    tone: derived.tone,
    primaryHeading:
      role === 'VENDOR'
        ? 'Payment confirmed — prepare and dispatch order'
        : 'Payment confirmed — awaiting seller dispatch',
    primaryMessage:
      role === 'VENDOR'
        ? 'Buyer payment is confirmed and held safely. Pack the order, upload dispatch proof, and submit courier details below.'
        : 'Your payment is confirmed and held safely. The seller will pack your order and add courier tracking details before the dispatch deadline.',
    nextStepHint:
      role === 'VENDOR'
        ? 'Submit courier details and dispatch proof before the dispatch deadline.'
        : 'Wait for dispatch confirmation. No action is needed right now.',
    showReleaseCodeCard: role === 'BUYER',
    showDispatchForm: role === 'VENDOR',
    showSellerReleaseForm: false,
    showRefundDestinationPanel: role === 'BUYER' && hasExcess,
    showDisputeActions: role === 'BUYER',
    showPostSettlementSupportNote: false,
    showDeadlinesGrid: true,
    showPaymentLinkExpiry: false,
  };
}
