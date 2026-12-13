-- ============================================================================
-- RELYVORA — FINAL CONSOLIDATED SUPPORT TICKET MIGRATION (STAGING ONLY)
-- Target Staging Supabase Project: bepvqjqjybhhpsfbblqk
--
-- Security, Concurrency, Integrity & Retention Design:
-- 1. Wrapped in an explicit PostgreSQL transaction (BEGIN ... COMMIT).
-- 2. Strictly separated from financial escrow state: support tables NEVER
--    mutate public.transactions, ledger entries, or settlement/refund state.
-- 3. FORCE ROW LEVEL SECURITY enabled on both tables; zero privileges to
--    PUBLIC, anon, or authenticated.
-- 4. Exclusive atomic ticket creation: service_role has SELECT, UPDATE on
--    support_tickets (NO direct INSERT, DELETE, or TRUNCATE), append-only
--    SELECT, INSERT on support_ticket_messages, and EXECUTE on
--    rpc_create_support_ticket (SECURITY DEFINER, locked search_path).
-- 5. Requester-scoped, concurrency-safe idempotency:
--    UNIQUE (requester_contact_hash, idempotency_key) with ON CONFLICT DO NOTHING
--    inside rpc_create_support_ticket so concurrent retries never race or leak
--    across requesters.
-- 6. Consistent FK + immutability trigger:
--    Both transaction_id (to public.transactions) and ticket_id (to
--    public.support_tickets) use ON DELETE RESTRICT so FK actions never
--    conflict with the identity-immutability trigger or silently wipe audit rows.
-- 7. Identity-field immutability trigger protects application/service_role
--    mutations and maintains updated_at / resolved_at consistency. Note:
--    triggers and grants harden application access and do NOT claim absolute
--    immutability against privileged PostgreSQL superusers or table owners.
-- 8. Supabase service_role bypasses RLS; server-side Next.js API routes
--    independently enforce buyer, seller, and AAL2 admin authorization.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL UNIQUE
    CHECK (ticket_ref ~ '^SUP-[0-9]{8}-[0-9A-F]{4,8}$'),
  idempotency_key text NULL
    CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  requester_role text NOT NULL
    CHECK (requester_role IN ('BUYER', 'SELLER')),
  requester_user_id uuid NULL,
  requester_contact_hash text NOT NULL
    CHECK (char_length(btrim(requester_contact_hash)) BETWEEN 16 AND 128),
  requester_contact_masked text NOT NULL
    CHECK (char_length(btrim(requester_contact_masked)) BETWEEN 3 AND 160),
  transaction_id uuid NULL REFERENCES public.transactions(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (
    category IN (
      'PAYMENT_HELP',
      'DELIVERY_TRACKING',
      'RELEASE_CODE_HELP',
      'DISPUTE_QUESTION',
      'SETTLEMENT_QUESTION',
      'ACCOUNT_ACCESS',
      'OTHER'
    )
  ),
  subject text NOT NULL
    CHECK (char_length(btrim(subject)) BETWEEN 3 AND 160),
  status text NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_REVIEW', 'AWAITING_CUSTOMER', 'RESOLVED', 'CLOSED')),
  priority text NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('NORMAL', 'HIGH')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL,
  retention_delete_after timestamptz NULL,
  CONSTRAINT uq_support_tickets_requester_idempotency UNIQUE (requester_contact_hash, idempotency_key),
  CONSTRAINT chk_support_tickets_resolved_at_consistency CHECK (
    (status IN ('RESOLVED', 'CLOSED') AND resolved_at IS NOT NULL)
    OR (status NOT IN ('RESOLVED', 'CLOSED') AND resolved_at IS NULL)
  ),
  CONSTRAINT chk_support_tickets_seller_requires_user CHECK (
    requester_role <> 'SELLER' OR requester_user_id IS NOT NULL
  )
);

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE RESTRICT,
  sender_role text NOT NULL
    CHECK (sender_role IN ('BUYER', 'SELLER', 'ADMIN')),
  sender_user_id uuid NULL,
  sender_label text NOT NULL
    CHECK (char_length(btrim(sender_label)) BETWEEN 2 AND 80),
  body text NOT NULL
    CHECK (char_length(btrim(body)) BETWEEN 2 AND 3000),
  attachment_storage_path text NULL,
  attachment_filename text NULL,
  attachment_mime_type text NULL,
  attachment_size_bytes integer NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_support_msg_admin_sender_id CHECK (
    sender_role <> 'ADMIN' OR sender_user_id IS NOT NULL
  ),
  CONSTRAINT chk_support_msg_attachment_metadata CHECK (
    (
      attachment_storage_path IS NULL
      AND attachment_filename IS NULL
      AND attachment_mime_type IS NULL
      AND attachment_size_bytes IS NULL
    )
    OR (
      attachment_storage_path IS NOT NULL
      AND attachment_storage_path LIKE 'support/%'
      AND position('..' IN attachment_storage_path) = 0
      AND attachment_filename IS NOT NULL
      AND char_length(btrim(attachment_filename)) BETWEEN 1 AND 255
      AND attachment_mime_type IS NOT NULL
      AND attachment_mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
      AND attachment_size_bytes IS NOT NULL
      AND attachment_size_bytes > 0
      AND attachment_size_bytes <= 10485760
    )
  )
);

-- Fail closed on repeat execution if an incompatible pre-existing schema is detected
DO $$
DECLARE
  missing_cols text[];
BEGIN
  SELECT array_agg(req.col)
  INTO missing_cols
  FROM (
    VALUES
      ('support_tickets', 'idempotency_key'),
      ('support_tickets', 'requester_role'),
      ('support_tickets', 'requester_user_id'),
      ('support_tickets', 'requester_contact_hash'),
      ('support_tickets', 'transaction_id'),
      ('support_tickets', 'resolved_at'),
      ('support_tickets', 'retention_delete_after'),
      ('support_ticket_messages', 'sender_user_id'),
      ('support_ticket_messages', 'attachment_storage_path'),
      ('support_ticket_messages', 'attachment_mime_type'),
      ('support_ticket_messages', 'attachment_size_bytes')
  ) AS req(tbl, col)
  WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = req.tbl
      AND c.column_name = req.col
  );

  IF missing_cols IS NOT NULL AND array_length(missing_cols, 1) > 0 THEN
    RAISE EXCEPTION 'Incompatible existing support_tickets schema detected; missing required columns: %', array_to_string(missing_cols, ', ');
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_support_tickets_transaction_id
  ON public.support_tickets (transaction_id)
  WHERE transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_requester_user_id
  ON public.support_tickets (requester_user_id)
  WHERE requester_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_updated
  ON public.support_tickets (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket_created
  ON public.support_ticket_messages (ticket_id, created_at ASC);

-- Trigger: protect immutable ticket identity fields and maintain updated_at / resolved_at consistency
CREATE OR REPLACE FUNCTION public.trg_support_tickets_guard_and_timestamps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.ticket_ref IS DISTINCT FROM OLD.ticket_ref
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.requester_role IS DISTINCT FROM OLD.requester_role
     OR NEW.requester_user_id IS DISTINCT FROM OLD.requester_user_id
     OR NEW.requester_contact_hash IS DISTINCT FROM OLD.requester_contact_hash
     OR NEW.requester_contact_masked IS DISTINCT FROM OLD.requester_contact_masked
     OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable support_tickets identity fields cannot be modified after creation';
  END IF;

  NEW.updated_at := pg_catalog.now();

  IF NEW.status IN ('RESOLVED', 'CLOSED') THEN
    NEW.resolved_at := COALESCE(OLD.resolved_at, pg_catalog.now());
  ELSE
    NEW.resolved_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_support_tickets_guard ON public.support_tickets;
CREATE TRIGGER trg_support_tickets_guard
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_support_tickets_guard_and_timestamps();

-- Exclusive, Concurrency-Safe Atomic RPC: create ticket + initial message in one transaction
CREATE OR REPLACE FUNCTION public.rpc_create_support_ticket(
  p_ticket_ref text,
  p_idempotency_key text,
  p_requester_role text,
  p_requester_user_id uuid,
  p_requester_contact_hash text,
  p_requester_contact_masked text,
  p_transaction_id uuid,
  p_category text,
  p_subject text,
  p_sender_label text,
  p_body text,
  p_attachment_storage_path text DEFAULT NULL,
  p_attachment_filename text DEFAULT NULL,
  p_attachment_mime_type text DEFAULT NULL,
  p_attachment_size_bytes integer DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  ticket_ref text,
  status text,
  created_at timestamptz,
  deduplicated boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_clean_contact_hash text := pg_catalog.btrim(p_requester_contact_hash);
  v_clean_idem text := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
  v_ticket public.support_tickets%ROWTYPE;
BEGIN
  INSERT INTO public.support_tickets (
    ticket_ref,
    idempotency_key,
    requester_role,
    requester_user_id,
    requester_contact_hash,
    requester_contact_masked,
    transaction_id,
    category,
    subject,
    status,
    priority
  )
  VALUES (
    pg_catalog.btrim(p_ticket_ref),
    v_clean_idem,
    p_requester_role,
    p_requester_user_id,
    v_clean_contact_hash,
    pg_catalog.btrim(p_requester_contact_masked),
    p_transaction_id,
    p_category,
    pg_catalog.btrim(p_subject),
    'OPEN',
    'NORMAL'
  )
  ON CONFLICT (requester_contact_hash, idempotency_key) DO NOTHING
  RETURNING * INTO v_ticket;

  IF NOT FOUND AND v_clean_idem IS NOT NULL THEN
    SELECT * INTO v_ticket
    FROM public.support_tickets t
    WHERE t.requester_contact_hash = v_clean_contact_hash
      AND t.idempotency_key = v_clean_idem
    LIMIT 1;

    IF FOUND THEN
      RETURN QUERY SELECT v_ticket.id, v_ticket.ticket_ref, v_ticket.status, v_ticket.created_at, true;
      RETURN;
    END IF;
  END IF;

  INSERT INTO public.support_ticket_messages (
    ticket_id,
    sender_role,
    sender_user_id,
    sender_label,
    body,
    attachment_storage_path,
    attachment_filename,
    attachment_mime_type,
    attachment_size_bytes
  )
  VALUES (
    v_ticket.id,
    p_requester_role,
    p_requester_user_id,
    pg_catalog.btrim(p_sender_label),
    pg_catalog.btrim(p_body),
    p_attachment_storage_path,
    p_attachment_filename,
    p_attachment_mime_type,
    p_attachment_size_bytes
  );

  RETURN QUERY SELECT v_ticket.id, v_ticket.ticket_ref, v_ticket.status, v_ticket.created_at, false;
END;
$$;

-- Enforce strict RLS lockdown
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_messages FORCE ROW LEVEL SECURITY;

-- Least-privilege grants: force ALL ticket creation exclusively through rpc_create_support_ticket
REVOKE ALL ON TABLE public.support_tickets FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.support_ticket_messages FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, UPDATE ON TABLE public.support_tickets TO service_role;
GRANT SELECT, INSERT ON TABLE public.support_ticket_messages TO service_role;

REVOKE ALL ON FUNCTION public.trg_support_tickets_guard_and_timestamps() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.rpc_create_support_ticket(
  text, text, text, uuid, text, text, uuid, text, text, text, text, text, text, text, integer
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.rpc_create_support_ticket(
  text, text, text, uuid, text, text, uuid, text, text, text, text, text, text, text, integer
) TO service_role;

COMMIT;
