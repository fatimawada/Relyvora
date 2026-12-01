-- ============================================================================
-- Relyvora Pre-Launch Remediation & Policy Alignment Migration
-- Strictly non-destructive / idempotent DDL + updated RPCs + strict RLS
-- ============================================================================

-- 1. Durable Transfer Intent Registry (Phase A: 4.3, 4.4, 4.5)
CREATE TABLE IF NOT EXISTS public.transfer_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    leg_type TEXT NOT NULL,
    reference TEXT NOT NULL UNIQUE,
    source_account_id TEXT,
    destination_account_id TEXT,
    amount_kobo BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING_SUBMISSION',
    anchor_transfer_id TEXT,
    provider_status TEXT,
    error_message TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_transfer_intents_tx_id ON public.transfer_intents(transaction_id);
CREATE INDEX IF NOT EXISTS idx_transfer_intents_status ON public.transfer_intents(status);

-- 2. Policy Version Archive & Legal Consent Audit Log (Phase F)
CREATE TABLE IF NOT EXISTS public.policy_versions (
    policy_type TEXT NOT NULL,
    version TEXT NOT NULL,
    effective_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    summary TEXT NOT NULL,
    content_hash TEXT,
    publication_status TEXT NOT NULL DEFAULT 'DRAFT_PENDING_FOUNDER_APPROVAL',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (policy_type, version)
);
ALTER TABLE public.policy_versions ADD COLUMN IF NOT EXISTS publication_status TEXT NOT NULL DEFAULT 'DRAFT_PENDING_FOUNDER_APPROVAL';

CREATE TABLE IF NOT EXISTS public.legal_consent_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_role TEXT NOT NULL,
    vendor_id UUID REFERENCES public.vendors(id) ON DELETE SET NULL,
    transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
    policy_type TEXT NOT NULL,
    policy_version TEXT NOT NULL,
    consent_type TEXT NOT NULL,
    accepted BOOLEAN NOT NULL DEFAULT TRUE,
    pricing_snapshot JSONB DEFAULT NULL,
    ip_hash TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_legal_consent_log_tx_id ON public.legal_consent_log(transaction_id);
CREATE INDEX IF NOT EXISTS idx_legal_consent_log_vendor_id ON public.legal_consent_log(vendor_id);

-- 3. Additional Columns on public.vendors (Phases E, F, G)
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS privacy_version TEXT;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS step1_terms_accepted_at TIMESTAMPTZ;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS step1_terms_version TEXT;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS vendor_entity_type TEXT NOT NULL DEFAULT 'individual';
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS cac_rc_number TEXT;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS kyb_status TEXT NOT NULL DEFAULT 'not_applicable';

-- 4. Additional Columns on public.transactions (Phases A, B, C, D, F)
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS buyer_age_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS buyer_privacy_acknowledged_at TIMESTAMPTZ;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS buyer_privacy_version TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS vendor_terms_version TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS pricing_snapshot JSONB;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS refund_classification TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS retained_fee_transferred BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS transfer_status TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS fee_transfer_status TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS refund_transfer_status TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS support_complaint_notes TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS support_complaint_logged_at TIMESTAMPTZ;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS settlement_failure_reason TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS legal_hold BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS legal_hold_reason TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS dispute_extension_count INT NOT NULL DEFAULT 0;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS dispute_extension_reason TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS dispute_extended_at TIMESTAMPTZ;

-- 5. Make admin_audit_log append-only / immutable (Phase G)
DROP TRIGGER IF EXISTS trg_prevent_admin_audit_mutation ON public.admin_audit_log;
CREATE TRIGGER trg_prevent_admin_audit_mutation
    BEFORE UPDATE OR DELETE ON public.admin_audit_log
    FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

DROP TRIGGER IF EXISTS trg_prevent_admin_audit_truncate ON public.admin_audit_log;
CREATE TRIGGER trg_prevent_admin_audit_truncate
    BEFORE TRUNCATE ON public.admin_audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_ledger_modification();

-- Make legal_consent_log append-only / immutable (Phase F & G)
DROP TRIGGER IF EXISTS trg_prevent_legal_consent_mutation ON public.legal_consent_log;
CREATE TRIGGER trg_prevent_legal_consent_mutation
    BEFORE UPDATE OR DELETE ON public.legal_consent_log
    FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

DROP TRIGGER IF EXISTS trg_prevent_legal_consent_truncate ON public.legal_consent_log;
CREATE TRIGGER trg_prevent_legal_consent_truncate
    BEFORE TRUNCATE ON public.legal_consent_log
    FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_ledger_modification();

-- 6. Seed Policy Versions (Published Baseline + Pending Drafts) & Updated Runtime Configuration (Phases C, D, F)
INSERT INTO public.policy_versions (policy_type, version, summary, content_hash, publication_status)
VALUES
    ('terms', '2026-11-v1', 'Currently displayed Terms of Service at /terms (pre-remediation copy)', 'f7caaafa8517083b344859792b550026267822c9b9fc4d6072bd0ba8713ca26b', 'PUBLISHED'),
    ('privacy', '2026-11-v1', 'Currently displayed Privacy Policy at /privacy (pre-remediation copy)', '1421574604199561b8a86dfe36989a290c8aef3dd291c09cc9fd3fe80b560a9b', 'PUBLISHED'),
    ('disputes', '2026-11-v1', 'Currently displayed Dispute Policy at /disputes (pre-remediation copy)', 'd093a16617bb1c0ee9c5a4ebc794c345830f80e58daa083d2bd56ed9909f888b', 'PUBLISHED'),
    ('prohibited_items', '2026-11-v1', 'Currently displayed Prohibited Items Policy at /prohibited-items (pre-remediation copy)', 'c887dd801a602a42d6945882f203e05193e05363a48996770c3073a10535b076', 'PUBLISHED'),
    ('terms', '2026-11-v2', 'Draft Terms of Service revision awaiting explicit founder/legal approval and page publication', NULL, 'DRAFT_PENDING_FOUNDER_APPROVAL'),
    ('privacy', '2026-11-v2', 'Draft Privacy Policy revision awaiting explicit founder/legal approval and page publication', NULL, 'DRAFT_PENDING_FOUNDER_APPROVAL'),
    ('disputes', '2026-11-v2', 'Draft Dispute Policy revision awaiting explicit founder/legal approval and page publication', NULL, 'DRAFT_PENDING_FOUNDER_APPROVAL'),
    ('prohibited_items', '2026-11-v2', 'Draft Prohibited Items revision awaiting explicit founder/legal approval and page publication', NULL, 'DRAFT_PENDING_FOUNDER_APPROVAL')
ON CONFLICT (policy_type, version) DO UPDATE SET
    summary = EXCLUDED.summary,
    content_hash = COALESCE(EXCLUDED.content_hash, public.policy_versions.content_hash),
    publication_status = EXCLUDED.publication_status;

INSERT INTO public.system_settings (key, value, description)
VALUES
    (
        'dispute_policy_config',
        '{"timezone": "Africa/Lagos", "start_hour": 8, "end_hour": 20, "work_days": [1, 2, 3, 4, 5], "holidays": [], "buyer_report_business_days": 2, "counterparty_response_business_days": 2, "acknowledgement_business_days": 1, "decision_target_business_days": 5}'::jsonb,
        'Dispute SLA business calendar (Mon-Fri WAT, 2 business day reporting/response, 1d ack, 5d decision target)'
    ),
    (
        'refund_fee_rules_config',
        '{"policy_version": "2026-11-v1", "retain_fee_on_dispute_refund": true, "refund_fee_on_relyvora_error": true, "refund_fee_on_vendor_cancel": true, "deduct_fee_from_vendor_partial": false}'::jsonb,
        'Configurable, versioned protection fee refund rules (baseline 2026-11-v1; pending final founder/consumer-protection approval)'
    ),
    (
        'delivery_window_config',
        '{"same_city_days": 3, "interstate_days": 7, "grace_days": 3, "hard_max_days": 14, "dispatch_deadline_days": 3, "interstate_dispatch_deadline_days": 7, "reminder_hours_before_expiry": 24}'::jsonb,
        'Same-city (3d) and interstate (7d) delivery/dispatch review deadlines'
    )
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = timezone('utc'::text, now());

-- 7. Updated RPC: Allow verification to proceed past code_expires_at if ALREADY verified for cooling hold
CREATE OR REPLACE FUNCTION public.rpc_verify_and_prepare_release(
    p_transaction_id UUID,
    p_hmac_hash TEXT,
    p_max_attempts INT DEFAULT 5,
    p_cooling_hours INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx RECORD;
    v_vendor RECORD;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
    v_new_attempts INT;
    v_is_locked BOOLEAN;
    v_vendor_payout_amount NUMERIC(15, 2);
    v_payouts_enabled BOOLEAN := TRUE;
    v_allowlist_mode BOOLEAN := FALSE;
    v_setting JSONB;
    v_cooling INT := GREATEST(0, COALESCE(p_cooling_hours, 0));
    v_available_at TIMESTAMPTZ;
BEGIN
    SELECT value INTO v_setting FROM public.system_settings WHERE key = 'payouts_enabled';
    IF FOUND AND v_setting IS NOT NULL AND jsonb_typeof(v_setting) = 'boolean' THEN
        v_payouts_enabled := (v_setting::text)::boolean;
    END IF;
    IF NOT v_payouts_enabled THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Payouts are currently paused by an operations safety switch.',
            'status_code', 503
        );
    END IF;

    SELECT value INTO v_setting FROM public.system_settings WHERE key = 'vendor_allowlist_mode';
    IF FOUND AND v_setting IS NOT NULL AND jsonb_typeof(v_setting) = 'boolean' THEN
        v_allowlist_mode := (v_setting::text)::boolean;
    END IF;

    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Transaction not found', 'status_code', 404);
    END IF;

    IF v_tx.status = 'DISPUTED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Transaction is in dispute. Code verification is disabled.', 'status_code', 400);
    END IF;

    IF v_tx.status IN ('RELEASING', 'VENDOR_PAID', 'RELEASED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Transaction is already releasing or completed.', 'status_code', 400);
    END IF;

    IF v_tx.status NOT IN ('FUNDS_LOCKED', 'DISPATCHED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid state: transaction is ' || v_tx.status, 'status_code', 400);
    END IF;

    IF COALESCE(v_tx.order_blocked, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', COALESCE(v_tx.order_block_reason, 'Transaction is blocked pending security investigation. Payout blocked.'),
            'status_code', 423
        );
    END IF;

    IF COALESCE(v_tx.review_hold, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', COALESCE(v_tx.review_hold_reason, 'Transaction is on manual risk review hold. Admin clearance required before payout.'),
            'status_code', 423
        );
    END IF;

    IF COALESCE(v_tx.legal_hold, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', COALESCE(v_tx.legal_hold_reason, 'Transaction is on compliance/legal hold. Payout blocked.'),
            'status_code', 423
        );
    END IF;

    IF v_tx.code_locked OR v_tx.failed_code_attempts >= p_max_attempts THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Transaction is locked due to too many failed attempts.',
            'is_locked', true,
            'status_code', 423
        );
    END IF;

    -- Do not expire an order whose release code was ALREADY validly verified during cooling hold
    IF v_tx.code_verified_at IS NULL AND v_tx.code_expires_at IS NOT NULL AND v_now > v_tx.code_expires_at THEN
        RETURN jsonb_build_object('success', false, 'error', 'Release code has expired while funds stay safely held. Buyer can request a fresh code via the resend flow.', 'status_code', 410);
    END IF;

    IF v_tx.anchor_deposit_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unfunded transaction: Deposit was not recorded by verified webhook.', 'status_code', 402);
    END IF;

    IF v_tx.amount_paid < v_tx.total_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'Insufficient funds: Deposit amount is less than total amount due.', 'status_code', 402);
    END IF;

    IF v_tx.vendor_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Transaction has no associated vendor_id. Vendor verification failed.',
            'status_code', 422
        );
    END IF;

    SELECT * INTO v_vendor
    FROM public.vendors
    WHERE id = v_tx.vendor_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor record not found for transaction vendor_id.',
            'status_code', 422
        );
    END IF;

    IF COALESCE(v_vendor.is_suspended, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor account is suspended pending compliance review. Payout blocked.',
            'status_code', 423
        );
    END IF;

    IF v_vendor.kyc_status <> 'verified' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor KYC verification is not verified (current: ' || COALESCE(v_vendor.kyc_status::text, 'none') || '). Payout blocked.',
            'status_code', 422
        );
    END IF;

    IF v_allowlist_mode AND NOT COALESCE(v_vendor.is_allowlisted, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor is not on the active launch allowlist. Payout blocked.',
            'status_code', 422
        );
    END IF;

    IF NOT COALESCE(v_vendor.payout_account_verified, false) OR NOT COALESCE(v_vendor.settlement_account_name_matched, false) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor settlement bank account name enquiry is unverified or mismatched with KYC legal name. Payout blocked.',
            'status_code', 422
        );
    END IF;

    IF v_vendor.payout_hold_until IS NOT NULL AND v_now < v_vendor.payout_hold_until THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Payouts are temporarily held due to a recent settlement bank account change.',
            'payout_hold_until', v_vendor.payout_hold_until,
            'status_code', 423
        );
    END IF;

    IF v_vendor.anchor_deposit_account_id IS NULL OR TRIM(v_vendor.anchor_deposit_account_id) = '' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Vendor has no configured Anchor payout account ID. Payout blocked.',
            'status_code', 422
        );
    END IF;

    v_vendor_payout_amount := v_tx.total_amount - v_tx.protection_fee;

    IF v_tx.release_code_hash = p_hmac_hash THEN
        IF v_tx.payout_available_at IS NULL AND v_cooling > 0 THEN
            v_available_at := v_now + (v_cooling::text || ' hours')::interval;
            UPDATE public.transactions
            SET
                code_verified_at = COALESCE(code_verified_at, v_now),
                payout_available_at = v_available_at,
                cooling_window_hours = v_cooling,
                failed_code_attempts = 0,
                updated_at = v_now
            WHERE id = p_transaction_id;

            RETURN jsonb_build_object(
                'success', true,
                'cooling_active', true,
                'cooling_window_hours', v_cooling,
                'payout_available_at', v_available_at,
                'transaction_id', v_tx.id,
                'status_code', 202
            );
        END IF;

        IF v_tx.payout_available_at IS NOT NULL AND v_now < v_tx.payout_available_at THEN
            RETURN jsonb_build_object(
                'success', true,
                'cooling_active', true,
                'cooling_window_hours', COALESCE(v_tx.cooling_window_hours, v_cooling),
                'payout_available_at', v_tx.payout_available_at,
                'transaction_id', v_tx.id,
                'status_code', 202
            );
        END IF;

        UPDATE public.transactions
        SET
            status = 'RELEASING',
            releasing_at = v_now,
            code_verified_at = COALESCE(code_verified_at, v_now),
            failed_code_attempts = 0,
            updated_at = v_now
        WHERE id = p_transaction_id;

        RETURN jsonb_build_object(
            'success', true,
            'cooling_active', false,
            'transaction_id', v_tx.id,
            'item_price', v_tx.item_price,
            'delivery_fee', v_tx.delivery_fee,
            'protection_fee', v_tx.protection_fee,
            'total_amount', v_tx.total_amount,
            'vendor_payout_amount', v_vendor_payout_amount,
            'vendor_id', v_vendor.id,
            'vendor_handle', v_vendor.store_name,
            'vendor_anchor_account_id', v_vendor.anchor_deposit_account_id
        );
    ELSE
        v_new_attempts := v_tx.failed_code_attempts + 1;
        v_is_locked := v_new_attempts >= p_max_attempts;

        UPDATE public.transactions
        SET
            failed_code_attempts = v_new_attempts,
            code_locked = v_is_locked,
            code_locked_at = CASE WHEN v_is_locked THEN v_now ELSE code_locked_at END,
            updated_at = v_now
        WHERE id = p_transaction_id;

        RETURN jsonb_build_object(
            'success', false,
            'error', CASE WHEN v_is_locked THEN 'Maximum verification attempts exceeded. Escrow is locked.' ELSE 'Invalid 6-digit release code.' END,
            'remaining_attempts', GREATEST(0, p_max_attempts - v_new_attempts),
            'is_locked', v_is_locked,
            'status_code', CASE WHEN v_is_locked THEN 423 ELSE 400 END
        );
    END IF;
END;
$$;

-- 8. New Atomic RPC: Continue Cooling-Hold Settlement Automatically Without Re-Entering Code (Phase B 5.2)
CREATE OR REPLACE FUNCTION public.rpc_auto_settle_after_cooling(
    p_transaction_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx RECORD;
    v_vendor RECORD;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
    v_vendor_payout_amount NUMERIC(15, 2);
    v_payouts_enabled BOOLEAN := TRUE;
    v_allowlist_mode BOOLEAN := FALSE;
    v_setting JSONB;
BEGIN
    SELECT value INTO v_setting FROM public.system_settings WHERE key = 'payouts_enabled';
    IF FOUND AND v_setting IS NOT NULL AND jsonb_typeof(v_setting) = 'boolean' THEN
        v_payouts_enabled := (v_setting::text)::boolean;
    END IF;
    IF NOT v_payouts_enabled THEN
        RETURN jsonb_build_object('success', false, 'error', 'Payouts are currently paused.', 'status_code', 503);
    END IF;

    SELECT value INTO v_setting FROM public.system_settings WHERE key = 'vendor_allowlist_mode';
    IF FOUND AND v_setting IS NOT NULL AND jsonb_typeof(v_setting) = 'boolean' THEN
        v_allowlist_mode := (v_setting::text)::boolean;
    END IF;

    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Transaction not found', 'status_code', 404);
    END IF;

    IF v_tx.status NOT IN ('FUNDS_LOCKED', 'DISPATCHED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Order is in status ' || v_tx.status || ', not eligible for cooling release.', 'status_code', 400);
    END IF;

    IF v_tx.code_verified_at IS NULL OR v_tx.payout_available_at IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Release code has not been verified yet.', 'status_code', 400);
    END IF;

    IF v_now < v_tx.payout_available_at THEN
        RETURN jsonb_build_object('success', false, 'cooling_active', true, 'payout_available_at', v_tx.payout_available_at, 'error', 'Cooling hold period has not elapsed yet.', 'status_code', 202);
    END IF;

    IF COALESCE(v_tx.order_blocked, false) OR COALESCE(v_tx.review_hold, false) OR COALESCE(v_tx.legal_hold, false) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Transaction is under risk, legal, or compliance hold.', 'status_code', 423);
    END IF;

    IF v_tx.anchor_deposit_id IS NULL OR v_tx.amount_paid < v_tx.total_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'Order is not fully funded.', 'status_code', 402);
    END IF;

    SELECT * INTO v_vendor
    FROM public.vendors
    WHERE id = v_tx.vendor_id
    FOR UPDATE;

    IF NOT FOUND OR COALESCE(v_vendor.is_suspended, false) OR v_vendor.kyc_status <> 'verified'
       OR (v_allowlist_mode AND NOT COALESCE(v_vendor.is_allowlisted, false))
       OR NOT COALESCE(v_vendor.payout_account_verified, false)
       OR NOT COALESCE(v_vendor.settlement_account_name_matched, false)
       OR (v_vendor.payout_hold_until IS NOT NULL AND v_now < v_vendor.payout_hold_until)
       OR v_vendor.anchor_deposit_account_id IS NULL OR TRIM(v_vendor.anchor_deposit_account_id) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Vendor payout eligibility checks failed.', 'status_code', 422);
    END IF;

    v_vendor_payout_amount := v_tx.total_amount - v_tx.protection_fee;

    UPDATE public.transactions
    SET
        status = 'RELEASING',
        releasing_at = v_now,
        updated_at = v_now
    WHERE id = p_transaction_id;

    RETURN jsonb_build_object(
        'success', true,
        'cooling_active', false,
        'transaction_id', v_tx.id,
        'item_price', v_tx.item_price,
        'delivery_fee', v_tx.delivery_fee,
        'protection_fee', v_tx.protection_fee,
        'total_amount', v_tx.total_amount,
        'vendor_payout_amount', v_vendor_payout_amount,
        'vendor_id', v_vendor.id,
        'vendor_handle', v_vendor.store_name,
        'vendor_anchor_account_id', v_vendor.anchor_deposit_account_id
    );
END;
$$;

-- 9. Updated RPC: Unified Atomic Dispute Raise (Allowing Fraud/Security Complaints During Active Cooling Window)
CREATE OR REPLACE FUNCTION public.rpc_raise_dispute_with_lock(
    p_transaction_id UUID,
    p_raised_by TEXT,
    p_scenario_id INT,
    p_reason TEXT,
    p_response_deadline_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx public.transactions%ROWTYPE;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
    v_role TEXT := UPPER(COALESCE(p_raised_by, 'BUYER'));
BEGIN
    IF v_role NOT IN ('BUYER', 'VENDOR', 'ADMIN', 'SYSTEM') THEN
        RETURN jsonb_build_object('success', false, 'status_code', 400, 'error', 'Invalid dispute initiator role.');
    END IF;

    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'status_code', 404, 'error', 'Transaction not found.');
    END IF;

    IF v_tx.status IN ('RELEASED', 'RELEASING', 'VENDOR_PAID') THEN
        RETURN jsonb_build_object('success', false, 'status_code', 400, 'error', 'Cannot open an in-escrow dispute after settlement has been initiated or completed.');
    END IF;

    IF v_tx.status = 'DISPUTED' THEN
        RETURN jsonb_build_object('success', false, 'status_code', 400, 'error', 'Transaction is already in dispute.');
    END IF;

    IF v_tx.status NOT IN ('FUNDS_LOCKED', 'DISPATCHED') THEN
        RETURN jsonb_build_object('success', false, 'status_code', 400, 'error', 'Cannot raise dispute in status ' || v_tx.status || '.');
    END IF;

    -- Once release code is verified WITHOUT an active cooling hold (or after cooling elapsed awaiting worker), block web/WhatsApp dispute
    IF v_tx.code_verified_at IS NOT NULL AND (v_tx.payout_available_at IS NULL OR v_now >= v_tx.payout_available_at) THEN
        RETURN jsonb_build_object('success', false, 'status_code', 400, 'error', 'Cannot dispute a transaction after the release code has been accepted and cooling hold has elapsed.');
    END IF;

    UPDATE public.transactions
    SET
        status = 'DISPUTED',
        review_hold = TRUE,
        review_hold_reason = 'Dispute frozen (Scenario ' || COALESCE(p_scenario_id::text, 'N/A') || ') raised by ' || v_role,
        disputed_at = v_now,
        dispute_scenario = COALESCE(p_scenario_id, dispute_scenario),
        dispute_reason = COALESCE(NULLIF(TRIM(p_reason), ''), dispute_reason),
        dispute_raised_by = v_role,
        dispute_response_deadline_at = COALESCE(p_response_deadline_at, v_now + interval '48 hours'),
        dispute_otp_hash = NULL,
        dispute_otp_expires_at = NULL,
        dispute_otp_attempts = 0,
        updated_at = v_now
    WHERE id = p_transaction_id;

    RETURN jsonb_build_object(
        'success', true,
        'status', 'DISPUTED',
        'review_hold', true,
        'disputed_at', v_now,
        'dispute_response_deadline_at', COALESCE(p_response_deadline_at, v_now + interval '48 hours'),
        'transaction_id', p_transaction_id
    );
END;
$$;

-- 10. Updated RPC: Prepare Dispute Resolution (Supports Scenario 6 Overdue Dispatch & Evidence-Backed Scenario 5)
-- Drop legacy 8-parameter overload first to prevent PostgREST PGRST203 overload ambiguity
DROP FUNCTION IF EXISTS public.rpc_admin_prepare_dispute_resolution(UUID, INT, TEXT, TEXT, TEXT, BOOLEAN, NUMERIC, NUMERIC);

CREATE OR REPLACE FUNCTION public.rpc_admin_prepare_dispute_resolution(
    p_transaction_id UUID,
    p_scenario_number INT,
    p_admin_email TEXT,
    p_resolution_notes TEXT DEFAULT NULL,
    p_override_reason TEXT DEFAULT NULL,
    p_override_confirmed BOOLEAN DEFAULT FALSE,
    p_override_buyer_refund NUMERIC DEFAULT NULL,
    p_override_vendor_payout NUMERIC DEFAULT NULL,
    p_refund_classification TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx public.transactions%ROWTYPE;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_net_escrow NUMERIC(15, 2);
    v_item_price NUMERIC(15, 2);
    v_delivery_fee NUMERIC(15, 2);
    v_fee_amt NUMERIC(15, 2);
    v_buyer_amt NUMERIC(15, 2) := 0;
    v_vendor_amt NUMERIC(15, 2) := 0;
    v_scenario_name TEXT;
    v_action TEXT;
    v_classification TEXT;
    v_has_override BOOLEAN := FALSE;
    v_refund_dest_acc TEXT;
    v_refund_dest_bank TEXT;
    v_can_prepare BOOLEAN := FALSE;
BEGIN
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'TRANSACTION_NOT_FOUND', 'message', 'Transaction does not exist');
    END IF;

    v_can_prepare := (
        v_tx.status IN ('DISPUTED', 'RESOLVING')
        OR (v_tx.status = 'FUNDS_LOCKED' AND COALESCE(v_tx.review_hold, FALSE) = TRUE AND v_tx.dispute_scenario = 6)
    );

    IF NOT v_can_prepare THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'INVALID_TRANSACTION_STATUS',
            'message', 'Cannot prepare dispute resolution: status is ' || v_tx.status || ', expected DISPUTED, RESOLVING, or overdue dispatch under admin review',
            'current_status', v_tx.status
        );
    END IF;

    v_net_escrow := COALESCE(v_tx.amount_paid, 0) - COALESCE(v_tx.excess_amount, 0);
    IF v_net_escrow <= 0 THEN
        RETURN jsonb_build_object('success', false, 'error', 'ZERO_ESCROW_BALANCE', 'message', 'Net escrow balance is zero or negative');
    END IF;

    v_fee_amt := COALESCE(v_tx.protection_fee, GREATEST(ROUND(v_tx.total_amount * 0.03), 500));
    v_delivery_fee := COALESCE(v_tx.delivery_fee, 0);
    v_item_price := COALESCE(v_tx.item_price, v_net_escrow - v_fee_amt - v_delivery_fee);

    IF p_scenario_number = 5 AND p_override_buyer_refund IS NULL AND p_override_vendor_payout IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'EVIDENCE_BASED_SPLIT_REQUIRED',
            'message', 'Partial acceptance (Scenario 5) requires explicit evidence-backed buyer refund and seller payout amounts rather than an arbitrary 50/50 split.'
        );
    END IF;

    IF p_override_buyer_refund IS NOT NULL OR p_override_vendor_payout IS NOT NULL THEN
        IF p_override_reason IS NULL OR LENGTH(TRIM(p_override_reason)) < 10 THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'OVERRIDE_REASON_REQUIRED',
                'message', 'An explicit documented override reason of at least 10 characters is required for custom splits'
            );
        END IF;

        IF NOT COALESCE(p_override_confirmed, FALSE) THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'OVERRIDE_CONFIRMATION_REQUIRED',
                'message', 'Explicit second confirmation (override_confirmed=true) is required for custom splits'
            );
        END IF;

        v_buyer_amt := COALESCE(p_override_buyer_refund, 0);
        v_vendor_amt := COALESCE(p_override_vendor_payout, 0);
        IF v_buyer_amt < 0 OR v_vendor_amt < 0 OR (v_buyer_amt + v_vendor_amt) > v_net_escrow THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'SOLVENCY_CONSTRAINT_VIOLATION',
                'message', 'Override amounts cannot be negative or exceed net escrow.'
            );
        END IF;
        v_fee_amt := v_net_escrow - v_buyer_amt - v_vendor_amt;
        v_has_override := TRUE;
        v_scenario_name := CASE WHEN p_scenario_number = 5 THEN 'Partial Acceptance (Evidence-Based Split)' ELSE 'Admin Documented Override' END;
        v_action := CASE
            WHEN v_vendor_amt = 0 AND v_buyer_amt = v_net_escrow THEN 'FULL_REFUND_INCL_FEE'
            WHEN v_vendor_amt = 0 AND v_buyer_amt > 0 THEN 'FULL_REFUND_BUYER'
            WHEN v_buyer_amt = 0 AND v_vendor_amt > 0 THEN 'FULL_PAYOUT_VENDOR'
            ELSE 'CUSTOM_SPLIT'
        END;
        v_classification := COALESCE(NULLIF(TRIM(p_refund_classification), ''), CASE
            WHEN v_vendor_amt = 0 AND v_buyer_amt = v_net_escrow THEN 'FULL_REFUND_ALL_CHARGES'
            WHEN v_vendor_amt = 0 AND v_fee_amt > 0 THEN 'ORDER_REFUND_FEE_RETAINED'
            ELSE 'PARTIAL_REFUND'
        END);
    ELSE
        CASE p_scenario_number
            WHEN 1 THEN
                v_scenario_name := 'Quality Mismatch ("What I Ordered vs. What I Got")';
                IF p_refund_classification = 'RELYVORA_PROCESSING_ERROR' OR p_refund_classification = 'FULL_REFUND_ALL_CHARGES' THEN
                    v_action := 'FULL_REFUND_INCL_FEE';
                    v_buyer_amt := v_net_escrow;
                    v_fee_amt := 0;
                    v_vendor_amt := 0;
                    v_classification := COALESCE(p_refund_classification, 'FULL_REFUND_ALL_CHARGES');
                ELSE
                    v_action := 'FULL_REFUND_BUYER';
                    v_buyer_amt := v_net_escrow - v_fee_amt;
                    v_vendor_amt := 0;
                    v_classification := 'ORDER_REFUND_FEE_RETAINED';
                END IF;
            WHEN 2 THEN
                v_scenario_name := 'Buyer Refuses Delivery / Unreachable';
                v_action := 'SPLIT_MINUS_DELIVERY';
                v_vendor_amt := v_delivery_fee;
                v_buyer_amt := v_net_escrow - v_fee_amt - v_delivery_fee;
                v_classification := 'PARTIAL_REFUND';
            WHEN 3 THEN
                v_scenario_name := 'Item Taken, Code Withheld';
                v_action := 'FULL_PAYOUT_VENDOR';
                v_buyer_amt := 0;
                v_vendor_amt := v_net_escrow - v_fee_amt;
                v_classification := 'SELLER_PAYOUT_NO_REFUND';
            WHEN 4 THEN
                v_scenario_name := 'Item Damaged in Transit';
                IF p_refund_classification = 'RELYVORA_PROCESSING_ERROR' OR p_refund_classification = 'FULL_REFUND_ALL_CHARGES' THEN
                    v_action := 'FULL_REFUND_INCL_FEE';
                    v_buyer_amt := v_net_escrow;
                    v_fee_amt := 0;
                    v_vendor_amt := 0;
                    v_classification := COALESCE(p_refund_classification, 'FULL_REFUND_ALL_CHARGES');
                ELSE
                    v_action := 'FULL_REFUND_BUYER';
                    v_buyer_amt := v_net_escrow - v_fee_amt;
                    v_vendor_amt := 0;
                    v_classification := 'ORDER_REFUND_FEE_RETAINED';
                END IF;
            WHEN 6 THEN
                v_scenario_name := 'Vendor Failure to Deliver ("Vendor MIA")';
                IF p_refund_classification = 'RELYVORA_PROCESSING_ERROR' OR p_refund_classification = 'FULL_REFUND_ALL_CHARGES' THEN
                    v_action := 'FULL_REFUND_INCL_FEE';
                    v_buyer_amt := v_net_escrow;
                    v_fee_amt := 0;
                    v_vendor_amt := 0;
                    v_classification := COALESCE(p_refund_classification, 'FULL_REFUND_ALL_CHARGES');
                ELSE
                    v_action := 'FULL_REFUND_BUYER';
                    v_buyer_amt := v_net_escrow - v_fee_amt;
                    v_vendor_amt := 0;
                    v_classification := 'ORDER_REFUND_FEE_RETAINED';
                END IF;
            WHEN 7 THEN
                v_scenario_name := 'Buyer''s Remorse at the Door';
                v_action := 'SPLIT_MINUS_DELIVERY';
                v_vendor_amt := v_delivery_fee;
                v_buyer_amt := v_net_escrow - v_fee_amt - v_delivery_fee;
                v_classification := 'PARTIAL_REFUND';
            WHEN 8 THEN
                v_scenario_name := 'Lost or Stolen in Transit (Rider Absconds)';
                IF p_refund_classification = 'RELYVORA_PROCESSING_ERROR' OR p_refund_classification = 'FULL_REFUND_ALL_CHARGES' THEN
                    v_action := 'FULL_REFUND_INCL_FEE';
                    v_buyer_amt := v_net_escrow;
                    v_fee_amt := 0;
                    v_vendor_amt := 0;
                    v_classification := COALESCE(p_refund_classification, 'FULL_REFUND_ALL_CHARGES');
                ELSE
                    v_action := 'FULL_REFUND_BUYER';
                    v_buyer_amt := v_net_escrow - v_fee_amt;
                    v_vendor_amt := 0;
                    v_classification := 'ORDER_REFUND_FEE_RETAINED';
                END IF;
            ELSE
                RETURN jsonb_build_object('success', false, 'error', 'INVALID_SCENARIO_NUMBER', 'message', 'Scenario number must be between 1 and 8');
        END CASE;
    END IF;

    IF (v_buyer_amt + v_vendor_amt + v_fee_amt) != v_net_escrow THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'SOLVENCY_CONSTRAINT_VIOLATION',
            'message', 'Settlement split does not sum exactly to net escrow.',
            'net_escrow', v_net_escrow,
            'total_sum', (v_buyer_amt + v_vendor_amt + v_fee_amt)
        );
    END IF;

    v_refund_dest_acc := v_tx.refund_destination_account;
    v_refund_dest_bank := v_tx.refund_destination_bank;

    IF v_buyer_amt > 0 AND (v_refund_dest_acc IS NULL OR v_refund_dest_bank IS NULL) THEN
        SELECT sender_account_number, sender_bank_code INTO v_refund_dest_acc, v_refund_dest_bank
        FROM public.deposits
        WHERE transaction_id = p_transaction_id AND sender_account_number IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    UPDATE public.transactions
    SET
        status = 'RESOLVING',
        resolving_at = v_now,
        dispute_scenario = p_scenario_number,
        resolution_action = v_action,
        resolution_notes = p_resolution_notes,
        refund_classification = v_classification,
        refund_destination_account = v_refund_dest_acc,
        refund_destination_bank = v_refund_dest_bank,
        updated_at = v_now
    WHERE id = p_transaction_id;

    RETURN jsonb_build_object(
        'success', true,
        'transaction_id', p_transaction_id,
        'status', 'RESOLVING',
        'scenario_number', p_scenario_number,
        'scenario_name', v_scenario_name,
        'resolution_action', v_action,
        'refund_classification', v_classification,
        'buyer_refund_amount', v_buyer_amt,
        'vendor_payout_amount', v_vendor_amt,
        'relyvora_fee', v_fee_amt,
        'net_escrow', v_net_escrow,
        'has_override', v_has_override,
        'refund_destination_account', v_refund_dest_acc,
        'refund_destination_bank', v_refund_dest_bank,
        'existing_refund_transfer_id', v_tx.refund_transfer_id,
        'existing_payout_transfer_id', v_tx.payout_transfer_id,
        'existing_fee_transfer_id', v_tx.anchor_fee_transfer_id,
        'prepared_at', v_now
    );
END;
$$;

-- 11. Updated RPC: Finalize Dispute Resolution With Confirmed Fee Transfer ID
-- Drop legacy 14-parameter overload first to prevent PostgREST PGRST203 overload ambiguity
DROP FUNCTION IF EXISTS public.rpc_admin_finalize_dispute_resolution(UUID, INT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT);

CREATE OR REPLACE FUNCTION public.rpc_admin_finalize_dispute_resolution(
    p_transaction_id UUID,
    p_scenario_number INT,
    p_scenario_name TEXT,
    p_resolution_action TEXT,
    p_buyer_refund_amount NUMERIC,
    p_vendor_payout_amount NUMERIC,
    p_relyvora_fee NUMERIC,
    p_anchor_refund_transfer_id TEXT,
    p_anchor_payout_transfer_id TEXT,
    p_admin_email TEXT,
    p_resolution_notes TEXT,
    p_override_reason TEXT DEFAULT NULL,
    p_override_confirmed BOOLEAN DEFAULT FALSE,
    p_ip_address TEXT DEFAULT NULL,
    p_anchor_fee_transfer_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tx public.transactions%ROWTYPE;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_resolution_id UUID;
    v_final_status TEXT;
    v_buyer_amt NUMERIC := COALESCE(p_buyer_refund_amount, 0);
    v_vendor_amt NUMERIC := COALESCE(p_vendor_payout_amount, 0);
    v_fee_amt NUMERIC := COALESCE(p_relyvora_fee, 0);
BEGIN
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'TRANSACTION_NOT_FOUND', 'message', 'Transaction does not exist');
    END IF;

    IF v_tx.status != 'RESOLVING' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'INVALID_TRANSACTION_STATUS',
            'message', 'Cannot finalize dispute: status is ' || v_tx.status || ', expected RESOLVING',
            'current_status', v_tx.status
        );
    END IF;

    IF v_vendor_amt = 0 AND v_buyer_amt > 0 THEN
        v_final_status := 'REFUNDED';
    ELSE
        v_final_status := 'RELEASED';
    END IF;

    UPDATE public.transactions
    SET
        status = v_final_status,
        resolved_at = v_now,
        resolution_action = p_resolution_action,
        resolution_notes = p_resolution_notes,
        refund_transfer_id = COALESCE(p_anchor_refund_transfer_id, v_tx.refund_transfer_id),
        payout_transfer_id = COALESCE(p_anchor_payout_transfer_id, v_tx.payout_transfer_id),
        anchor_fee_transfer_id = COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id),
        retained_fee_transferred = (v_fee_amt > 0 AND COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id) IS NOT NULL),
        updated_at = v_now
    WHERE id = p_transaction_id;

    INSERT INTO public.dispute_resolutions (
        transaction_id, scenario_id, scenario_number, scenario_name,
        action, resolution_action, buyer_refund_amount, vendor_payout_amount,
        relyvora_fee, admin_email, resolved_by, notes, resolution_notes,
        override_reason, override_confirmed, anchor_refund_transfer_id,
        anchor_payout_transfer_id, refund_destination_account,
        refund_destination_bank, created_at
    ) VALUES (
        p_transaction_id, p_scenario_number, p_scenario_number, p_scenario_name,
        p_resolution_action, p_resolution_action, v_buyer_amt, v_vendor_amt,
        v_fee_amt, p_admin_email, p_admin_email, p_resolution_notes, p_resolution_notes,
        p_override_reason, p_override_confirmed, p_anchor_refund_transfer_id,
        p_anchor_payout_transfer_id, v_tx.refund_destination_account,
        v_tx.refund_destination_bank, v_now
    ) RETURNING id INTO v_resolution_id;

    IF v_buyer_amt > 0 THEN
        INSERT INTO public.transaction_ledger (
            transaction_id, entry_type, amount, currency, from_account, to_account,
            anchor_transfer_id, idempotency_key, metadata, created_at
        ) VALUES (
            p_transaction_id,
            CASE WHEN p_resolution_action IN ('FULL_REFUND_BUYER', 'FULL_REFUND_INCL_FEE') THEN 'REFUND_BUYER' ELSE 'SPLIT_BUYER' END,
            v_buyer_amt, 'NGN', 'Relyvora Escrow FBO',
            'Buyer Verified Account (' || COALESCE(v_tx.refund_destination_account, 'Verified Bank') || ')',
            p_anchor_refund_transfer_id,
            'ledger_dispute_buyer_' || p_transaction_id::text || '_' || v_resolution_id::text,
            jsonb_build_object(
                'scenario_number', p_scenario_number,
                'resolution_action', p_resolution_action,
                'resolution_id', v_resolution_id,
                'anchor_transfer_id', p_anchor_refund_transfer_id
            ),
            v_now
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    IF v_vendor_amt > 0 THEN
        INSERT INTO public.transaction_ledger (
            transaction_id, entry_type, amount, currency, from_account, to_account,
            anchor_transfer_id, idempotency_key, metadata, created_at
        ) VALUES (
            p_transaction_id,
            CASE WHEN p_resolution_action = 'FULL_PAYOUT_VENDOR' THEN 'PAYOUT_VENDOR' ELSE 'SPLIT_VENDOR' END,
            v_vendor_amt, 'NGN', 'Relyvora Escrow FBO',
            'Vendor (' || v_tx.vendor_handle || ')',
            p_anchor_payout_transfer_id,
            'ledger_dispute_vendor_' || p_transaction_id::text || '_' || v_resolution_id::text,
            jsonb_build_object(
                'scenario_number', p_scenario_number,
                'resolution_action', p_resolution_action,
                'resolution_id', v_resolution_id,
                'anchor_transfer_id', p_anchor_payout_transfer_id
            ),
            v_now
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    -- Do not recognise FEE_REVENUE until the actual fee transfer ID exists
    IF v_fee_amt > 0 AND COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id) IS NOT NULL THEN
        INSERT INTO public.transaction_ledger (
            transaction_id, entry_type, amount, currency, from_account, to_account,
            anchor_transfer_id, idempotency_key, metadata, created_at
        ) VALUES (
            p_transaction_id, 'FEE_REVENUE', v_fee_amt, 'NGN',
            'Relyvora Escrow FBO', 'Relyvora Revenue Account',
            COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id),
            'ledger_dispute_fee_' || p_transaction_id::text || '_' || v_resolution_id::text,
            jsonb_build_object(
                'scenario_number', p_scenario_number,
                'resolution_id', v_resolution_id,
                'fee_protection', true,
                'anchor_transfer_id', COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id)
            ),
            v_now
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    INSERT INTO public.admin_audit_log (
        admin_email, action, target_type, target_id, ip_address, metadata, created_at
    ) VALUES (
        p_admin_email, 'DISPUTE_FINALIZE_' || p_resolution_action, 'transaction',
        p_transaction_id::text, p_ip_address,
        jsonb_build_object(
            'scenario_number', p_scenario_number,
            'scenario_name', p_scenario_name,
            'resolution_action', p_resolution_action,
            'buyer_refund_amount', v_buyer_amt,
            'vendor_payout_amount', v_vendor_amt,
            'relyvora_fee', v_fee_amt,
            'final_status', v_final_status,
            'anchor_refund_transfer_id', p_anchor_refund_transfer_id,
            'anchor_payout_transfer_id', p_anchor_payout_transfer_id,
            'anchor_fee_transfer_id', COALESCE(p_anchor_fee_transfer_id, v_tx.anchor_fee_transfer_id),
            'override_reason', p_override_reason,
            'override_confirmed', p_override_confirmed,
            'resolution_id', v_resolution_id
        ),
        v_now
    );

    RETURN jsonb_build_object(
        'success', true,
        'transaction_id', p_transaction_id,
        'resolution_id', v_resolution_id,
        'status', v_final_status,
        'buyer_refund_amount', v_buyer_amt,
        'vendor_payout_amount', v_vendor_amt,
        'relyvora_fee', v_fee_amt,
        'resolved_by', p_admin_email,
        'finalized_at', v_now
    );
END;
$$;

-- 12. Strict RLS & Zero Public Grants on New Tables & Functions
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY['transfer_intents', 'policy_versions', 'legal_consent_log'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
        EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role, postgres', v_tbl);
        EXECUTE format('DROP POLICY IF EXISTS deny_anon_auth_all ON public.%I', v_tbl);
        EXECUTE format(
            'CREATE POLICY deny_anon_auth_all ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
            v_tbl
        );
    END LOOP;
END $$;

REVOKE EXECUTE ON FUNCTION public.rpc_auto_settle_after_cooling(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_auto_settle_after_cooling(UUID) TO service_role, postgres;
REVOKE EXECUTE ON FUNCTION public.rpc_admin_prepare_dispute_resolution(UUID, INT, TEXT, TEXT, TEXT, BOOLEAN, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_prepare_dispute_resolution(UUID, INT, TEXT, TEXT, TEXT, BOOLEAN, NUMERIC, NUMERIC, TEXT) TO service_role, postgres;
REVOKE EXECUTE ON FUNCTION public.rpc_admin_finalize_dispute_resolution(UUID, INT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_finalize_dispute_resolution(UUID, INT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT) TO service_role, postgres;
