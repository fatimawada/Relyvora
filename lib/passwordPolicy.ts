/**
 * Authoritative Password Security Policy (Client & Server)
 *
 * Standards:
 * - Minimum 15 characters (supports memorable passphrases and password managers).
 * - Maximum 72 UTF-8 bytes (empirically verified Supabase GoTrue bcrypt limit — never silently truncated).
 * - No arbitrary mandatory uppercase/number/symbol composition rules.
 * - Rejects known compromised / commonly breached passwords, sequential patterns, and account-specific terms.
 * - Never logs plaintext passwords.
 */

export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_UTF8_BYTES = 72;

// Curated subset of high-frequency breached / weak passphrases and patterns (lowercased, stripped of spaces)
const COMPROMISED_PASSWORD_LIST = new Set<string>([
  'password1234567',
  'password12345678',
  'password123456789',
  '123456789012345',
  '1234567890123456',
  '12345678901234567890',
  '000000000000000',
  '111111111111111',
  'qwertyuiopasdfg',
  'qwertyuiopasdfgh',
  'qwertyuiop12345',
  'qwerty123456789',
  'iloveyouforever',
  'letmein12345678',
  'welcome12345678',
  'admin1234567890',
  'relyvora1234567',
  'relyvora12345678',
  'relyvoranigeria',
  'relyvorapassword',
  'correcthorsebatterystaple',
  'thisismypassword',
  'changeme1234567',
  'abcdef123456789',
  'abcdefghijklmno',
  'abcdefghijklmnop',
  'lagosnigeria123',
  'nigeria12345678',
  'mysecretpassword',
  'supersecretpassword',
]);

export type PasswordStrengthTier = 'weak' | 'fair' | 'strong' | 'very_strong';

export interface PasswordPolicyResult {
  valid: boolean;
  utf8Bytes: number;
  length: number;
  strength: PasswordStrengthTier;
  score: number; // 0..4
  errors: string[];
  feedback: string;
}

export function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function normalizeForCompromisedCheck(value: string): string {
  return value.toLowerCase().replace(/[\s._-]+/g, '');
}

function isRepeatedOrSequential(value: string): boolean {
  const compact = value.replace(/\s+/g, '');
  if (compact.length === 0) return true;
  // Single repeated character or 2-char repeat (e.g. aaaaaaaaaaaaaaa or abababababababa)
  if (/^(.)\1+$/.test(compact) || /^(.{2})\1+$/.test(compact)) {
    return true;
  }
  const uniqueChars = new Set(compact.toLowerCase()).size;
  if (uniqueChars <= 3) {
    return true;
  }
  return false;
}

export function evaluatePasswordPolicy(
  password: string,
  context?: { email?: string | null; storeName?: string | null }
): PasswordPolicyResult {
  const raw = typeof password === 'string' ? password : '';
  const length = raw.length;
  const utf8Bytes = getUtf8ByteLength(raw);
  const errors: string[] = [];

  if (length < PASSWORD_MIN_LENGTH) {
    errors.push(
      `Use at least ${PASSWORD_MIN_LENGTH} characters. A multi-word passphrase works well.`
    );
  }

  if (utf8Bytes > PASSWORD_MAX_UTF8_BYTES) {
    errors.push(
      `Passwords can be up to ${PASSWORD_MAX_UTF8_BYTES} bytes (about 72 standard characters) so every character is verified without truncation.`
    );
  }

  const normalized = normalizeForCompromisedCheck(raw);
  if (length >= PASSWORD_MIN_LENGTH && (COMPROMISED_PASSWORD_LIST.has(normalized) || isRepeatedOrSequential(raw))) {
    errors.push(
      'This password is too common or predictable. Choose a more unique passphrase.'
    );
  }

  const emailLocal = String(context?.email || '')
    .trim()
    .toLowerCase()
    .split('@')[0]
    ?.replace(/[^a-z0-9]/g, '');
  if (
    emailLocal &&
    emailLocal.length >= 5 &&
    normalized.includes(emailLocal) &&
    length < 22
  ) {
    errors.push('Avoid using your email address inside a short password.');
  }

  const storeNormalized = String(context?.storeName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (
    storeNormalized &&
    storeNormalized.length >= 5 &&
    normalized.includes(storeNormalized) &&
    length < 22
  ) {
    errors.push('Avoid using your store name inside a short password.');
  }

  // Strength scoring based on length, character diversity, and passphrase word count (never enforcing arbitrary symbols)
  const uniqueChars = new Set(raw).size;
  const wordCount = raw.trim().split(/\s+/).filter(Boolean).length;
  let score = 0;
  if (length >= 8) score = 1;
  if (length >= PASSWORD_MIN_LENGTH && errors.length === 0) {
    score = 2;
    if (length >= 18 || wordCount >= 3 || uniqueChars >= 12) {
      score = 3;
    }
    if ((length >= 24 || wordCount >= 4) && uniqueChars >= 14) {
      score = 4;
    }
  }

  if (errors.length > 0) {
    score = Math.min(score, 1);
  }

  const strength: PasswordStrengthTier =
    score >= 4
      ? 'very_strong'
      : score === 3
        ? 'strong'
        : score === 2
          ? 'fair'
          : 'weak';

  let feedback = 'Use a passphrase of 15+ characters or a password manager.';
  if (errors.length > 0) {
    feedback = errors[0];
  } else if (strength === 'very_strong') {
    feedback = 'Strong passphrase.';
  } else if (strength === 'strong') {
    feedback = 'Good password strength.';
  } else if (strength === 'fair') {
    feedback = 'Meets minimum length. Adding another word makes it even stronger.';
  }

  return {
    valid: errors.length === 0,
    utf8Bytes,
    length,
    strength,
    score,
    errors,
    feedback,
  };
}
