/**
 * Relyvora Persistent Support Ticket Domain & Security Helpers
 *
 * Strictly decoupled from escrow settlement/dispute state.
 * Opening a support ticket NEVER freezes or releases funds.
 */

import crypto from 'crypto';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  getSupportCategoryLabel,
  type SupportTicketCategory,
  type SupportTicketStatus,
  type SupportCategoryOption,
} from '@/lib/supportTicketConstants';

export {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  getSupportCategoryLabel,
  type SupportTicketCategory,
  type SupportTicketStatus,
  type SupportCategoryOption,
};

export const VALID_SUPPORT_CATEGORIES = new Set<string>(
  SUPPORT_CATEGORIES.map((c) => c.value)
);

export const VALID_SUPPORT_STATUSES = new Set<string>([
  'OPEN',
  'IN_REVIEW',
  'AWAITING_CUSTOMER',
  'RESOLVED',
  'CLOSED',
]);

export function generateSupportTicketRef(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `SUP-${y}${m}${d}-${suffix}`;
}

export function hashSupportContact(rawContact: string): string {
  const pepper =
    process.env.RELEASE_CODE_PEPPER ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'relyvora_support_contact_pepper';
  return crypto
    .createHmac('sha256', pepper)
    .update(String(rawContact || '').trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

export function maskSupportContact(rawContact?: string | null): string {
  const clean = String(rawContact || '').trim();
  if (!clean) return 'Guest requester';
  if (clean.includes('@')) {
    const [u, d] = clean.split('@');
    return `${u.slice(0, 2)}***@${d}`;
  }
  if (clean.length >= 6) {
    return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
  }
  return '******';
}
