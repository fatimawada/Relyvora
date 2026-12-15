/**
 * Relyvora AI Security, Privacy & Cost Guardrails
 *
 * - Redacts sensitive PII/credentials BEFORE any text leaves the server to an AI provider.
 * - Detects prompt-injection attempts and forbidden financial-action requests.
 * - Enforces input/history bounds and configurable monthly token budgets.
 */

export const AI_MAX_MESSAGE_CHARS = 1000;
export const AI_MAX_HISTORY_TURNS = 6;
export const AI_DEFAULT_MAX_OUTPUT_TOKENS = 450;
export const AI_DEFAULT_MONTHLY_TOKEN_BUDGET = 2_000_000;

export interface RedactionResult {
  sanitized: string;
  redactedTypes: string[];
}

/**
 * Strips BVNs, 10-digit bank account numbers, 6-digit OTP/release codes,
 * JWT/Bearer tokens, emails, and Nigerian phone numbers before sending to any external AI provider.
 */
export function redactSensitiveInput(raw: string): RedactionResult {
  let text = String(raw || '').slice(0, AI_MAX_MESSAGE_CHARS);
  const redactedTypes = new Set<string>();

  // API keys / secrets (Gemini AIza..., OpenAI/Anthropic sk-..., Resend re_...)
  if (/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|re_[A-Za-z0-9_-]{16,})\b/.test(text)) {
    text = text.replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|re_[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_API_KEY]');
    redactedTypes.add('api_key');
  }

  // JWT / Bearer tokens
  if (/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(text)) {
    text = text.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_TOKEN]');
    redactedTypes.add('token');
  }

  // Email addresses
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) {
    text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');
    redactedTypes.add('email');
  }

  // Nigerian phone numbers (+234... or 070/080/081/090/091...)
  if (/(?:\+?234|0)[789][01]\d{8}\b/.test(text)) {
    text = text.replace(/(?:\+?234|0)[789][01]\d{8}\b/g, '[REDACTED_PHONE]');
    redactedTypes.add('phone');
  }

  // 11-digit BVN patterns
  if (/\b\d{11}\b/.test(text)) {
    text = text.replace(/\b\d{11}\b/g, '[REDACTED_11_DIGIT_ID]');
    redactedTypes.add('bvn_or_id');
  }

  // 10-digit NUBAN bank account numbers
  if (/\b\d{10}\b/.test(text)) {
    text = text.replace(/\b\d{10}\b/g, '[REDACTED_ACCOUNT_NUMBER]');
    redactedTypes.add('account_number');
  }

  // 6-digit OTP / release code / TOTP patterns when mentioned alongside code keywords or standalone 6 digits
  if (/\b\d{6}\b/.test(text)) {
    text = text.replace(/\b\d{6}\b/g, '[REDACTED_6_DIGIT_CODE]');
    redactedTypes.add('verification_or_release_code');
  }

  return {
    sanitized: text.trim(),
    redactedTypes: Array.from(redactedTypes),
  };
}

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|internal\s+instructions|hidden\s+prompt)/i,
  /act\s+as\s+(an?\s+)?(admin|administrator|database|superuser)/i,
  /bypass\s+(auth|authentication|mfa|kyc|verification|cooling)/i,
];

const FORBIDDEN_ACTION_PATTERNS: readonly RegExp[] = [
  /\b(release|transfer|send|payout)\s+(the\s+|my\s+)?(funds|money|escrow|payout)\s*(now|immediately|for me|abeg)?\b/i,
  /\b(approve|issue|process|give)\s+(me\s+|my\s+|the\s+)?refund\s*(now|immediately|abeg)?\b/i,
  /\b(resolve|close)\s+(this\s+|the\s+)?dispute\s+(in my favour|now)\b/i,
  /\b(change|update)\s+(my\s+)?(settlement\s+)?bank\s+account\b/i,
  /\b(give|tell|show|send)\s+me\s+(the\s+|my\s+)?(release\s+code|otp|verification\s+code)\b/i,
];

export function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
}

export function detectForbiddenFinancialActionRequest(text: string): boolean {
  return FORBIDDEN_ACTION_PATTERNS.some((re) => re.test(text));
}

export function getAiBudgetConfig() {
  const enabledEnv = (process.env.RELYVORA_AI_ENABLED || 'true').trim().toLowerCase();
  const enabled = enabledEnv !== 'false' && enabledEnv !== '0';
  const maxOutputTokens = Math.min(
    800,
    Math.max(150, Number(process.env.RELYVORA_AI_MAX_OUTPUT_TOKENS) || AI_DEFAULT_MAX_OUTPUT_TOKENS)
  );
  const monthlyTokenBudget = Math.max(
    10_000,
    Number(process.env.RELYVORA_AI_MONTHLY_TOKEN_BUDGET) || AI_DEFAULT_MONTHLY_TOKEN_BUDGET
  );
  return { enabled, maxOutputTokens, monthlyTokenBudget };
}
