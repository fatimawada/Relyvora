/**
 * Automated Data Retention & NDPA Storage Cleanup Engine
 * Executed periodically inside `/api/cron/reconcile`.
 *
 * Preservation Guarantees:
 * Records linked to open disputes (`DISPUTED`), pending refunds/settlements
 * (`FUNDS_LOCKED`, `DISPATCHED`, `PARTIALLY_FUNDED`, `RELEASING`, `RESOLVING`, `VENDOR_PAID`),
 * fraud investigations (`review_hold=true`, `order_blocked=true`), or legal holds (`legal_hold=true`)
 * are STRICTLY preserved and never deleted or scrubbed.
 * Append-only statutory records (`transaction_ledger`, `dispute_resolutions`, `admin_audit_log`,
 * `legal_consent_log`) are never touched by automated cleanup.
 */

import { getServiceSupabase } from '@/lib/supabaseServer';
import { getRetentionAndStorageConfig, EVIDENCE_BUCKET_NAME } from '@/lib/evidenceStorage';
import { logInfo } from '@/lib/logger';
import { sendSystemAlert } from '@/lib/alerts';

const CLOSED_PURGE_ELIGIBLE_STATUSES = ['RELEASED', 'REFUNDED', 'CANCELLED', 'EXPIRED'];

export interface RetentionCleanupReport {
  timestamp: string;
  expiredIpRowsScrubbed: number;
  refundDataRowsScrubbed: number;
  evidenceFilesPurged: number;
  evidenceFilesPreservedForHold: number;
  whatsappLogsPurged: number;
  buyerVerificationsPurged: number;
  rateLimitBucketsPruned: number;
  securityGrantsPruned?: number;
  totpReplayKeysPruned?: number;
}

export async function runRetentionCleanup(
  supabaseClient?: ReturnType<typeof getServiceSupabase>
): Promise<RetentionCleanupReport> {
  const supabase = supabaseClient || getServiceSupabase();
  const cfg = await getRetentionAndStorageConfig(supabase);
  const nowIso = new Date().toISOString();
  let expiredIpRowsScrubbed = 0;
  let refundDataRowsScrubbed = 0;
  let evidenceFilesPurged = 0;
  let evidenceFilesPreservedForHold = 0;
  let whatsappLogsPurged = 0;
  let buyerVerificationsPurged = 0;
  let rateLimitBucketsPruned = 0;
  let securityGrantsPruned = 0;
  let totpReplayKeysPruned = 0;

  try {
    // 1. Scrub expired hashed IP/UA/device fingerprints ONLY on non-held, non-disputed, non-pending-settlement transactions
    const { data: creatorExpired, error: creatorErr } = await supabase
      .from('transactions')
      .update({ creator_ip_hash: null, creator_ua_hash: null, creator_device_hash: null })
      .lt('creator_ip_expires_at', nowIso)
      .not('creator_ip_hash', 'is', null)
      .in('status', CLOSED_PURGE_ELIGIBLE_STATUSES)
      .eq('review_hold', false)
      .eq('order_blocked', false)
      .eq('legal_hold', false)
      .select('id');
    if (creatorErr) throw new Error(`Creator IP hash scrub failed: ${creatorErr.message}`);
    expiredIpRowsScrubbed += Array.isArray(creatorExpired) ? creatorExpired.length : 0;

    const { data: buyerExpired, error: buyerErr } = await supabase
      .from('transactions')
      .update({ buyer_ip_hash: null, buyer_ua_hash: null, buyer_device_hash: null })
      .lt('buyer_ip_expires_at', nowIso)
      .not('buyer_ip_hash', 'is', null)
      .in('status', CLOSED_PURGE_ELIGIBLE_STATUSES)
      .eq('review_hold', false)
      .eq('order_blocked', false)
      .eq('legal_hold', false)
      .select('id');
    if (buyerErr) throw new Error(`Buyer IP hash scrub failed: ${buyerErr.message}`);
    expiredIpRowsScrubbed += Array.isArray(buyerExpired) ? buyerExpired.length : 0;

    // 1b. Scrub expired hashed signup IP/UA/device fingerprints on non-suspended vendors
    const { data: vendorExpired, error: vendorIpErr } = await supabase
      .from('vendors')
      .update({ signup_ip_hash: null, signup_ua_hash: null, signup_device_hash: null })
      .lt('signup_ip_expires_at', nowIso)
      .not('signup_ip_hash', 'is', null)
      .eq('is_suspended', false)
      .select('id');
    if (vendorIpErr) throw new Error(`Vendor signup IP hash scrub failed: ${vendorIpErr.message}`);
    expiredIpRowsScrubbed += Array.isArray(vendorExpired) ? vendorExpired.length : 0;

    // 1c. Scrub refund account ciphertext & legacy sender bank details ONLY on closed, non-held transactions past retention window
    const refundRetentionCutoffIso = new Date(
      Date.now() - cfg.evidenceRetentionDays * 24 * 3600 * 1000
    ).toISOString();
    const { data: scrubbedRefundRows, error: refScrubErr } = await supabase
      .from('transactions')
      .update({
        refund_account_ciphertext: null,
        refund_account_iv: null,
        refund_account_auth_tag: null,
        refund_destination_name: null,
        sender_account_number: null,
        sender_name: null,
      })
      .in('status', CLOSED_PURGE_ELIGIBLE_STATUSES)
      .eq('review_hold', false)
      .eq('order_blocked', false)
      .eq('legal_hold', false)
      .lt('updated_at', refundRetentionCutoffIso)
      .or('refund_account_ciphertext.not.is.null,sender_account_number.not.is.null,sender_name.not.is.null')
      .select('id');
    if (refScrubErr) throw new Error(`Refund destination scrub failed: ${refScrubErr.message}`);
    refundDataRowsScrubbed = Array.isArray(scrubbedRefundRows) ? scrubbedRefundRows.length : 0;

    // 2. Purge evidence objects older than retention_delete_after (180d default),
    // STRICTLY preserving any file belonging to an open dispute, pending settlement, fraud hold, or legal hold.
    const { data: expiredFiles, error: evSelErr } = await supabase
      .from('order_evidence_files')
      .select('id, transaction_id, storage_bucket, storage_object_path')
      .lt('retention_delete_after', nowIso)
      .is('deleted_at', null)
      .limit(100);
    if (evSelErr) throw new Error(`Evidence retention query failed: ${evSelErr.message}`);

    if (Array.isArray(expiredFiles) && expiredFiles.length > 0) {
      const txIds = Array.from(
        new Set(expiredFiles.map((f: any) => f.transaction_id).filter(Boolean))
      );
      const protectedTxIds = new Set<string>();
      if (txIds.length > 0) {
        const { data: parentTxs, error: parentErr } = await supabase
          .from('transactions')
          .select('id, status, review_hold, order_blocked, legal_hold')
          .in('id', txIds);
        if (parentErr) throw new Error(`Evidence parent transaction hold check failed: ${parentErr.message}`);
        for (const ptx of parentTxs || []) {
          const isClosed = CLOSED_PURGE_ELIGIBLE_STATUSES.includes(String(ptx.status));
          const isHeld = Boolean(ptx.review_hold || ptx.order_blocked || ptx.legal_hold);
          if (!isClosed || isHeld) {
            protectedTxIds.add(ptx.id);
          }
        }
      }

      const eligibleFiles = expiredFiles.filter(
        (f: any) => !f.transaction_id || !protectedTxIds.has(f.transaction_id)
      );
      evidenceFilesPreservedForHold = expiredFiles.length - eligibleFiles.length;

      if (eligibleFiles.length > 0) {
        const paths = eligibleFiles.map((f: any) => f.storage_object_path).filter(Boolean);
        if (paths.length > 0) {
          const { error: remErr } = await supabase.storage.from(EVIDENCE_BUCKET_NAME).remove(paths);
          if (remErr) throw new Error(`Evidence storage purge failed: ${remErr.message}`);
        }
        const ids = eligibleFiles.map((f: any) => f.id);
        const { error: evUpdErr } = await supabase
          .from('order_evidence_files')
          .update({ deleted_at: nowIso })
          .in('id', ids);
        if (evUpdErr) throw new Error(`Evidence metadata soft-delete failed: ${evUpdErr.message}`);
        evidenceFilesPurged = ids.length;
      }
    }

    // 3. Purge WhatsApp message logs past retention window (180d default),
    // skipping any rows linked to open disputes, pending settlements, fraud holds, or legal holds.
    const cutoffIso = new Date(
      Date.now() - cfg.whatsappLogRetentionDays * 24 * 3600 * 1000
    ).toISOString();
    const { data: oldWaLogs, error: waSelErr } = await supabase
      .from('whatsapp_message_log')
      .select('id, transaction_id')
      .lt('created_at', cutoffIso)
      .limit(200);
    if (waSelErr) throw new Error(`WhatsApp log retention query failed: ${waSelErr.message}`);

    if (Array.isArray(oldWaLogs) && oldWaLogs.length > 0) {
      const waTxIds = Array.from(new Set(oldWaLogs.map((l: any) => l.transaction_id).filter(Boolean)));
      const heldWaTxIds = new Set<string>();
      if (waTxIds.length > 0) {
        const { data: waParentTxs, error: waParentErr } = await supabase
          .from('transactions')
          .select('id, status, review_hold, order_blocked, legal_hold')
          .in('id', waTxIds);
        if (waParentErr) throw new Error(`WhatsApp parent hold check failed: ${waParentErr.message}`);
        for (const ptx of waParentTxs || []) {
          const isClosed = CLOSED_PURGE_ELIGIBLE_STATUSES.includes(String(ptx.status));
          const isHeld = Boolean(ptx.review_hold || ptx.order_blocked || ptx.legal_hold);
          if (!isClosed || isHeld) {
            heldWaTxIds.add(ptx.id);
          }
        }
      }
      const deletableLogIds = oldWaLogs
        .filter((l: any) => !l.transaction_id || !heldWaTxIds.has(l.transaction_id))
        .map((l: any) => l.id);

      if (deletableLogIds.length > 0) {
        const { data: purgedLogs, error: waErr } = await supabase
          .from('whatsapp_message_log')
          .delete()
          .in('id', deletableLogIds)
          .select('id');
        if (waErr) throw new Error(`WhatsApp log purge failed: ${waErr.message}`);
        whatsappLogsPurged = Array.isArray(purgedLogs) ? purgedLogs.length : 0;
      }
    }

    // 3b. Purge buyer_phone_verifications past retention window (180d default)
    const { data: purgedVerifications, error: bvErr } = await supabase
      .from('buyer_phone_verifications')
      .delete()
      .lt('created_at', cutoffIso)
      .select('id');
    if (bvErr) throw new Error(`Buyer phone verification purge failed: ${bvErr.message}`);
    buyerVerificationsPurged = Array.isArray(purgedVerifications) ? purgedVerifications.length : 0;

    // 4. Prune expired rate limit buckets
    const { data: prunedBuckets, error: rlErr } = await supabase
      .from('rate_limit_buckets')
      .delete()
      .lt('reset_at', nowIso)
      .select('key');
    if (rlErr) throw new Error(`Rate limit bucket prune failed: ${rlErr.message}`);
    rateLimitBucketsPruned = Array.isArray(prunedBuckets) ? prunedBuckets.length : 0;

    // 5. Prune expired ephemeral step-up grants & TOTP replay guard rows (preserves immutable security_audit_log)
    if (typeof supabase.rpc === 'function') {
      const { data: secCleanup } = await supabase.rpc('cleanup_expired_security_grants');
      const secRow = Array.isArray(secCleanup) ? secCleanup[0] : secCleanup;
      if (secRow) {
        securityGrantsPruned = Number(secRow.step_up_grants_deleted || 0);
        totpReplayKeysPruned = Number(secRow.totp_replay_keys_deleted || 0);
      }
    }
  } catch (err: any) {
    await sendSystemAlert({
      type: 'SYSTEM_FAILURE',
      severity: 'CRITICAL',
      title: 'Automated Retention Cleanup Job Failed (Fail Closed)',
      details: { error: err?.message || 'Unknown cleanup error' },
    }).catch(() => {});
    throw err;
  }

  logInfo('RETENTION_CLEANUP_COMPLETED', {
    expiredIpRowsScrubbed,
    refundDataRowsScrubbed,
    evidenceFilesPurged,
    evidenceFilesPreservedForHold,
    whatsappLogsPurged,
    buyerVerificationsPurged,
    rateLimitBucketsPruned,
    securityGrantsPruned,
    totpReplayKeysPruned,
  });

  return {
    timestamp: nowIso,
    expiredIpRowsScrubbed,
    refundDataRowsScrubbed,
    evidenceFilesPurged,
    evidenceFilesPreservedForHold,
    whatsappLogsPurged,
    buyerVerificationsPurged,
    rateLimitBucketsPruned,
    securityGrantsPruned,
    totpReplayKeysPruned,
  };
}
