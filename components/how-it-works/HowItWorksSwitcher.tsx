'use client';

import React, { useId, useRef, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { FEE_CONFIG, calculateFee } from '@/lib/feeConfig';
import {
  SAMPLE_MOCKUP_AMOUNT_NGN,
  SAMPLE_MOCKUP_ITEM,
  SAMPLE_MOCKUP_MERCHANT,
  renderOrderDispatchedTemplatePreview,
  renderPaymentLinkTemplatePreview,
} from '@/lib/whatsappTemplatePreview';
import { WhatsappMessageCard } from '@/components/common/WhatsappMessageCard';

export const SAMPLE_STORE_NAME = SAMPLE_MOCKUP_MERCHANT;
export const SAMPLE_ITEM_NAME = SAMPLE_MOCKUP_ITEM;
export const SAMPLE_ORDER_LABEL = 'Order';
export const SAMPLE_ITEM_PRICE_NGN = SAMPLE_MOCKUP_AMOUNT_NGN;

export interface HowItWorksTabDefinition {
  id: 'link-created' | 'money-held' | 'order-dispatched' | 'code-confirmed';
  tabLabel: string;
  stepTitle: string;
  stepSummary: string;
  statusPillText: string;
}

export const HOW_IT_WORKS_TABS: readonly HowItWorksTabDefinition[] = [
  {
    id: 'link-created',
    tabLabel: '1. Link created',
    stepTitle: 'Seller creates a link and shares it in chat',
    stepSummary:
      'The seller enters the item and agreed price, then shares the Relyvora payment link in WhatsApp or Instagram.',
    statusPillText: 'WhatsApp message',
  },
  {
    id: 'money-held',
    tabLabel: '2. Money held',
    stepTitle: 'Buyer pays and money is held safely',
    stepSummary:
      'The buyer reviews the order summary and pays. The money is held with our banking partner, not sent to the seller yet.',
    statusPillText: 'Money held with our banking partner',
  },
  {
    id: 'order-dispatched',
    tabLabel: '3. Order dispatched',
    stepTitle: 'Seller dispatches the order to the buyer',
    stepSummary:
      'Seeing that payment is held, the seller packs and dispatches the order. The buyer inspects before handing over their code.',
    statusPillText: 'Order dispatched',
  },
  {
    id: 'code-confirmed',
    tabLabel: '4. Code confirmed and paid',
    stepTitle: 'Buyer hands the code to the rider and seller is paid',
    stepSummary:
      'After checking the package at the door, the buyer gives their release code to the rider and the money is paid to the seller.',
    statusPillText: 'Code given to rider. Seller paid.',
  },
] as const;

export function HowItWorksSwitcher() {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const instanceId = useId();

  // Dynamically computed from FEE_CONFIG (not hard-coded):
  // item ₦45,000, fee ₦1,350 (3%), total ₦46,350
  const feeBreakdown = calculateFee(SAMPLE_ITEM_PRICE_NGN, 0);
  const feePercentageLabel = `${Math.round(FEE_CONFIG.RATE * 100)}%`;

  // Registered template previews generated directly from the template registry schema
  const step1Template = renderPaymentLinkTemplatePreview({
    merchant: SAMPLE_STORE_NAME,
    item: SAMPLE_ITEM_NAME,
    amountFormatted: '45,000',
  });
  const step3Template = renderOrderDispatchedTemplatePreview({
    merchant: SAMPLE_STORE_NAME,
    item: SAMPLE_ITEM_NAME,
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = HOW_IT_WORKS_TABS.length;
    let nextIndex: number | null = null;

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextIndex = (index + 1) % count;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      nextIndex = (index - 1 + count) % count;
    } else if (e.key === 'Home') {
      e.preventDefault();
      nextIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      setSelectedIndex(nextIndex);
      tabRefs.current[nextIndex]?.focus();
      tabRefs.current[nextIndex]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    }
  };

  const handleSelectTab = (index: number) => {
    setSelectedIndex(index);
    tabRefs.current[index]?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  };

  return (
    <div
      className="w-full"
      data-testid="how-it-works-switcher"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Column: Tablist + Active Step Detail */}
        <div className="lg:col-span-7 min-w-0 space-y-5">
          {/* Tablist: horizontal scrollable row on mobile with zero page-level horizontal scroll */}
          <div
            role="tablist"
            aria-label="How Relyvora works step by step"
            className="flex lg:grid lg:grid-cols-2 gap-2.5 overflow-x-auto pb-2 lg:pb-0 -mx-1 px-1 scrollbar-none"
          >
            {HOW_IT_WORKS_TABS.map((tab, index) => {
              const isSelected = selectedIndex === index;
              const tabId = `${instanceId}-tab-${tab.id}`;
              const panelId = `${instanceId}-panel-${tab.id}`;

              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  id={tabId}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={panelId}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`hiw-tab-${index + 1}`}
                  onClick={() => handleSelectTab(index)}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  className={`shrink-0 lg:shrink text-left px-4 py-3.5 rounded-xl border text-sm font-semibold transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    isSelected
                      ? 'bg-main text-site dark:bg-accent dark:text-[#071229] border-main dark:border-accent shadow-sm'
                      : 'bg-site text-main border-border hover:border-accent/60 hover:text-accent'
                  }`}
                >
                  <span className="block whitespace-nowrap">{tab.tabLabel}</span>
                </button>
              );
            })}
          </div>

          {/* Active Step Detail Card */}
          <div className="p-6 sm:p-7 rounded-2xl border border-border bg-site space-y-3.5 text-left">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-accent uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
              <span>{HOW_IT_WORKS_TABS[selectedIndex].tabLabel}</span>
            </div>
            <h3 className="text-xl sm:text-2xl font-heading font-semibold text-main">
              {HOW_IT_WORKS_TABS[selectedIndex].stepTitle}
            </h3>
            <p className="text-sm sm:text-base text-muted leading-relaxed">
              {HOW_IT_WORKS_TABS[selectedIndex].stepSummary}
            </p>

            {/* Sample Order Summary Strip */}
            <div className="pt-4 mt-4 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                {SAMPLE_ORDER_LABEL}: <strong className="text-main">{SAMPLE_ITEM_NAME}</strong> from{' '}
                <strong className="text-main">{SAMPLE_STORE_NAME}</strong>
              </span>
              <span className="font-semibold text-accent tabular-nums">
                {feeBreakdown.formattedItemPrice} + {feeBreakdown.formattedFeeAmount} ({feePercentageLabel} fee) ={' '}
                {feeBreakdown.formattedTotalAmount}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Realistic Portrait Handset with Single Clean Primary Screen */}
        <div className="lg:col-span-5 min-w-0 flex justify-center w-full">
          {HOW_IT_WORKS_TABS.map((tab, index) => {
            const isSelected = selectedIndex === index;
            const tabId = `${instanceId}-tab-${tab.id}`;
            const panelId = `${instanceId}-panel-${tab.id}`;
            const isChatScreen = tab.id === 'link-created' || tab.id === 'order-dispatched';

            return (
              <div
                key={tab.id}
                id={panelId}
                role="tabpanel"
                aria-labelledby={tabId}
                hidden={!isSelected}
                data-testid={`hiw-panel-${index + 1}`}
                className={isSelected ? 'w-full max-w-[308px] mx-auto' : 'hidden'}
              >
                {/* Clean Portrait Handset Chassis */}
                <div className="rounded-[42px] bg-[#0B172E] p-[8px] shadow-[0_24px_52px_-14px_rgba(10,27,61,0.24)] ring-1 ring-[#1E335C] text-left">
                  {/* Inner Portrait Screen Viewport (consistent 428px min-height across all 4 stages) */}
                  <div
                    className={`rounded-[34px] min-h-[428px] flex flex-col justify-between overflow-hidden border border-white/10 ${
                      isChatScreen
                        ? 'bg-[#EFEAE2] dark:bg-[#0B172E]'
                        : 'bg-[#F6F8FA] dark:bg-[#09152B]'
                    }`}
                  >
                    {/* Top Status Bar + Subtle Dynamic Pill */}
                    <div
                      className={`px-5 pt-2.5 pb-1.5 flex items-center justify-between text-[10.5px] font-semibold select-none shrink-0 ${
                        isChatScreen
                          ? 'bg-[#075E54] dark:bg-[#094D44] text-white/90'
                          : 'bg-white dark:bg-[#0E1E3B] text-[#0A1B3D]/75 dark:text-white/75'
                      }`}
                    >
                      <span className="tabular-nums">9:41</span>
                      <span
                        aria-hidden="true"
                        className="w-14 h-3 rounded-full bg-black/55 dark:bg-black/80"
                      />
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="w-2.5 h-2 rounded-sm bg-current opacity-85" />
                        <span className="w-3.5 h-2 rounded-sm border border-current p-[1px]">
                          <span className="block w-full h-full bg-current" />
                        </span>
                      </span>
                    </div>

                    {/* ======================================================= */}
                    {/* TAB 1: 1. Link created (single clean WhatsApp screen)   */}
                    {/* ======================================================= */}
                    {tab.id === 'link-created' && (
                      <WhatsappMessageCard
                        testId="hiw-step1-whatsapp-card"
                        senderName="Relyvora"
                        senderSubtitle="Order payment notification"
                        timestamp="14:20"
                        bodyText={step1Template.bodyText}
                        footerText={step1Template.footerText}
                        buttons={step1Template.buttons}
                        fullScreen={true}
                      />
                    )}

                    {/* ======================================================= */}
                    {/* TAB 2: 2. Money held (single clean Relyvora app screen) */}
                    {/* ======================================================= */}
                    {tab.id === 'money-held' && (
                      <div className="flex-1 flex flex-col">
                        {/* App Top Bar */}
                        <div className="bg-white dark:bg-[#0E1E3B] px-4 py-2.5 border-b border-[#E6ECF2] dark:border-[#1B3159] flex items-center justify-between shrink-0">
                          <Logo variant="full" height={20} withLink={false} />
                          <span className="px-2.5 py-0.5 rounded-full bg-accent/10 text-accent text-[10.5px] font-semibold">
                            {SAMPLE_ORDER_LABEL}
                          </span>
                        </div>

                        {/* Vertically Balanced Primary Custody View */}
                        <div className="flex-1 p-4 flex flex-col justify-center">
                          <div className="rounded-[20px] bg-white dark:bg-[#112242] p-5 border border-[#E6ECF2] dark:border-[#1F3A68] shadow-sm text-center space-y-4">
                            <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mx-auto">
                              <Lock className="w-5 h-5" aria-hidden="true" />
                            </div>

                            <div className="space-y-2">
                              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent/10 text-accent text-[11px] font-semibold">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Money held with our banking partner</span>
                              </div>

                              <p className="text-[13px] text-[#5A6880] dark:text-[#94A3B8] leading-relaxed pt-1">
                                Payment is confirmed and held safely while{' '}
                                <strong className="text-[#0A1B3D] dark:text-white">{SAMPLE_STORE_NAME}</strong> prepares your order for dispatch.
                              </p>
                            </div>

                            {/* Subtle 4-step progress bar inside the primary view */}
                            <div className="pt-3 border-t border-[#EDF1F5] dark:border-[#1E355E] space-y-1.5">
                              <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                                <span className="h-1 rounded-full bg-accent" />
                                <span className="h-1 rounded-full bg-accent" />
                                <span className="h-1 rounded-full bg-[#DCE4EE] dark:bg-[#1E355E]" />
                                <span className="h-1 rounded-full bg-[#DCE4EE] dark:bg-[#1E355E]" />
                              </div>
                              <p className="text-[10.5px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                                Step 2 of 4 · Funds locked until delivery
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ======================================================= */}
                    {/* TAB 3: 3. Order dispatched (single clean WhatsApp view) */}
                    {/* ======================================================= */}
                    {tab.id === 'order-dispatched' && (
                      <WhatsappMessageCard
                        testId="hiw-step3-whatsapp-card"
                        senderName="Relyvora"
                        senderSubtitle="Order dispatch update"
                        timestamp="16:05"
                        bodyText={step3Template.bodyText}
                        buttons={step3Template.buttons}
                        fullScreen={true}
                      />
                    )}

                    {/* ======================================================= */}
                    {/* TAB 4: 4. Code confirmed and paid (single primary view) */}
                    {/* ======================================================= */}
                    {tab.id === 'code-confirmed' && (
                      <div className="flex-1 flex flex-col">
                        {/* App Top Bar */}
                        <div className="bg-white dark:bg-[#0E1E3B] px-4 py-2.5 border-b border-[#E6ECF2] dark:border-[#1B3159] flex items-center justify-between shrink-0">
                          <Logo variant="full" height={20} withLink={false} />
                          <span className="px-2.5 py-0.5 rounded-full bg-accent/10 text-accent text-[10.5px] font-semibold">
                            {SAMPLE_ORDER_LABEL}
                          </span>
                        </div>

                        {/* Vertically Balanced Primary Confirmation View */}
                        <div className="flex-1 p-4 flex flex-col justify-center">
                          <div className="rounded-[20px] bg-white dark:bg-[#112242] p-5 border border-[#E6ECF2] dark:border-[#1F3A68] shadow-sm text-center space-y-4">
                            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent/15 text-accent text-[11.5px] font-semibold mx-auto">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>Code given to rider. Seller paid.</span>
                            </div>

                            {/* Six empty boxes labelled "Code shown to buyer only" — zero digits */}
                            <div className="p-3.5 rounded-2xl bg-accent/10 border border-accent/25 text-center space-y-2.5">
                              <div className="flex items-center justify-center gap-1.5 text-[11.5px] font-semibold text-accent">
                                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Code shown to buyer only</span>
                              </div>

                              <div
                                className="grid grid-cols-6 gap-1.5 max-w-[204px] mx-auto"
                                aria-label="Six empty release code boxes"
                              >
                                {Array.from({ length: 6 }).map((_, boxIdx) => (
                                  <span
                                    key={boxIdx}
                                    data-testid={`empty-code-box-${boxIdx + 1}`}
                                    className="h-9 rounded-lg bg-white dark:bg-[#0B172E] border border-accent/40 block shadow-sm"
                                    aria-hidden="true"
                                  />
                                ))}
                              </div>
                            </div>

                            <div className="pt-2 border-t border-[#EDF1F5] dark:border-[#1E355E] space-y-1.5">
                              <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                                <span className="h-1 rounded-full bg-accent" />
                                <span className="h-1 rounded-full bg-accent" />
                                <span className="h-1 rounded-full bg-accent" />
                                <span className="h-1 rounded-full bg-accent" />
                              </div>
                              <p className="text-[10.5px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                                Step 4 of 4 · Delivery confirmed &amp; payout released
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Bottom Home Indicator Bar */}
                    <div
                      className={`pt-1 pb-2 flex items-center justify-center shrink-0 ${
                        isChatScreen
                          ? 'bg-[#EFEAE2] dark:bg-[#0B172E]'
                          : 'bg-[#F6F8FA] dark:bg-[#09152B]'
                      }`}
                    >
                      <div
                        className="w-24 h-1 bg-[#0A1B3D]/20 dark:bg-white/25 rounded-full"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
