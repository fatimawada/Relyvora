/**
 * Client-safe WhatsApp template preview renderer and mockup schema.
 *
 * Mirrors the exact registered template wording in `lib/whatsapp.ts` (`WHATSAPP_TEMPLATES`)
 * and `docs/WHATSAPP-TEMPLATES.md` without importing server-only database/crypto dependencies.
 *
 * Also records the live Meta Graph API vs. registry verification metadata so frontend
 * previews and automated tests remain 100% synchronized.
 */

export interface WhatsappTemplatePreviewButton {
  type: 'QUICK_REPLY' | 'URL' | 'OTP';
  text: string;
}

export interface RenderedWhatsappTemplatePreview {
  templateName:
    | 'payment_link_v1'
    | 'order_dispatched_v1'
    | 'payout_cooling_notice_v1';
  category: 'UTILITY' | 'AUTHENTICATION';
  language: 'en';
  bodyText: string;
  footerText?: string;
  buttons: readonly WhatsappTemplatePreviewButton[];
}

export const SAMPLE_MOCKUP_MERCHANT = 'GadgetStore';
export const SAMPLE_MOCKUP_ITEM = 'Wireless Headphones';
export const SAMPLE_MOCKUP_AMOUNT_NGN = 45000;
export const SAMPLE_MOCKUP_AMOUNT_FORMATTED = '45,000';
export const SAMPLE_MOCKUP_WAYBILL_REF = 'ORD-4501';
export const SAMPLE_MOCKUP_COURIER = 'Dispatch Rider';
export const SAMPLE_MOCKUP_COOLING_HOURS = '2';
export const SAMPLE_MOCKUP_COOLING_UNTIL = '16:30 WAT';

/**
 *Exact body templates from `WHATSAPP_TEMPLATES` in `lib/whatsapp.ts`
 * (kept free of any "Secured by Relyvora" text in frontend mockups).
 */
export const REGISTERED_PREVIEW_TEMPLATES = {
  payment_link_v1: {
    name: 'payment_link_v1' as const,
    category: 'UTILITY' as const,
    language: 'en' as const,
    bodyTemplate:
      'Hello. {{1}} has created a payment link on Relyvora for {{2}} (₦{{3}}). Your payment is securely held until your order is delivered. Tap Continue to open your payment page.',
    /**
     * Live Meta Graph API (`GET /v21.0/{WABA_ID}/message_templates`) approved footer text:
     * "Not expecting this? Tap 'Not my order.'"
     * (Note: `lib/whatsapp.ts` registry currently lists `Secured by Relyvora Escrow` in `footerText`,
     * which is flagged in the discrepancy report while all frontend mockups remove "Secured by Relyvora").
     */
    mockupFooterText: "Not expecting this? Tap 'Not my order.'",
    buttons: [
      { type: 'QUICK_REPLY' as const, text: 'Continue' },
      { type: 'QUICK_REPLY' as const, text: 'Not my order' },
      { type: 'URL' as const, text: 'Open payment page' },
    ],
  },
  order_dispatched_v1: {
    name: 'order_dispatched_v1' as const,
    category: 'UTILITY' as const,
    language: 'en' as const,
    bodyTemplate:
      'Good news: {{1}} marked your order {{2}} (Ref: {{3}}) as dispatched with {{4}}. Please inspect your package carefully on arrival before finalizing order handover on Relyvora.',
    buttons: [{ type: 'URL' as const, text: 'Track Order' }],
  },
  payout_cooling_notice_v1: {
    name: 'payout_cooling_notice_v1' as const,
    category: 'UTILITY' as const,
    language: 'en' as const,
    bodyTemplate:
      'Handover update for {{1}} ({{2}}): Order completion was submitted. For your protection, payout is held for {{3}} hours until {{4}}. Tap Problem below immediately if anything is wrong with your item.',
    buttons: [{ type: 'QUICK_REPLY' as const, text: 'Problem' }],
  },
} as const;

export function renderPaymentLinkTemplatePreview(params?: {
  merchant?: string;
  item?: string;
  amountFormatted?: string;
}): RenderedWhatsappTemplatePreview {
  const merchant = params?.merchant ?? SAMPLE_MOCKUP_MERCHANT;
  const item = params?.item ?? SAMPLE_MOCKUP_ITEM;
  const amountFormatted = params?.amountFormatted ?? SAMPLE_MOCKUP_AMOUNT_FORMATTED;

  const tpl = REGISTERED_PREVIEW_TEMPLATES.payment_link_v1;
  const bodyText = tpl.bodyTemplate
    .replace('{{1}}', merchant)
    .replace('{{2}}', item)
    .replace('{{3}}', amountFormatted);

  return {
    templateName: tpl.name,
    category: tpl.category,
    language: tpl.language,
    bodyText,
    footerText: tpl.mockupFooterText,
    buttons: tpl.buttons,
  };
}

export function renderOrderDispatchedTemplatePreview(params?: {
  merchant?: string;
  item?: string;
  trackingRef?: string;
  courier?: string;
}): RenderedWhatsappTemplatePreview {
  const merchant = params?.merchant ?? SAMPLE_MOCKUP_MERCHANT;
  const item = params?.item ?? SAMPLE_MOCKUP_ITEM;
  const trackingRef = params?.trackingRef ?? SAMPLE_MOCKUP_WAYBILL_REF;
  const courier = params?.courier ?? SAMPLE_MOCKUP_COURIER;

  const tpl = REGISTERED_PREVIEW_TEMPLATES.order_dispatched_v1;
  const bodyText = tpl.bodyTemplate
    .replace('{{1}}', merchant)
    .replace('{{2}}', item)
    .replace('{{3}}', trackingRef)
    .replace('{{4}}', courier);

  return {
    templateName: tpl.name,
    category: tpl.category,
    language: tpl.language,
    bodyText,
    buttons: tpl.buttons,
  };
}
