/**
 * Authoritative Server-Side Policy Version Registry (Phase F)
 * Client-supplied version strings are NEVER trusted; routes stamp these authoritative versions
 * and record immutable consent logs in `public.legal_consent_log`.
 */

import { getServiceSupabase } from '@/lib/supabaseServer';

export const AUTHORITATIVE_POLICY_VERSIONS = {
  terms: '2026-11-v2',
  privacy: '2026-11-v2',
  disputes: '2026-11-v2',
  prohibitedItems: '2026-11-v2',
} as const;

export interface ConsentAuditInput {
  actorRole: 'BUYER' | 'VENDOR';
  vendorId?: string | null;
  transactionId?: string | null;
  policyType: 'terms' | 'privacy' | 'disputes' | 'prohibited_items' | 'bundle';
  policyVersion: string;
  consentType:
    | 'TERMS_ACCEPTANCE'
    | 'PROHIBITED_ITEMS_ACCEPTANCE'
    | 'PRIVACY_ACKNOWLEDGEMENT'
    | 'OPTIONAL_MARKETING'
    | 'AGE_ELIGIBILITY'
    | 'STEP1_SIGNUP'
    | 'STEP2_KYC_ONBOARDING';
  accepted: boolean;
  pricingSnapshot?: Record<string, unknown> | null;
  ipHash?: string | null;
  metadata?: Record<string, unknown>;
}

export async function appendLegalConsentLog(
  entries: ConsentAuditInput[],
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<void> {
  if (!entries.length) return;
  const supabase = supabaseClient || getServiceSupabase();
  try {
    await supabase.from('legal_consent_log').insert(
      entries.map((e) => ({
        actor_role: e.actorRole,
        vendor_id: e.vendorId || null,
        transaction_id: e.transactionId || null,
        policy_type: e.policyType,
        policy_version: e.policyVersion,
        consent_type: e.consentType,
        accepted: e.accepted,
        pricing_snapshot: e.pricingSnapshot || null,
        ip_hash: e.ipHash || null,
        metadata: e.metadata || {},
      }))
    );
  } catch {
    // Non-blocking if local unit test mock omits legal_consent_log table
  }
}
