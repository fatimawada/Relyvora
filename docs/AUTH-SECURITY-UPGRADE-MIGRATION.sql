-- =============================================================================
-- RELYVORA — PRE-LAUNCH PASSWORD AUTHENTICATION & ACCOUNT SECURITY MIGRATION
-- =============================================================================
-- Target rollout order:
--   1. STAGING ONLY FIRST: Supabase project `bepvqjqjybhhpsfbblqk`
--      (Create a manual database backup/checkpoint in Supabase Dashboard before
--      executing.)
--   2. PRODUCTION (`mxkoazidkhktqrnhrgyh`): NOT APPROVED for rollout yet.
--
-- Safety guarantee:
--   - Strictly ADDITIVE and NON-DESTRUCTIVE.
--   - Does NOT drop, rename, or alter any existing table (`vendors`,
--     `transactions`, `transaction_ledger`, `auth.users`, etc.).
--   - Safe for zero-downtime staging deployment and clean application rollback.
--
-- Contents:
--   1. `public.security_step_up_grants`: Durable, shared, single-use,
--      action+target-bound step-up verification grants (5-minute TTL).
--   2. `public.security_totp_replay_guard`: Durable, shared, atomic TOTP code
--      replay guard (90-second TTL covering -1/0/+1 RFC 6238 clock drift).
--   3. `public.security_audit_log`: Immutable, append-only security monitoring
--      ledger (never stores plaintext passwords, OTPs, TOTP secrets, or tokens).
--   4. Atomic `SECURITY DEFINER` RPCs executable ONLY by `service_role`:
--      - `public.consume_security_step_up_grant(...)`
--      - `public.consume_totp_replay_key(...)`
--      - `public.cleanup_expired_security_grants()`
--
-- Security model:
--   - FORCE ROW LEVEL SECURITY enabled on all three tables.
--   - ZERO privileges granted to `PUBLIC`, `anon`, or `authenticated` roles.
--   - Exclusive read/write/execute access via `service_role` in server routes.
--   - Append-only trigger prevents UPDATE or DELETE on `security_audit_log`.
--
-- Retention policy:
--   - `security_step_up_grants`: Expired or consumed rows >24 hours old are
--     purged by `public.cleanup_expired_security_grants()` during cron cleanup.
--   - `security_totp_replay_guard`: Expired rows >5 minutes past `expires_at`
--     are purged by `public.cleanup_expired_security_grants()`.
--   - `security_audit_log`: Immutable statutory/NDPA compliance trail (target
--     7-year retention; never deleted by automated cleanup).
-- =============================================================================

-- 1. Action-bound single-use step-up grants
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

CREATE INDEX IF NOT EXISTS idx_security_step_up_grants_expires_at
  ON public.security_step_up_grants (expires_at);

ALTER TABLE public.security_step_up_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_step_up_grants FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.security_step_up_grants FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.security_step_up_grants TO service_role;

-- 2. Cross-instance atomic TOTP replay guard (90-second drift-safe window)
CREATE TABLE IF NOT EXISTS public.security_totp_replay_guard (
  replay_key TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  factor_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_security_totp_replay_guard_expires_at
  ON public.security_totp_replay_guard (expires_at);

ALTER TABLE public.security_totp_replay_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_totp_replay_guard FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.security_totp_replay_guard FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.security_totp_replay_guard TO service_role;

-- 3. Immutable append-only security audit log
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

-- 4. Atomic single-use step-up grant consumption RPC (concurrency-safe across instances)
CREATE OR REPLACE FUNCTION public.consume_security_step_up_grant(
  p_token_hash TEXT,
  p_user_id UUID,
  p_session_id TEXT,
  p_action TEXT,
  p_target_hash TEXT,
  p_require_aal2 BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  consumed BOOLEAN,
  aal TEXT,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_aal TEXT;
  v_existing RECORD;
BEGIN
  UPDATE public.security_step_up_grants g
     SET consumed_at = timezone('utc'::text, now())
   WHERE g.token_hash = p_token_hash
     AND g.user_id = p_user_id
     AND g.session_id = p_session_id
     AND g.action = p_action
     AND g.target_hash = p_target_hash
     AND g.consumed_at IS NULL
     AND g.expires_at > timezone('utc'::text, now())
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
  ELSIF v_existing.expires_at <= timezone('utc'::text, now()) THEN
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

-- 5. Atomic cross-instance TOTP replay prevention RPC (90-second drift-safe window)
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
SET search_path = public
AS $$
DECLARE
  v_ttl INTEGER := GREATEST(30, LEAST(COALESCE(p_ttl_seconds, 90), 300));
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_exp TIMESTAMPTZ := v_now + make_interval(secs => v_ttl);
  v_key TEXT;
BEGIN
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

-- 6. Periodic retention cleanup RPC for ephemeral security grant/replay tables
--    (Strictly preserves immutable public.security_audit_log)
CREATE OR REPLACE FUNCTION public.cleanup_expired_security_grants()
RETURNS TABLE (
  step_up_grants_deleted BIGINT,
  totp_replay_keys_deleted BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_grants_deleted BIGINT := 0;
  v_totp_deleted BIGINT := 0;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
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
