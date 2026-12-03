-- =============================================================================
-- RELYVORA — PRE-LAUNCH PASSWORD AUTHENTICATION & ACCOUNT SECURITY MIGRATION
-- =============================================================================
-- Target rollout order:
--   1. STAGING ONLY FIRST: Supabase project `bepvqjqjybhhpsfbblqk`
--      (Create a manual database backup/checkpoint in Supabase Dashboard before
--      executing. Execution is NOT approved until founder reviews this file.)
--   2. PRODUCTION (`mxkoazidkhktqrnhrgyh`): NOT APPROVED for rollout yet.
--
-- Safety & transactional guarantees:
--   - Wrapped in a single explicit transaction (`BEGIN; ... COMMIT;`).
--   - Strictly ADDITIVE and NON-DESTRUCTIVE to existing application tables
--     (`vendors`, `transactions`, `transaction_ledger`, `auth.users`, etc.).
--   - Includes an explicit schema-compatibility check so incompatible existing
--     security table definitions abort and roll back cleanly rather than being
--     silently accepted.
--
-- Least-privilege security model:
--   - FORCE ROW LEVEL SECURITY enabled on all three security tables.
--   - ZERO privileges granted to `PUBLIC`, `anon`, or `authenticated`.
--   - `public.security_step_up_grants`: `service_role` receives INSERT only.
--     Atomic consumption and expired-row cleanup occur exclusively through
--     narrow `SECURITY DEFINER` RPCs (`SET search_path = ''`).
--   - `public.security_totp_replay_guard`: `service_role` receives ZERO direct
--     table privileges. All replay checks and cleanup occur exclusively through
--     narrow `SECURITY DEFINER` RPCs (`SET search_path = ''`).
--   - `public.security_audit_log`: `service_role` receives SELECT and INSERT
--     only, reinforced by both row-level `BEFORE UPDATE OR DELETE` and
--     statement-level `BEFORE TRUNCATE` rejection triggers.
--   - Honesty boundary: These controls prevent `service_role`, `authenticated`,
--     and `anon` from modifying, deleting, or truncating audit rows, but do NOT
--     claim absolute immutability against privileged database owners or
--     superusers (who retain DDL rights to alter tables or drop triggers).
--
-- Retention & data-minimisation policy:
--   - `security_step_up_grants`: Ephemeral grants (>24 hours past expiry or
--     consumption) are pruned by `public.cleanup_expired_security_grants()`.
--   - `security_totp_replay_guard`: Ephemeral replay keys (>5 minutes past
--     90-second expiry) are pruned by `public.cleanup_expired_security_grants()`.
--   - `security_audit_log`: Preserved with NO automated deletion at this stage.
--     The final retention schedule for authentication security logs is pending
--     formal legal/compliance review; any future archival, purge, or legal-hold
--     workflow will be implemented under separate governance controls.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Action-bound single-use step-up grants
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_step_up_grants (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  token_hash TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL,
  session_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  aal TEXT NOT NULL CHECK (aal IN ('aal2', 'aal1_reauth')),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- -----------------------------------------------------------------------------
-- 2. Cross-instance atomic TOTP replay guard (90-second drift-safe window)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_totp_replay_guard (
  replay_key TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  factor_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- -----------------------------------------------------------------------------
-- 3. Append-only security audit log (no automatic deletion; retention pending review)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_audit_log (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  user_id UUID,
  vendor_id UUID,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('SELLER', 'ADMIN', 'SYSTEM', 'ANONYMOUS')),
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'DENIED', 'FAILED')),
  ip_hash TEXT,
  user_agent_summary TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- -----------------------------------------------------------------------------
-- 4. Strict schema-compatibility verification (fail closed & roll back if any
--    pre-existing table definition has missing columns, wrong types, or missing
--    uniqueness constraints)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_or_wrong TEXT;
  v_has_token_hash_unique BOOLEAN;
  v_has_replay_key_pk BOOLEAN;
BEGIN
  WITH expected(tbl, col, expected_type) AS (
    VALUES
      ('security_step_up_grants', 'id', 'uuid'),
      ('security_step_up_grants', 'token_hash', 'text'),
      ('security_step_up_grants', 'user_id', 'uuid'),
      ('security_step_up_grants', 'session_id', 'text'),
      ('security_step_up_grants', 'action', 'text'),
      ('security_step_up_grants', 'target_hash', 'text'),
      ('security_step_up_grants', 'aal', 'text'),
      ('security_step_up_grants', 'expires_at', 'timestamp with time zone'),
      ('security_step_up_grants', 'consumed_at', 'timestamp with time zone'),
      ('security_step_up_grants', 'created_at', 'timestamp with time zone'),
      ('security_totp_replay_guard', 'replay_key', 'text'),
      ('security_totp_replay_guard', 'user_id', 'uuid'),
      ('security_totp_replay_guard', 'factor_id', 'text'),
      ('security_totp_replay_guard', 'expires_at', 'timestamp with time zone'),
      ('security_totp_replay_guard', 'created_at', 'timestamp with time zone'),
      ('security_audit_log', 'id', 'uuid'),
      ('security_audit_log', 'user_id', 'uuid'),
      ('security_audit_log', 'vendor_id', 'uuid'),
      ('security_audit_log', 'actor_role', 'text'),
      ('security_audit_log', 'event_type', 'text'),
      ('security_audit_log', 'status', 'text'),
      ('security_audit_log', 'ip_hash', 'text'),
      ('security_audit_log', 'user_agent_summary', 'text'),
      ('security_audit_log', 'metadata', 'jsonb'),
      ('security_audit_log', 'created_at', 'timestamp with time zone')
  )
  SELECT pg_catalog.string_agg(
           e.tbl || '.' || e.col || ' (expected ' || e.expected_type || ', found ' || COALESCE(c.data_type::TEXT, 'MISSING') || ')',
           '; '
         )
    INTO v_missing_or_wrong
    FROM expected e
    LEFT JOIN information_schema.columns c
      ON c.table_schema = 'public'
     AND c.table_name = e.tbl
     AND c.column_name = e.col
   WHERE c.data_type IS DISTINCT FROM e.expected_type;

  IF v_missing_or_wrong IS NOT NULL THEN
    RAISE EXCEPTION 'Incompatible existing security schema detected: %', v_missing_or_wrong;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
      JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
      JOIN pg_catalog.pg_attribute att
        ON att.attrelid = rel.oid
       AND att.attnum = con.conkey[1]
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'security_step_up_grants'
       AND con.contype IN ('u', 'p')
       AND pg_catalog.array_length(con.conkey, 1) = 1
       AND att.attname = 'token_hash'
  ) INTO v_has_token_hash_unique;

  IF NOT v_has_token_hash_unique THEN
    RAISE EXCEPTION 'Incompatible existing schema: public.security_step_up_grants.token_hash must have a UNIQUE or PRIMARY KEY constraint.';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
      JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
      JOIN pg_catalog.pg_attribute att
        ON att.attrelid = rel.oid
       AND att.attnum = con.conkey[1]
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'security_totp_replay_guard'
       AND con.contype IN ('p', 'u')
       AND pg_catalog.array_length(con.conkey, 1) = 1
       AND att.attname = 'replay_key'
  ) INTO v_has_replay_key_pk;

  IF NOT v_has_replay_key_pk THEN
    RAISE EXCEPTION 'Incompatible existing schema: public.security_totp_replay_guard.replay_key must have a PRIMARY KEY or UNIQUE constraint.';
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_security_step_up_grants_user_exp
  ON public.security_step_up_grants (user_id, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_step_up_grants_expires_at
  ON public.security_step_up_grants (expires_at);

CREATE INDEX IF NOT EXISTS idx_security_totp_replay_guard_expires_at
  ON public.security_totp_replay_guard (expires_at);

CREATE INDEX IF NOT EXISTS idx_security_audit_log_user_created
  ON public.security_audit_log (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_log_event_created
  ON public.security_audit_log (event_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5. Least-privilege RLS & table permissions
-- -----------------------------------------------------------------------------
ALTER TABLE public.security_step_up_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_step_up_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.security_step_up_grants FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT ON TABLE public.security_step_up_grants TO service_role;

DROP POLICY IF EXISTS p_service_role_insert_step_up_grants ON public.security_step_up_grants;
CREATE POLICY p_service_role_insert_step_up_grants
  ON public.security_step_up_grants
  FOR INSERT
  TO service_role
  WITH CHECK (TRUE);

ALTER TABLE public.security_totp_replay_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_totp_replay_guard FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.security_totp_replay_guard FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_log FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.security_audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.security_audit_log TO service_role;

DROP POLICY IF EXISTS p_service_role_select_security_audit_log ON public.security_audit_log;
CREATE POLICY p_service_role_select_security_audit_log
  ON public.security_audit_log
  FOR SELECT
  TO service_role
  USING (TRUE);

DROP POLICY IF EXISTS p_service_role_insert_security_audit_log ON public.security_audit_log;
CREATE POLICY p_service_role_insert_security_audit_log
  ON public.security_audit_log
  FOR INSERT
  TO service_role
  WITH CHECK (TRUE);

-- -----------------------------------------------------------------------------
-- 6. Audit-log mutation & truncate rejection triggers (SECURITY INVOKER)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_security_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'public.security_audit_log is append-only and cannot be updated, deleted, or truncated.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_security_audit_log_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_security_audit_log_mutation ON public.security_audit_log;
CREATE TRIGGER trg_prevent_security_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.security_audit_log
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_security_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_prevent_security_audit_log_truncate ON public.security_audit_log;
CREATE TRIGGER trg_prevent_security_audit_log_truncate
  BEFORE TRUNCATE ON public.security_audit_log
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_security_audit_log_mutation();

-- -----------------------------------------------------------------------------
-- 7. Atomic single-use step-up grant consumption RPC
--    - SECURITY DEFINER is strictly required because `service_role` holds
--      INSERT-only privileges on `public.security_step_up_grants` (no direct
--      SELECT/UPDATE/DELETE).
--    - Fails closed: `p_require_aal2` defaults to TRUE; NULL/empty security
--      parameters are rejected immediately.
--    - Uses `pg_catalog.clock_timestamp()` (real execution-instant TIMESTAMPTZ,
--      immune to session timezone skew and long-running transaction drift).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_security_step_up_grant(
  p_token_hash TEXT,
  p_user_id UUID,
  p_session_id TEXT,
  p_action TEXT,
  p_target_hash TEXT,
  p_require_aal2 BOOLEAN DEFAULT TRUE
)
RETURNS TABLE (
  consumed BOOLEAN,
  aal TEXT,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
  v_aal TEXT;
  v_existing RECORD;
BEGIN
  IF p_token_hash IS NULL
     OR pg_catalog.btrim(p_token_hash) = ''
     OR p_user_id IS NULL
     OR p_session_id IS NULL
     OR pg_catalog.btrim(p_session_id) = ''
     OR p_action IS NULL
     OR pg_catalog.btrim(p_action) = ''
     OR p_target_hash IS NULL
     OR pg_catalog.btrim(p_target_hash) = ''
     OR p_require_aal2 IS NULL
  THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'INVALID_PARAMETERS'::TEXT;
    RETURN;
  END IF;

  UPDATE public.security_step_up_grants g
     SET consumed_at = v_now
   WHERE g.token_hash = p_token_hash
     AND g.user_id = p_user_id
     AND g.session_id = p_session_id
     AND g.action = p_action
     AND g.target_hash = p_target_hash
     AND g.consumed_at IS NULL
     AND g.expires_at > v_now
     AND (NOT p_require_aal2 OR g.aal = 'aal2')
  RETURNING g.aal INTO v_aal;

  IF FOUND THEN
    RETURN QUERY SELECT TRUE, v_aal, 'CONSUMED'::TEXT;
    RETURN;
  END IF;

  SELECT g.user_id, g.session_id, g.action, g.target_hash, g.aal, g.expires_at, g.consumed_at
    INTO v_existing
    FROM public.security_step_up_grants g
   WHERE g.token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'NOT_FOUND'::TEXT;
  ELSIF v_existing.consumed_at IS NOT NULL THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'REPLAYED'::TEXT;
  ELSIF v_existing.expires_at <= v_now THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'EXPIRED'::TEXT;
  ELSIF v_existing.user_id <> p_user_id THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'USER_MISMATCH'::TEXT;
  ELSIF v_existing.session_id <> p_session_id THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'SESSION_MISMATCH'::TEXT;
  ELSIF v_existing.action <> p_action THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'ACTION_MISMATCH'::TEXT;
  ELSIF v_existing.target_hash <> p_target_hash THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'TARGET_MISMATCH'::TEXT;
  ELSIF p_require_aal2 AND v_existing.aal <> 'aal2' THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'AAL2_REQUIRED'::TEXT;
  ELSE
    RETURN QUERY SELECT FALSE, NULL::TEXT, 'INVALID'::TEXT;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_security_step_up_grant(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_security_step_up_grant(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 8. Atomic cross-instance TOTP replay prevention RPC (90-second drift window)
--    - SECURITY DEFINER is strictly required because `service_role` holds ZERO
--      direct privileges on `public.security_totp_replay_guard`.
--    - Fails closed on NULL/blank parameters or invalid TTL outside [30, 300]s.
--    - Uses `pg_catalog.clock_timestamp()` (real execution-instant TIMESTAMPTZ).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_totp_replay_key(
  p_replay_key TEXT,
  p_user_id UUID,
  p_factor_id TEXT,
  p_ttl_seconds INTEGER DEFAULT 90
)
RETURNS TABLE (
  accepted BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
  v_exp TIMESTAMPTZ;
  v_key TEXT;
BEGIN
  IF p_replay_key IS NULL
     OR pg_catalog.btrim(p_replay_key) = ''
     OR p_user_id IS NULL
     OR p_factor_id IS NULL
     OR pg_catalog.btrim(p_factor_id) = ''
     OR p_ttl_seconds IS NULL
     OR p_ttl_seconds < 30
     OR p_ttl_seconds > 300
  THEN
    RETURN QUERY SELECT FALSE;
    RETURN;
  END IF;

  v_exp := v_now + pg_catalog.make_interval(secs => p_ttl_seconds);

  INSERT INTO public.security_totp_replay_guard (
    replay_key,
    user_id,
    factor_id,
    expires_at,
    created_at
  )
  VALUES (
    p_replay_key,
    p_user_id,
    p_factor_id,
    v_exp,
    v_now
  )
  ON CONFLICT (replay_key) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        factor_id = EXCLUDED.factor_id,
        expires_at = EXCLUDED.expires_at,
        created_at = EXCLUDED.created_at
    WHERE public.security_totp_replay_guard.expires_at <= v_now
  RETURNING public.security_totp_replay_guard.replay_key INTO v_key;

  RETURN QUERY SELECT (v_key IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_totp_replay_key(TEXT, UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_totp_replay_key(TEXT, UUID, TEXT, INTEGER)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 9. Periodic cleanup RPC for ephemeral step-up grants & TOTP replay keys
--    - SECURITY DEFINER is strictly required because `service_role` has ZERO
--      direct DELETE privileges on either ephemeral security table.
--    - Strictly preserves `public.security_audit_log` (no audit rows deleted).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_expired_security_grants()
RETURNS TABLE (
  step_up_grants_deleted BIGINT,
  totp_replay_keys_deleted BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_grants_deleted BIGINT := 0;
  v_totp_deleted BIGINT := 0;
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
BEGIN
  DELETE FROM public.security_step_up_grants
   WHERE expires_at < (v_now - INTERVAL '24 hours')
      OR (consumed_at IS NOT NULL AND consumed_at < (v_now - INTERVAL '24 hours'));
  GET DIAGNOSTICS v_grants_deleted = ROW_COUNT;

  DELETE FROM public.security_totp_replay_guard
   WHERE expires_at < (v_now - INTERVAL '5 minutes');
  GET DIAGNOSTICS v_totp_deleted = ROW_COUNT;

  RETURN QUERY SELECT v_grants_deleted, v_totp_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_security_grants()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_security_grants()
  TO service_role;

COMMIT;
