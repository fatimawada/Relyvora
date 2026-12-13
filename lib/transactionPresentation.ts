/**
 * Authoritative 17-State Transaction & Role-Based Presentation Model
 *
 * Centralizes progressive disclosure across all 17 Relyvora transaction states
 * for both BUYER and VENDOR roles without inventing new backend statuses.
 *
 * State Precedence (when multiple conditions coexist):
 *   1. SETTLEMENT_FAILURE (failed/reversed payout or refund leg)
 *   2. DISPUTED (pauses settlement; preserves coexisting excess-payment refund visibility)
 *   3. REFUND_PENDING / REFUNDED
 *   4. SETTLEMENT_PROCESSING (including split resolutions until ALL transfer legs are confirmed)
 *   5. PARTIALLY_RESOLVED / SELLER_PAID (historical code_verified_at / review_hold NEVER overrides later settlement)
 *   6. SECURITY_REVIEW (distinct from ordinary COOLING_HOLD; never promises a scheduled payout time)
 *   7. COOLING_HOLD
 *   8. DELIVERY_CONFIRMED
 *   9. CANCELLED / PAYMENT_EXPIRED (non-terminal when amount_paid > 0 until funds are reconciled)
 *  10. PARTIAL_PAYMENT / AWAITING_PAYMENT
 *  11. DISPATCHED
 *  12. EXCESS_PAYMENT / AWAITING_DISPATCH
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
  | 'SECURITY_REVIEW'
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
  /** True when excess_amount > 0 coexists with FUNDS_LOCKED, DISPATCHED, or DISPUTED */
  hasExcessPayment: boolean;
  /** True when an EXPIRED or CANCELLED order still has received funds pending reconciliation */
  hasUnreconciledFunds: boolean;
  showReleaseCodeCard: boolean;
  showDispatchForm: boolean;
  showSellerReleaseForm: boolean;
  /** Strictly true ONLY when an actual refund destination is legitimately required (never auto-shown on ordinary DISPUTED) */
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
  const amountPaid = Number(tx.amount_paid || 0);
  const refundTransferId = (tx as any).refund_transfer_id;
  const isSplitResolution = Boolean(
    tx.resolution_action && String(tx.resolution_action).toUpperCase().includes('SPLIT')
  );

  const payoutLegPendingOrAmbiguous =
    tx.transfer_status === 'ACCEPTED_PENDING' || tx.transfer_status === 'AMBIGUOUS';
  const refundLegPendingOrAmbiguous =
    tx.refund_transfer_status === 'ACCEPTED_PENDING' || tx.refund_transfer_status === 'AMBIGUOUS';
  const refundLegFailedOrReversed =
    tx.refund_transfer_status === 'FAILED' || tx.refund_transfer_status === 'REVERSED';

  // 1. Settlement or refund transfer failure / reversal (highest precedence)
  if (derived.stage === 'SETTLEMENT_FAILURE' || refundLegFailedOrReversed) {
    const isReversed = tx.transfer_status === 'REVERSED' || tx.refund_transfer_status === 'REVERSED';
    return {
      stateKey: 'SETTLEMENT_FAILURE',
      displayStage: 'SETTLEMENT_FAILURE',
      statusLabel: isReversed ? 'Transfer Reversed — Under Review' : derived.label,
      tone: 'rose',
      primaryHeading: refundLegFailedOrReversed
        ? isReversed
          ? 'Refund transfer reversed — under review'
          : 'Refund transfer needs review'
        : isReversed
          ? 'Settlement transfer reversed — under review'
          : 'Settlement transfer needs review',
      primaryMessage:
        role === 'VENDOR'
          ? 'The bank transfer did not complete as confirmed. Your funds remain safely accounted for while Relyvora operations investigates and retries settlement.'
          : refundLegFailedOrReversed
            ? 'Your refund transfer did not complete. Your funds remain safe while Relyvora operations reviews and re-initiates your refund.'
            : 'Delivery is complete and Relyvora operations is resolving a bank transfer issue with the seller’s payout.',
      nextStepHint:
        role === 'VENDOR'
          ? 'Contact support if you need to confirm your payout bank details.'
          : refundLegFailedOrReversed
            ? 'Verify your refund bank destination below if requested, or contact support.'
            : 'No action is required from you.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && refundLegFailedOrReversed,
      showDisputeActions: false,
      showPostSettlementSupportNote: true,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 2. Active formal dispute (takes precedence over DISPATCHED / FUNDS_LOCKED; preserves excess-payment refund visibility ONLY if excess > 0)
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
          : hasExcess
            ? 'Add supporting evidence below. Your excess payment return can also be confirmed below.'
            : 'Add supporting evidence below. If a refund is later approved, Relyvora will return funds to your originating account or request a verified destination.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      // Refund destination is NOT shown automatically for every disputed order; only when an actual refund destination is required (e.g., excess payment)
      showRefundDestinationPanel: role === 'BUYER' && hasExcess,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 3. Refund pending / processing (including ambiguous or accepted-pending refund leg)
  if (derived.stage === 'REFUND_PROCESSING' || (tx.status === 'REFUNDED' && refundLegPendingOrAmbiguous)) {
    const isAmbiguous = tx.refund_transfer_status === 'AMBIGUOUS';
    return {
      stateKey: 'REFUND_PENDING',
      displayStage: 'REFUND_PROCESSING',
      statusLabel: isAmbiguous ? 'Refund Transfer Reconciling' : derived.label,
      tone: 'indigo',
      primaryHeading: isAmbiguous ? 'Refund transfer awaiting bank confirmation' : 'Refund processing',
      primaryMessage:
        role === 'BUYER'
          ? isAmbiguous
            ? 'Your refund transfer was submitted and is awaiting final confirmation from the banking partner.'
            : 'Your refund has been approved and is being returned to your originating payment account or verified bank destination.'
          : 'A refund transfer for this resolved order is currently processing to the buyer.',
      nextStepHint:
        role === 'BUYER' && !refundTransferId
          ? 'Provide a verified refund bank account below only if your originating account cannot receive the return.'
          : 'No further action is required.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && !refundTransferId,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 4. Refunded (confirmed)
  if (derived.stage === 'REFUNDED') {
    return {
      stateKey: 'REFUNDED',
      displayStage: derived.stage,
      statusLabel: derived.label,
      tone: derived.tone,
      primaryHeading: 'Refund confirmed',
      primaryMessage:
        role === 'BUYER'
          ? 'The refund transfer to your bank account has been confirmed.'
          : 'This order was refunded to the buyer following review.',
      nextStepHint: 'Review your receipt details below or contact support if needed.',
      hasExcessPayment: false,
      hasUnreconciledFunds: false,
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

  // 5. Settlement processing (checked BEFORE historical delivery confirmation/cooling/review holds so a later settlement state is never overridden)
  const splitHasUnconfirmedLeg =
    isSplitResolution && (payoutLegPendingOrAmbiguous || refundLegPendingOrAmbiguous || !tx.released_at);

  if (derived.stage === 'SETTLEMENT_PROCESSING' || splitHasUnconfirmedLeg) {
    const isAmbiguous = tx.transfer_status === 'AMBIGUOUS' || tx.refund_transfer_status === 'AMBIGUOUS';
    return {
      stateKey: 'SETTLEMENT_PROCESSING',
      displayStage: 'SETTLEMENT_PROCESSING',
      statusLabel: isAmbiguous
        ? 'Settlement Reconciling'
        : isSplitResolution
          ? 'Split Resolution Processing'
          : derived.label,
      tone: 'indigo',
      primaryHeading: isAmbiguous
        ? 'Settlement awaiting bank confirmation'
        : isSplitResolution
          ? 'Split resolution transfers in progress'
          : 'Settlement processing',
      primaryMessage: isSplitResolution
        ? 'Both the buyer refund leg and seller settlement leg are being independently confirmed by the banking partner before this dispute is marked completed.'
        : role === 'VENDOR'
          ? 'Bank settlement has been initiated to your verified payout account and is awaiting bank confirmation.'
          : 'Delivery is complete and the seller bank payout is currently processing.',
      nextStepHint: 'No action is required. Status updates automatically once every transfer leg is confirmed.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && isSplitResolution && !refundTransferId,
      showDisputeActions: false,
      showPostSettlementSupportNote: true,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 6 & 7. Seller paid / Partially resolved (ONLY when all required transfer legs are independently confirmed — never overridden by historical code_verified_at or review_hold)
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
            ? 'All split resolution transfers have been confirmed, including your agreed settlement portion.'
            : 'All split resolution transfers have been confirmed, including your approved partial refund.',
        nextStepHint: 'Review your resolution summary below or contact support if you have a post-settlement question.',
        hasExcessPayment: false,
        hasUnreconciledFunds: false,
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
          ? 'Your settlement has been confirmed by our banking partner and paid to your verified bank account.'
          : 'Delivery was confirmed with your release code and the seller has been paid.',
      nextStepHint:
        role === 'BUYER'
          ? 'Review your receipt below or log a post-settlement support request if you need help.'
          : 'Review your settlement receipt below.',
      hasExcessPayment: false,
      hasUnreconciledFunds: false,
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

  // 8. Security review hold (explicitly distinct from ordinary COOLING_HOLD — NEVER promises a scheduled payout time)
  if (tx.review_hold || tx.order_blocked) {
    return {
      stateKey: 'SECURITY_REVIEW',
      displayStage: 'COOLING_OR_SECURITY_REVIEW',
      statusLabel: 'Security Review Hold',
      tone: 'amber',
      primaryHeading: 'Security review hold active',
      primaryMessage:
        'Our risk desk is reviewing this order before any payout can proceed. Funds remain protected and no payout time is scheduled until the review concludes.',
      nextStepHint: 'Contact support if you have additional information to assist the review.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && hasExcess,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 9. Ordinary cooling hold (distinct from SECURITY_REVIEW)
  if (derived.stage === 'COOLING_OR_SECURITY_REVIEW') {
    return {
      stateKey: 'COOLING_HOLD',
      displayStage: derived.stage,
      statusLabel: 'Delivery Confirmed — Cooling Hold',
      tone: 'indigo',
      primaryHeading: 'Delivery confirmed — cooling hold active',
      primaryMessage:
        role === 'VENDOR'
          ? 'The buyer release code is verified. Settlement will proceed automatically after the standard cooling hold finishes.'
          : 'Your delivery release code has been verified. A standard cooling hold is active before final bank settlement.',
      nextStepHint:
        role === 'BUYER'
          ? 'If there is an urgent issue before payout starts, you can still open a formal dispute.'
          : 'No immediate action is required.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && hasExcess,
      showDisputeActions: role === 'BUYER',
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: true,
      showPaymentLinkExpiry: false,
    };
  }

  // 10. Delivery confirmed (cooling elapsed, awaiting settle execution)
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
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && hasExcess,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 11. Cancelled (NOT financially terminal if funds were already received and not yet reconciled/refunded)
  if (tx.status === 'CANCELLED') {
    const hasUnreconciledFunds = amountPaid > 0 && !refundTransferId;
    return {
      stateKey: 'CANCELLED',
      displayStage: derived.stage,
      statusLabel: hasUnreconciledFunds ? 'Cancelled — Refund Pending' : derived.label,
      tone: hasUnreconciledFunds ? 'amber' : derived.tone,
      primaryHeading: hasUnreconciledFunds ? 'Order cancelled — refund reconciliation pending' : 'Order cancelled',
      primaryMessage:
        tx.cancellation_reason ||
        (hasUnreconciledFunds
          ? 'This order was cancelled after funds were received. It remains open for financial reconciliation until your refund is returned to your originating payment account or verified bank destination.'
          : 'This order was cancelled before payment completed.'),
      nextStepHint: hasUnreconciledFunds
        ? role === 'BUYER'
          ? 'Confirm a refund destination below only if your originating account cannot receive the return, or contact support.'
          : 'Relyvora is reconciling the buyer refund for this cancelled order.'
        : 'Contact support if you have any questions about this cancellation.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && hasUnreconciledFunds,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: false,
    };
  }

  // 12. Payment expired (NOT financially terminal if partial/received funds exist!)
  if (tx.status === 'EXPIRED') {
    const hasUnreconciledFunds = amountPaid > 0 && !refundTransferId;
    return {
      stateKey: 'PAYMENT_EXPIRED',
      displayStage: derived.stage,
      statusLabel: hasUnreconciledFunds ? 'Expired — Funds Reconciliation Pending' : derived.label,
      tone: hasUnreconciledFunds ? 'amber' : derived.tone,
      primaryHeading: hasUnreconciledFunds
        ? 'Payment link expired with received funds — refund pending'
        : 'Payment link expired',
      primaryMessage: hasUnreconciledFunds
        ? role === 'BUYER'
          ? 'This payment link expired after a partial transfer was received. Your funds remain protected and are pending refund reconciliation.'
          : 'This payment link expired after a partial transfer was received. Relyvora is reconciling the refund to the buyer.'
        : role === 'VENDOR'
          ? 'This payment link expired before payment was completed. Create a new payment link if the buyer still wishes to purchase.'
          : 'This payment link expired before full payment was received. Ask the seller for a new payment link if you still want to buy this item.',
      nextStepHint: hasUnreconciledFunds
        ? role === 'BUYER'
          ? 'Verify a refund destination below if needed, or contact support with your transfer receipt.'
          : 'No dispatch should occur; create a new link if the buyer wants to reorder.'
        : role === 'VENDOR'
          ? 'Create a new payment link from your workspace.'
          : 'Contact the seller or support if you already sent a transfer.',
      hasExcessPayment: false,
      hasUnreconciledFunds,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      showRefundDestinationPanel: role === 'BUYER' && hasUnreconciledFunds,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: true,
    };
  }

  // 13. Partial payment (retains refund & support pathways)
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
          : 'We received part of the order total. Transfer the exact remaining balance before the payment link expires, or contact support if you need a refund of your partial transfer.',
      nextStepHint:
        role === 'VENDOR'
          ? 'Wait for full payment confirmation.'
          : 'Complete the remaining balance on checkout, or contact support for partial-payment assistance.',
      hasExcessPayment: false,
      hasUnreconciledFunds: amountPaid > 0,
      showReleaseCodeCard: false,
      showDispatchForm: false,
      showSellerReleaseForm: false,
      // Do not show refund bank form during active partial payment; buyer is expected to finish paying or wait for expiry/cancellation
      showRefundDestinationPanel: false,
      showDisputeActions: false,
      showPostSettlementSupportNote: false,
      showDeadlinesGrid: false,
      showPaymentLinkExpiry: true,
    };
  }

  // 14. Awaiting payment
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
      hasExcessPayment: false,
      hasUnreconciledFunds: false,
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

  // 15. Dispatched (preserves excess-payment refund visibility ONLY if excess > 0)
  if (tx.status === 'DISPATCHED') {
    return {
      stateKey: 'DISPATCHED',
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
          ? 'Enter the buyer’s 6-digit release code after delivery.'
          : 'Keep your 6-digit release code private until you inspect the item.',
      hasExcessPayment: hasExcess,
      hasUnreconciledFunds: false,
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

  // 16 & 17. Payment confirmed / Awaiting dispatch (and Excess payment variant)
  return {
    stateKey: hasExcess ? 'EXCESS_PAYMENT' : 'AWAITING_DISPATCH',
    displayStage: derived.stage,
    statusLabel: hasExcess ? 'Payment Confirmed (Excess Flagged)' : derived.label,
    tone: derived.tone,
    primaryHeading:
      role === 'VENDOR'
        ? 'Payment confirmed — prepare and dispatch order'
        : hasExcess
          ? 'Payment confirmed — excess transfer flagged for return'
          : 'Payment confirmed — awaiting seller dispatch',
    primaryMessage:
      role === 'VENDOR'
        ? 'Buyer payment is confirmed and held safely. Pack the order, upload dispatch proof, and submit courier details below.'
        : hasExcess
          ? 'Your order is fully funded and protected. The excess amount above the order total is flagged for return to your originating account or verified bank destination.'
          : 'Your payment is confirmed and held safely. The seller has been notified to dispatch your order.',
    nextStepHint:
      role === 'VENDOR'
        ? 'Submit courier details and dispatch proof below.'
        : 'You will be notified once the seller submits dispatch details.',
    hasExcessPayment: hasExcess,
    hasUnreconciledFunds: false,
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
