'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  HelpCircle,
  Loader2,
  Mail,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { formatShortOrderRef, formatWatDateTime } from '@/lib/dateFormat';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  getSupportCategoryLabel,
  type SupportTicketCategory,
  type SupportTicketStatus,
} from '@/lib/supportTicketConstants';
import { supabase } from '@/lib/supabase';

export interface BuyerSupportModalProps {
  isOpen: boolean;
  onClose: () => void;
  actorContext?: 'buyer' | 'seller';
  orderId?: string | null;
  orderStatus?: string | null;
  itemName?: string | null;
  /** Optional callback to switch directly to the formal dispute flow when eligible */
  onOpenDispute?: () => void;
  /** Optional callback to open the advisory Relyvora AI assistant drawer */
  onOpenAiAssistant?: () => void;
}

interface SupportTicketSummary {
  id: string;
  ticket_ref: string;
  requester_role: 'BUYER' | 'SELLER';
  transaction_id: string | null;
  category: SupportTicketCategory;
  subject: string;
  status: SupportTicketStatus;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface SupportTicketMessage {
  id: string;
  sender_role: 'BUYER' | 'SELLER' | 'ADMIN';
  sender_label: string;
  body: string;
  attachment_filename?: string | null;
  created_at: string;
}

const SUPPORT_EMAIL = 'support@relyvora.com';

export function BuyerSupportModal({
  isOpen,
  onClose,
  actorContext = 'buyer',
  orderId,
  orderStatus,
  itemName,
  onOpenDispute,
  onOpenAiAssistant,
}: BuyerSupportModalProps) {
  const isSeller = actorContext === 'seller';
  const roleCategories = useMemo(
    () => SUPPORT_CATEGORIES.filter((c) => c.roles.includes(isSeller ? 'SELLER' : 'BUYER')),
    [isSeller]
  );

  const [activeTab, setActiveTab] = useState<'new' | 'tickets'>('new');
  const [category, setCategory] = useState<SupportTicketCategory>(
    isSeller ? 'DELIVERY_TRACKING' : 'PAYMENT_HELP'
  );
  const [subject, setSubject] = useState('');
  const [messageText, setMessageText] = useState('');
  const [contactInput, setContactInput] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [createdTicket, setCreatedTicket] = useState<{
    id: string;
    ticket_ref: string;
    status: string;
  } | null>(null);

  // My tickets state
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketSummary | null>(null);
  const [ticketMessages, setTicketMessages] = useState<SupportTicketMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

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

  const loadTickets = useCallback(async () => {
    if (!isSeller && !orderId) {
      setTickets([]);
      setTicketsError('Open your order tracking link to view order-linked support tickets.');
      return;
    }
    setTicketsLoading(true);
    setTicketsError(null);
    try {
      const headers = await getAuthHeaders();
      const params = new URLSearchParams();
      if (!isSeller) {
        params.set('context', 'buyer');
        if (orderId) params.set('transactionId', orderId);
      } else if (orderId) {
        params.set('transactionId', orderId);
      }
      const res = await fetch(`/api/support/tickets?${params.toString()}`, {
        credentials: 'include',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 503 || json.code === 'SUPPORT_STORAGE_UNAVAILABLE') {
        setStorageUnavailable(true);
        setTicketsError('In-app ticket history is temporarily unavailable. Use support@relyvora.com below.');
        return;
      }
      if (!res.ok || !json.success) {
        setTicketsError(json.error || 'Could not load your support tickets right now.');
        return;
      }
      setTickets(Array.isArray(json.tickets) ? json.tickets : []);
    } catch {
      setTicketsError('Network error while loading support tickets.');
    } finally {
      setTicketsLoading(false);
    }
  }, [getAuthHeaders, isSeller, orderId]);

  const loadTicketThread = useCallback(
    async (ticket: SupportTicketSummary) => {
      setSelectedTicket(ticket);
      setThreadLoading(true);
      setReplyError(null);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(`/api/support/tickets/${encodeURIComponent(ticket.id)}`, {
          credentials: 'include',
          headers,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          setReplyError(json.error || 'Could not open this support ticket.');
          return;
        }
        if (json.ticket) setSelectedTicket(json.ticket);
        setTicketMessages(Array.isArray(json.messages) ? json.messages : []);
      } catch {
        setReplyError('Network error while loading ticket messages.');
      } finally {
        setThreadLoading(false);
      }
    },
    [getAuthHeaders]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen && activeTab === 'tickets') {
      loadTickets();
    }
  }, [isOpen, activeTab, loadTickets]);

  if (!isOpen) return null;

  const shortRef = orderId ? formatShortOrderRef(orderId) : null;
  const fallbackSubject = shortRef
    ? `Relyvora Order Support — ${shortRef}`
    : isSeller
      ? 'Relyvora Seller Support Enquiry'
      : 'Relyvora Buyer Support Enquiry';

  const fallbackBodyLines = [
    'Hello Relyvora Support,',
    '',
    ...(shortRef ? [`Order Reference: ${shortRef}`] : []),
    ...(itemName ? [`Item: ${itemName}`] : []),
    ...(orderStatus ? [`Current Status: ${orderStatus}`] : []),
    '',
    'My question:',
    messageText.trim() || '[Describe how we can help with your order]',
    '',
    '(Please do not include your private 6-digit release code in support emails.)',
  ];
  const mailtoHref = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(fallbackSubject)}&body=${encodeURIComponent(fallbackBodyLines.join('\n'))}`;

  const copyText = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 2000);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (messageText.trim().length < 10) {
      setSubmitError('Please describe your question in at least 10 characters.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setStorageUnavailable(false);
    try {
      const authHeaders = await getAuthHeaders();
      const fd = new FormData();
      fd.set('category', category);
      fd.set('subject', subject.trim());
      fd.set('message', messageText.trim());
      fd.set('actorContext', isSeller ? 'seller' : 'buyer');
      if (orderId) fd.set('transactionId', orderId);
      if (contactInput.trim()) fd.set('contact', contactInput.trim());
      if (attachment) fd.set('file', attachment);

      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders,
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 503 || json.code === 'SUPPORT_STORAGE_UNAVAILABLE') {
        setStorageUnavailable(true);
        setSubmitError(
          'In-app support ticketing is temporarily unavailable. Use the direct email button below to send your enquiry to support@relyvora.com.'
        );
        return;
      }
      if (!res.ok || !json.success || !json.ticket) {
        setSubmitError(json.error || 'Could not submit your support request right now.');
        return;
      }
      setCreatedTicket(json.ticket);
      setSubject('');
      setMessageText('');
      setAttachment(null);
    } catch {
      setSubmitError('Network error while submitting your support request. You can also email support@relyvora.com.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || replyText.trim().length < 2) return;
    setReplySending(true);
    setReplyError(null);
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(selectedTicket.id)}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: replyText.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setReplyError(json.error || 'Could not send your reply right now.');
        return;
      }
      setReplyText('');
      await loadTicketThread(selectedTicket);
    } catch {
      setReplyError('Network error while sending reply.');
    } finally {
      setReplySending(false);
    }
  };

  const resetForNewTicket = () => {
    setCreatedTicket(null);
    setSubmitError(null);
    setActiveTab('new');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="buyer-support-title"
      data-testid="buyer-support-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A1B3D]/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-3xl max-w-xl w-full overflow-hidden shadow-2xl border border-border max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 bg-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
              <HelpCircle className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="buyer-support-title" className="text-sm sm:text-base font-heading font-semibold text-main truncate">
                Relyvora Support
              </h2>
              <p className="text-[11px] text-muted truncate">
                {isSeller
                  ? 'Seller support tickets · Track replies in-app'
                  : 'No Relyvora account required · General order help'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close support dialog"
            className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-site transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

          {/* Tabs */}
        <div className="px-5 pt-3 border-b border-border flex items-center justify-between gap-2 bg-site/40">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('new');
                setSelectedTicket(null);
              }}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'new'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-main'
              }`}
            >
              New support request
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('tickets');
                setSelectedTicket(null);
              }}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                activeTab === 'tickets'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-main'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>My tickets</span>
            </button>
          </div>
          {onOpenAiAssistant && (
            <button
              type="button"
              onClick={onOpenAiAssistant}
              className="mb-1.5 px-2.5 py-1 rounded-lg bg-accent/10 hover:bg-accent/15 text-accent text-[11px] font-semibold cursor-pointer"
            >
              Ask Relyvora AI
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs flex-1">
          {shortRef && (
            <div className="p-3 rounded-2xl bg-site border border-border flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] text-muted block">Order reference (attached automatically)</span>
                <strong className="text-sm font-heading tabular-nums text-main">{shortRef}</strong>
                {itemName && <span className="text-[11px] text-muted ml-2 truncate">{itemName}</span>}
              </div>
              <button
                type="button"
                onClick={() => copyText(shortRef, setCopiedRef)}
                className="px-2.5 py-1.5 rounded-lg bg-surface border border-border hover:bg-border/30 text-xs font-semibold text-main inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedRef ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5 text-muted" />}
                <span>{copiedRef ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}

          {activeTab === 'new' ? (
            createdTicket ? (
              <div
                data-testid="support-ticket-confirmation"
                className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-heading font-semibold text-emerald-950">
                      Support request logged
                    </h3>
                    <p className="text-xs text-emerald-900 leading-relaxed">
                      Your request has been saved for the Relyvora support team. Keep your ticket reference below.
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-white border border-emerald-200 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] text-emerald-800 block">Ticket reference</span>
                    <strong className="text-base font-heading tabular-nums text-emerald-950">
                      {createdTicket.ticket_ref}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(createdTicket.ticket_ref, setCopiedRef)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-semibold cursor-pointer"
                  >
                    {copiedRef ? 'Copied' : 'Copy ref'}
                  </button>
                </div>
                <p className="text-[11px] text-emerald-900">
                  General support tickets do not pause or change settlement on an order.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCreatedTicket(null);
                      setActiveTab('tickets');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs cursor-pointer"
                  >
                    View my tickets
                  </button>
                  <button
                    type="button"
                    onClick={resetForNewTicket}
                    className="px-3.5 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-950 font-semibold text-xs cursor-pointer"
                  >
                    Submit another request
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitTicket} className="space-y-3.5">
                {submitError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2">
                    <p>{submitError}</p>
                    {storageUnavailable && (
                      <a
                        href={mailtoHref}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white font-semibold text-xs"
                      >
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Email {SUPPORT_EMAIL} instead</span>
                      </a>
                    )}
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="support-category" className="block text-xs font-semibold text-main">
                    Topic
                  </label>
                  <select
                    id="support-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                    className="w-full bg-site border border-border rounded-xl px-3 py-2.5 text-xs text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  >
                    {roleCategories.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="support-subject" className="block text-xs font-semibold text-main">
                    Short summary (optional)
                  </label>
                  <input
                    id="support-subject"
                    type="text"
                    maxLength={140}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="e.g. Question about courier update or transfer confirmation"
                    className="w-full bg-site border border-border rounded-xl px-3 py-2 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="support-message" className="block text-xs font-semibold text-main">
                    How can we help?
                  </label>
                  <textarea
                    id="support-message"
                    rows={4}
                    required
                    minLength={10}
                    maxLength={3000}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Describe your question clearly..."
                    className="w-full bg-site border border-border rounded-xl p-3 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                  <p className="text-[11px] text-muted">
                    Never share your private 6-digit delivery release code in support messages.
                  </p>
                </div>

                {!isSeller && (
                  <div className="space-y-1">
                    <label htmlFor="support-contact" className="block text-xs font-semibold text-main">
                      Phone number or email for follow-up (optional)
                    </label>
                    <input
                      id="support-contact"
                      type="text"
                      maxLength={120}
                      value={contactInput}
                      onChange={(e) => setContactInput(e.target.value)}
                      placeholder="Optional if your order phone is already verified"
                      className="w-full bg-site border border-border rounded-xl px-3 py-2 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="support-attachment" className="block text-xs font-semibold text-main">
                    Attachment (optional screenshot or receipt)
                  </label>
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="support-attachment"
                      className="px-3 py-2 rounded-xl bg-site border border-border hover:bg-border/20 text-xs font-medium text-main inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      <span>{attachment ? attachment.name : 'Choose image or PDF'}</span>
                    </label>
                    <input
                      id="support-attachment"
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      onChange={(e) => setAttachment(e.target.files?.[0] || null)}
                      className="sr-only"
                    />
                    {attachment && (
                      <button
                        type="button"
                        onClick={() => setAttachment(null)}
                        className="text-[11px] text-rose-700 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || messageText.trim().length < 10}
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-opacity disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Submitting request...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" aria-hidden="true" />
                      <span>Submit support ticket</span>
                    </>
                  )}
                </button>
              </form>
            )
          ) : selectedTicket ? (
            /* Ticket thread detail */
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedTicket(null);
                  setTicketMessages([]);
                  setReplyError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back to my tickets</span>
              </button>

              <div className="p-3.5 rounded-2xl bg-site border border-border space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-heading font-bold text-main tabular-nums">
                    {selectedTicket.ticket_ref}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      SUPPORT_STATUS_META[selectedTicket.status]?.badgeClass || 'bg-slate-100 text-slate-800 border-slate-200'
                    }`}
                  >
                    {SUPPORT_STATUS_META[selectedTicket.status]?.label || selectedTicket.status}
                  </span>
                </div>
                <p className="font-semibold text-main">{selectedTicket.subject}</p>
                <p className="text-[11px] text-muted">
                  {getSupportCategoryLabel(selectedTicket.category)} · Updated {formatWatDateTime(selectedTicket.updated_at)}
                </p>
              </div>

              {threadLoading ? (
                <div className="py-6 flex items-center justify-center gap-2 text-muted">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading conversation...</span>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {ticketMessages.map((msg) => {
                    const isAdminMsg = msg.sender_role === 'ADMIN';
                    return (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-2xl border space-y-1 ${
                          isAdminMsg
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                            : 'bg-site border-border text-main'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
                          <strong className={isAdminMsg ? 'text-emerald-900' : 'text-main'}>
                            {msg.sender_label}
                          </strong>
                          <span>{formatWatDateTime(msg.created_at)}</span>
                        </div>
                        <p className="text-xs whitespace-pre-wrap leading-relaxed">{msg.body}</p>
                        {msg.attachment_filename && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const headers = await getAuthHeaders();
                                const r = await fetch(
                                  `/api/support/tickets/${encodeURIComponent(selectedTicket.id)}/attachment?messageId=${encodeURIComponent(msg.id)}`,
                                  { credentials: 'include', headers }
                                );
                                const j = await r.json().catch(() => ({}));
                                if (r.ok && j.signedUrl) {
                                  window.open(j.signedUrl, '_blank', 'noopener,noreferrer');
                                } else {
                                  setReplyError(j.error || 'Could not open attachment.');
                                }
                              } catch {
                                setReplyError('Network error while loading attachment.');
                              }
                            }}
                            className="text-[10px] text-accent hover:underline inline-flex items-center gap-1 pt-0.5 cursor-pointer font-semibold"
                          >
                            <Paperclip className="w-3 h-3" aria-hidden="true" />
                            <span>{msg.attachment_filename} (view private file)</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {replyError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {replyError}
                </div>
              )}

              {selectedTicket.status !== 'CLOSED' ? (
                <form onSubmit={handleSendReply} className="space-y-2 pt-1">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Add a follow-up message..."
                    className="w-full bg-site border border-border rounded-xl p-2.5 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                  <button
                    type="submit"
                    disabled={replySending || replyText.trim().length < 2}
                    className="px-4 py-2 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {replySending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Send reply</span>
                  </button>
                </form>
              ) : (
                <p className="text-[11px] text-muted">
                  This ticket is closed. Submit a new support request if you need further assistance.
                </p>
              )}
            </div>
          ) : (
            /* Ticket list */
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-main">Your support requests</p>
                <button
                  type="button"
                  onClick={loadTickets}
                  disabled={ticketsLoading}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${ticketsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {ticketsError && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                  {ticketsError}
                </div>
              )}

              {ticketsLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-muted">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading tickets...</span>
                </div>
              ) : tickets.length === 0 && !ticketsError ? (
                <div className="p-5 rounded-2xl bg-site border border-border text-center space-y-2">
                  <p className="text-xs font-semibold text-main">No support tickets yet</p>
                  <p className="text-[11px] text-muted">
                    When you submit a support request, you can track its status and replies here.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('new')}
                    className="px-3.5 py-2 rounded-xl bg-accent text-white font-semibold text-xs cursor-pointer"
                  >
                    Create a support request
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {tickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => loadTicketThread(t)}
                      className="w-full text-left p-3.5 rounded-2xl bg-site hover:bg-border/20 border border-border transition-colors space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-heading font-bold text-main tabular-nums">{t.ticket_ref}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            SUPPORT_STATUS_META[t.status]?.badgeClass || 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                        >
                          {SUPPORT_STATUS_META[t.status]?.label || t.status}
                        </span>
                      </div>
                      <p className="font-medium text-main truncate">{t.subject}</p>
                      <p className="text-[11px] text-muted">
                        {getSupportCategoryLabel(t.category)} · {formatWatDateTime(t.updated_at)}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Direct email fallback */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-site border border-border text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Mail className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
              <span className="truncate">
                Email fallback:{' '}
                <a href={mailtoHref} className="font-semibold text-main hover:underline">
                  {SUPPORT_EMAIL}
                </a>
              </span>
            </span>
            <button
              type="button"
              onClick={() => copyText(SUPPORT_EMAIL, setCopiedEmail)}
              className="font-semibold text-accent hover:underline cursor-pointer shrink-0"
            >
              {copiedEmail ? 'Copied!' : 'Copy email'}
            </button>
          </div>

          {/* General support vs formal dispute */}
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
            <div className="flex items-start gap-2">
              <AlertOctagon className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-xs">General support vs. formal dispute</p>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  Support tickets help with questions about payment, delivery, or your account and do <strong>not</strong> pause settlement. If there is a problem with an order and you need to pause settlement for review, open a formal dispute instead.
                </p>
              </div>
            </div>
            {onOpenDispute && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDispute();
                }}
                className="w-full py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs cursor-pointer transition-colors"
              >
                Report a problem &amp; open formal dispute
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
