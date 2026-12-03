-- =============================================================================
-- RELYVORA — PRE-LAUNCH PASSWORD AUTHENTICATION & ACCOUNT SECURITY MIGRATION
-- =============================================================================
-- Purpose:
--   1. `public.security_step_up_grants`: Short-lived, action-bound, single-use
--      step-up verification grants preventing replay and parameter tampering.
--   2. `public.security_audit_log`: Immutable, append-only security monitoring
--      ledger (never stores plaintext passwords, OTPs, TOTP secrets, or tokens).
--
-- Security model:
--   - FORCE ROW LEVEL SECURITY enabled on both tables.
--   - ZERO privileges granted to `anon` or `authenticated` roles.
--   - Exclusive read/write access via `service_role` in server API routes.
--   - Append-only trigger prevents UPDATE or DELETE on `security_audit_log`.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.security_step_up_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL,
  session_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  aal TEXT NOT NULL CHECK (aal IN ('aal2', 'aal1_reauth')),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_security_step_up_grants_user_exp
  ON public.security_step_up_grants (user_id, expires_at DESC);

ALTER TABLE public.security_step_up_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_step_up_grants FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.security_step_up_grants FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.security_step_up_grants TO service_role;

CREATE TABLE IF NOT EXISTS public.security_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  vendor_id UUID,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('SELLER', 'ADMIN', 'SYSTEM', 'ANONYMOUS')),
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'DENIED', 'FAILED')),
  ip_hash TEXT,
  user_agent_summary TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_security_audit_log_user_created
  ON public.security_audit_log (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_log_event_created
  ON public.security_audit_log (event_type, created_at DESC);

ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_log FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.security_audit_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.security_audit_log TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_security_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'security_audit_log is append-only and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_security_audit_log_mutation ON public.security_audit_log;
CREATE TRIGGER trg_prevent_security_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.security_audit_log
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_security_audit_log_mutation();
