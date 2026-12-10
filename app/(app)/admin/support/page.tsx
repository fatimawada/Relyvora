'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertOctagon,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatShortOrderRef, formatWatDateTime } from '@/lib/dateFormat';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  getSupportCategoryLabel,
  type SupportTicketCategory,
  type SupportTicketStatus,
} from '@/lib/supportTicketConstants';

interface AdminSupportTicket {
  id: string;
  ticket_ref: string;
  requester_role: 'BUYER' | 'SELLER';
  requester_contact_masked: string | null;
  transaction_id: string | null;
  category: SupportTicketCategory;
  subject: string;
  status: SupportTicketStatus;
  priority: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface AdminSupportMessage {
  id: string;
  sender_role: 'BUYER' | 'SELLER' | 'ADMIN';
  sender_label: string;
  body: string;
  attachment_filename?: string | null;
  created_at: string;
}

const ALL_STATUSES: SupportTicketStatus[] = [
  'OPEN',
  'IN_REVIEW',
  'AWAITING_CUSTOMER',
  'RESOLVED',
  'CLOSED',
];

export default function AdminSupportInboxPage() {
  const [tickets, setTickets] = useState<AdminSupportTicket[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<AdminSupportTicket | null>(null);
  const [messages, setMessages] = useState<AdminSupportMessage[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authCode, setAuthCode] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [replyMessage, setReplyMessage] = useState('');
  const [nextStatus, setNextStatus] = useState<SupportTicketStatus>('AWAITING_CUSTOMER');
  const [nextCategory, setNextCategory] = useState<SupportTicketCategory>('OTHER');
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const getAdminHeaders = useCallback(async (json = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (json) headers['Content-Type'] = 'application/json';
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    } catch {
      // Rely on session cookie fallback
    }
    return headers;
  }, []);

  const loadTickets = useCallback(async () => {
    setIsLoading(true);
    setAuthError(null);
    setAuthCode(null);
    setStorageError(null);
    try {
      const headers = await getAdminHeaders();
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (categoryFilter) params.set('category', categoryFilter);
      const res = await fetch(`/api/admin/support/tickets?${params.toString()}`, {
        credentials: 'include',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        setAuthCode(json.code || null);
        setAuthError(json.error || 'Administrator AAL2 session required.');
        setTickets([]);
        return;
      }
      if (res.status === 503) {
        setStorageError(
          'Support ticket tables are not yet active in this environment. Run docs/SUPPORT-TICKETS-MIGRATION.sql in Supabase SQL Editor.'
        );
        setTickets([]);
        return;
      }
      if (!res.ok || !json.success) {
        setStorageError(json.error || 'Failed to load support inbox.');
        return;
      }
      setTickets(Array.isArray(json.tickets) ? json.tickets : []);
    } catch {
      setStorageError('Network error while loading support inbox.');
    } finally {
      setIsLoading(false);
    }
  }, [categoryFilter, getAdminHeaders, statusFilter]);

  const openTicket = useCallback(
    async (ticket: AdminSupportTicket) => {
      setSelectedTicket(ticket);
      setNextStatus(ticket.status);
      setNextCategory(ticket.category);
      setReplyMessage('');
      setFeedback(null);
      setActionError(null);
      setThreadLoading(true);
      try {
        const headers = await getAdminHeaders();
        const res = await fetch(`/api/support/tickets/${encodeURIComponent(ticket.id)}`, {
          credentials: 'include',
          headers,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          setActionError(json.error || 'Could not load ticket conversation.');
          return;
        }
        if (json.ticket) {
          setSelectedTicket(json.ticket);
          setNextStatus(json.ticket.status);
          setNextCategory(json.ticket.category);
        }
        setMessages(Array.isArray(json.messages) ? json.messages : []);
      } catch {
        setActionError('Network error while loading ticket messages.');
      } finally {
        setThreadLoading(false);
      }
    },
    [getAdminHeaders]
  );

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  const handleAdminUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    setIsSaving(true);
    setFeedback(null);
    setActionError(null);
    try {
      const headers = await getAdminHeaders(true);
      const res = await fetch('/api/admin/support/tickets', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          ticketId: selectedTicket.id,
          replyMessage: replyMessage.trim() || undefined,
          status: nextStatus,
          category: nextCategory,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        setAuthCode(json.code || null);
        setAuthError(json.error || 'Administrator AAL2 session required.');
        return;
      }
      if (!res.ok || !json.success) {
        setActionError(json.error || 'Could not update support ticket.');
        return;
      }
      setReplyMessage('');
      setFeedback(`Ticket ${selectedTicket.ticket_ref} updated.`);
      await loadTickets();
      await openTicket({ ...selectedTicket, status: nextStatus, category: nextCategory });
    } catch {
      setActionError('Network error while updating support ticket.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6 w-full font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-900 border border-sky-200 uppercase">
              Admin Support · AAL2 Enforced
            </span>
            <span className="text-xs text-slate-400">Decoupled from escrow settlement</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
            <MessageSquare className="w-7 h-7 text-accent" />
            <span>Relyvora Support Inbox</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Review buyer and seller support requests, post replies, recategorise tickets, and track resolution status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/admin/disputes"
            className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <Scale className="w-3.5 h-3.5" />
            <span>Operations &amp; Disputes</span>
          </Link>
          <Link
            href="/admin/security"
            className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Admin MFA</span>
          </Link>
          <button
            type="button"
            onClick={loadTickets}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <Link
            href="/vendor"
            className="px-4 py-2 rounded-xl bg-surface hover:bg-site border border-border text-main text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Seller Dashboard</span>
          </Link>
        </div>
      </div>

      {authError && (
        <div className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 space-y-4">
          <div className="flex items-start gap-3">
            {authCode === 'MFA_NOT_ENROLLED' || authCode === 'MFA_AAL2_REQUIRED' ? (
              <KeyRound className="w-6 h-6 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <AlertOctagon className="w-6 h-6 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <h2 className="text-base font-bold">Administrator AAL2 Session Required</h2>
              <p className="text-xs sm:text-sm text-rose-800">{authError}</p>
            </div>
          </div>
          <Link
            href="/admin/security"
            className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Go to Admin Security &amp; MFA</span>
          </Link>
        </div>
      )}

      {storageError && !authError && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm">
          {storageError}
        </div>
      )}

      {!authError && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Filters + Ticket List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 space-y-4 shadow-xs">
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800"
              >
                <option value="">All statuses</option>
                {ALL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {SUPPORT_STATUS_META[s].label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800"
              >
                <option value="">All topics</option>
                {SUPPORT_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            {isLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading support tickets...</span>
              </div>
            ) : tickets.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No support tickets match the current filter.
              </div>
            ) : (
              <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                {tickets.map((t) => {
                  const isActive = selectedTicket?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => openTicket(t)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors space-y-1 cursor-pointer ${
                        isActive
                          ? 'bg-sky-50/70 border-sky-300'
                          : 'bg-slate-50/60 hover:bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-heading font-bold text-xs text-slate-900 tabular-nums">
                          {t.ticket_ref}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            SUPPORT_STATUS_META[t.status]?.badgeClass || 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {SUPPORT_STATUS_META[t.status]?.label || t.status}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 truncate">{t.subject}</p>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>
                          {t.requester_role} · {t.requester_contact_masked || 'Guest'}
                        </span>
                        <span>{formatWatDateTime(t.updated_at)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Ticket Thread & Admin Reply */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs min-h-[420px]">
            {!selectedTicket ? (
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center text-slate-500 space-y-2">
                <MessageSquare className="w-8 h-8 text-slate-300" />
                <p className="text-sm font-semibold text-slate-700">Select a support ticket</p>
                <p className="text-xs max-w-sm">
                  Choose a ticket from the inbox on the left to inspect its full message thread, reply to the customer, or update its status.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-heading font-bold text-sm text-slate-900 tabular-nums">
                      {selectedTicket.ticket_ref}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        SUPPORT_STATUS_META[selectedTicket.status]?.badgeClass || 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {SUPPORT_STATUS_META[selectedTicket.status]?.label || selectedTicket.status}
                    </span>
                  </div>
                  <h2 className="text-base font-bold text-slate-900">{selectedTicket.subject}</h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>
                      Requester: <strong className="text-slate-700">{selectedTicket.requester_role}</strong> (
                      {selectedTicket.requester_contact_masked || 'Guest'})
                    </span>
                    <span>Topic: {getSupportCategoryLabel(selectedTicket.category)}</span>
                    {selectedTicket.transaction_id && (
                      <span>Order: {formatShortOrderRef(selectedTicket.transaction_id)}</span>
                    )}
                  </div>
                </div>

                {feedback && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{feedback}</span>
                  </div>
                )}

                {actionError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                    {actionError}
                  </div>
                )}

                {threadLoading ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading messages...</span>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                    {messages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                          m.sender_role === 'ADMIN'
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                            : 'bg-slate-50 border-slate-200 text-slate-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <strong className="text-slate-800">{m.sender_label}</strong>
                          <span>{formatWatDateTime(m.created_at)}</span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                        {m.attachment_filename && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const headers = await getAdminHeaders();
                                const r = await fetch(
                                  `/api/support/tickets/${encodeURIComponent(selectedTicket.id)}/attachment?messageId=${encodeURIComponent(m.id)}`,
                                  { credentials: 'include', headers }
                                );
                                const j = await r.json().catch(() => ({}));
                                if (r.ok && j.signedUrl) {
                                  window.open(j.signedUrl, '_blank', 'noopener,noreferrer');
                                } else {
                                  setActionError(j.error || 'Could not open attachment.');
                                }
                              } catch {
                                setActionError('Network error while loading attachment.');
                              }
                            }}
                            className="text-[11px] text-accent hover:underline inline-flex items-center gap-1 pt-0.5 cursor-pointer font-semibold"
                          >
                            <Paperclip className="w-3 h-3" />
                            <span>Attachment: {m.attachment_filename} (open 60s signed link)</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAdminUpdate} className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="admin-ticket-status" className="block text-xs font-semibold text-slate-700">
                        Ticket status
                      </label>
                      <select
                        id="admin-ticket-status"
                        value={nextStatus}
                        onChange={(e) => setNextStatus(e.target.value as SupportTicketStatus)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                      >
                        {ALL_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {SUPPORT_STATUS_META[s].label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="admin-ticket-category" className="block text-xs font-semibold text-slate-700">
                        Category
                      </label>
                      <select
                        id="admin-ticket-category"
                        value={nextCategory}
                        onChange={(e) => setNextCategory(e.target.value as SupportTicketCategory)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                      >
                        {SUPPORT_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="admin-ticket-reply" className="block text-xs font-semibold text-slate-700">
                      Reply to customer (optional when only changing status/category)
                    </label>
                    <textarea
                      id="admin-ticket-reply"
                      rows={3}
                      value={replyMessage}
                      onChange={(e) => setReplyMessage(e.target.value)}
                      placeholder="Write a clear, factual reply..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 placeholder:text-slate-400"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>{replyMessage.trim() ? 'Send reply & save' : 'Update ticket'}</span>
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
