/**
 * Authorized Read-Only Context Builder for Relyvora AI
 *
 * Security Guarantees:
 * - Buyers ONLY see their verified order-scoped summary (`verifyBuyerSessionForOrder`).
 * - Sellers ONLY see their own authenticated business summary or owned order (`tx.vendor_id === vendor.id`).
 * - NEVER exposes BVN, bank account details, passwords, OTPs, release codes, buyer phone, or other users' data.
 */

import type { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyBuyerSessionForOrder } from '@/lib/buyerSession';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { resolveOrderPresentation } from '@/lib/transactionPresentation';
import { formatNaira } from '@/lib/pricing';
import { formatShortOrderRef, formatWatDateTime } from '@/lib/dateFormat';
import { redactSensitiveInput } from '@/lib/ai/guardrails';

function minimizeItemLabel(raw: unknown): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return 'Protected Order';
  const { sanitized, redactedTypes } = redactSensitiveInput(str);
  // If the item title contained any sensitive numbers/emails/phones, replace with generic label
  if (redactedTypes.length > 0 || !sanitized) return 'Protected Order';
  return sanitized.slice(0, 60);
}

export interface AuthorizedAiContext {
  actorRole: 'BUYER' | 'SELLER' | 'GUEST';
  actorKey: string;
  contextSummary: string;
  authorizedOrderRef: string | null;
}

export async function resolveAuthorizedAiContext(
  request: NextRequest,
  surface: 'buyer' | 'seller' | 'general',
  transactionId: string | null,
  supabase: SupabaseClient
): Promise<AuthorizedAiContext> {
  const isUuid =
    typeof transactionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transactionId);

  // 1. Buyer order-scoped context
  if (surface === 'buyer' && isUuid && transactionId) {
    const { data: tx } = await supabase
      .from('transactions')
      .select(
        'id, status, item_name, item_price, delivery_fee, protection_fee, total_amount, amount_paid, excess_amount, delivery_type, dispatch_deadline_at, dispatched_at, delivery_deadline_at, code_verified_at, payout_available_at, review_hold, order_blocked, transfer_status, refund_transfer_status, settlement_failure_reason, resolution_action, released_at, buyer_phone, buyer_phone_verified, whatsapp_blocked'
      )
      .eq('id', transactionId)
      .maybeSingle();

    if (tx) {
      const buyerAuth = await verifyBuyerSessionForOrder(request, tx, supabase);
      if (buyerAuth.valid) {
        const pres = resolveOrderPresentation(tx as any, 'BUYER');
        const shortRef = formatShortOrderRef(tx.id);
        const lines = [
          `Verified Buyer Order Summary (Minimized):`,
          `- Item: ${minimizeItemLabel(tx.item_name)}`,
          `- Current Stage: ${pres.statusLabel} — ${pres.primaryHeading}`,
          `- Order Amount: ${formatNaira(Number(tx.item_price || 0) + Number(tx.delivery_fee || 0))}, Protection Fee: ${formatNaira(Number(tx.protection_fee || 0))}, Total: ${formatNaira(Number(tx.total_amount || 0))}`,
          ...(tx.dispatch_deadline_at ? [`- Dispatch Deadline: ${formatWatDateTime(tx.dispatch_deadline_at)}`] : []),
          ...(pres.hasExcessPayment ? [`- Excess Payment Flagged: ${formatNaira(Number(tx.excess_amount || 0))}`] : []),
          `- Next Step: ${pres.nextStepHint}`,
        ];
        return {
          actorRole: 'BUYER',
          actorKey: `buyer:${tx.id}`,
          contextSummary: lines.join('\n'),
          authorizedOrderRef: shortRef,
        };
      }
    }
  }

  // 2. Authenticated Seller context
  if (surface === 'seller') {
    const sellerSession = await verifyVendorOnboardingSession(request);
    if (sellerSession.authorized && sellerSession.user) {
      const { data: vendor } = await supabase
        .from('vendors')
        .select('id, store_name, kyc_status, tier, payout_account_verified')
        .eq('user_id', sellerSession.user.id)
        .maybeSingle();

      if (vendor) {
        if (isUuid && transactionId) {
          const { data: tx } = await supabase
            .from('transactions')
            .select(
              'id, vendor_id, status, item_name, item_price, delivery_fee, protection_fee, total_amount, amount_paid, excess_amount, dispatch_deadline_at, dispatched_at, code_verified_at, payout_available_at, review_hold, order_blocked, transfer_status, refund_transfer_status, settlement_failure_reason, resolution_action, released_at'
            )
            .eq('id', transactionId)
            .eq('vendor_id', vendor.id)
            .maybeSingle();

          if (tx) {
            const pres = resolveOrderPresentation(tx as any, 'VENDOR');
            const shortRef = formatShortOrderRef(tx.id);
            const agreedSeller = Number(tx.item_price || 0) + Number(tx.delivery_fee || 0);
            const lines = [
              `Authorized Seller Order Summary (Minimized):`,
              `- Item: ${minimizeItemLabel(tx.item_name)}`,
              `- Current Stage: ${pres.statusLabel} — ${pres.primaryHeading}`,
              `- Agreed Seller Amount: ${formatNaira(agreedSeller)} (Buyer-paid protection fee: ${formatNaira(Number(tx.protection_fee || 0))})`,
              ...(tx.dispatch_deadline_at ? [`- Dispatch Deadline: ${formatWatDateTime(tx.dispatch_deadline_at)}`] : []),
              `- Next Step: ${pres.nextStepHint}`,
            ];
            return {
              actorRole: 'SELLER',
              actorKey: `seller:${sellerSession.user.id}`,
              contextSummary: lines.join('\n'),
              authorizedOrderRef: shortRef,
            };
          }
        }

        const { data: recentTxs } = await supabase
          .from('transactions')
          .select('status')
          .eq('vendor_id', vendor.id)
          .limit(200);

        const list = recentTxs || [];
        const awaitingDispatch = list.filter((t) => t.status === 'FUNDS_LOCKED').length;
        const dispatched = list.filter((t) => t.status === 'DISPATCHED').length;
        const disputed = list.filter((t) => t.status === 'DISPUTED').length;

        const lines = [
          `Authorized Seller Workspace Summary:`,
          `- Verification Status: ${vendor.kyc_status || 'pending'}, Payout Account Verified: ${vendor.payout_account_verified ? 'Yes' : 'No'}, Tier: ${vendor.tier || 'NEW'}`,
          `- Active Counts: ${awaitingDispatch} awaiting dispatch, ${dispatched} dispatched (awaiting delivery confirmation), ${disputed} open disputes.`,
        ];
        return {
          actorRole: 'SELLER',
          actorKey: `seller:${sellerSession.user.id}`,
          contextSummary: lines.join('\n'),
          authorizedOrderRef: null,
        };
      }
    }
  }

  return {
    actorRole: 'GUEST',
    actorKey: 'guest',
    contextSummary: '',
    authorizedOrderRef: null,
  };
}
