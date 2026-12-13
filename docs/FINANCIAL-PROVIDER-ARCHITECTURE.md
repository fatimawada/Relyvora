# RELYVORA — FINANCIAL INFRASTRUCTURE & PROVIDER ABSTRACTION ARCHITECTURE

**Status:** Anchor Sandbox integration preserved intact (`lib/anchor.ts`). Do NOT rebuild for an unapproved provider until written commercial & compliance clearance is confirmed.

> [!CAUTION]
> **Non-Negotiable Custody Rule:** Customer order funds must **NEVER** be routed through an ordinary Relyvora company operating or revenue account as a workaround. Live financial operations remain disabled until an approved FBO / safeguarding / escrow-compliant banking arrangement is confirmed in writing.

---

## 1. Provider-Agnostic Financial Interface (Future Adapter Contract)

To support onboarding an alternative licensed Nigerian infrastructure partner (**VFD Microfinance Bank**, **Maplerad**, **Rubies MFB**, **Safe Haven MFB**, or **Anchor**) without rewriting Relyvora's core ledger, dispute, or cooling-hold engine, all payment-rail operations map to 9 explicit capabilities:

| Capability | Relyvora Operation | Explicit Semantics Required |
|---|---|---|
| `verifyIndividualKyc(input)` | Seller BVN verification | Legal name + DOB + BVN match; never store raw BVN in Relyvora DB. |
| `verifyBankAccount(bankCode, accountNumber)` | NIP Name Enquiry | Returns official bank account holder name for deterministic name-match scoring against BVN legal name. |
| `createSettlementCounterparty(input)` | Link verified seller payout bank | Idempotent counterparty/beneficiary registration tied to seller profile. |
| `createOrderCollectionAccount(order)` | Dedicated order virtual NUBAN | Single-order virtual account with amount expectation & expiry; maps directly to FBO/safeguarding pool. |
| `parseDepositWebhook(req)` | Incoming transfer confirmation | Cryptographic HMAC signature check, replay protection (`webhook_events`), exact amount & partial/excess detection. |
| `initiateConditionalSettlement(order)` | Two-leg release (`PAYOUT_VENDOR` + `FEE_REVENUE`) | Strictly idempotent transfer keys; separates `ACCEPTED_PENDING`, `CONFIRMED`, `AMBIGUOUS`, `FAILED`, `REVERSED`. |
| `initiateBuyerRefund(order)` | Full or partial refund | Originating payment account preferred where provider supports it; otherwise verified refund destination. |
| `reconcileTransferStatus(transferId)` | Cron reconciliation (`/api/cron/reconcile`) | Authoritative status lookup so a transfer reference is NEVER treated as proof of settled funds until confirmed. |
| `normalizeProviderError(err)` | Customer-safe error mapping | Maps provider HTTP/code errors to customer-friendly messages while logging redacted diagnostics server-side. |

---

## 2. Provider Semantics Comparison (Do Not Assume Equivalence)

| Dimension | Anchor (Current Sandbox) | VFD / Rubies MFB / Safe Haven MFB / Maplerad (Under Founder Evaluation) |
|---|---|---|
| **Funds-Holding Structure** | Dedicated FBO / safeguarding account + separate Relyvora fee revenue account | Must confirm in writing whether dedicated FBO / trust / escrow sub-ledger is supported (never route through company revenue account). |
| **Virtual Account Model** | Dynamic per-order NUBAN | Verify dynamic vs. static NUBAN support, expiry behaviour, and late-deposit handling. |
| **NIP Transfer & Refund Mechanics** | Outbound NIP to counterparty + fee leg | Verify NIP transfer fees, daily/per-tx limits, originating-account refund support, and reversal webhook guarantees. |
| **Individual BVN KYC** | Built-in BVN + 37-state API (`GET /countries/NG/states`) | Verify whether BVN lookup is bundled or requires a separate licensed KYC partner (e.g., Smile ID / Dojah / Prembly). |

---

## 3. Current Anchor Readiness Checklist (Outstanding Written Confirmations)
- [ ] Live `ANCHOR_SECRET_KEY`, `ANCHOR_WEBHOOK_SECRET`, live FBO Account ID, and live Revenue Account ID.
- [ ] Written confirmation of approved safeguarding/FBO funds-holding architecture for Relyvora Technologies Limited (RC 9982218).
- [ ] Written confirmation of live transaction limits (single-order & daily), per-transfer NIP fees, and settlement cut-off / reversal SLAs.
- [ ] Confirmed webhook retry schedule and reconciliation polling window for `AMBIGUOUS` transfers.
