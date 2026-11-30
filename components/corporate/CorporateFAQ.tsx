'use client';

import React, { useState } from 'react';
import { ChevronDown, HelpCircle } from 'lucide-react';
import { AnchorBrandText } from '@/components/common/AnchorBrandText';

interface FAQItem {
  question: string;
  answer: React.ReactNode;
}

const faqs: FAQItem[] = [
  {
    question: 'How does Relyvora charge for protection?',
    answer:
      'The buyer pays a 3% Relyvora protection fee (minimum ₦500), calculated on the agreed order amount (including delivery where delivery is included in that amount) and added on top of what the seller receives. For a successful order, the seller receives the full agreed order amount without fee deduction.',
  },
  {
    question: 'What happens if the buyer refuses to accept delivery?',
    answer:
      'If a seller dispatches an order with valid proof and the buyer is unreachable or refuses delivery without a valid defect claim under the Dispute Policy, the agreed delivery fee is routed to the seller, the protection fee is retained, and the remaining balance is refunded to the buyer.',
  },
  {
    question: 'What happens if the delivery rider or buyer loses the 6-digit code?',
    answer:
      'The 6-digit code is sent to the buyer on WhatsApp. If the buyer cannot find the message or the code expires while funds remain safely held, the buyer can request a fresh code through verified WhatsApp OTP on their order page.',
  },
  {
    question: 'How long does a dispute take to resolve?',
    answer: (
      <>
        Dispute timelines operate on Nigeria business hours (Monday to Friday, 08:00–20:00 WAT, excluding Nigerian public holidays). Buyers and sellers have 2 business days to raise or respond to claims, claims are acknowledged within 1 business day, and Trust &amp; Safety targets a written decision within 5 business days while funds stay frozen with{' '}
        <AnchorBrandText>Anchor</AnchorBrandText>.
      </>
    ),
  },
  {
    question: 'How does the 6-digit release code work?',
    answer: (
      <>
        When a buyer pays through a Relyvora link, the money is held in custody via our{' '}
        <AnchorBrandText>Anchor-powered</AnchorBrandText> banking infrastructure and a private 6-digit release code is sent exclusively to the buyer. When the package arrives, the buyer opens and inspects it. Once satisfied, the buyer shares the 6-digit code to authorise payout to the seller&apos;s verified commercial bank account (subject to any applicable cooling hold for new sellers).
      </>
    ),
  },
  {
    question: 'Do buyers or vendors need to download a mobile app?',
    answer:
      'No app download is needed. Relyvora is built mobile-first to live natively inside social commerce chats. Vendors generate shareable escrow links in seconds on the web, and customers open them directly in WhatsApp, Instagram DMs, TikTok, or their mobile browser to pay, track delivery, and release funds.',
  },
];

export function CorporateFAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const toggle = (index: number) => {
    setOpenIndex(openIndex === index ? null : index);
  };

  return (
    <section id="faq" className="py-20 sm:py-28 px-4 sm:px-6 border-b border-[#E7E4DC] bg-[#FAF8F5]">
      <div className="max-w-4xl mx-auto space-y-12">
        <div className="space-y-3 max-w-2xl">
          <div className="inline-flex items-center gap-2 font-sans text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            <HelpCircle className="w-3.5 h-3.5 text-[#047857]" />
            <span>Frequently Asked Questions</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-serif text-[#090E1A] tracking-tight">
            Everything you need to know about Relyvora
          </h2>
          <p className="text-base text-[#475569] leading-relaxed">
            Clear answers on our escrow architecture, doorstep inspection safeguards, release keys, and pricing.
          </p>
        </div>

        <div className="space-y-3.5">
          {faqs.map((faq, index) => {
            const isOpen = openIndex === index;
            return (
              <div
                key={faq.question}
                className="rounded-xl border border-[#E7E4DC] bg-white transition-all overflow-hidden shadow-2xs hover:border-[#CBD5E1]"
              >
                <button
                  type="button"
                  onClick={() => toggle(index)}
                  className="w-full text-left px-5 sm:px-6 py-5 flex items-center justify-between gap-4 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#047857]"
                  aria-expanded={isOpen}
                >
                  <span className="text-sm sm:text-base font-bold text-[#090E1A] tracking-tight">
                    {faq.question}
                  </span>
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-transform duration-200 ${
                      isOpen
                        ? 'bg-[#E8F5E9] text-[#047857] rotate-180'
                        : 'bg-[#F1F5F9] text-[#64748B]'
                    }`}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </div>
                </button>

                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 pt-1 text-xs sm:text-sm text-[#475569] leading-relaxed border-t border-[#F1F5F9] animate-in fade-in duration-150">
                    {faq.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Still have questions note */}
        <div className="p-6 rounded-xl bg-white border border-[#E7E4DC] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h4 className="text-sm font-bold text-[#090E1A]">Have another question?</h4>
            <p className="text-xs text-[#64748B] pt-0.5">
              Our support team is available to assist buyers, sellers, and dispatch riders.
            </p>
          </div>
          <a
            href="mailto:support@relyvora.com"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#FAF8F5] text-[#090E1A] border border-[#E7E4DC] hover:bg-[#F3EFEA] transition-colors shrink-0"
          >
            <span>Contact Support</span>
          </a>
        </div>
      </div>
    </section>
  );
}
