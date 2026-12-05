-- ============================================================================
-- RELYVORA — PERSISTENT SUPPORT TICKET SYSTEM MIGRATION (STAGING ONLY)
-- Target Staging Supabase Project: bepvqjqjybhhpsfbblqk
--
-- Security & Architectural Guarantees:
-- 1. Strictly separated from financial escrow state (tickets never mutate
--    public.transactions or freeze/release funds).
-- 2. FORCE ROW LEVEL SECURITY enabled on all support tables.
-- 3. Least-privilege grants: zero privileges to PUBLIC, anon, authenticated;
--    service_role granted SELECT, INSERT, UPDATE only (no DELETE/TRUNCATE).
-- 4. Private attachments stored strictly in private Storage bucket with
--    server-authorized signed URLs.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL UNIQUE,
  requester_role text NOT NULL CHECK (requester_role IN ('BUYER', 'SELLER')),
  requester_user_id uuid NULL,
  requester_contact_hash text NOT NULL,
  requester_contact_masked text NOT NULL,
  transaction_id uuid NULL REFERENCES public.transactions(id) ON DELETE SET NULL,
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
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'IN_REVIEW', 'AWAITING_CUSTOMER', 'RESOLVED', 'CLOSED')
  ),
  priority text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'HIGH')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_transaction_id
  ON public.support_tickets (transaction_id)
  WHERE transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_requester_user_id
  ON public.support_tickets (requester_user_id)
  WHERE requester_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_updated
  ON public.support_tickets (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('BUYER', 'SELLER', 'ADMIN')),
  sender_label text NOT NULL,
  body text NOT NULL,
  attachment_storage_path text NULL,
  attachment_filename text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket_created
  ON public.support_ticket_messages (ticket_id, created_at ASC);

-- Enforce strict RLS lockdown
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_messages FORCE ROW LEVEL SECURITY;

-- Least-privilege table grants
REVOKE ALL ON TABLE public.support_tickets FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.support_ticket_messages FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE public.support_tickets TO service_role;
GRANT SELECT, INSERT ON TABLE public.support_ticket_messages TO service_role;
