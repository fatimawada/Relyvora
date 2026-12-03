/**
 * Relyvora Nigeria — Launch Seller Eligibility Policy (Individual Sellers Only)
 *
 * Founder Decision:
 * - Relyvora Nigeria initially supports individual sellers verified through Anchor
 *   using BVN-based individual identity verification (`IndividualCustomer`, TIER_2 BVN).
 * - Registered-company onboarding and corporate KYB (`BusinessCustomer`, CAC/RC numbers,
 *   corporate document uploads, directors, and beneficial owners) are deferred to a
 *   future development phase and MUST be rejected server-side across all registration
 *   and onboarding endpoints.
 */

export const SUPPORTED_SELLER_ACCOUNT_TYPE = 'individual' as const;
export const SUPPORTED_INDIVIDUAL_ID_TYPE = 'BVN' as const;

const ENTITY_TYPE_FIELD_NAMES = [
  'vendorEntityType',
  'vendor_entity_type',
  'businessType',
  'business_type',
  'accountType',
  'account_type',
  'entityType',
  'entity_type',
  'customerType',
  'customer_type',
  'sellerType',
  'seller_type',
] as const;

const FORBIDDEN_CORPORATE_FIELDS = [
  'cacRcNumber',
  'cac_rc_number',
  'cacNumber',
  'cac_number',
  'rcNumber',
  'rc_number',
  'bnNumber',
  'bn_number',
  'companyRegistrationNumber',
  'company_registration_number',
  'businessRegistrationNumber',
  'business_registration_number',
  'incorporationDate',
  'incorporation_date',
  'incorporationNumber',
  'incorporation_number',
  'registeredCompanyName',
  'registered_company_name',
  'companyName',
  'company_name',
  'corporateDocuments',
  'corporate_documents',
  'cacCertificate',
  'cac_certificate',
  'memart',
  'directors',
  'companyDirectors',
  'company_directors',
  'beneficialOwners',
  'beneficial_owners',
  'ubo',
  'shareholders',
  'kybPayload',
  'kyb_payload',
  'kybDocuments',
  'kyb_documents',
] as const;

export interface EligibilityValidationResult {
  allowed: boolean;
  statusCode?: number;
  code?: 'CORPORATE_ONBOARDING_UNAVAILABLE' | 'BVN_REQUIRED';
  error?: string;
}

function hasNonEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length > 0;
  return Boolean(val);
}

function inspectObjectForCorporateRegistration(obj: Record<string, unknown>): EligibilityValidationResult {
  for (const field of ENTITY_TYPE_FIELD_NAMES) {
    if (obj[field] !== undefined && obj[field] !== null && String(obj[field]).trim() !== '') {
      const normalized = String(obj[field]).trim().toLowerCase();
      if (normalized !== SUPPORTED_SELLER_ACCOUNT_TYPE) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'CORPORATE_ONBOARDING_UNAVAILABLE',
          error:
            'Relyvora Nigeria currently supports individual sellers verified with a personal BVN only. Registered-company onboarding and corporate verification are not available yet.',
        };
      }
    }
  }

  for (const field of FORBIDDEN_CORPORATE_FIELDS) {
    if (hasNonEmptyValue(obj[field])) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'CORPORATE_ONBOARDING_UNAVAILABLE',
        error:
          'Registered-company and corporate verification fields (such as CAC/RC numbers, corporate documents, directors, or beneficial owners) are not supported. Relyvora Nigeria currently onboards individual sellers verified with a personal BVN only.',
      };
    }
  }

  return { allowed: true };
}

/**
 * Authoritatively validates that a registration, waitlist, or onboarding request payload
 * represents an eligible individual seller and contains no corporate/registered-company
 * account types or KYB fields.
 */
export function validateIndividualSellerRegistrationPayload(
  body: unknown
): EligibilityValidationResult {
  if (!body || typeof body !== 'object') {
    return { allowed: true };
  }

  const root = body as Record<string, unknown>;
  const rootCheck = inspectObjectForCorporateRegistration(root);
  if (!rootCheck.allowed) return rootCheck;

  for (const nestedKey of ['profile', 'regulatoryKyc', 'business', 'company', 'kyb']) {
    if (nestedKey === 'business' || nestedKey === 'company' || nestedKey === 'kyb') {
      if (hasNonEmptyValue(root[nestedKey])) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'CORPORATE_ONBOARDING_UNAVAILABLE',
          error:
            'Registered-company onboarding and corporate verification are deferred. Relyvora Nigeria currently supports individual sellers verified with a personal BVN only.',
        };
      }
      continue;
    }
    const nested = root[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const nestedCheck = inspectObjectForCorporateRegistration(nested as Record<string, unknown>);
      if (!nestedCheck.allowed) return nestedCheck;
    }
  }

  return { allowed: true };
}

/**
 * Enforces BVN-only individual identity verification at launch.
 */
export function validateIndividualBvnInput(
  rawIdType: unknown,
  rawIdNumber: unknown
): EligibilityValidationResult {
  const normalizedType =
    rawIdType === undefined || rawIdType === null || String(rawIdType).trim() === ''
      ? SUPPORTED_INDIVIDUAL_ID_TYPE
      : String(rawIdType).trim().toUpperCase();

  if (normalizedType !== SUPPORTED_INDIVIDUAL_ID_TYPE) {
    return {
      allowed: false,
      statusCode: 400,
      code: 'BVN_REQUIRED',
      error:
        'Individual seller verification currently requires a valid 11-digit Bank Verification Number (BVN) through Anchor.',
    };
  }

  const cleanNumber = String(rawIdNumber || '').trim();
  if (!/^\d{11}$/.test(cleanNumber)) {
    return {
      allowed: false,
      statusCode: 400,
      code: 'BVN_REQUIRED',
      error: 'A valid 11-digit Bank Verification Number (BVN) is required for individual verification.',
    };
  }

  return { allowed: true };
}
