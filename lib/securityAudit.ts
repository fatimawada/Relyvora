/**
 * Security Audit Logging & Branded Security Email Notifications
 *
 * Security invariants:
 * - Strictly strips any plaintext passwords, OTPs, TOTP secrets, QR URIs, access tokens,
 *   refresh tokens, or session cookies before persisting or logging.
 * - Hashes IP addresses via HMAC-SHA256 for privacy minimisation.
 * - Persists append-only security events into `public.security_audit_log` (when migrated)
 *   and always emits structured sanitized JSON logs.
 * - Sends branded Relyvora security emails via Resend for password changes, MFA changes,
 *   and recovery requests without ever including credentials or secrets.
 */

import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceSupabase } from './supabaseServer';
import { logInfo, logWarn } from './logger';

export type SecurityAuditEventType =
  | 'AUTH_LOGIN_SUCCESS'
  | 'AUTH_LOGIN_FAILED'
  | 'AUTH_SIGNUP_INITIATED'
  | 'AUTH_PASSWORD_SET'
  | 'AUTH_PASSWORD_CHANGED'
  | 'AUTH_PASSWORD_RECOVERY_REQUESTED'
  | 'AUTH_PASSWORD_RECOVERY_COMPLETED'
  | 'MFA_ENROLLED'
  | 'MFA_CHALLENGE_SUCCESS'
  | 'MFA_CHALLENGE_FAILED'
  | 'MFA_REMOVED'
  | 'MFA_RECOVERY_REQUESTED'
  | 'STEP_UP_ISSUED'
  | 'STEP_UP_DENIED'
  | 'STEP_UP_CONSUMED'
  | 'SESSION_REVOKED_ALL'
  | 'SESSION_REVOKED_OTHERS'
  | 'EMAIL_CHANGE_REQUESTED'
  | 'PHONE_CHANGE_REQUESTED'
  | 'SETTLEMENT_CHANGE_BLOCKED_UNAUTH'
  | 'UNAUTHORIZED_ACCESS_REJECTED';

export interface SecurityAuditInput {
  userId?: string | null;
  vendorId?: string | null;
  actorRole: 'SELLER' | 'ADMIN' | 'SYSTEM' | 'ANONYMOUS';
  eventType: SecurityAuditEventType;
  status: 'SUCCESS' | 'DENIED' | 'FAILED';
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
  supabaseClient?: SupabaseClient;
}

const FORBIDDEN_KEY_PATTERN =
  /password|otp|token|secret|qr|code|cookie|authorization|bearer|hash|salt|pepper|key|bvn|nin|dob|date_?of_?birth|nuban|account_?number|phone|email|address|totp|jwt|pin|cvv|card/i;

function scrubSensitiveStringValue(raw: string, maxLen: number): string {
  const trimmed = raw.slice(0, maxLen);
  // Redact JWTs, otpauth URIs, or standalone 11-digit BVN/NIN numbers even if placed under a benign key
  if (/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/.test(trimmed)) {
    return '[redacted_jwt]';
  }
  if (/otpauth:\/\//i.test(trimmed)) {
    return '[redacted_otpauth]';
  }
  return trimmed.replace(/\b\d{11}\b/g, '[redacted_11d]');
}

export function sanitizeSecurityMetadata(
  input?: Record<string, unknown>
): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (FORBIDDEN_KEY_PATTERN.test(k)) {
      continue;
    }
    if (v === null || v === undefined) {
      clean[k] = null;
    } else if (typeof v === 'string') {
      clean[k] = scrubSensitiveStringValue(v, 180);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 10).map((item) =>
        typeof item === 'string'
          ? scrubSensitiveStringValue(item, 80)
          : typeof item === 'number' || typeof item === 'boolean'
            ? item
            : '[redacted]'
      );
    }
  }
  return clean;
}

export function hashSecurityIp(ip?: string | null): string | null {
  const trimmed = String(ip || '').trim();
  if (!trimmed || trimmed === 'unknown') return null;
  const secret =
    process.env.RISK_HASH_SALT ||
    process.env.RELEASE_CODE_PEPPER ||
    'relyvora-sandbox-audit-salt';
  return crypto.createHmac('sha256', secret).update(trimmed).digest('hex').slice(0, 32);
}

export function summarizeUserAgent(ua?: string | null): string | null {
  const raw = String(ua || '').trim();
  if (!raw) return null;
  const browser = /Edg\//i.test(raw)
    ? 'Edge'
    : /Chrome\//i.test(raw)
      ? 'Chrome'
      : /Firefox\//i.test(raw)
        ? 'Firefox'
        : /Safari\//i.test(raw)
          ? 'Safari'
          : 'Browser';
  const os = /iPhone|iPad|iOS/i.test(raw)
    ? 'iOS'
    : /Android/i.test(raw)
      ? 'Android'
      : /Windows/i.test(raw)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(raw)
          ? 'macOS'
          : /Linux/i.test(raw)
            ? 'Linux'
            : 'Device';
  return `${browser} on ${os}`;
}

export async function recordSecurityAuditEvent(input: SecurityAuditInput): Promise<void> {
  const safeMeta = sanitizeSecurityMetadata(input.metadata);
  const ipHash = hashSecurityIp(input.ipAddress);
  const uaSummary = summarizeUserAgent(input.userAgent);

  const emitLog = input.status === 'SUCCESS' ? logInfo : logWarn;
  emitLog(input.eventType, {
    actorRole: input.actorRole,
    status: input.status,
    userId: input.userId || null,
    vendorId: input.vendorId || null,
    ipHash,
    uaSummary,
    ...safeMeta,
  });

  try {
    const db = input.supabaseClient || getServiceSupabase();
    await db.from('security_audit_log').insert({
      user_id: input.userId || null,
      vendor_id: input.vendorId || null,
      actor_role: input.actorRole,
      event_type: input.eventType,
      status: input.status,
      ip_hash: ipHash,
      user_agent_summary: uaSummary,
      metadata: safeMeta,
    });
  } catch {
    // Gracefully fall back to structured logs if security_audit_log migration is not yet applied
  }
}

export async function fetchRecentSecurityActivity(
  userId: string,
  limit = 12,
  supabaseClient?: SupabaseClient
): Promise<
  Array<{
    id: string;
    eventType: string;
    status: string;
    deviceSummary: string | null;
    createdAt: string;
  }>
> {
  try {
    const db = supabaseClient || getServiceSupabase();
    const { data, error } = await db
      .from('security_audit_log')
      .select('id, event_type, status, user_agent_summary, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data.map((row: any) => ({
      id: String(row.id),
      eventType: String(row.event_type),
      status: String(row.status),
      deviceSummary: row.user_agent_summary ? String(row.user_agent_summary) : null,
      createdAt: String(row.created_at),
    }));
  } catch {
    return [];
  }
}

export interface SecurityNotificationParams {
  toEmail: string;
  subject: string;
  heading: string;
  bodyParagraph: string;
  actionNote?: string;
}

export async function sendSecurityNotificationEmail(
  params: SecurityNotificationParams
): Promise<{ sent: boolean }> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail =
    (process.env.RESEND_FROM_EMAIL || '').trim() || 'Relyvora <no-reply@relyvora.com>';
  const to = params.toEmail.trim().toLowerCase();

  if (!to || !apiKey) {
    return { sent: false };
  }

  const timestampWat = new Date().toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Security Notice</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">${params.heading}</h2>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#5A6880;">${params.bodyParagraph}</p>
          <div style="margin:0 0 16px;padding:12px 16px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;font-size:12px;color:#0A1B3D;">
            <strong>Time (WAT):</strong> ${timestampWat}
          </div>
          <p style="margin:0;font-size:13px;line-height:1.6;color:#5A6880;">
            ${params.actionNote || 'If you did not make this change, sign out of all devices immediately and contact support@relyvora.com.'}
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #E2E7EF;background-color:#F4F6F9;font-size:11px;color:#5A6880;">
          Relyvora Technologies Limited (RC 9982218) · Security Support: support@relyvora.com
        </td>
      </tr>
    </table>
  </body>
</html>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject: params.subject,
        html,
      }),
    });
    return { sent: res.ok };
  } catch {
    return { sent: false };
  }
}
