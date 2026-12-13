/**
 * Provider-Independent Transactional Notification Architecture (Section 11)
 *
 * Channels supported:
 * 1. Meta WhatsApp Cloud API (existing primary channel when approved)
 * 2. Termii Transactional SMS (contingency channel — strictly inactive unless
 *    TERMII_API_KEY + TERMII_SENDER_ID are configured by founder; zero paid activation here)
 * 3. Resend Email (existing seller auth & transactional fallback — NEVER used as proof of phone ownership)
 *
 * Security Guarantees:
 * - Plaintext OTPs and 6-digit delivery release codes are NEVER logged.
 * - Clearly distinguishes genuine provider delivery (`providerMode: 'live_provider'`)
 *   from simulated staging delivery (`providerMode: 'simulated'`).
 * - Preserves purpose-specific verification, expiry, attempt limits, and masked recipient output.
 */

import { maskWhatsappNumber, normalizeWhatsappPhone } from '@/lib/whatsapp';

export type NotificationChannel = 'whatsapp' | 'sms_termii' | 'email_resend' | 'simulated';

export interface TransactionalSmsResult {
  success: boolean;
  channel: NotificationChannel;
  providerMode: 'live_provider' | 'simulated';
  maskedRecipient: string;
  providerMessageId?: string | null;
  error?: string;
}

export function isTermiiSmsConfigured(): boolean {
  return Boolean(
    process.env.TERMII_API_KEY?.trim() &&
      process.env.TERMII_SENDER_ID?.trim() &&
      process.env.TERMII_SMS_ENABLED?.trim().toLowerCase() === 'true'
  );
}

/**
 * Sends a transactional SMS via Termii DND/generic route ONLY when explicitly configured
 * and enabled by the founder. Never logs plaintext codes.
 */
export async function sendTransactionalSmsTermii(params: {
  phone: string;
  message: string;
  purpose: 'buyer_auth_otp' | 'dispute_otp' | 'reissue_otp' | 'release_code' | 'order_update';
}): Promise<TransactionalSmsResult> {
  const normalized = normalizeWhatsappPhone(params.phone);
  const maskedRecipient = maskWhatsappNumber(normalized || params.phone);

  if (!normalized) {
    return {
      success: false,
      channel: 'sms_termii',
      providerMode: 'simulated',
      maskedRecipient,
      error: 'Invalid recipient phone number.',
    };
  }

  if (!isTermiiSmsConfigured()) {
    return {
      success: false,
      channel: 'simulated',
      providerMode: 'simulated',
      maskedRecipient,
      error: 'Termii SMS contingency channel is not configured or enabled.',
    };
  }

  const baseUrl = (process.env.TERMII_BASE_URL || 'https://v3.api.termii.com').replace(/\/+$/, '');
  const apiKey = process.env.TERMII_API_KEY!.trim();
  const senderId = process.env.TERMII_SENDER_ID!.trim();
  // Use 'dnd' channel for Nigerian transactional OTP/release code delivery
  const termiiChannel = (process.env.TERMII_CHANNEL || 'dnd').trim();

  try {
    const res = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: normalized.replace(/^\+/, ''),
        from: senderId,
        sms: params.message,
        type: 'plain',
        channel: termiiChannel,
        api_key: apiKey,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || (json.code && json.code !== 'ok')) {
      return {
        success: false,
        channel: 'sms_termii',
        providerMode: 'live_provider',
        maskedRecipient,
        error: String(json.message || `Termii HTTP ${res.status}`),
      };
    }

    return {
      success: true,
      channel: 'sms_termii',
      providerMode: 'live_provider',
      maskedRecipient,
      providerMessageId: json.message_id ? String(json.message_id) : null,
    };
  } catch (err: any) {
    return {
      success: false,
      channel: 'sms_termii',
      providerMode: 'live_provider',
      maskedRecipient,
      error: String(err?.message || 'Network error calling Termii SMS API'),
    };
  }
}

export function getNotificationChannelStatusSnapshot() {
  return {
    whatsapp: {
      configured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      mode: process.env.NEXT_PUBLIC_PAYMENTS_MODE === 'live' ? 'live_gated' : 'sandbox',
    },
    smsTermii: {
      configured: isTermiiSmsConfigured(),
      requiredEnvVars: ['TERMII_SMS_ENABLED=true', 'TERMII_API_KEY', 'TERMII_SENDER_ID', 'TERMII_CHANNEL=dnd'],
    },
    emailResend: {
      configured: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL),
      note: 'Used for seller authentication and fallback notifications only — never proof of phone ownership.',
    },
  };
}
