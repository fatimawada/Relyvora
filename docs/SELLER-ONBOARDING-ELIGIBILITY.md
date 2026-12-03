# Relyvora Nigeria — Individual Seller Onboarding Eligibility, Validation & Recovery SOP

> **Effective:** Founder Launch Decision — Individual Sellers Only at Launch  
> **Scope:** `ng.relyvora.com` / `staging.relyvora.com` seller registration, identity verification, and support-assisted recovery.  
> **Status:** Authoritative internal specification. Production (`main`) remains unchanged until explicit launch authorization.

---

## 1. Supported Seller Account Types

| Account Category | Launch Status | Anchor Integration | Server Enforcement |
| :--- | :--- | :--- | :--- |
| **Individual Seller** (`vendor_entity_type = 'individual'`) | **SUPPORTED AT LAUNCH** | Anchor `IndividualCustomer` + `TIER_2` BVN verification + Anchor Name Enquiry NUBAN match | Allowed; forced server-side (`vendor_entity_type = 'individual'`) |
| **Registered Limited Company / Corporate Entity / Partnership / Incorporated Trustee / Sole Proprietor KYB** | **DEFERRED (FUTURE PHASE)** | Anchor `BusinessCustomer` KYB not activated | **STRICTLY REJECTED SERVER-SIDE** (`HTTP 403 CORPORATE_ONBOARDING_UNAVAILABLE`) across `/api/vendor/auth/signup`, `/api/vendor/waitlist`, and `/api/vendor/onboarding` |

---

## 2. Mandatory Individual Verification Requirements (Retained)

All mandatory individual identity, payout, authentication, and legal requirements remain active and enforced server-side:

1. **Step 1 — Account Registration & Email Ownership (`/api/vendor/auth/signup`, `/api/vendor/waitlist`):**
   - Store or trading name (2–60 characters in UI; 2–80 server bound).
   - Valid email address confirmed via 6-digit email OTP (60s resend cooldown, anti-enumeration).
   - Valid Nigerian WhatsApp mobile number (`+234` / `0[789][01]\d{8}`).
   - Password meeting Relyvora policy (min 15 characters, max 72 UTF-8 bytes, common-password rejection) + Cloudflare Turnstile.
   - Explicit 18+ age confirmation and acceptance of Terms of Service, Privacy Policy, and Prohibited Items Policy.
2. **Step 2 — Anchor Individual KYC & Payout Verification (`/api/vendor/onboarding`):**
   - Legal first name and legal surname matching the seller's BVN record.
   - Date of birth (must be ≥ 18 years old, verified server-side via `calculateAgeYears`).
   - Gender (`FEMALE`, `MALE`, or `OTHER` as listed on identity record).
   - Residential street address, city, and Nigerian state (country `NG`).
   - **11-digit Bank Verification Number (BVN)** — forwarded strictly in memory to Anchor `POST /customers/{id}/verification/individual` (`level: 'TIER_2'`); **never stored in Relyvora Postgres or logs**.
   - Nigerian commercial bank code + **10-digit NUBAN** verified via Anchor Name Enquiry with mandatory legal-name fuzzy match (`verifySettlementNameMatchesKyc`).
   - WhatsApp verification template dispatch (`sendVendorPhoneVerifyWhatsapp`).
   - Authenticator-app TOTP MFA required for live financial actions and sensitive account changes.

---

## 3. Server-Side Corporate Rejection Rules ([lib/sellerEligibility.ts](../lib/sellerEligibility.ts))

Hiding UI controls alone is never trusted. `validateIndividualSellerRegistrationPayload()` inspects top-level and nested (`profile`, `regulatoryKyc`, `business`, `company`, `kyb`) payloads across `/api/vendor/auth/signup`, `/api/vendor/waitlist`, and `/api/vendor/onboarding` and immediately rejects with **`HTTP 403 CORPORATE_ONBOARDING_UNAVAILABLE`** if:
- Any entity/business/account type field (`vendorEntityType`, `businessType`, `accountType`, `entityType`, `customerType`, `sellerType`, or snake_case equivalents) is submitted with any value other than `'individual'`.
- Any corporate/KYB field is non-empty (`cacRcNumber`, `cacNumber`, `rcNumber`, `bnNumber`, `registeredCompanyName`, `companyName`, `companyRegistrationNumber`, `businessRegistrationNumber`, `incorporationDate`, `corporateDocuments`, `cacCertificate`, `memart`, `directors`, `beneficialOwners`, `ubo`, `shareholders`, `kybPayload`, `kybDocuments`).
- `validateIndividualBvnInput()` enforces **`BVN` only** (`HTTP 400 BVN_REQUIRED` for `NIN` or malformed numbers).

---

## 4. Database Compatibility Guarantee

- **Zero destructive schema changes:** Existing database columns (`public.vendors.vendor_entity_type`, `public.vendors.cac_rc_number`, `public.vendors.kyb_status`) and any historical rows remain completely untouched.
- New individual onboarding writes `vendor_entity_type = 'individual'`, `kyb_status = 'not_applicable'`, and never accepts new `cac_rc_number` values while preserving existing column values on pre-existing records.

---

## 5. Individual-Only Lost-Authenticator Recovery SOP

Relyvora **never** disables or resets TOTP MFA through email alone. When an individual seller loses access to their authenticator app:

1. **Seller Initiates Logged Request:** Seller submits `POST /api/vendor/security/mfa` (`action: 'request_recovery'`), which is rate-limited (`3/hour`), writes immutable `MFA_RECOVERY_REQUESTED` to `security_audit_log`, alerts Ops (`SECURITY_LOCKOUT`), and emails the seller.
2. **Manual Individual Identity Verification (Out-of-Band — No Corporate/CAC Documents):**
   - Confirm seller's registered legal full name and Anchor individual BVN verification status (`kyc_status = 'verified'`, `vendor_entity_type = 'individual'`).
   - Confirm ownership of the seller's registered WhatsApp number via direct out-of-band check.
   - Verify the last 4 digits and bank name of the seller's verified individual settlement NUBAN (matching their legal name) plus at least one recent order/transaction reference (if any exist).
3. **Audited Reset & Mandatory Re-Enrollment:**
   - Founder/Admin unenrolls the lost TOTP factor via Supabase Dashboard (`Authentication -> Users -> Factors`) while **retaining** `app_metadata.mfa_required = true` and advancing `app_metadata.sessions_revoked_before = <unix_now>` to invalidate all prior sessions.
   - Seller signs in with password + 6-digit email ownership verification and is immediately required to enroll a new authenticator app before any financial write unlocks (`403 MFA_ENROLLMENT_REQUIRED` latch).

---

## 6. Flagged Public Legal Policy Wording (For Legal Review — NOT Silently Modified)

The following public pages contain wording that should be reviewed and updated by legal counsel to match the individual-only BVN launch policy:

1. **`app/terms/page.tsx` — Section 3, Line 92:**
   - Currently reads: *"providing your full legal name, date of birth, residential/business address, a valid 11-digit Bank Verification Number (BVN) or National Identity Number (NIN), and a matching Nigerian commercial bank account (NUBAN)."*
   - **Recommended legal alignment:** Clarify that Relyvora Nigeria initially supports **individual sellers only** (registered companies / corporate entities deferred), update `"residential/business address"` → `"residential address"`, and update `"BVN or NIN"` → **11-digit BVN**.
2. **`app/privacy/page.tsx` — Section 2A (Lines 81, 84, 87), Section 2B (Line 98), Section 4 (Line 149):**
   - Line 81: `"Residential/Business Address, 11-digit Bank Verification Number (BVN), and/or 11-digit National Identity Number (NIN)"` → align to residential address and 11-digit BVN.
   - Line 84: `"Store/business name"` → optionally align to `"Store or trading name"`.
   - Line 87: `"legal name on your BVN/NIN"` → align to `"legal name on your BVN"`.
   - Line 149: `"perform BVN/NIN name-enquiry checks"` → align to `"perform BVN verification and bank account name-enquiry checks"`.
3. **`app/prohibited-items/page.tsx` — Line 38:** References `"Forged CAC certificates"` as an example of prohibited forged government/commercial documents — this is an anti-fraud prohibition (not seller eligibility) and does **not** conflict with individual-only seller onboarding.
