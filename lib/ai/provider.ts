/**
 * Provider-Agnostic AI Completion Abstraction for Relyvora AI
 *
 * Supports Gemini (default when GEMINI_API_KEY is set), OpenAI (OPENAI_API_KEY),
 * and Anthropic (ANTHROPIC_API_KEY) via server-side REST calls with strict timeouts
 * and token caps — allowing provider/model switching via env vars without code rewrites.
 *
 * When no provider key is configured or a provider is temporarily unavailable,
 * cleanly falls back to deterministic grounded knowledge responses (never crashes).
 */

import { retrieveRelevantKnowledge, RELYVORA_AI_SYSTEM_PROMPT } from '@/lib/ai/knowledge';

export type AiProviderName = 'gemini' | 'openai' | 'anthropic' | 'knowledge_fallback';

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  userMessage: string;
  history: AiChatTurn[];
  contextSummary: string;
  maxOutputTokens: number;
}

export interface AiTokenUsage {
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  source: 'provider' | 'estimated';
}

export interface AiCompletionResult {
  reply: string;
  provider: AiProviderName;
  model: string;
  usedFallback: boolean;
  fallbackReason?: string;
  estimatedTokens: number;
  tokenUsage: AiTokenUsage;
  suggestedEscalation: boolean;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const PROVIDER_TIMEOUT_MS = 14_000;

export function resolveConfiguredProvider(): { provider: AiProviderName; model: string; apiKey: string | null } {
  const pref = (process.env.RELYVORA_AI_PROVIDER || 'auto').trim().toLowerCase();
  const customModel = (process.env.RELYVORA_AI_MODEL || '').trim();

  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  const anthropicKey = (process.env.ANTHROPIC_API_KEY || '').trim();

  if (pref === 'gemini' || (pref === 'auto' && geminiKey)) {
    if (geminiKey) return { provider: 'gemini', model: customModel || DEFAULT_GEMINI_MODEL, apiKey: geminiKey };
  }
  if (pref === 'openai' || (pref === 'auto' && openaiKey)) {
    if (openaiKey) return { provider: 'openai', model: customModel || 'gpt-4o-mini', apiKey: openaiKey };
  }
  if (pref === 'anthropic' || (pref === 'auto' && anthropicKey)) {
    if (anthropicKey) return { provider: 'anthropic', model: customModel || 'claude-3-5-haiku-latest', apiKey: anthropicKey };
  }

  return { provider: 'knowledge_fallback', model: 'grounded-kb-v1', apiKey: null };
}

export function buildGroundedFallbackReply(
  userMessage: string,
  contextSummary: string,
  fallbackReason?: string
): AiCompletionResult {
  const articles = retrieveRelevantKnowledge(userMessage, 2);
  const lines: string[] = [];

  if (contextSummary) {
    lines.push(contextSummary);
    lines.push('');
  }

  if (articles.length > 0) {
    lines.push(`**${articles[0].topic}**`);
    lines.push(articles[0].details);
    if (articles[1]) {
      lines.push('');
      lines.push(`**Related — ${articles[1].topic}**`);
      lines.push(articles[1].summary);
    }
  } else {
    lines.push(
      'I can help explain Relyvora seller onboarding, payment links, protection fees (3%, minimum ₦500), dispatch deadlines, delivery release codes, cooling holds, settlements, refunds, disputes, and account security.'
    );
  }

  lines.push('');
  lines.push(
    'If you need account-specific assistance or want a team member to review your case, use **Escalate to human support** below to log a tracked support ticket (or email support@relyvora.com).'
  );

  const reply = lines.join('\n');
  const est = Math.ceil((userMessage.length + reply.length) / 4);
  return {
    reply,
    provider: 'knowledge_fallback',
    model: 'grounded-kb-v1',
    usedFallback: true,
    ...(fallbackReason ? { fallbackReason } : {}),
    estimatedTokens: est,
    tokenUsage: {
      promptTokens: Math.ceil(userMessage.length / 4),
      outputTokens: Math.ceil(reply.length / 4),
      thoughtTokens: 0,
      totalTokens: est,
      source: 'estimated',
    },
    suggestedEscalation: true,
  };
}

function classifyProviderError(err: any): string {
  if (err?.name === 'AbortError') return 'provider_timeout';
  const msg = String(err?.message || '');
  if (/HTTP 402\b/.test(msg)) return 'insufficient_credits';
  if (/HTTP 429\b/.test(msg)) return 'quota_exhausted';
  if (/HTTP 5\d\d\b/.test(msg)) return 'provider_outage';
  return 'provider_error';
}

async function callGemini(
  apiKey: string,
  model: string,
  systemText: string,
  history: AiChatTurn[],
  userMessage: string,
  maxOutputTokens: number
): Promise<{ text: string; usage: AiTokenUsage }> {
  const contents = [
    ...history.map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  // Explicitly disable external search grounding / paid tools (no `tools` field).
  // Use Gemini 3.5 minimal thinking with includeThoughts: false for fast, predictable cost and clean multi-turn history.
  const payload = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: {
      maxOutputTokens,
      temperature: 0.2,
      thinkingConfig: {
        thinkingLevel: 'minimal',
        includeThoughts: false,
      },
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = await res.json();
    const parts: any[] = Array.isArray(json?.candidates?.[0]?.content?.parts)
      ? json.candidates[0].content.parts
      : [];
    // Never leak internal reasoning/thought parts to customers
    const text = parts
      .filter((p) => !p?.thought && typeof p?.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

    if (!text) throw new Error('Gemini returned empty completion');

    const meta = json?.usageMetadata;
    const promptTokens = Number(meta?.promptTokenCount) || 0;
    const outputTokens = Number(meta?.candidatesTokenCount) || 0;
    const thoughtTokens = Number(meta?.thoughtsTokenCount) || 0;
    const reportedTotal = Number(meta?.totalTokenCount) || promptTokens + outputTokens + thoughtTokens;
    const hasProviderUsage = reportedTotal > 0;
    const fallbackTotal = Math.ceil((userMessage.length + text.length) / 4);

    return {
      text,
      usage: hasProviderUsage
        ? {
            promptTokens,
            outputTokens,
            thoughtTokens,
            totalTokens: reportedTotal,
            source: 'provider',
          }
        : {
            promptTokens: Math.ceil(userMessage.length / 4),
            outputTokens: Math.ceil(text.length / 4),
            thoughtTokens: 0,
            totalTokens: fallbackTotal,
            source: 'estimated',
          },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAi(
  apiKey: string,
  model: string,
  systemText: string,
  history: AiChatTurn[],
  userMessage: string,
  maxOutputTokens: number
): Promise<{ text: string; tokens: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: maxOutputTokens,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemText },
          ...history.map((h) => ({ role: h.role, content: h.content })),
          { role: 'user', content: userMessage },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const json = await res.json();
    const text = String(json?.choices?.[0]?.message?.content || '').trim();
    const tokens = Number(json?.usage?.total_tokens) || Math.ceil((userMessage.length + text.length) / 4);
    if (!text) throw new Error('OpenAI returned empty completion');
    return { text, tokens };
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(
  apiKey: string,
  model: string,
  systemText: string,
  history: AiChatTurn[],
  userMessage: string,
  maxOutputTokens: number
): Promise<{ text: string; tokens: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: maxOutputTokens,
        temperature: 0.2,
        system: systemText,
        messages: [
          ...history.map((h) => ({ role: h.role, content: h.content })),
          { role: 'user', content: userMessage },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const json = await res.json();
    const text = String(json?.content?.[0]?.text || '').trim();
    const tokens =
      (Number(json?.usage?.input_tokens) || 0) + (Number(json?.usage?.output_tokens) || 0) ||
      Math.ceil((userMessage.length + text.length) / 4);
    if (!text) throw new Error('Anthropic returned empty completion');
    return { text, tokens };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateAiAssistantReply(req: AiCompletionRequest): Promise<AiCompletionResult> {
  const resolved = resolveConfiguredProvider();
  if (!resolved.apiKey || resolved.provider === 'knowledge_fallback') {
    return buildGroundedFallbackReply(req.userMessage, req.contextSummary);
  }

  const articles = retrieveRelevantKnowledge(req.userMessage, 4);
  const knowledgeBlock = articles
    .map((a) => `### ${a.topic}\n${a.details}`)
    .join('\n\n');

  const systemText = [
    RELYVORA_AI_SYSTEM_PROMPT,
    '',
    '--- AUTHORIZED KNOWLEDGE BASE ---',
    knowledgeBlock,
    ...(req.contextSummary
      ? ['', '--- AUTHORIZED READ-ONLY CONTEXT (MINIMIZED, NO PII) ---', req.contextSummary]
      : []),
  ].join('\n');

  try {
    let text = '';
    let usage: AiTokenUsage;
    if (resolved.provider === 'gemini') {
      const out = await callGemini(resolved.apiKey, resolved.model, systemText, req.history, req.userMessage, req.maxOutputTokens);
      text = out.text;
      usage = out.usage;
    } else if (resolved.provider === 'openai') {
      const out = await callOpenAi(resolved.apiKey, resolved.model, systemText, req.history, req.userMessage, req.maxOutputTokens);
      text = out.text;
      usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: out.tokens, source: 'provider' };
    } else {
      const out = await callAnthropic(resolved.apiKey, resolved.model, systemText, req.history, req.userMessage, req.maxOutputTokens);
      text = out.text;
      usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: out.tokens, source: 'provider' };
    }

    const suggestEsc = /support|dispute|human|ticket|review|escalate/i.test(text);
    return {
      reply: text,
      provider: resolved.provider,
      model: resolved.model,
      usedFallback: false,
      estimatedTokens: usage.totalTokens,
      tokenUsage: usage,
      suggestedEscalation: suggestEsc,
    };
  } catch (err: any) {
    // Graceful, grounded fallback on timeout, quota exhaustion (429), insufficient credits (402), or outage (5xx)
    return buildGroundedFallbackReply(req.userMessage, req.contextSummary, classifyProviderError(err));
  }
}
