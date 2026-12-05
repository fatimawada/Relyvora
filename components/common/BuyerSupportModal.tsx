'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Check,
  Copy,
  HelpCircle,
  Mail,
  MessageSquare,
  X,
} from 'lucide-react';
import { formatShortOrderRef } from '@/lib/dateFormat';

export interface BuyerSupportModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId?: string | null;
  orderStatus?: string | null;
  itemName?: string | null;
  /** Optional callback to switch directly to the formal dispute flow when eligible */
  onOpenDispute?: () => void;
}

const SUPPORT_EMAIL = 'support@relyvora.com';

export function BuyerSupportModal({
  isOpen,
  onClose,
  orderId,
  orderStatus,
  itemName,
  onOpenDispute,
}: BuyerSupportModalProps) {
  const [enquiryText, setEnquiryText] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const shortRef = orderId ? formatShortOrderRef(orderId) : null;
  const subject = shortRef
    ? `Relyvora Order Support — ${shortRef}`
    : 'Relyvora Buyer Support Enquiry';

  const bodyLines = [
    'Hello Relyvora Support,',
    '',
    ...(shortRef ? [`Order Reference: ${shortRef}`] : []),
    ...(itemName ? [`Item: ${itemName}`] : []),
    ...(orderStatus ? [`Current Status: ${orderStatus}`] : []),
    '',
    'My question:',
    enquiryText.trim() || '[Describe how we can help with your order]',
    '',
    '(Please do not include your private 6-digit release code in support emails.)',
  ];
  const fullMessage = bodyLines.join('\n');
  const mailtoHref = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(fullMessage)}`;

  const copyText = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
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
        className="bg-surface rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-border max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 bg-surface">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
              <HelpCircle className="w-4 h-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="buyer-support-title" className="text-sm sm:text-base font-heading font-semibold text-main">
                Contact Relyvora Support
              </h2>
              <p className="text-[11px] text-muted">
                No Relyvora account required &middot; General order help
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

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {shortRef && (
            <div className="p-3.5 rounded-2xl bg-site border border-border flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] text-muted block">Order reference (included automatically)</span>
                <strong className="text-sm font-heading tabular-nums text-main">{shortRef}</strong>
              </div>
              <button
                type="button"
                onClick={() => copyText(shortRef, setCopiedRef)}
                className="px-3 py-1.5 rounded-lg bg-surface border border-border hover:bg-border/30 text-xs font-semibold text-main inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedRef ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5 text-muted" />}
                <span>{copiedRef ? 'Copied' : 'Copy ref'}</span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="buyer-support-enquiry" className="block text-xs font-semibold text-main">
              How can we help? (optional)
            </label>
            <textarea
              id="buyer-support-enquiry"
              rows={3}
              value={enquiryText}
              onChange={(e) => setEnquiryText(e.target.value)}
              placeholder="Write your question about payment, tracking, or delivery..."
              className="w-full bg-site border border-border rounded-xl p-3 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
            />
            <p className="text-[11px] text-muted">
              Never share your private 6-digit delivery release code in support messages.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={mailtoHref}
              className="min-h-[42px] px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-opacity"
            >
              <Mail className="w-4 h-4" aria-hidden="true" />
              <span>Email {SUPPORT_EMAIL}</span>
            </a>
            <button
              type="button"
              onClick={() => copyText(fullMessage, setCopiedTemplate)}
              className="min-h-[42px] px-4 py-2.5 rounded-xl bg-site hover:bg-border/30 border border-border text-main font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {copiedTemplate ? <Check className="w-4 h-4 text-accent" /> : <MessageSquare className="w-4 h-4 text-muted" />}
              <span>{copiedTemplate ? 'Message copied!' : 'Copy support message'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-site border border-border text-[11px] text-muted">
            <span>Direct support email: <strong className="text-main">{SUPPORT_EMAIL}</strong></span>
            <button
              type="button"
              onClick={() => copyText(SUPPORT_EMAIL, setCopiedEmail)}
              className="font-semibold text-accent hover:underline cursor-pointer shrink-0"
            >
              {copiedEmail ? 'Copied!' : 'Copy email'}
            </button>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
            <div className="flex items-start gap-2">
              <AlertOctagon className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-xs">General support vs. formal dispute</p>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  General support enquiries help with questions about payment or tracking and do <strong>not</strong> pause settlement. If there is a problem with your order and you need to pause settlement for review, open a formal dispute instead.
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
