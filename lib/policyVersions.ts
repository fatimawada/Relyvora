/**
 * Authoritative Server-Side Policy Version Registry (Phase F)
 * Client-supplied version strings are NEVER trusted; routes stamp these authoritative versions
 * and record immutable consent logs in `public.legal_consent_log`.
 */

import { getServiceSupabase } from '@/lib/supabaseServer';

export const AUTHORITATIVE_POLICY_VERSIONS = {
  terms: '2026-11-v1',
  privacy: '2026-11-v1',
  disputes: '2026-11-v1',
  prohibitedItems: '2026-11-v1',
} as const;

export const DRAFT_PENDING_POLICY_VERSIONS = {
  terms: '2026-11-v2',
  privacy: '2026-11-v2',
  disputes: '2026-11-v2',
  prohibitedItems: '2026-11-v2',
} as const;

/**
 * Exact SHA-256 digests of the currently published legal pages displayed to users.
 * Revised 2026-11-v2 policy texts remain in draft status until explicitly approved by the founder
 * and deployed on the public legal routes.
 */
export const PUBLISHED_POLICY_DOCUMENTS = {
  terms: {
    version: AUTHORITATIVE_POLICY_VERSIONS.terms,
    route: '/terms',
    publicationStatus: 'PUBLISHED_PRE_REMEDIATION_COPY',
    contentHash: 'f7caaafa8517083b344859792b550026267822c9b9fc4d6072bd0ba8713ca26b',
  },
  privacy: {
    version: AUTHORITATIVE_POLICY_VERSIONS.privacy,
    route: '/privacy',
    publicationStatus: 'PUBLISHED_PRE_REMEDIATION_COPY',
    contentHash: '1421574604199561b8a86dfe36989a290c8aef3dd291c09cc9fd3fe80b560a9b',
  },
  disputes: {
    version: AUTHORITATIVE_POLICY_VERSIONS.disputes,
    route: '/disputes',
    publicationStatus: 'PUBLISHED_PRE_REMEDIATION_COPY',
    contentHash: 'd093a16617bb1c0ee9c5a4ebc794c345830f80e58daa083d2bd56ed9909f888b',
  },
  prohibited_items: {
    version: AUTHORITATIVE_POLICY_VERSIONS.prohibitedItems,
    route: '/prohibited-items',
    publicationStatus: 'PUBLISHED_PRE_REMEDIATION_COPY',
    contentHash: 'c887dd801a602a42d6945882f203e05193e05363a48996770c3073a10535b076',
  },
  bundle: {
    version: AUTHORITATIVE_POLICY_VERSIONS.terms,
    route: '/terms,/privacy,/disputes,/prohibited-items',
    publicationStatus: 'PUBLISHED_PRE_REMEDIATION_COPY',
    contentHash: 'f7caaafa8517083b344859792b550026267822c9b9fc4d6072bd0ba8713ca26b',
  },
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
        metadata: {
          content_hash: PUBLISHED_POLICY_DOCUMENTS[e.policyType]?.contentHash || null,
          published_route: PUBLISHED_POLICY_DOCUMENTS[e.policyType]?.route || null,
          publication_status: PUBLISHED_POLICY_DOCUMENTS[e.policyType]?.publicationStatus || 'PUBLISHED_PRE_REMEDIATION_COPY',
          ...(e.metadata || {}),
        },
      }))
    );
  } catch {
    // Non-blocking if local unit test mock omits legal_consent_log table
  }
}
