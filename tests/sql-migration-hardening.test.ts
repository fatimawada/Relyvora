/**
 * Relyvora Final Security SQL Migration Hardening Verification Suite (PGlite)
 *
 * Verifies every requirement of RELYVORA — FINAL SECURITY SQL MIGRATION HARDENING:
 *   1. Least-privilege table permissions (no GRANT ALL), effective permissions across
 *      PUBLIC / anon / authenticated / service_role, live `SET LOCAL ROLE service_role`
 *      rejection of UPDATE / DELETE / TRUNCATE on `security_audit_log`, direct read/write
 *      lockdown on `security_step_up_grants` & `security_totp_replay_guard`, and separate
 *      `BEFORE TRUNCATE` statement-level trigger enforcement.
 *   2. Hardened DB functions: `SECURITY INVOKER` on trigger function, `SECURITY DEFINER`
 *      ONLY on the 3 RPCs, `search_path = ''` on all 4 functions, restricted EXECUTE
 *      (including trigger function revoked from service_role/anon/authenticated/PUBLIC).
 *   3. Timestamp handling: zero `timezone('utc', now())`, real execution-instant
 *      `clock_timestamp()` vs stale transaction-start `now()`, 5-minute step-up expiration,
 *      90-second TOTP replay retention & clock boundaries, expired grant cleanup,
 *      concurrent consumption near expiry, and identical behavior under BOTH `UTC` and
 *      `Africa/Lagos` session timezones.
 *   4. Fail-closed MFA defaults (`p_require_aal2 DEFAULT TRUE`), NULL/blank/out-of-range
 *      parameter rejection in SQL RPCs and TypeScript `consumeStepUpGrant`.
 *   5. Audit metadata data minimisation (strips BVN/NIN/DOB/NUBAN/phone/email/address/
 *      password/OTP/TOTP/JWT/otpauth values) & zero automatic deletion of `security_audit_log`.
 *   6. Transactional migration tests: clean DB, repeat execution (idempotency preserving
 *      existing rows), incompatible existing schema rejection (full rollback), and
 *      intentionally failed statement rollback (zero partial objects).
 *   7. Application-level material parameter tampering tests for admin dispute resolution
 *      and admin privileged actions (refund amount, destination phone, override amounts).
 */

import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  buildAdminActionStepUpTargetParams,
  buildAdminDisputeStepUpTargetParams,
  consumeStepUpGrant,
  issueStepUpGrant,
} from '../lib/stepUpAuth';
import { sanitizeSecurityMetadata } from '../lib/securityAudit';

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string) {
  if (condition) {
    passed++;
    console.log(`[PASS] ${message}`);
  } else {
    failed++;
    console.error(`[FAIL] ${message}`);
  }
}

async function createBasePglite(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN NOINHERIT;
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  `);
  return db;
}

function makeAdapter(db: PGlite): any {
  return {
    from(table: string) {
      return {
        async insert(row: Record<string, any>) {
          if (table === 'security_step_up_grants') {
            await db.query(
              `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
               VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::timestamptz)`,
              [
                row.token_hash,
                row.user_id,
                row.session_id,
                row.action,
                row.target_hash,
                row.aal,
                row.expires_at,
              ]
            );
            return { data: [row], error: null };
          }
          return { data: null, error: { message: `Unsupported table ${table}` } };
        },
      };
    },
    async rpc(fn: string, args: Record<string, any> = {}) {
      if (fn === 'consume_security_step_up_grant') {
        const res = await db.query(
          `SELECT * FROM public.consume_security_step_up_grant($1, $2::uuid, $3, $4, $5, $6)`,
          [
            args.p_token_hash,
            args.p_user_id,
            args.p_session_id,
            args.p_action,
            args.p_target_hash,
            args.p_require_aal2,
          ]
        );
        return { data: res.rows, error: null };
      }
      if (fn === 'consume_totp_replay_key') {
        const res = await db.query(
          `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, $3, $4)`,
          [args.p_replay_key, args.p_user_id, args.p_factor_id, args.p_ttl_seconds]
        );
        return { data: res.rows, error: null };
      }
      if (fn === 'cleanup_expired_security_grants') {
        const res = await db.query(`SELECT * FROM public.cleanup_expired_security_grants()`);
        return { data: res.rows, error: null };
      }
      return { data: null, error: { message: `Unknown RPC ${fn}` } };
    },
  };
}

async function expectRoleQueryFails(db: PGlite, role: string, sql: string): Promise<string | null> {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.exec(sql);
    await db.exec('ROLLBACK');
    return null; // unexpectedly succeeded
  } catch (err: any) {
    await db.exec('ROLLBACK');
    return String(err?.message || err);
  }
}

async function expectRoleQuerySucceeds(db: PGlite, role: string, sql: string): Promise<boolean> {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.exec(sql);
    await db.exec('COMMIT');
    return true;
  } catch (err: any) {
    await db.exec('ROLLBACK');
    console.error(`[DEBUG expected success failed for ${role}]:`, err?.message || err);
    return false;
  }
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA FINAL SECURITY SQL MIGRATION HARDENING VERIFICATION SUITE');
  console.log('======================================================================\n');

  const migrationSql = fs.readFileSync('docs/AUTH-SECURITY-UPGRADE-MIGRATION.sql', 'utf8');

  // -------------------------------------------------------------------------
  // 0. STATIC HYGIENE CHECKS ON SQL FILE
  // -------------------------------------------------------------------------
  console.log('--- 0. SQL STATIC HYGIENE CHECKS ---');
  assert(
    !/GRANT\s+ALL\b/i.test(migrationSql) &&
      !/timezone\s*\(\s*'utc'/i.test(migrationSql) &&
      !/7-year|seven-year/i.test(migrationSql) &&
      /^\s*BEGIN;/m.test(migrationSql) &&
      /^\s*COMMIT;\s*$/m.test(migrationSql) &&
      /BEFORE\s+TRUNCATE\s+ON\s+public\.security_audit_log\s+FOR\s+EACH\s+STATEMENT/i.test(migrationSql) &&
      /p_require_aal2\s+BOOLEAN\s+DEFAULT\s+TRUE/i.test(migrationSql),
    'Migration SQL has zero GRANT ALL, zero timezone(utc,now()), zero unsupported 7-year claims, BEGIN/COMMIT transaction wrapper, BEFORE TRUNCATE statement trigger, and p_require_aal2 DEFAULT TRUE'
  );

  // -------------------------------------------------------------------------
  // 1. CLEAN MIGRATION + EFFECTIVE PERMISSION MATRIX + LIVE ROLE ENFORCEMENT
  // -------------------------------------------------------------------------
  console.log('\n--- 1. CLEAN DB MIGRATION, LEAST-PRIVILEGE MATRIX & RUNTIME ROLE TESTS ---');
  const db = await createBasePglite();
  await db.exec(migrationSql);

  const permRows = await db.query<{
    table_name: string;
    role_name: string;
    sel: boolean;
    ins: boolean;
    upd: boolean;
    del: boolean;
    trunc: boolean;
  }>(`
    SELECT
      t.relname AS table_name,
      r.role_name,
      has_table_privilege(r.role_name, t.oid, 'SELECT') AS sel,
      has_table_privilege(r.role_name, t.oid, 'INSERT') AS ins,
      has_table_privilege(r.role_name, t.oid, 'UPDATE') AS upd,
      has_table_privilege(r.role_name, t.oid, 'DELETE') AS del,
      has_table_privilege(r.role_name, t.oid, 'TRUNCATE') AS trunc
    FROM pg_class t
    JOIN pg_namespace n ON n.oid = t.relnamespace
    CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
    WHERE n.nspname = 'public'
      AND t.relname IN ('security_step_up_grants', 'security_totp_replay_guard', 'security_audit_log')
    ORDER BY t.relname, r.role_name;
  `);

  console.log('Effective Table Permission Matrix (PGlite):');
  for (const row of permRows.rows) {
    console.log(
      `  ${row.table_name.padEnd(28)} | ${row.role_name.padEnd(14)} | SEL=${row.sel} INS=${row.ins} UPD=${row.upd} DEL=${row.del} TRUNC=${row.trunc}`
    );
  }

  const permMap = new Map(permRows.rows.map((r) => [`${r.table_name}:${r.role_name}`, r]));
  const zeroNonService = ['security_step_up_grants', 'security_totp_replay_guard', 'security_audit_log'].every(
    (tbl) =>
      ['public', 'anon', 'authenticated'].every((role) => {
        const p = permMap.get(`${tbl}:${role}`)!;
        return !p.sel && !p.ins && !p.upd && !p.del && !p.trunc;
      })
  );
  const pAudit = permMap.get('security_audit_log:service_role')!;
  const pStep = permMap.get('security_step_up_grants:service_role')!;
  const pTotp = permMap.get('security_totp_replay_guard:service_role')!;

  assert(
    zeroNonService &&
      pAudit.sel && pAudit.ins && !pAudit.upd && !pAudit.del && !pAudit.trunc &&
      !pStep.sel && pStep.ins && !pStep.upd && !pStep.del && !pStep.trunc &&
      !pTotp.sel && !pTotp.ins && !pTotp.upd && !pTotp.del && !pTotp.trunc,
    'Effective table privileges strictly enforce least privilege across PUBLIC, anon, authenticated, and service_role'
  );

  // Live SET LOCAL ROLE service_role runtime enforcement
  const uid1 = '11111111-1111-4111-8111-111111111111';
  const auditInsOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `INSERT INTO public.security_audit_log (user_id, actor_role, event_type, status) VALUES ('${uid1}', 'SELLER', 'AUTH_LOGIN_SUCCESS', 'SUCCESS');`
  );
  const auditSelOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `SELECT id, event_type FROM public.security_audit_log LIMIT 1;`
  );
  const auditUpdDenied = await expectRoleQueryFails(
    db,
    'service_role',
    `UPDATE public.security_audit_log SET status = 'FAILED';`
  );
  const auditDelDenied = await expectRoleQueryFails(
    db,
    'service_role',
    `DELETE FROM public.security_audit_log;`
  );
  const auditTruncDenied = await expectRoleQueryFails(
    db,
    'service_role',
    `TRUNCATE TABLE public.security_audit_log;`
  );
  // Also verify statement-level BEFORE TRUNCATE trigger fires even for table owner!
  let ownerTruncTriggerFired = false;
  try {
    await db.exec(`TRUNCATE TABLE public.security_audit_log;`);
  } catch (err: any) {
    ownerTruncTriggerFired = /append-only.*truncated/i.test(String(err?.message || ''));
  }

  const stepInsOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
     VALUES ('svc_ins_hash', '${uid1}', 'sess-1', 'password_change', 'th-1', 'aal2', pg_catalog.now() + interval '5 minutes');`
  );
  const stepSelDenied = await expectRoleQueryFails(db, 'service_role', `SELECT * FROM public.security_step_up_grants;`);
  const stepUpdDenied = await expectRoleQueryFails(db, 'service_role', `UPDATE public.security_step_up_grants SET aal = 'aal2';`);
  const stepDelDenied = await expectRoleQueryFails(db, 'service_role', `DELETE FROM public.security_step_up_grants;`);
  const totpSelDenied = await expectRoleQueryFails(db, 'service_role', `SELECT * FROM public.security_totp_replay_guard;`);
  const totpInsDenied = await expectRoleQueryFails(
    db,
    'service_role',
    `INSERT INTO public.security_totp_replay_guard (replay_key, user_id, factor_id, expires_at) VALUES ('k', '${uid1}', 'f', now() + interval '90 seconds');`
  );
  const totpDelDenied = await expectRoleQueryFails(db, 'service_role', `DELETE FROM public.security_totp_replay_guard;`);

  // RPC execution under service_role MUST succeed even with zero direct UPDATE/DELETE privileges!
  const svcConsumeRpcOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `SELECT * FROM public.consume_security_step_up_grant('svc_ins_hash', '${uid1}'::uuid, 'sess-1', 'password_change', 'th-1', TRUE);`
  );
  const svcTotpRpcOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `SELECT * FROM public.consume_totp_replay_key('svc_totp_key_1', '${uid1}'::uuid, 'fac-1', 90);`
  );
  const svcCleanupRpcOk = await expectRoleQuerySucceeds(
    db,
    'service_role',
    `SELECT * FROM public.cleanup_expired_security_grants();`
  );

  assert(
    auditInsOk &&
      auditSelOk &&
      Boolean(auditUpdDenied) &&
      Boolean(auditDelDenied) &&
      Boolean(auditTruncDenied) &&
      ownerTruncTriggerFired &&
      stepInsOk &&
      Boolean(stepSelDenied) &&
      Boolean(stepUpdDenied) &&
      Boolean(stepDelDenied) &&
      Boolean(totpSelDenied) &&
      Boolean(totpInsDenied) &&
      Boolean(totpDelDenied) &&
      svcConsumeRpcOk &&
      svcTotpRpcOk &&
      svcCleanupRpcOk,
    'Runtime SET LOCAL ROLE service_role enforces least privilege (audit UPDATE/DELETE/TRUNCATE blocked + BEFORE TRUNCATE trigger fires; direct step_up/totp reads & mutations blocked; SECURITY DEFINER RPCs succeed)'
  );

  // -------------------------------------------------------------------------
  // 2. FUNCTION HARDENING (SECURITY DEFINER/INVOKER, search_path='', EXECUTE)
  // -------------------------------------------------------------------------
  console.log('\n--- 2. DATABASE FUNCTION HARDENING ---');
  const fnMeta = await db.query<{
    proname: string;
    prosecdef: boolean;
    proconfig: string[] | null;
    owner_name: string;
    pub_exec: boolean;
    anon_exec: boolean;
    auth_exec: boolean;
    svc_exec: boolean;
  }>(`
    SELECT
      p.proname,
      p.prosecdef,
      p.proconfig,
      pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
      has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'prevent_security_audit_log_mutation',
        'consume_security_step_up_grant',
        'consume_totp_replay_key',
        'cleanup_expired_security_grants'
      )
    ORDER BY p.proname;
  `);

  for (const fn of fnMeta.rows) {
    console.log(
      `  ${fn.proname.padEnd(36)} | DEFINER=${fn.prosecdef} | cfg=${JSON.stringify(fn.proconfig)} | owner=${fn.owner_name} | PUB=${fn.pub_exec} ANON=${fn.anon_exec} AUTH=${fn.auth_exec} SVC=${fn.svc_exec}`
    );
  }
  const fnByName = Object.fromEntries(fnMeta.rows.map((f) => [f.proname, f]));
  const allSearchPathEmpty = fnMeta.rows.every(
    (f) => Array.isArray(f.proconfig) && f.proconfig.some((c) => c === 'search_path=""' || c === 'search_path=')
  );
  const allNonServiceDenied = fnMeta.rows.every((f) => !f.pub_exec && !f.anon_exec && !f.auth_exec);
  assert(
    fnMeta.rows.length === 4 &&
      allSearchPathEmpty &&
      allNonServiceDenied &&
      fnByName.prevent_security_audit_log_mutation?.prosecdef === false &&
      fnByName.prevent_security_audit_log_mutation?.svc_exec === false &&
      fnByName.consume_security_step_up_grant?.prosecdef === true &&
      fnByName.consume_security_step_up_grant?.svc_exec === true &&
      fnByName.consume_totp_replay_key?.prosecdef === true &&
      fnByName.consume_totp_replay_key?.svc_exec === true &&
      fnByName.cleanup_expired_security_grants?.prosecdef === true &&
      fnByName.cleanup_expired_security_grants?.svc_exec === true,
    'All 4 functions enforce search_path="", trigger uses SECURITY INVOKER with EXECUTE revoked from all roles, and 3 SECURITY DEFINER RPCs allow EXECUTE exclusively to service_role'
  );

  // -------------------------------------------------------------------------
  // 3. TIMESTAMP HANDLING ACROSS UTC & AFRICA/LAGOS + CLOCK_TIMESTAMP()
  // -------------------------------------------------------------------------
  console.log('\n--- 3. TIMESTAMP CONSISTENCY (UTC vs AFRICA/LAGOS) & CLOCK_TIMESTAMP() ---');
  for (const tz of ['UTC', 'Africa/Lagos']) {
    await db.exec(`SET TIME ZONE '${tz}';`);
    const tag = tz.replace('/', '_');

    // 5-minute valid grant succeeds; expired (-1s) grant fails as EXPIRED
    await db.query(
      `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
       VALUES
         ($1, $3::uuid, 's-tz', 'settlement_bank_change', 'th-tz', 'aal2', pg_catalog.clock_timestamp() + interval '5 minutes'),
         ($2, $3::uuid, 's-tz', 'settlement_bank_change', 'th-tz', 'aal2', pg_catalog.clock_timestamp() - interval '1 second')`,
      [`valid_5m_${tag}`, `expired_1s_${tag}`, uid1]
    );
    const rValid = await db.query<{ consumed: boolean; reason: string }>(
      `SELECT * FROM public.consume_security_step_up_grant($1, $2::uuid, 's-tz', 'settlement_bank_change', 'th-tz', TRUE)`,
      [`valid_5m_${tag}`, uid1]
    );
    const rExp = await db.query<{ consumed: boolean; reason: string }>(
      `SELECT * FROM public.consume_security_step_up_grant($1, $2::uuid, 's-tz', 'settlement_bank_change', 'th-tz', TRUE)`,
      [`expired_1s_${tag}`, uid1]
    );

    // 90-second TOTP replay retention & boundary checks
    const k1 = `totp_tz_${tag}`;
    const tFirst = await db.query<{ accepted: boolean }>(
      `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, 'fac-tz', 90)`,
      [k1, uid1]
    );
    const tImmediateReplay = await db.query<{ accepted: boolean }>(
      `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, 'fac-tz', 90)`,
      [k1, uid1]
    );
    // Simulate 89s elapsed (expires_at = clock_timestamp() + 1s): MUST still reject replay!
    await db.query(
      `UPDATE public.security_totp_replay_guard SET expires_at = pg_catalog.clock_timestamp() + interval '1 second' WHERE replay_key = $1`,
      [k1]
    );
    const tAt89s = await db.query<{ accepted: boolean }>(
      `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, 'fac-tz', 90)`,
      [k1, uid1]
    );
    // Simulate 91s elapsed (expires_at = clock_timestamp() - 1s): MUST accept fresh window!
    await db.query(
      `UPDATE public.security_totp_replay_guard SET expires_at = pg_catalog.clock_timestamp() - interval '1 second' WHERE replay_key = $1`,
      [k1]
    );
    const tAt91s = await db.query<{ accepted: boolean }>(
      `SELECT * FROM public.consume_totp_replay_key($1, $2::uuid, 'fac-tz', 90)`,
      [k1, uid1]
    );

    // Cleanup check under this timezone
    await db.query(
      `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
       VALUES ($1, $2::uuid, 's-clean', 'password_change', 'th-c', 'aal2', pg_catalog.clock_timestamp() - interval '25 hours')`,
      [`cleanup_grant_${tag}`, uid1]
    );
    await db.query(
      `INSERT INTO public.security_totp_replay_guard (replay_key, user_id, factor_id, expires_at)
       VALUES ($1, $2::uuid, 'fac-c', pg_catalog.clock_timestamp() - interval '6 minutes')`,
      [`cleanup_totp_${tag}`, uid1]
    );
    const cleanOut = await db.query<{ step_up_grants_deleted: string; totp_replay_keys_deleted: string }>(
      `SELECT * FROM public.cleanup_expired_security_grants()`
    );

    assert(
      rValid.rows[0]?.consumed === true &&
        rExp.rows[0]?.consumed === false &&
        rExp.rows[0]?.reason === 'EXPIRED' &&
        tFirst.rows[0]?.accepted === true &&
        tImmediateReplay.rows[0]?.accepted === false &&
        tAt89s.rows[0]?.accepted === false &&
        tAt91s.rows[0]?.accepted === true &&
        Number(cleanOut.rows[0]?.step_up_grants_deleted) >= 1 &&
        Number(cleanOut.rows[0]?.totp_replay_keys_deleted) >= 1,
      `Session timezone '${tz}': 5m step-up expiry, 90s TOTP replay boundaries (89s blocked, 91s accepted), and cleanup behave consistently without timezone skew`
    );
  }
  await db.exec(`SET TIME ZONE 'UTC';`);

  // Verify clock_timestamp() (execution-time) vs stale transaction-start now()!
  await db.exec('BEGIN');
  await db.query(
    `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
     VALUES ('tx_clock_test', $1::uuid, 's-clk', 'password_change', 'th-clk', 'aal2', pg_catalog.clock_timestamp() + interval '120 milliseconds')`,
    [uid1]
  );
  await new Promise((r) => setTimeout(r, 220));
  const clockExpiryRes = await db.query<{ consumed: boolean; reason: string }>(
    `SELECT * FROM public.consume_security_step_up_grant('tx_clock_test', $1::uuid, 's-clk', 'password_change', 'th-clk', TRUE)`,
    [uid1]
  );
  await db.exec('COMMIT');
  assert(
    clockExpiryRes.rows[0]?.consumed === false && clockExpiryRes.rows[0]?.reason === 'EXPIRED',
    'clock_timestamp() rejects a grant that expired mid-transaction (immune to stale transaction-start now())'
  );

  // Concurrent consumption near expiry (10 parallel callers while grant expires in 500ms)
  await db.query(
    `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
     VALUES ('near_expiry_race', $1::uuid, 's-race', 'settlement_bank_change', 'th-race', 'aal2', pg_catalog.clock_timestamp() + interval '500 milliseconds')`,
    [uid1]
  );
  const nearExpiryRace = await Promise.all(
    Array.from({ length: 10 }, () =>
      db.query<{ consumed: boolean; reason: string }>(
        `SELECT * FROM public.consume_security_step_up_grant('near_expiry_race', $1::uuid, 's-race', 'settlement_bank_change', 'th-race', TRUE)`,
        [uid1]
      )
    )
  );
  const raceWinners = nearExpiryRace.filter((r) => r.rows[0]?.consumed === true).length;
  assert(
    raceWinners === 1,
    `Concurrent 10-way step-up consumption near expiry yields strictly 1 winner (winners=${raceWinners})`
  );

  // -------------------------------------------------------------------------
  // 4. FAIL-CLOSED MFA DEFAULTS & NULL/INVALID PARAMETER REJECTION
  // -------------------------------------------------------------------------
  console.log('\n--- 4. FAIL-CLOSED MFA DEFAULT (TRUE) & NULL PARAMETER REJECTION ---');
  await db.query(
    `INSERT INTO public.security_step_up_grants (token_hash, user_id, session_id, action, target_hash, aal, expires_at)
     VALUES ('aal1_default_test', $1::uuid, 's-aal1', 'password_change', 'th-aal1', 'aal1_reauth', pg_catalog.clock_timestamp() + interval '5 minutes')`,
    [uid1]
  );
  // Omitting 6th arg MUST default to p_require_aal2 = TRUE -> reject aal1_reauth!
  const defaultAal2Reject = await db.query<{ consumed: boolean; reason: string }>(
    `SELECT * FROM public.consume_security_step_up_grant('aal1_default_test', $1::uuid, 's-aal1', 'password_change', 'th-aal1')`,
    [uid1]
  );
  // Passing p_require_aal2 => NULL or blank token/session MUST reject as INVALID_PARAMETERS!
  const nullAal2Param = await db.query<{ consumed: boolean; reason: string }>(
    `SELECT * FROM public.consume_security_step_up_grant('aal1_default_test', $1::uuid, 's-aal1', 'password_change', 'th-aal1', NULL)`,
    [uid1]
  );
  const nullUserParam = await db.query<{ consumed: boolean; reason: string }>(
    `SELECT * FROM public.consume_security_step_up_grant('aal1_default_test', NULL, 's-aal1', 'password_change', 'th-aal1', TRUE)`
  );
  const badTotpNull = await db.query<{ accepted: boolean }>(
    `SELECT * FROM public.consume_totp_replay_key('', $1::uuid, 'fac-1', 90)`,
    [uid1]
  );
  const badTotpTtl = await db.query<{ accepted: boolean }>(
    `SELECT * FROM public.consume_totp_replay_key('k-bad-ttl', $1::uuid, 'fac-1', 10)`,
    [uid1]
  );
  // Explicit opt-in p_require_aal2 => FALSE allows authorized pre-MFA pathway
  const explicitPreMfaOk = await db.query<{ consumed: boolean; aal: string; reason: string }>(
    `SELECT * FROM public.consume_security_step_up_grant('aal1_default_test', $1::uuid, 's-aal1', 'password_change', 'th-aal1', FALSE)`,
    [uid1]
  );
  assert(
    defaultAal2Reject.rows[0]?.consumed === false &&
      defaultAal2Reject.rows[0]?.reason === 'AAL2_REQUIRED' &&
      nullAal2Param.rows[0]?.reason === 'INVALID_PARAMETERS' &&
      nullUserParam.rows[0]?.reason === 'INVALID_PARAMETERS' &&
      badTotpNull.rows[0]?.accepted === false &&
      badTotpTtl.rows[0]?.accepted === false &&
      explicitPreMfaOk.rows[0]?.consumed === true &&
      explicitPreMfaOk.rows[0]?.aal === 'aal1_reauth',
    'RPC p_require_aal2 defaults to TRUE (blocking aal1_reauth), rejects NULL/blank/invalid params, and still permits explicit pre-MFA aal1_reauth when authorized'
  );

  // -------------------------------------------------------------------------
  // 5. TRANSACTIONAL MIGRATION: REPEAT EXECUTION, INCOMPATIBLE SCHEMA & ROLLBACK
  // -------------------------------------------------------------------------
  console.log('\n--- 5. TRANSACTIONAL MIGRATION: IDEMPOTENCY, SCHEMA GUARD & ROLLBACK ---');

  // 5a. Repeat execution on already-migrated DB preserves existing audit rows & succeeds cleanly
  const countBeforeRepeat = await db.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM public.security_audit_log;`);
  await db.exec(migrationSql);
  const countAfterRepeat = await db.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM public.security_audit_log;`);
  assert(
    Number(countBeforeRepeat.rows[0]?.cnt) >= 1 &&
      countBeforeRepeat.rows[0]?.cnt === countAfterRepeat.rows[0]?.cnt,
    'Repeat execution on already-migrated DB succeeds cleanly and preserves all existing security_audit_log records'
  );

  // 5b. Incompatible existing schema MUST raise an exception and roll back completely
  const incompatDb = await createBasePglite();
  await incompatDb.exec(`
    CREATE TABLE public.security_step_up_grants (
      id UUID PRIMARY KEY,
      token_hash TEXT NOT NULL,
      expires_at TIMESTAMP WITHOUT TIME ZONE NOT NULL
    );
  `);
  let incompatRejected = false;
  try {
    await incompatDb.exec(migrationSql);
  } catch (err: any) {
    incompatRejected = /Incompatible existing security schema/i.test(String(err?.message || ''));
    await incompatDb.exec('ROLLBACK;').catch(() => {});
  }
  const incompatLeftovers = await incompatDb.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN ('security_totp_replay_guard', 'security_audit_log');`
  );
  const incompatLeftoverFns = await incompatDb.query<{ proname: string }>(
    `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('consume_security_step_up_grant', 'consume_totp_replay_key', 'cleanup_expired_security_grants');`
  );
  assert(
    incompatRejected && incompatLeftovers.rows.length === 0 && incompatLeftoverFns.rows.length === 0,
    'Incompatible existing security table aborts migration and rolls back completely (zero partial tables or RPCs left behind)'
  );

  // 5c. Intentionally failed statement before COMMIT rolls back ENTIRE clean DB migration
  const failDb = await createBasePglite();
  const brokenMigrationSql = migrationSql.replace(/COMMIT;\s*$/, 'SELECT 1 / 0;\nCOMMIT;\n');
  let intentionalFailureCaught = false;
  try {
    await failDb.exec(brokenMigrationSql);
  } catch (err: any) {
    intentionalFailureCaught = /division by zero/i.test(String(err?.message || ''));
    await failDb.exec('ROLLBACK;').catch(() => {});
  }
  const failLeftoverTables = await failDb.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN ('security_step_up_grants', 'security_totp_replay_guard', 'security_audit_log');`
  );
  const failLeftoverFns = await failDb.query<{ proname: string }>(
    `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('prevent_security_audit_log_mutation', 'consume_security_step_up_grant', 'consume_totp_replay_key', 'cleanup_expired_security_grants');`
  );
  assert(
    intentionalFailureCaught && failLeftoverTables.rows.length === 0 && failLeftoverFns.rows.length === 0,
    'Intentionally failed statement inside migration transaction rolls back cleanly (zero partial tables, triggers, or RPCs left behind)'
  );

  // -------------------------------------------------------------------------
  // 6. APPLICATION-LEVEL PARAMETER TAMPERING & AUDIT DATA MINIMISATION
  // -------------------------------------------------------------------------
  console.log('\n--- 6. ADMIN MATERIAL PARAMETER BINDING & AUDIT METADATA MINIMISATION ---');
  const adapter = makeAdapter(db);

  // Admin dispute resolution: tampering with overrideBuyerRefund after step-up MUST fail!
  const disputeGrant = await issueStepUpGrant({
    userId: uid1,
    sessionId: 'adm-s1',
    action: 'admin_dispute_resolve',
    targetParams: buildAdminDisputeStepUpTargetParams({
      transactionId: 'tx-dispute-99',
      scenarioId: 5,
      overrideConfirmed: true,
      overrideBuyerRefund: 25000,
      overrideVendorPayout: 75000,
      refundClassification: 'PARTIAL_BUYER_REFUND',
    }),
    aal: 'aal2',
    supabaseClient: adapter,
  });
  const tamperedDisputeAmt = await consumeStepUpGrant({
    token: disputeGrant.token,
    userId: uid1,
    sessionId: 'adm-s1',
    expectedAction: 'admin_dispute_resolve',
    expectedTargetParams: buildAdminDisputeStepUpTargetParams({
      transactionId: 'tx-dispute-99',
      scenarioId: 5,
      overrideConfirmed: true,
      overrideBuyerRefund: 95000, // TAMPERED!
      overrideVendorPayout: 5000,
      refundClassification: 'PARTIAL_BUYER_REFUND',
    }),
    supabaseClient: adapter,
  });

  // Admin privileged action: tampering with refund amount OR destination phone after step-up MUST fail!
  const refundGrant = await issueStepUpGrant({
    userId: uid1,
    sessionId: 'adm-s1',
    action: 'admin_privileged_action',
    targetParams: buildAdminActionStepUpTargetParams({
      action: 'refund_excess_or_partial',
      transactionId: 'tx-ref-1',
      amountNgn: 5000,
      reasonTag: 'EXCESS_DEPOSIT_REFUND',
    }),
    aal: 'aal2',
    supabaseClient: adapter,
  });
  const tamperedRefundAmt = await consumeStepUpGrant({
    token: refundGrant.token,
    userId: uid1,
    sessionId: 'adm-s1',
    expectedAction: 'admin_privileged_action',
    expectedTargetParams: buildAdminActionStepUpTargetParams({
      action: 'refund_excess_or_partial',
      transactionId: 'tx-ref-1',
      amountNgn: 500000, // TAMPERED!
      reasonTag: 'EXCESS_DEPOSIT_REFUND',
    }),
    supabaseClient: adapter,
  });

  const phoneGrant = await issueStepUpGrant({
    userId: uid1,
    sessionId: 'adm-s1',
    action: 'admin_privileged_action',
    targetParams: buildAdminActionStepUpTargetParams({
      action: 'change_buyer_phone',
      transactionId: 'tx-ph-1',
      newBuyerPhone: '+2348011111111',
    }),
    aal: 'aal2',
    supabaseClient: adapter,
  });
  const tamperedPhoneDest = await consumeStepUpGrant({
    token: phoneGrant.token,
    userId: uid1,
    sessionId: 'adm-s1',
    expectedAction: 'admin_privileged_action',
    expectedTargetParams: buildAdminActionStepUpTargetParams({
      action: 'change_buyer_phone',
      transactionId: 'tx-ph-1',
      newBuyerPhone: '+2348099999999', // TAMPERED!
    }),
    supabaseClient: adapter,
  });

  // TypeScript consumeStepUpGrant fail-closed default (requireAal2 omitted -> MUST reject aal1_reauth!)
  const tsAal1Grant = await issueStepUpGrant({
    userId: uid1,
    sessionId: 's-ts-1',
    action: 'password_change',
    targetParams: { scope: 'self_password' },
    aal: 'aal1_reauth',
    supabaseClient: adapter,
  });
  const tsDefaultAal2Reject = await consumeStepUpGrant({
    token: tsAal1Grant.token,
    userId: uid1,
    sessionId: 's-ts-1',
    expectedAction: 'password_change',
    expectedTargetParams: { scope: 'self_password' },
    supabaseClient: adapter,
  });

  assert(
    tamperedDisputeAmt.code === 'STEP_UP_TARGET_MISMATCH' &&
      tamperedRefundAmt.code === 'STEP_UP_TARGET_MISMATCH' &&
      tamperedPhoneDest.code === 'STEP_UP_TARGET_MISMATCH' &&
      tsDefaultAal2Reject.code === 'STEP_UP_AAL2_REQUIRED',
    'Post-step-up tampering with dispute overrides, refund amounts, or buyer phone destinations fails with STEP_UP_TARGET_MISMATCH, and TS consumeStepUpGrant defaults to requireAal2=true'
  );

  // Audit metadata sanitization check (BVN, NIN, DOB, NUBAN, phone, email, JWT, otpauth)
  const sanitized = sanitizeSecurityMetadata({
    action: 'settlement_bank_change',
    bvn: '22222222222',
    nin: '11111111111',
    dateOfBirth: '1990-01-01',
    accountNumber: '0123456789',
    phoneNumber: '+2348011111111',
    email: 'seller@relyvora.com',
    password: 'secret-password',
    totpSecret: 'JBSWY3DPEHPK3PXP',
    detailA: 'User identifier 22233344455 failed',
    detailB: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk123456',
    detailC: 'otpauth://totp/Relyvora:seller?secret=ABCD',
  });
  assert(
    sanitized.action === 'settlement_bank_change' &&
      !('bvn' in sanitized) &&
      !('nin' in sanitized) &&
      !('dateOfBirth' in sanitized) &&
      !('accountNumber' in sanitized) &&
      !('phoneNumber' in sanitized) &&
      !('email' in sanitized) &&
      !('password' in sanitized) &&
      !('totpSecret' in sanitized) &&
      sanitized.detailA === 'User identifier [redacted_11d] failed' &&
      sanitized.detailB === '[redacted_jwt]' &&
      sanitized.detailC === '[redacted_otpauth]',
    'sanitizeSecurityMetadata strips BVN/NIN/DOB/NUBAN/phone/email/password/TOTP keys AND scrubs raw BVNs, JWTs, and otpauth URIs in string values'
  );

  console.log('\n======================================================================');
  console.log(`SQL MIGRATION HARDENING SUITE SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
