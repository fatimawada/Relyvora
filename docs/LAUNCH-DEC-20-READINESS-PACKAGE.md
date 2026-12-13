# RELYVORA NIGERIA — AUTHORITATIVE DEC 20, 2026 LAUNCH CHECKLIST & PRODUCTION RELEASE PACKAGE

**Company:** Relyvora Technologies Limited (`RC 9982218`)  
**Target Market Entry:** December 20, 2026  
**Staging Branch:** `release-candidate` (`https://staging.relyvora.com`, Supabase `bepvqjqjybhhpsfbblqk`)  
**Production Branch (`main`):** Protected & untouched (`eeb23a2` → `ng.relyvora.com`, Supabase `mxkoazidkhktqrnhrgyh`)

---

## 1. One Authoritative Launch Checklist (6 Standard Classifications)

### Completed and Verified (on Staging `release-candidate`)
- [x] **Authentication & Account Security:** 15-character password policy, 6-digit email OTP (600s expiry), 4 branded Resend templates, TOTP MFA + AAL2 enforcement, action-bound step-up verification, cookie + Bearer session revocation, Cloudflare Turnstile Managed mode.
- [x] **Individual Seller BVN Onboarding:** Individual-only onboarding (`INDIVIDUAL`), verified 37-state Anchor mapping (`GET /api/v1/countries/NG/states`), NIP bank name enquiry & counterparty creation (incl. OPay `100004`, PalmPay `100033`), customer-friendly error handling.
- [x] **17-State Role-Based Progressive Disclosure & Auth Separation:** Authoritative [lib/transactionPresentation.ts](../lib/transactionPresentation.ts) (separates `COOLING_HOLD` vs. `SECURITY_REVIEW`, never overrides later settlement with historical delivery confirmation, hides refund destination form during ordinary tracking, active partial payment, and ordinary disputes), role-differentiated Buyer vs. Seller financial summaries, unconditional `{ scope: 'buyer' }` on strictly buyer-only routes, clean buyer header, unified 7-item `SellerWorkspaceShell`.
- [x] **Enhanced Order Agreement & Product Photographs:** Progressive seller builder (description, condition, up to 10 key-value specs, up to 5 validated JPEG/PNG/WebP photos isolated under `product-photos/{txId}/`, served via `/api/escrow/[id]/product-photo` with zero path leakage), frozen inside `pricing_snapshot.order_agreement`, rendered in Buyer Checkout, Order Tracking, and Admin Dispute Review.
- [x] **Guided Multi-Step Dispute Flow & Support UI:** 5-step `GuidedDisputeModal`, persistent Support Ticket Drawer (`BuyerSupportModal`), AAL2 Admin Support Inbox (`/admin/support`), private 60s signed-URL support attachment endpoint (`/api/support/tickets/[id]/attachment`), and `support@relyvora.com` fallback.
- [x] **Relyvora AI Assistant (Advisory & Read-Only):** Provider-agnostic adapter (`lib/ai/provider.ts` supporting Gemini / OpenAI / Anthropic + grounded knowledge fallback), PII/credential redaction (`lib/ai/guardrails.ts`), prompt-injection & financial-action refusal, distributed rate limits & monthly token budget, authorized read-only context, and preview-before-submit human escalation integrated into Seller Dashboard/Help, Order Tracking, and Support.
- [x] **Communication & Financial Provider Architecture:** Provider-independent notification adapter (`lib/notifications.ts` supporting Meta WhatsApp + Termii transactional SMS contingency + Resend email) and [FINANCIAL-PROVIDER-ARCHITECTURE.md](./FINANCIAL-PROVIDER-ARCHITECTURE.md).
- [x] **Relyvora Legal Centre:** `/legal` hub (`LegalDocumentShell.tsx`) organising all 7 required policy topics while preserving all existing public URLs (`/terms`, `/disputes`, `/privacy`, `/prohibited-items`) and approved contractual copy untouched.
- [x] **Pre-Migration Staging Backups (Outside Repo):** Dec 10 API-level JSON snapshot (18 public tables, 22 SHA-256 checksums verified, 14 SQL schema/grant files) at `C:\Users\osina\Relyvora-Backups\staging-pre-support-migration-2026-12-10\` + actual binary backup of private `relyvora-evidence` storage objects with SHA-256 checksums at `C:\Users\osina\Relyvora-Backups\staging-storage-binaries-2026-12-13\`.

### Launch-Blocking (Must Complete Before Live Real-Money Activation)
- [ ] **Execute Final Consolidated `docs/SUPPORT-TICKETS-MIGRATION.sql` on Staging (`bepvqjqjybhhpsfbblqk`)** — then run live E2E support ticket creation, idempotency, attachment signed-URL, cross-role isolation, and Admin AAL2 Inbox verification.
- [ ] **Complete Remaining Section 15 Staging Financial Verification (Admin AAL2 + Scheduled Cron):** Genuine wall-clock cooling hold via `/api/cron/settle-cooling`, Admin AAL2 + step-up Full Buyer Refund, Partial Split Settlement (multi-leg confirmation), Seller-Favour Resolution, Failed/Ambiguous Refund Reconciliation, Concurrent Dispute vs. Settlement race, and full ledger reconciliation.
- [ ] **Approved Financial Infrastructure & Live Credentials** (Anchor or approved alternative: VFD / Maplerad / Rubies MFB / Safe Haven MFB — written safeguarding/FBO architecture confirmation; never route customer funds through an ordinary company revenue account).
- [ ] **Approved Messaging Channel for Buyer Verification & Release Codes** (Meta WhatsApp Business Verification + approved templates, OR founder-approved Termii transactional SMS DND sender registration as contingency).
- [ ] **Legal Counsel & Founder Sign-Off on Final Launch Policies** (individual sellers, BVN KYC, 3% / ₦500 min fee, support retention, Relyvora AI redaction, actual confirmed banking custody wording).

### Awaiting Founder Action (Consolidated Below)
- See **Section 2 — One Consolidated Founder Action List** below.

### Awaiting External Provider
- **Anchor / Alternative MFB Partner:** Live API credentials, FBO safeguarding sign-off, NIP limits/fees, reversal webhook SLA.
- **Meta WhatsApp Cloud API:** Business verification & template approvals (buyer OTP, private delivery release code, transaction alerts).
- **Termii (Optional Contingency SMS):** Account KYC, Nigerian DND Sender ID registration, and API key if used alongside/ahead of Meta approval.

### Deferred Until After Launch (Explicitly Outside Dec 20 Scope)
- Native iOS/Android apps; Corporate/CAC seller onboarding; International expansion; Automotive/real estate/construction escrow; Milestone payments; Automatic release solely on delivery timeouts; Higher transaction limits; Tiered pricing changes; Advanced/autonomous AI agents or AI adjudication; Inventory management/storefront; Additional major redesigns.

---

## 2. One Consolidated Founder Action List

| # | Exact Action Required | File / Dashboard / Provider | Why It Is Necessary | Blocks Launch? | How Completion Is Verified |
|---|---|---|---| :---: |---|
| **F1** | Execute final revised [SUPPORT-TICKETS-MIGRATION.sql](./SUPPORT-TICKETS-MIGRATION.sql) once in Staging SQL Editor | Staging Supabase (`bepvqjqjybhhpsfbblqk`) → SQL Editor | Activates transactional `support_tickets`, `support_ticket_messages`, `FORCE RLS`, and atomic `rpc_create_support_ticket` (requester-scoped idempotency + `ON DELETE RESTRICT`) | **Yes** | Live Staging E2E creates `SUP-...` ticket, verifies duplicate idempotency, private attachment 60s URL, cross-role `403`, and Admin AAL2 reply |
| **F2** | Complete Admin AAL2 MFA sign-in on Staging so we can run live Admin Dispute Resolution E2E (Full Refund, Split, Seller-Favour) | `https://staging.relyvora.com/admin/security` & `/admin/disputes` | Verifies real AAL2 + step-up dispute adjudication & multi-leg ledger reconciliation without bypassing admin security | **Yes** | All 3 resolution outcomes & `transaction_ledger` balances verified on independent sandbox orders |
| **F3** | Confirm approved live banking/safeguarding provider & supply live credentials | Anchor (or VFD / Maplerad / Rubies MFB / Safe Haven MFB) + Vercel Production Env | Mandatory compliance & technical gate before enabling real-money transfers (`NEXT_PUBLIC_PAYMENTS_MODE=live`) | **Yes** | Written FBO safeguarding confirmation + live credential smoke test |
| **F4** | Complete Meta Business Verification + WhatsApp templates — OR approve & fund Termii transactional SMS (`TERMII_API_KEY`, `TERMII_SENDER_ID`, `TERMII_SMS_ENABLED=true`) | Meta Business Manager / Termii Dashboard | Required for live out-of-band buyer verification OTP and private 6-digit delivery release code delivery | **Yes** | Real-phone delivery test confirms masked logs & verified code receipt |
| **F5** | Review & approve Legal Centre policy alignment with qualified legal counsel | `/legal`, `/terms`, `/disputes`, `/privacy`, `/prohibited-items` | Ensures contracts accurately match final approved banking custody, BVN KYC, 3%/₦500 fee, retention, and Relyvora AI privacy | **Yes** | Signed-off policy version recorded in `AUTHORITATIVE_POLICY_VERSIONS` |
| **F6** | Add `GEMINI_API_KEY` (or `OPENAI_API_KEY`) to Vercel Staging & Production env vars | Vercel Project → Environment Variables | Upgrades Relyvora AI from grounded knowledge fallback to live Gemini 2.5 Flash synthesis (with server-side PII redaction & monthly token cap) | No (fallback works) | `POST /api/ai/assistant` returns `provider: "gemini"` and passes PII/guardrail checks |
| **F7** | Confirm Supabase Pro + Vercel Pro subscriptions & take Production native PostgreSQL backup before cutover | Supabase Dashboard (`mxkoazidkhktqrnhrgyh`) & Vercel | Ensures daily automated DB backups/PITR, commercial hosting SLA, and full recovery coverage beyond API snapshots | **Yes** | Supabase daily backup enabled & verified before `main` promotion |

---

## 3. Essential Launch Infrastructure Cost Estimate (Monthly — Reference Only, Zero Subscriptions Activated)

| Service | Recommended Launch Tier | Estimated Monthly Cost (USD) | Notes |
|---|---|---:|---|
| **Supabase (Production DB, Auth, Storage)** | Pro Plan (1 project) | **$25 / mo** | Includes daily automated PostgreSQL backups, 8 GB DB, 100 GB Storage, 100k MAUs; PITR add-on optional ($100/mo) as volume grows. |
| **Vercel (Next.js Hosting + Cron)** | Pro Plan (1 seat) | **$20 / mo** | Commercial usage rights, production cron (`/api/cron/settle-cooling`, `/api/cron/reconcile`), edge security. |
| **Resend (Transactional Auth Email)** | Free (3k/mo) or Pro (50k/mo) | **$0 – $20 / mo** | Already configured for 4 branded auth templates; upgrade to $20/mo when monthly volume exceeds 3,000 emails. |
| **Relyvora AI (`gemini-2.5-flash`)** | Pay-as-you-go (2M token cap) | **$1 – $10 / mo** | Bounded by `RELYVORA_AI_MONTHLY_TOKEN_BUDGET=2000000` & `maxOutputTokens=450` (~$1–$3/mo at typical early launch volume). |
| **Messaging (Meta WhatsApp / Termii SMS)** | Usage-based | **$10 – $40 / mo** | Nigerian transactional SMS via Termii DND (~₦4–₦6/SMS) or Meta WhatsApp utility/auth conversation fees. |
| **Cloudflare Turnstile** | Free Tier | **$0 / mo** | Up to 1M managed challenges/month included. |
| **Estimated Essential Launch Total** | | **~$56 – $115 / mo** | Excludes per-transaction banking/NIP transfer fees charged by Anchor or alternative MFB partner. |

---

## 4. Production Cutover, Kill Switches & Safe-Mode Fallback

- **Incident Kill Switches:** `system_settings` (`checkout_enabled`, `payouts_enabled`, `vendor_allowlist_mode`) + `RELYVORA_AI_ENABLED=false` env toggle.
- **Rollback Procedure:** Instant Vercel rollback to `eeb23a2` + disable `checkout_enabled`/`payouts_enabled` if an incident occurs.
- **Dec 20 Safe-Mode Fallback:** If F3 (banking) or F4 (messaging) is still pending on Dec 20, launch the public brand experience, Legal Centre, Relyvora AI, and Founding Merchants Programme / waitlist while keeping real-money payment operations explicitly disabled (`NEXT_PUBLIC_PAYMENTS_MODE=sandbox` / `checkout_enabled=false`) and accurately labelled.
