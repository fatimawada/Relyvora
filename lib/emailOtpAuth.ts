/**
 * Shared client-side helpers for Relyvora's 6-digit email OTP authentication flow.
 *
 * Security invariants:
 * - Never logs plaintext OTPs or raw auth tokens.
 * - Prevents account enumeration on sign-in by mapping "signups not allowed / user not found"
 *   responses to the exact same neutral verification notice as existing accounts (while
 *   keeping `shouldCreateUser: false` so unknown emails are never auto-registered).
 * - Enforces a 60-second resend cooldown aligned with Supabase Custom SMTP rate limits.
 */

export const OTP_RESEND_COOLDOWN_SECONDS = 60;

export function sanitizeOtpDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 6);
}

export function isNonExistentAccountOtpError(message?: string | null): boolean {
  return /signups not allowed|user not found/i.test(String(message || ''));
}

export function getNeutralSignInOtpNotice(email: string): string {
  return `If a seller account exists for ${email}, we sent a six-digit sign-in code. Check your inbox and spam folder.`;
}

export function extractCooldownSecondsFromError(message?: string | null): number | null {
  const match = String(message || '').match(/after\s+(\d+)\s+second/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 300) : null;
}

export function formatOtpSendError(message?: string | null): string {
  const raw = String(message || '').trim();
  if (/rate limit|too many requests|only request this after/i.test(raw)) {
    const waitSeconds = extractCooldownSecondsFromError(raw);
    return waitSeconds
      ? `Please wait ${waitSeconds} seconds before requesting another verification code.`
      : 'Too many code requests. Please wait a minute before requesting another code.';
  }
  if (/captcha/i.test(raw)) {
    return 'Security verification expired. Please try again.';
  }
  return 'Could not send a verification code right now. Please try again in a moment.';
}

export function formatOtpVerifyError(): string {
  return 'That six-digit code is invalid or expired. Request a new code and try again.';
}
