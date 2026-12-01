/**
 * Frontend-only copy and status configuration for the Relyvora Nigeria landing page (/ng).
 *
 * Uses the approved WhatsApp template registry preview (`lib/whatsappTemplatePreview.ts`)
 * with fictional demonstration data (`GadgetStore`, `Wireless Headphones`, `₦46,350`).
 */

import { LAUNCH_STATUS, isPreLaunchFlag } from '@/lib/feeConfig';
import {
  SAMPLE_MOCKUP_AMOUNT_FORMATTED,
  SAMPLE_MOCKUP_ITEM,
  SAMPLE_MOCKUP_MERCHANT,
  renderPaymentLinkTemplatePreview,
} from '@/lib/whatsappTemplatePreview';

const NG_PAYMENT_LINK_PREVIEW = renderPaymentLinkTemplatePreview({
  merchant: SAMPLE_MOCKUP_MERCHANT,
  item: SAMPLE_MOCKUP_ITEM,
  amountFormatted: SAMPLE_MOCKUP_AMOUNT_FORMATTED,
});

export interface NgLandingCopyConfig {
  showEarlyAccessStatus: boolean;
  earlyAccessStatusLine: string;
  hero: {
    eyebrow: string;
    headline: string;
    headlineAccent: string;
    subline: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
    secondaryCtaLabel: string;
    secondaryCtaHref: string;
  };
  whatsappPreview: {
    senderName: string;
    senderSubtitle: string;
    timestamp: string;
    messageText: string;
    footerText: string;
    quickReplies: readonly [string, string];
    urlButtonLabel: string;
    caption: string;
  };
  trustStrip: ReadonlyArray<{
    title: string;
    description: string;
  }>;
  howItWorks: {
    heading: string;
    subline: string;
    steps: ReadonlyArray<{
      stepNumber: string;
      title: string;
      description: string;
    }>;
  };
  comparison: {
    heading: string;
    subline: string;
    buyers: {
      badge: string;
      title: string;
      description: string;
      points: ReadonlyArray<string>;
    };
    sellers: {
      badge: string;
      title: string;
      description: string;
      points: ReadonlyArray<string>;
    };
  };
  pricing: {
    heading: string;
    subline: string;
    highlights: ReadonlyArray<{
      label: string;
      value: string;
      detail: string;
    }>;
  };
  faq: {
    heading: string;
    subline: string;
  };
  closingCta: {
    badge: string;
    heading: string;
    subline: string;
    preLaunchNote: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
  };
}

export function isNgEarlyAccessActive(): boolean {
  const kycEnv = (process.env.NEXT_PUBLIC_KYC_ENABLED || '').trim().toLowerCase();
  if (kycEnv === 'true' && LAUNCH_STATUS === 'live' && !isPreLaunchFlag()) {
    return false;
  }
  return LAUNCH_STATUS !== 'live' || isPreLaunchFlag();
}

export const NG_LANDING_COPY: NgLandingCopyConfig = {
  showEarlyAccessStatus: isNgEarlyAccessActive(),
  earlyAccessStatusLine:
    'Early-access registration is open for Nigerian sellers ahead of live payment activation.',
  hero: {
    eyebrow: 'Relyvora Nigeria',
    headline: 'Buy with confidence.',
    headlineAccent: 'Sell with peace of mind.',
    subline:
      'Relyvora helps buyers and sellers trade online with greater confidence. Sellers confirm payment before dispatch, and buyers inspect their orders before authorising payment with a six-digit release code.',
    primaryCtaLabel: 'Create your seller account',
    primaryCtaHref: '/vendor/onboarding',
    secondaryCtaLabel: 'See how it works',
    secondaryCtaHref: '#how-it-works',
  },
  whatsappPreview: {
    senderName: 'Relyvora',
    senderSubtitle: 'Order payment notification',
    timestamp: '14:20',
    messageText: NG_PAYMENT_LINK_PREVIEW.bodyText,
    footerText: NG_PAYMENT_LINK_PREVIEW.footerText || "Not expecting this? Tap 'Not my order.'",
    quickReplies: ['Continue', 'Not my order'],
    urlButtonLabel: 'Review and pay',
    caption: 'Example message',
  },
  trustStrip: [
    {
      title: 'Order-specific bank transfer',
      description:
        'Buyers pay by Nigerian bank transfer to a temporary virtual account created for that order. No buyer account registration is required.',
    },
    {
      title: 'Six-digit release code',
      description:
        'A unique confirmation code is sent privately to the buyer. Sharing it after inspecting the order authorises settlement to the seller.',
    },
    {
      title: 'Structured dispute review',
      description:
        'If an order does not arrive or does not match what was agreed, either side can open a review with photo or video evidence before settlement.',
    },
  ],
  howItWorks: {
    heading: 'How Relyvora works',
    subline: 'Four structured steps from order link to delivery confirmation.',
    steps: [
      {
        stepNumber: '1',
        title: 'Create a payment link',
        description:
          'The seller enters the item, agreed price, delivery charges (if separate), and dispatch window, then shares the link in chat.',
      },
      {
        stepNumber: '2',
        title: 'Buyer pays and payment is protected',
        description:
          'The buyer reviews the full breakdown, accepts the terms, and transfers the exact total to the temporary order account.',
      },
      {
        stepNumber: '3',
        title: 'Seller dispatches with proof',
        description:
          'Once payment is confirmed, the seller ships the order and records courier and dispatch proof before the dispatch deadline.',
      },
      {
        stepNumber: '4',
        title: 'Inspect and share the release code',
        description:
          'At delivery, the buyer inspects the item and provides their six-digit release code to confirm delivery and authorise seller payout.',
      },
    ],
  },
  comparison: {
    heading: 'Built for both sides of online commerce',
    subline:
      'Whether you agree on an order through online commerce, social commerce, or direct messaging, both sides get clear rules before money moves.',
    buyers: {
      badge: 'For buyers',
      title: 'Inspect your order before payment is authorised',
      description:
        'Pay by standard bank transfer without sending money unprotected to an unfamiliar personal account.',
      points: [
        'Review the item price, delivery fee, and 3% protection fee clearly before paying.',
        'Pay via bank transfer with no buyer account registration required.',
        'Check your package on delivery before sharing your private six-digit release code.',
        'Open a dispute with evidence if the order does not arrive or does not match.',
      ],
    },
    sellers: {
      badge: 'For sellers',
      title: 'Confirm buyer funding before you dispatch',
      description:
        'Reduce failed pay-on-delivery trips and wasted courier charges by confirming payment upfront.',
      points: [
        'Create and share secure payment links in seconds on your preferred messaging platform.',
        'Dispatch only after Relyvora confirms full buyer payment on the order.',
        'Receive your agreed order amount on successful completion without fee deduction.',
        'Submit dispatch and handover proof if a delivery issue or dispute occurs.',
      ],
    },
  },
  pricing: {
    heading: 'Simple, transparent pricing',
    subline:
      'One straightforward fee paid by the buyer and shown clearly before checkout. Sellers receive the full agreed order amount on successful completion.',
    highlights: [
      {
        label: 'Buyer protection fee',
        value: '3%',
        detail: 'Applied once to the agreed order amount (including delivery where included), minimum ₦500.',
      },
      {
        label: 'Seller fee deduction',
        value: '₦0',
        detail: 'Sellers receive the agreed order amount without Relyvora fee deduction on successful settlement.',
      },
      {
        label: 'Payment method',
        value: 'Bank transfer',
        detail: 'Standard Nigerian bank transfer into an order-specific temporary virtual account.',
      },
    ],
  },
  faq: {
    heading: 'Frequently asked questions',
    subline: 'Key answers about payments, release codes, pricing, and dispute review in Nigeria.',
  },
  closingCta: {
    badge: isNgEarlyAccessActive() ? 'Early-access registration' : 'Get started',
    heading: 'Ready to protect your online orders in Nigeria?',
    subline:
      'Create your seller account in minutes. Register your store now so your account is ready as live payments roll out across Nigeria.',
    preLaunchNote:
      'Live payments are not yet active during early access. Register now to secure your seller profile and receive notification when verification and live links open.',
    primaryCtaLabel: 'Create your seller account',
    primaryCtaHref: '/vendor/onboarding',
  },
};
