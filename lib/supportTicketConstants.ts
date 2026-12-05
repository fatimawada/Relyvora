/**
 * Client-safe constants for Relyvora Persistent Support Tickets.
 * Strictly decoupled from escrow settlement/dispute state.
 */

export type SupportTicketCategory =
  | 'PAYMENT_HELP'
  | 'DELIVERY_TRACKING'
  | 'RELEASE_CODE_HELP'
  | 'DISPUTE_QUESTION'
  | 'SETTLEMENT_QUESTION'
  | 'ACCOUNT_ACCESS'
  | 'OTHER';

export type SupportTicketStatus =
  | 'OPEN'
  | 'IN_REVIEW'
  | 'AWAITING_CUSTOMER'
  | 'RESOLVED'
  | 'CLOSED';

export interface SupportCategoryOption {
  value: SupportTicketCategory;
  label: string;
  description: string;
  roles: readonly ('BUYER' | 'SELLER')[];
}

export const SUPPORT_CATEGORIES: readonly SupportCategoryOption[] = [
  {
    value: 'PAYMENT_HELP',
    label: 'Payment or transfer question',
    description: 'Help with bank transfers, confirmation delays, or partial/excess payments.',
    roles: ['BUYER', 'SELLER'],
  },
  {
    value: 'DELIVERY_TRACKING',
    label: 'Order tracking or delivery update',
    description: 'Questions about order status, dispatch deadlines, or courier details.',
    roles: ['BUYER', 'SELLER'],
  },
  {
    value: 'RELEASE_CODE_HELP',
    label: 'Delivery release code help',
    description: 'Help receiving or reissuing your private 6-digit delivery release code.',
    roles: ['BUYER', 'SELLER'],
  },
  {
    value: 'DISPUTE_QUESTION',
    label: 'Question about a dispute or refund',
    description: 'General questions about dispute review or refund progress (does not open a formal dispute).',
    roles: ['BUYER', 'SELLER'],
  },
  {
    value: 'SETTLEMENT_QUESTION',
    label: 'Settlement or payout question',
    description: 'Questions about cooling holds, bank payout status, or settlement records.',
    roles: ['SELLER'],
  },
  {
    value: 'ACCOUNT_ACCESS',
    label: 'Account sign-in, verification, or security',
    description: 'Help with seller verification, authenticator MFA, or sign-in access.',
    roles: ['SELLER', 'BUYER'],
  },
  {
    value: 'OTHER',
    label: 'Other general enquiry',
    description: 'Any other question for the Relyvora support team.',
    roles: ['BUYER', 'SELLER'],
  },
] as const;

export const SUPPORT_STATUS_META: Record<
  SupportTicketStatus,
  { label: string; badgeClass: string }
> = {
  OPEN: {
    label: 'Open',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-200',
  },
  IN_REVIEW: {
    label: 'In review',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
  },
  AWAITING_CUSTOMER: {
    label: 'Reply from Relyvora',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  },
  RESOLVED: {
    label: 'Resolved',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
  },
  CLOSED: {
    label: 'Closed',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export function getSupportCategoryLabel(category: string): string {
  return SUPPORT_CATEGORIES.find((c) => c.value === category)?.label || category;
}
