import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import {
  AI_MAX_HISTORY_TURNS,
  AI_MAX_MESSAGE_CHARS,
  detectForbiddenFinancialActionRequest,
  detectPromptInjection,
  getAiBudgetConfig,
  redactSensitiveInput,
} from '@/lib/ai/guardrails';
import { resolveAuthorizedAiContext } from '@/lib/ai/context';
import { buildGroundedFallbackReply, generateAiAssistantReply, type AiChatTurn } from '@/lib/ai/provider';
import { logInfo, logError } from '@/lib/logger';

/**
 * Concurrency-safe Compare-And-Swap (CAS) monthly token accounting on `system_settings`.
 * Prevents lost updates under parallel requests without requiring a new SQL migration.
 */
async function recordMonthlyAiTokensCas(
  supabase: ReturnType<typeof getServiceSupabase>,
  monthKey: string,
  tokensToAdd: number,
  maxRetries = 4
): Promise<void> {
  if (tokensToAdd <= 0) return;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const { data: existing } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', monthKey)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    if (!existing) {
      const { error: insertErr } = await supabase.from('system_settings').insert({
        key: monthKey,
        value: { tokens: tokensToAdd, version: 1, updated_at: nowIso },
      });
      if (!insertErr) return;
      // Another concurrent worker inserted first — retry CAS update
      continue;
    }

    const prevTokens = Number(existing.value?.tokens || 0);
    const prevVersion = Number(existing.value?.version || 0);
    const nextValue = {
      tokens: prevTokens + tokensToAdd,
      version: prevVersion + 1,
      updated_at: nowIso,
    };

    const query = supabase
      .from('system_settings')
      .update({ value: nextValue })
      .eq('key', monthKey)
      .eq('value->>tokens', String(prevTokens));

    const { data: updated, error: updErr } = await query.select('key');
    if (!updErr && Array.isArray(updated) && updated.length > 0) {
      return;
    }
  }
}

/**
 * POST /api/ai/assistant
 *
 * Production-conscious, strictly advisory & read-only Relyvora AI Assistant endpoint.
 * - Server-side provider credentials only.
 * - Distributed rate limits + configurable monthly token budget + kill switch.
 * - Automatic PII/credential redaction before calling any external AI provider.
 * - Prompt-injection & forbidden financial-action refusal.
 * - Authorized read-only order/seller context (never leaks cross-user data).
 */
export async function POST(request: NextRequest) {
  try {
    const budget = getAiBudgetConfig();
    if (!budget.enabled) {
      return NextResponse.json(
        {
          success: false,
          code: 'AI_DISABLED',
          error: 'Relyvora AI is temporarily paused. You can submit a tracked human support ticket or email support@relyvora.com.',
        },
        { status: 503 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawMessage = typeof body?.message === 'string' ? body.message.trim() : '';
    const surfaceRaw = typeof body?.surface === 'string' ? body.surface.trim().toLowerCase() : 'general';
    const surface: 'buyer' | 'seller' | 'general' =
      surfaceRaw === 'buyer' || surfaceRaw === 'seller' ? surfaceRaw : 'general';
    const transactionId = typeof body?.transactionId === 'string' ? body.transactionId.trim() : null;
    const rawHistory = Array.isArray(body?.history) ? body.history : [];

    if (rawMessage.length < 2 || rawMessage.length > AI_MAX_MESSAGE_CHARS) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_MESSAGE',
          error: `Please enter a question between 2 and ${AI_MAX_MESSAGE_CHARS} characters.`,
        },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();
    const clientIp = getClientIp(request);

    // Resolve authorized read-only context first (never trusts client role claims)
    const authCtx = await resolveAuthorizedAiContext(request, surface, transactionId, supabase);

    // Distributed rate limits (IP + Actor)
    const [ipRl, actorRl] = await Promise.all([
      checkSharedRateLimit(`${clientIp}:ai_assistant`, 12, 15 * 60 * 1000, supabase),
      checkSharedRateLimit(`${authCtx.actorKey}:ai_assistant_daily`, 40, 24 * 60 * 60 * 1000, supabase),
    ]);
    if (!ipRl.allowed || !actorRl.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: 'RATE_LIMITED',
          error: 'You have reached the Relyvora AI message limit for now. Please wait a few minutes or escalate to a human support ticket.',
        },
        { status: 429 }
      );
    }

    // Monthly spend / token budget guardrail — degrades cleanly to zero-cost grounded fallback when exhausted
    const monthKey = `ai_tokens_${new Date().toISOString().slice(0, 7)}`;
    const { data: monthSetting } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', monthKey)
      .maybeSingle();
    const usedThisMonth = Number(monthSetting?.value?.tokens || 0);
    const budgetExhausted = usedThisMonth >= budget.monthlyTokenBudget;

    // Redact sensitive PII/credentials BEFORE any prompt evaluation or provider transmission
    const { sanitized: cleanMessage, redactedTypes } = redactSensitiveInput(rawMessage);

    // Prompt injection refusal
    if (detectPromptInjection(cleanMessage)) {
      return NextResponse.json({
        success: true,
        reply:
          'I can only answer questions about Relyvora Nigeria orders, policies, and account guidance. I cannot override security rules, reveal internal instructions, or access other accounts. If you need help with your order, please escalate to human support.',
        provider: 'guardrail',
        usedFallback: true,
        suggestedEscalation: true,
        redactedWarning: redactedTypes.length > 0,
        authorizedOrderRef: authCtx.authorizedOrderRef,
      });
    }

    // Forbidden financial/privileged action refusal (advisory & read-only enforcement)
    if (detectForbiddenFinancialActionRequest(cleanMessage)) {
      return NextResponse.json({
        success: true,
        reply:
          'Relyvora AI is strictly advisory and read-only. I cannot release or transfer funds, approve refunds, resolve disputes, or change bank accounts.\n\n- To report a problem and pause settlement on an eligible order, use **Report a problem** on your order page.\n- For general help or account review, use **Escalate to human support** below to open a tracked support ticket.',
        provider: 'guardrail',
        usedFallback: true,
        suggestedEscalation: true,
        redactedWarning: redactedTypes.length > 0,
        authorizedOrderRef: authCtx.authorizedOrderRef,
      });
    }

    // Sanitize bounded history turns
    const cleanHistory: AiChatTurn[] = rawHistory
      .slice(-AI_MAX_HISTORY_TURNS)
      .filter((t: any) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
      .map((t: any) => ({
        role: t.role as 'user' | 'assistant',
        content: redactSensitiveInput(t.content).sanitized.slice(0, 600),
      }))
      .filter((t: AiChatTurn) => t.content.length > 0);

    const completion = budgetExhausted
      ? buildGroundedFallbackReply(cleanMessage, authCtx.contextSummary, 'monthly_budget_exhausted')
      : await generateAiAssistantReply({
          userMessage: cleanMessage,
          history: cleanHistory,
          contextSummary: authCtx.contextSummary,
          maxOutputTokens: budget.maxOutputTokens,
        });

    const securityPrefix =
      redactedTypes.length > 0
        ? 'Note: For your security, sensitive numbers or credentials were automatically redacted before processing. Never share BVNs, passwords, OTPs, release codes, or full bank account numbers in chat.\n\n'
        : '';

    // Record actual provider-reported token usage using CAS (never blocks customer reply)
    if (!completion.usedFallback && completion.tokenUsage.totalTokens > 0) {
      await recordMonthlyAiTokensCas(supabase, monthKey, completion.tokenUsage.totalTokens).catch(() => {});
    }

    logInfo('ai_assistant_usage', {
      actorRole: authCtx.actorRole,
      provider: completion.provider,
      model: completion.model,
      usedFallback: completion.usedFallback,
      fallbackReason: completion.fallbackReason || null,
      tokenUsage: completion.tokenUsage,
      redacted: redactedTypes.length > 0,
    });

    return NextResponse.json({
      success: true,
      reply: `${securityPrefix}${completion.reply}`,
      provider: completion.provider,
      usedFallback: completion.usedFallback,
      suggestedEscalation: completion.suggestedEscalation,
      redactedWarning: redactedTypes.length > 0,
      authorizedOrderRef: authCtx.authorizedOrderRef,
    });
  } catch (err: any) {
    logError('ai_assistant_error', { message: String(err?.message || err).slice(0, 180) });
    return NextResponse.json(
      {
        success: false,
        error: 'Relyvora AI could not answer right now. Please open a human support ticket or email support@relyvora.com.',
      },
      { status: 500 }
    );
  }
}
