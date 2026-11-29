'use client';

import React from 'react';
import { CheckCircle2, CornerDownRight, ExternalLink } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import type { WhatsappTemplatePreviewButton } from '@/lib/whatsappTemplatePreview';

export interface WhatsappMessageCardProps {
  senderName?: string;
  senderSubtitle?: string;
  timestamp?: string;
  bodyText: string;
  footerText?: string;
  buttons: readonly WhatsappTemplatePreviewButton[];
  testId?: string;
}

/**
 * Reusable, non-transactional WhatsApp template message mockup card
 * shared across relyvora.com (`HowItWorksSwitcher`) and ng.relyvora.com (`/ng`).
 */
export function WhatsappMessageCard({
  senderName = 'Relyvora',
  senderSubtitle = 'Order notification',
  timestamp = '14:20',
  bodyText,
  footerText,
  buttons,
  testId = 'whatsapp-template-card',
}: WhatsappMessageCardProps) {
  return (
    <div
      data-testid={testId}
      className="rounded-[24px] bg-[#EEF3F0] dark:bg-[#0D1E3A] overflow-hidden border border-[#DCE4DF] dark:border-[#1E355E]"
    >
      {/* WhatsApp Business Header */}
      <div className="bg-[#0B6E55] text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center shrink-0 shadow-2xs">
            <Logo variant="symbol" height={18} withLink={false} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span className="font-heading font-semibold text-[13px] text-white truncate">
                {senderName}
              </span>
              <CheckCircle2
                className="w-3.5 h-3.5 text-[#5BE3AB] shrink-0"
                aria-label="Verified business account"
              />
            </div>
            <p className="text-[10.5px] text-white/80 truncate font-sans">
              {senderSubtitle}
            </p>
          </div>
        </div>
        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/15 text-white shrink-0">
          WhatsApp
        </span>
      </div>

      {/* Chat Thread Body */}
      <div className="p-3 space-y-2">
        {/* Incoming Template Message Bubble */}
        <div className="bg-white dark:bg-[#112445] rounded-2xl rounded-tl-xs p-3 shadow-2xs border border-[#DCE4DF] dark:border-[#1F3A68] space-y-2 text-left">
          <p
            data-testid={`${testId}-body`}
            className="text-[12.5px] leading-[1.52] text-[#0A1B3D] dark:text-[#F1F5F9] font-sans"
          >
            {bodyText}
          </p>

          <div className="pt-1.5 border-t border-[#E6ECE8] dark:border-[#1E355E] flex items-center justify-between gap-2 text-[10.5px] text-[#5A6880] dark:text-[#94A3B8]">
            {footerText ? (
              <span data-testid={`${testId}-footer`}>{footerText}</span>
            ) : (
              <span>Relyvora notification</span>
            )}
            <span className="text-[10px] shrink-0">{timestamp}</span>
          </div>
        </div>

        {/* Non-transactional Template Buttons (Quick Replies + URL Button) */}
        {buttons.length > 0 && (
          <div
            className="space-y-1.5"
            role="group"
            aria-label="Template action buttons (illustrative preview)"
          >
            {buttons.map((btn, idx) => {
              const isUrl = btn.type === 'URL';
              return (
                <div
                  key={`${btn.type}-${btn.text}-${idx}`}
                  data-testid={`${testId}-btn-${idx}`}
                  data-button-type={btn.type}
                  className={`w-full bg-white dark:bg-[#112445] border border-[#DCE4DF] dark:border-[#1F3A68] rounded-xl py-2 px-3 text-center text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs select-none ${
                    idx === 0 || isUrl
                      ? 'text-[#0B6E55] dark:text-[#5BE3AB]'
                      : 'text-[#5A6880] dark:text-[#94A3B8]'
                  }`}
                >
                  {isUrl ? (
                    <ExternalLink
                      className="w-3.5 h-3.5 text-[#0FA36B] dark:text-[#5BE3AB] shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <CornerDownRight
                      className={`w-3.5 h-3.5 shrink-0 ${
                        idx === 0
                          ? 'text-[#0FA36B] dark:text-[#5BE3AB]'
                          : 'text-[#5A6880] dark:text-[#94A3B8]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{btn.text}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
