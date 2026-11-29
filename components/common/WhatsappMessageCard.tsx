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
 *
 * Designed as an authentic mobile chat thread with no redundant "WHATSAPP" badge.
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
      className="rounded-[20px] bg-[#ECE5DD]/65 dark:bg-[#0B172E] overflow-hidden border border-[#DCE4DF]/90 dark:border-[#1B3159]"
    >
      {/* Clean Chat Contact Header (no redundant WHATSAPP badge) */}
      <div className="bg-[#075E54] dark:bg-[#094D44] text-white px-3.5 py-2.5 flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center shrink-0 shadow-2xs">
          <Logo variant="symbol" height={17} withLink={false} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="font-heading font-semibold text-[13px] text-white truncate">
              {senderName}
            </span>
            <CheckCircle2
              className="w-3.5 h-3.5 text-[#5BE3AB] shrink-0"
              aria-label="Verified business account"
            />
          </div>
          <p className="text-[10.5px] text-white/80 truncate font-sans leading-tight">
            {senderSubtitle}
          </p>
        </div>
      </div>

      {/* Chat Thread Body */}
      <div className="p-2.5 space-y-1.5">
        {/* Incoming Template Message Bubble */}
        <div className="bg-white dark:bg-[#112242] rounded-[16px] rounded-tl-xs px-3 py-2.5 shadow-2xs border border-[#E2E8E4] dark:border-[#1F3A68] space-y-2 text-left">
          <p
            data-testid={`${testId}-body`}
            className="text-[12.5px] leading-[1.48] text-[#0A1B3D] dark:text-[#F1F5F9] font-sans"
          >
            {bodyText}
          </p>

          <div className="pt-1.5 border-t border-[#EDF1EE] dark:border-[#1E355E] flex items-center justify-between gap-2 text-[10.5px] text-[#64748B] dark:text-[#94A3B8]">
            {footerText ? (
              <span data-testid={`${testId}-footer`}>{footerText}</span>
            ) : (
              <span>Relyvora notification</span>
            )}
            <span className="text-[10px] tabular-nums shrink-0">{timestamp}</span>
          </div>
        </div>

        {/* Non-transactional Template Action Buttons (Quick Replies + URL Button) */}
        {buttons.length > 0 && (
          <div
            className="space-y-1"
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
                  className={`w-full bg-white dark:bg-[#112242] border border-[#E2E8E4] dark:border-[#1F3A68] rounded-[12px] py-2 px-3 text-center text-[12px] font-semibold flex items-center justify-center gap-1.5 shadow-2xs select-none ${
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
