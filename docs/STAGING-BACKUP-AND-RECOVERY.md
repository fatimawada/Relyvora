# Relyvora — Complete PostgreSQL Backup, Limitations & Recovery Runbook (Staging `bepvqjqjybhhpsfbblqk`)

> **CRITICAL SAFETY RULE:** Never run backup/restore tests against Production (`mxkoazidkhktqrnhrgyh`) using Staging scripts or Staging credentials. Never perform a destructive restore (`DROP SCHEMA`, `--clean`, or `TRUNCATE`) without first capturing a fresh verified snapshot and obtaining explicit founder authorization.

---

## 1. Preserved API-Level Logical Backup (Verified 2026-12-05)

- **Location (Outside Git Repo):** `C:\Users\osina\Relyvora-Backups\staging-bepvqjqjybhhpsfbblqk-2026-12-05T09-07-43-408Z`
- **Verification Status:** `30/30` files parsed cleanly and verified against `SHA256SUMS.txt`. All original files in that folder remain untouched and bit-for-bit identical.
- **What It Covers:**
  - All 21 readable `public.*` business, configuration, consent, and ledger JSON table dumps (`vendors`, `transactions`, `transaction_ledger`, `deposits`, `transfer_intents`, `legal_consent_log`, `policy_versions`, `system_settings`, `admin_audit_log`, `security_audit_log`, etc.).
  - `auth_users.json` metadata via Supabase Auth Admin API.
  - `auth_settings.json` via `/auth/v1/settings`.
  - `openapi_schema.json` PostgREST schema snapshot.
  - `storage_inventory.json` (bucket metadata + object path listing for private bucket `relyvora-evidence`).
  - `ddl/*.sql` schema & migration scripts.

---

## 2. Explicit Limitations of the API-Level Logical Backup

Because `pg_dump` / PostgreSQL Direct Connection (`DATABASE_URL`) / Supabase Management API tokens are not stored locally in `.env.local`, an API-level logical snapshot has important boundaries:

1. **PostgreSQL Authentication Schema (`auth.*`) Internals Missing:**
   - `auth.users.encrypted_password` (bcrypt hashes), `auth.identities`, `auth.mfa_factors` (TOTP shared secrets), `auth.mfa_challenges`, `auth.sessions`, and `auth.refresh_tokens` are **not** exported by Supabase's Auth Admin HTTP API. Restoring strictly from `auth_users.json` cannot restore user passwords or existing enrolled TOTP authenticators without re-registration / re-enrollment.
2. **Storage Binary Blobs & `storage.*` Metadata:**
   - `storage_inventory.json` lists bucket settings and object metadata, **not** the encrypted binary evidence objects inside private bucket `relyvora-evidence` or `storage.buckets` / `storage.objects` / `storage.policies`.
3. **Zero-Select Ephemeral Security Tables:**
   - `public.security_step_up_grants` (`service_role` has `INSERT` only) and `public.security_totp_replay_guard` (`service_role` has `0` table privileges) cannot be selected via PostgREST by design. *(These hold only 90s–5m ephemeral tokens, so zero historical business state is lost, but their schema/constraints rely on `ddl/*.sql`.)*
4. **PostgreSQL Catalogs, Roles, Ownership, Grants, Triggers & Sequence State:**
   - Exact `pg_proc` function owners/ACLs, `pg_trigger` triggers (e.g., `BEFORE TRUNCATE`), `FORCE ROW LEVEL SECURITY` flags, `pg_sequences` states, and non-`public` extensions (`pgcrypto`, `pg_cron`) require a PostgreSQL-level backup (`pg_dump` / Supabase Dashboard snapshot).

---

## 3. Obtaining a Complete PostgreSQL Backup (`pg_dump` & Supabase Dashboard)

### Option A — Native Supabase Dashboard Backup / PITR (Recommended Pre-Change Checkpoint)
1. Open the target project in **Supabase Dashboard** (`bepvqjqjybhhpsfbblqk` for Staging).
2. Navigate to **Database → Backups**.
3. Trigger/verify a scheduled or manual snapshot (or Point-in-Time Recovery checkpoint if on Pro+ with PITR enabled).
   - Native Supabase backups include `postgres` cluster schemas (`public`, `auth`, `storage` metadata), extensions, roles, grants, triggers, and WAL state.
   - **Note:** Native DB backups cover `storage.objects` metadata rows, **not** raw S3 object blobs inside Supabase Storage buckets — download `relyvora-evidence` files separately (Section 4).

### Option B — Full Logical Cluster / Multi-Schema Dump via `pg_dump` (PostgreSQL 17+)
Install PostgreSQL 17 client tools (`pg_dump` matching Supabase PG 17.x) and use the **Session Pooler** or **Direct Connection** URI from Supabase Dashboard → **Connect**:

```powershell
# Set password strictly in transient process memory (never commit or save to .env.local)
$env:PGPASSWORD = "<STAGING_DB_PASSWORD_FROM_DASHBOARD>"
$stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH-mm-ssZ")
$outDir = "C:\Users\osina\Relyvora-Backups\pgdump-bepvqjqjybhhpsfbblqk-$stamp"
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

# 1. Full schema + data dump of public, auth, and storage schemas (custom compressed format for selective pg_restore)
pg_dump `
  --host="aws-0-eu-west-1.pooler.supabase.com" `
  --port=5432 `
  --username="postgres.bepvqjqjybhhpsfbblqk" `
  --dbname="postgres" `
  --format=custom `
  --compress=9 `
  --schema=public `
  --schema=auth `
  --schema=storage `
  --no-owner `
  --verbose `
  --file="$outDir\relyvora_staging_public_auth_storage.dump"

# 2. Plain SQL schema-only reference (grants, triggers, RLS, RPCs, constraints)
pg_dump `
  --host="aws-0-eu-west-1.pooler.supabase.com" `
  --port=5432 `
  --username="postgres.bepvqjqjybhhpsfbblqk" `
  --dbname="postgres" `
  --schema-only `
  --schema=public `
  --file="$outDir\relyvora_staging_public_schema.sql"

Remove-Item Env:PGPASSWORD
```

### Verify `pg_dump` Integrity (Non-Destructive)
1. List all archive entries cleanly without touching any target database:
   ```powershell
   pg_restore --list "$outDir\relyvora_staging_public_auth_storage.dump" | Measure-Object -Line
   ```
2. Verify presence of `auth.users`, `auth.mfa_factors`, `storage.objects`, `public.security_audit_log`, `public.transaction_ledger`, and `trg_prevent_security_audit_log_truncate`.
3. Generate and verify SHA-256 checksums (`Get-FileHash -Algorithm SHA256 ... | Out-File "$outDir\SHA256SUMS.txt"`).
4. Optional dry-run restore into a local ephemeral Postgres container or PGlite-compatible schema test (never Staging/Production!).

---

## 4. Storage Object Backup (`relyvora-evidence`)

Because `pg_dump` captures only `storage.buckets` and `storage.objects` metadata (file keys/MIME/owners) and **not** the underlying S3 object bytes:
1. Enumerate every object path in private bucket `relyvora-evidence` via `service_role` Storage API (listed recursively across folders, e.g., per `transaction_id`).
2. Download each object via `supabase.storage.from('relyvora-evidence').download(path)` to `$outDir\storage\relyvora-evidence\<path>` alongside `SHA256SUMS.txt`.
3. Note: Keep backup directories outside the Git repo with restricted OS ACL permissions because evidence files contain buyer/seller dispute uploads and `auth.users` dumps contain PII.

---

## 5. Authentication & Storage Recovery Considerations (Non-Destructive Restore Guide)

1. **Pre-Restore Snapshot First:** Even before an authorized Staging restore, capture a fresh backup of the current broken state.
2. **Authentication Schema Recovery (`auth.*`):**
   - Restoring `auth.users`, `auth.identities`, and `auth.mfa_factors` preserves original bcrypt password hashes, UUID `user.id` links (critical for `vendors.user_id` and `ADMIN_USER_IDS`), `app_metadata.password_configured` / `mfa_required`, and enrolled TOTP secrets so sellers are **not** locked out.
   - Only restore `auth.*` via `postgres` / `supabase_admin` privileged restore (or Supabase PITR). Never run `DELETE` on `auth.users` while preserving `public.vendors` — foreign keys or user linkages will break.
   - Force clear stale `auth.sessions` / `auth.refresh_tokens` or bump `sessions_revoked_before` after a security incident recovery so attackers cannot reuse pre-recovery tokens.
3. **Append-Only Audit & Financial Ledger Tables (`security_audit_log`, `transaction_ledger`, `admin_audit_log`, `legal_consent_log`):**
   - `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers block row modifications. Restoring into a **clean database** or temporarily disabling triggers cleanly as DB owner inside an explicit `BEGIN; ... COMMIT;` maintenance transaction (`ALTER TABLE ... DISABLE TRIGGER ...; ... ENABLE TRIGGER ...`) is required if replaying archived rows.
4. **Storage Bucket & Object Recovery (`relyvora-evidence`):**
   - Confirm bucket `relyvora-evidence` exists with **`public = false`** (never public!).
   - Re-upload binary evidence files to the exact original path keys referenced by `public.order_evidence_files.storage_path`, and confirm row counts match between `storage.objects` and `public.order_evidence_files`.
5. **Post-Restore Verification Checklist:**
   - Re-verify `relrowsecurity = true` & `relforcerowsecurity = true` on all `public` tables.
   - Re-verify `anon` and `authenticated` have **0** grants across `public` tables and RPCs.
   - Verify `consume_security_step_up_grant` default `p_require_aal2 = TRUE` and `security_audit_log` mutation rejection.
   - Verify `transactions` ↔ `transaction_ledger` ↔ `vendors` ↔ `auth.users` integrity counts and `/api/health` (`database.connected: true`).
