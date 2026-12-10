'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Mail,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { formatShortOrderRef } from '@/lib/dateFormat';
import { SUPPORT_CATEGORIES, type SupportTicketCategory } from '@/lib/supportTicketConstants';
import { supabase } from '@/lib/supabase';

export interface RelyvoraAiDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  surface: 'buyer' | 'seller';
  orderId?: string | null;
  itemName?: string | null;
  /** Optional callback to open the full human support modal directly */
  onOpenHumanSupport?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedEscalation?: boolean;
}

const BUYER_SUGGESTIONS = [
  'How does the 6-digit delivery release code work?',
  'When can I open a formal dispute?',
  'How are protection fees calculated?',
  'How do refunds work if an order is cancelled or disputed?',
];

const SELLER_SUGGESTIONS = [
  'What are the dispatch deadlines and proof requirements?',
  'How do cooling holds and bank settlements work?',
  'Who pays the 3% protection fee?',
  'How do I respond to a buyer dispute?',
];

export function RelyvoraAiDrawer({
  isOpen,
  onClose,
  surface,
  orderId,
  itemName,
  onOpenHumanSupport,
}: RelyvoraAiDrawerProps) {
  const isSeller = surface === 'seller';
  const suggestions = isSeller ? SELLER_SUGGESTIONS : BUYER_SUGGESTIONS;
  const shortRef = orderId ? formatShortOrderRef(orderId) : null;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Human escalation preview-before-submit state
  const [escalationOpen, setEscalationOpen] = useState(false);
  const [escCategory, setEscCategory] = useState<SupportTicketCategory>(
    isSeller ? 'SETTLEMENT_QUESTION' : 'DELIVERY_TRACKING'
  );
  const [escMessage, setEscMessage] = useState('');
  const [escSubmitting, setEscSubmitting] = useState(false);
  const [escError, setEscError] = useState<string | null>(null);
  const [escCreatedRef, setEscCreatedRef] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending, escalationOpen]);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (!isSeller) return {};
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
      return {};
    }
  }, [isSeller]);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isSending) return;

    setErrorMsg(null);
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsSending(true);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ai/assistant', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          message: trimmed,
          surface,
          transactionId: orderId || undefined,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.reply) {
        setErrorMsg(
          json.error ||
            'Relyvora AI could not answer right now. You can escalate to human support below or email support@relyvora.com.'
        );
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: String(json.reply),
          suggestedEscalation: Boolean(json.suggestedEscalation),
        },
      ]);
    } catch {
      setErrorMsg('Network error reaching Relyvora AI. You can open a human support ticket below.');
    } finally {
      setIsSending(false);
    }
  };

  const openEscalationPreview = () => {
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    setEscMessage(lastUserMsg);
    setEscError(null);
    setEscCreatedRef(null);
    setEscalationOpen(true);
  };

  const handleSubmitEscalation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (escMessage.trim().length < 10) {
      setEscError('Please describe your issue in at least 10 characters before submitting.');
      return;
    }
    setEscSubmitting(true);
    setEscError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          category: escCategory,
          subject: shortRef ? `Escalated enquiry (${shortRef})` : 'Escalated support enquiry',
          message: escMessage.trim(),
          transactionId: orderId || undefined,
          actorContext: isSeller ? 'seller' : 'buyer',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 503 || json.code === 'SUPPORT_STORAGE_UNAVAILABLE') {
        setEscError(
          'In-app support ticketing is being activated on this environment. Please email support@relyvora.com with your order reference.'
        );
        return;
      }
      if (!res.ok || !json.success || !json.ticket?.ticket_ref) {
        setEscError(json.error || 'Could not create support ticket right now.');
        return;
      }
      setEscCreatedRef(json.ticket.ticket_ref);
    } catch {
      setEscError('Network error while submitting your support ticket.');
    } finally {
      setEscSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const roleCategories = SUPPORT_CATEGORIES.filter((c) => c.roles.includes(isSeller ? 'SELLER' : 'BUYER'));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="relyvora-ai-title"
      data-testid="relyvora-ai-drawer"
      className="fixed inset-0 z-50 flex justify-end bg-[#0A1B3D]/45 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-surface h-full shadow-2xl border-l border-border flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 bg-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="relyvora-ai-title" className="text-sm font-heading font-semibold text-main truncate">
                Relyvora AI Assistant
              </h2>
              <p className="text-[11px] text-muted truncate">
                Advisory &amp; read-only · Cannot move funds or resolve disputes
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setEscalationOpen(false);
                  setErrorMsg(null);
                }}
                aria-label="Clear conversation"
                title="Clear conversation"
                className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Relyvora AI"
              className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Context Bar */}
        {shortRef && (
          <div className="px-5 py-2.5 bg-site border-b border-border text-[11px] text-muted flex items-center justify-between gap-2">
            <span className="truncate">
              Context: <strong className="text-main">{shortRef}</strong>
              {itemName ? ` · ${itemName}` : ''}
            </span>
            <span className="text-[10px] font-semibold text-accent shrink-0">Read-only</span>
          </div>
        )}

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {messages.length === 0 && !escalationOpen && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-site border border-border space-y-1.5">
                <p className="font-heading font-semibold text-main text-sm">
                  How can I help today?
                </p>
                <p className="text-muted leading-relaxed">
                  Ask about payment links, protection fees (3%, minimum ₦500), dispatch deadlines, delivery release codes, cooling holds, refunds, disputes, or account security. Never share your BVN, password, OTP, or 6-digit release code in chat.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-muted uppercase tracking-wide">
                  Suggested questions
                </p>
                <div className="space-y-2">
                  {suggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendQuestion(q)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl bg-site hover:bg-accent/5 border border-border hover:border-accent/40 text-main font-medium transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[#0A1B3D] text-white'
                    : 'bg-site border border-border text-main'
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}

          {isSending && (
            <div className="flex items-center gap-2 text-muted text-xs">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
              <span>Relyvora AI is reviewing your question...</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Human Support Escalation Preview-Before-Submit */}
          {escalationOpen && (
            <div
              data-testid="ai-human-escalation-card"
              className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading font-semibold text-amber-950 text-xs flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-amber-700" />
                  <span>Review support ticket before sending</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setEscalationOpen(false)}
                  className="text-[11px] text-amber-900 hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <p className="text-[11px] text-amber-900 leading-relaxed">
                Only the message you approve below is sent to Relyvora Human Support—your full AI chat is not automatically shared. Support tickets do not pause order settlement.
              </p>

              {escCreatedRef ? (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Support ticket created: {escCreatedRef}</span>
                  </div>
                  <p className="text-[11px] text-emerald-900">
                    Keep your ticket reference to track replies in Support → My tickets.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmitEscalation} className="space-y-2.5">
                  {escError && (
                    <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] space-y-1.5">
                      <p>{escError}</p>
                      <a
                        href="mailto:support@relyvora.com"
                        className="inline-flex items-center gap-1 font-semibold underline"
                      >
                        <Mail className="w-3 h-3" />
                        <span>Email support@relyvora.com</span>
                      </a>
                    </div>
                  )}
                  <select
                    aria-label="Support topic"
                    value={escCategory}
                    onChange={(e) => setEscCategory(e.target.value as SupportTicketCategory)}
                    className="w-full bg-white border border-amber-300 rounded-xl px-2.5 py-2 text-xs text-main"
                  >
                    {roleCategories.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={3}
                    value={escMessage}
                    onChange={(e) => setEscMessage(e.target.value)}
                    placeholder="Edit the exact message you want to send to human support..."
                    className="w-full bg-white border border-amber-300 rounded-xl p-2.5 text-xs text-main"
                  />
                  <button
                    type="submit"
                    disabled={escSubmitting || escMessage.trim().length < 10}
                    className="w-full py-2 px-3 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {escSubmitting ? 'Sending support ticket...' : 'Confirm & submit human support ticket'}
                  </button>
                </form>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Footer: Human Escalation Link + Input */}
        <div className="p-4 border-t border-border bg-surface space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={openEscalationPreview}
              className="font-semibold text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Escalate to human support</span>
            </button>
            {onOpenHumanSupport ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenHumanSupport();
                }}
                className="text-muted hover:text-main hover:underline cursor-pointer"
              >
                Open Support Tickets
              </button>
            ) : (
              <a href="mailto:support@relyvora.com" className="text-muted hover:text-main hover:underline">
                support@relyvora.com
              </a>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              maxLength={1000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Relyvora AI a question..."
              className="flex-1 bg-site border border-border rounded-xl px-3.5 py-2.5 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
            />
            <button
              type="submit"
              disabled={isSending || input.trim().length < 2}
              aria-label="Send message"
              className="p-2.5 rounded-xl bg-accent hover:opacity-95 text-white disabled:opacity-50 cursor-pointer transition-opacity"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
