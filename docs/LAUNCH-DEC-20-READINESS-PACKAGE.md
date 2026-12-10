# RELYVORA NIGERIA — DECEMBER 20, 2026 LAUNCH READINESS & PRODUCTION RELEASE PACKAGE

**Target Market Launch:** December 20, 2026  
**Authoritative Staging Branch:** `release-candidate` (`https://staging.relyvora.com`, Supabase `bepvqjqjybhhpsfbblqk`)  
**Production Branch (`main`):** Untouched until explicit Founder Go/No-Go approval (`eeb23a2` → Production `ng.relyvora.com`, Supabase `mxkoazidkhktqrnhrgyh`)

---

## 1. Authoritative Launch Blocker Register

### A. Launch-Blocking (Must Pass Before Real-Money Activation)
| # | Blocker | Owner | Required Action |
|---|---|---|---|
| **B1** | **Staging & Production SQL Migration (`SUPPORT-TICKETS-MIGRATION.sql`)** | Founder (SQL Editor) | Execute reviewed transactional [SUPPORT-TICKETS-MIGRATION.sql](./SUPPORT-TICKETS-MIGRATION.sql) on Staging (`bepvqjqjybhhpsfbblqk`) first, verify live E2E support tickets + Admin Inbox, then include in Production cutover. |
| **B2** | **Anchor Live Credentials & Written Safeguarding/Settlement Sign-off** | Founder + Anchor | Obtain live Anchor API keys (`ANCHOR_SECRET_KEY`, `ANCHOR_WEBHOOK_SECRET`, live FBO & revenue account IDs) and written confirmation of individual BVN KYC, dedicated virtual collection accounts, settlement/refund flows, and fees/limits. |
| **B3** | **Meta WhatsApp Business Verification & Approved Templates** | Founder + Meta | Complete Meta Business Verification and obtain approval for all required utility/authentication WhatsApp templates (buyer OTP verification, private delivery release code, order funded/dispatched/cooling/dispute alerts). |
| **B4** | **Section 7 Financial & Admin AAL2 Dispute Resolution E2E on Staging** | Engineering + Founder Admin AAL2 | Complete live Staging tests for: (1) normal scheduled `/api/cron/settle-cooling` cooling hold completion, (2) Admin AAL2 + step-up Full Buyer Refund, Partial Split Settlement, and Seller-Favour Dispute Resolution + ledger reconciliation, (3) failed/ambiguous refund transfer & concurrent dispute vs. settlement race. |
| **B5** | **Legal Policy Review & Founder Sign-off** | Founder + Legal Counsel | Review and approve final Terms, Privacy Policy, Dispute Policy, and Prohibited Items Policy alignment (Section 3 below) before publishing any legal updates. |

### B. Important (Target Before Dec 17 Feature Freeze, Non-Blocking for Waitlist/Pre-Launch)
| # | Item | Status | Action |
|---|---|---|---|
| **I1** | **Live AI Provider API Key (`GEMINI_API_KEY` or `OPENAI_API_KEY`)** | Built & verified with grounded KB fallback | Add `GEMINI_API_KEY` (recommended: `gemini-2.5-flash`) + `RELYVORA_AI_MONTHLY_TOKEN_BUDGET` to Vercel Staging & Production env vars to enable live LLM synthesis (grounded knowledge fallback already operates cleanly without it). |
| **I2** | **Supabase Pro Plan & Automated PITR / Storage Backup** | Staging API backup relocated & verified | Confirm Production Supabase plan supports daily backups/PITR + separate scheduled backup of private `relyvora-evidence` Storage bucket. |

### C. Deferred Post-Launch (Explicitly Outside Dec 20 Scope)
- Native iOS / Android apps; Corporate/CAC seller onboarding; International expansion; Autonomous AI financial actions; Broad visual redesigns; Non-essential analytics dashboards.

---

## 2. External Provider Readiness Assessment (Anchor & Meta)

### Anchor (Payments, KYC & Settlement)
| Area | Current Staging Status | Production Requirement & Exact Founder Action |
|---|---|---|
| **Credentials** | Sandbox key configured (`ANCHOR_SECRET_KEY`); 37 Nigerian states + FCT mapped and verified | Obtain live `ANCHOR_SECRET_KEY`, `ANCHOR_WEBHOOK_SECRET`, `ANCHOR_FBO_ACCOUNT_ID`, `ANCHOR_REVENUE_ACCOUNT_ID` from Anchor live dashboard. |
| **Individual BVN KYC** | Implemented & verified in sandbox (`INDIVIDUAL` only, DOB/gender/address/state/BVN + NIP bank name match) | Confirm Anchor live individual KYC tier limits and written approval for live BVN verification + settlement account name enquiry. |
| **Collection & Safeguarding** | Virtual NUBAN collection account per order + immutable `transaction_ledger` | Confirm written safeguarding/FBO account structure and webhook delivery SLA for incoming bank transfers (`payment.settled` / deposit webhooks). |
| **Settlement & Refunds** | Two-phase payout + fee transfer legs, cooling hold, and refund destination verification implemented | Confirm live NIP outbound transfer limits, per-transfer fees, originating-account refund support, and reconciliation procedure for `AMBIGUOUS` / `REVERSED` transfers. |

### Meta WhatsApp Cloud API
| Area | Current Staging Status | Production Requirement & Exact Founder Action |
|---|---|---|
| **Business Verification** | Sandbox restricted to `WHATSAPP_ALLOWED_RECIPIENTS` | Complete Meta Business Manager verification and attach live Nigerian sender number (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, permanent system-user `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`). |
| **Approved Templates** | Defined in [WHATSAPP-TEMPLATES.md](./WHATSAPP-TEMPLATES.md) | Submit & confirm Meta approval for: (1) Buyer order access OTP, (2) Sensitive buyer action OTP (dispute / reissue / refund), (3) Private 6-digit delivery release code delivery, (4) Order funded / dispatched / cooling hold / dispute notifications. |
| **No Silent Bypass** | Enforced server-side via `evaluateReleaseCodeWhatsappGateServer()` | Live real-money checkout remains gated until Meta templates and live Anchor credentials are active. |

---

## 3. Legal & Compliance Policy Alignment Checklist (For Founder & Legal Counsel Review)

> **Rule:** Do NOT silently publish or amend legal policies. Present to qualified Nigerian legal counsel and founder for explicit sign-off.

- [ ] **Individual Sellers Only:** Terms & onboarding copy clearly state Relyvora Nigeria launches for individual sellers (18+); registered company/CAC onboarding is not yet available.
- [ ] **BVN Identity Verification:** Privacy Policy accurately states BVN and legal identity data are transmitted directly to our regulated KYC/banking infrastructure provider for identity & bank-name verification and are **not** stored in Relyvora's application database.
- [ ] **Protection Fee Structure:** Terms & Pricing explicitly state the **buyer-paid 3% protection fee with a ₦500 minimum**; sellers receive 100% of their agreed order amount upon confirmed delivery.
- [ ] **Deadlines & Cooling Holds:** Terms clearly distinguish: (a) payment link expiry (applies only before payment), (b) dispatch deadlines (3 calendar days same-city / 7 calendar days interstate), (c) agreed delivery target, (d) release-code expiry (never auto-releases funds), (e) standard cooling hold vs. exceptional security review hold (no promised payout time during security review), and (f) 2 business days (Mon–Fri WAT) dispute response window.
- [ ] **Refunds & Originating Account Preference:** Dispute & Refund Policy states originating payment account is preferred where supported, with verified alternative bank destination only when genuinely required (and clarifies WhatsApp OTP alone is not bank ownership proof).
- [ ] **Support Tickets & Retention:** Privacy Policy covers persistent support tickets (`support_tickets`, `support_ticket_messages`), private attachment storage (`relyvora-evidence`), and controlled retention/deletion (`retention_delete_after`), and confirms general support tickets never freeze or release funds.
- [ ] **Relyvora AI Data Handling:** Privacy Policy discloses that Relyvora AI is advisory and read-only, automatically redacts sensitive numbers/credentials (BVN, bank accounts, OTPs, release codes, emails, phones) prior to external AI processing, and never executes financial actions.
- [ ] **Accurate Regulatory Disclosures:** Zero unverified claims of CBN licensing, deposit-taking status, or unconfirmed banking partnerships.

---

## 4. Complete Production Release & Cutover Package

### A. Database Migration Order (Production `mxkoazidkhktqrnhrgyh`)
1. Confirm full native PostgreSQL backup via Supabase Dashboard before any DDL.
2. Verify base schema + `AUTH-SECURITY-UPGRADE-MIGRATION.sql` + `PHASE-G1.5-RLS-v3.sql` + `PHASE-G2.5-ADMIN-RPC-v2.sql` + `PRE-LAUNCH-REMEDIATION-MIGRATION.sql` are applied.
3. Apply founder-approved [SUPPORT-TICKETS-MIGRATION.sql](./SUPPORT-TICKETS-MIGRATION.sql) (transactional `BEGIN...COMMIT`, `FORCE RLS`, least-privilege grants, atomic `rpc_create_support_ticket`).

### B. Environment Variables Checklist (Vercel Production — Never Commit Secrets)
- **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BUYER_SESSION_SECRET`, `RELEASE_CODE_PEPPER`
- **Auth & Anti-Abuse:** `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `ADMIN_USER_IDS`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `ALERT_EMAIL`
- **Payments & Messaging:** `NEXT_PUBLIC_PAYMENTS_MODE` (`sandbox` until Go-Live; `live` only after B1–B5 pass), `ANCHOR_SECRET_KEY`, `ANCHOR_WEBHOOK_SECRET`, `ANCHOR_FBO_ACCOUNT_ID`, `ANCHOR_REVENUE_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_WABA_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_PHONE_PEPPER`
- **Relyvora AI (Server-Side Only):** `RELYVORA_AI_ENABLED=true`, `RELYVORA_AI_PROVIDER=gemini` (or `openai`/`anthropic`), `RELYVORA_AI_MODEL=gemini-2.5-flash`, `GEMINI_API_KEY` (server-side only), `RELYVORA_AI_MAX_OUTPUT_TOKENS=450`, `RELYVORA_AI_MONTHLY_TOKEN_BUDGET=2000000`
- **Scheduled Jobs:** `CRON_SECRET` (secures `/api/cron/settle-cooling` & `/api/cron/reconcile`)

### C. Auth, Monitoring, Kill Switches & Rollback
- **Supabase Auth (Production):** Minimum password length `15`, Email OTP length `6`, OTP expiry `600s`, Secure password change enabled, Secure email change enabled, Cloudflare Turnstile CAPTCHA enabled, all 4 branded Resend email templates configured.
- **Incident Kill Switches:** `system_settings` switches (`checkout_enabled`, `payouts_enabled`, `vendor_allowlist_mode`) + `RELYVORA_AI_ENABLED=false` env kill switch.
- **Backups:** Daily Supabase PostgreSQL backup + separate scheduled export of private `relyvora-evidence` Storage bucket + outside-repo Staging checkpoint verified at `C:\Users\osina\Relyvora-Backups\staging-pre-support-migration-2026-12-10\`.
- **Rollback:** Instant Vercel deployment rollback to prior immutable release (`eeb23a2`), plus `checkout_enabled=false` / `payouts_enabled=false` kill switches if an incident occurs mid-cutover.
- **Safe-Mode Fallback (If Anchor or Meta Not Ready by Dec 20):** Keep `NEXT_PUBLIC_PAYMENTS_MODE=sandbox` / `checkout_enabled=false` with accurate pre-launch seller waitlist & onboarding messaging; never misrepresent disabled payment operations as active live escrow.
- **Production Smoke-Test Plan (Post-Cutover):** (1) `/api/health` returns `200`, (2) seller sign-in + Turnstile + AAL2 MFA check, (3) `/admin/disputes` & `/admin/support` enforce AAL2, (4) Relyvora AI drawer responds & redacts PII, (5) support ticket submission + admin reply works without touching escrow state, (6) controlled low-value live pilot order (if B1–B5 all approved).
