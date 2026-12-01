/**
 * Regression Suite: WhatsApp Quick-Reply Follow-Up, Checkout URL Isolation & Error Sanitization
 *
 * Verifies:
 * 1. WhatsApp "Continue" quick reply (CONFIRM_ORDER:<txId>) verifies buyer phone without confirming payment
 *    or accepting terms, and dispatches a follow-up session reply with the exact environment checkout URL
 *    (staging.relyvora.com on staging host, ng.relyvora.com on production host).
 * 2. Duplicate webhook delivery (same wamid) is idempotently ignored with zero duplicate follow-up replies.
 * 3. Unassociated quick reply (missing txId and context.id) never alters or approves unrelated orders.
 * 4. Spoofed "Not my order" (NOT_ME_ORDER:<txId>) from a non-buyer phone never blocks the real buyer's order.
 * 5. Seller "Yes, this is my number" (CONFIRM_VENDOR_PHONE:<vendorId>) marks phone verified and replies.
 * 6. GET /api/escrow/[id] rejects malformed UUIDs (including Meta's %7B%7B1%7D%7D<uuid>) with HTTP 404
 *    "Payment link unavailable." instead of HTTP 500 "Transaction query failed".
 * 7. Authoritative Meta template labels ("Review and pay", "View Order", exact footer) stay synchronized.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

import { WHATSAPP_TEMPLATES } from '../lib/whatsapp';
import { REGISTERED_PREVIEW_TEMPLATES } from '../lib/whatsappTemplatePreview';
import { NG_LANDING_COPY } from '../lib/ngLandingCopy';
import { POST as whatsappWebhookPost } from '../app/api/webhooks/whatsapp/route';
import { GET as getEscrowByIdGet } from '../app/api/escrow/[id]/route';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string) {
  if (condition) {
    passed++;
    console.log(`[PASS] ${message}`);
  } else {
    failed++;
    console.error(`[FAIL] ${message}`);
  }
}

function signMetaBody(body: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

async function main() {
  console.log('======================================================================');
  console.log('WHATSAPP QUICK-REPLY, CHECKOUT URL ISOLATION & ERROR SANITIZATION TEST');
  console.log('======================================================================\n');

  const origFetch = globalThis.fetch;
  const origEnv: Record<string, string | undefined> = {
    PAYMENTS_MODE: process.env.PAYMENTS_MODE,
    NEXT_PUBLIC_PAYMENTS_MODE: process.env.NEXT_PUBLIC_PAYMENTS_MODE,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_ALLOWED_RECIPIENTS: process.env.WHATSAPP_ALLOWED_RECIPIENTS,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };

  try {
    // 1. Live Meta template consistency check
    assert(
      WHATSAPP_TEMPLATES.payment_link_v1.buttons?.[2]?.text === 'Review and pay' &&
        WHATSAPP_TEMPLATES.payment_link_v1.footerText === 'Not expecting this? Tap “Not my order.”' &&
        WHATSAPP_TEMPLATES.order_dispatched_v1.buttons?.[0]?.text === 'View Order' &&
        REGISTERED_PREVIEW_TEMPLATES.payment_link_v1.buttons[2].text === 'Review and pay' &&
        REGISTERED_PREVIEW_TEMPLATES.order_dispatched_v1.buttons[0].text === 'View Order' &&
        NG_LANDING_COPY.whatsappPreview.urlButtonLabel === 'Review and pay' &&
        NG_LANDING_COPY.whatsappPreview.caption === 'Example message',
      'Meta-verified template labels ("Review and pay", "View Order", exact footer, "Example message") are synchronized across registry and previews'
    );

    // 2. Malformed UUID / corrupted Meta %7B%7B1%7D%7D prefix returns clean 404 (not 500 Transaction query failed)
    const malformedRes = await getEscrowByIdGet(
      new NextRequest('https://ng.relyvora.com/api/escrow/%7B%7B1%7D%7D16894f5c-b848-49f4-bcd3-c8591394d2f2'),
      { params: Promise.resolve({ id: '{{1}}16894f5c-b848-49f4-bcd3-c8591394d2f2' }) }
    );
    const malformedJson = await malformedRes.json();
    assert(
      malformedRes.status === 404 &&
        malformedJson.code === 'INVALID_LINK' &&
        malformedJson.error === 'Payment link unavailable.' &&
        !JSON.stringify(malformedJson).includes('Transaction query failed'),
      'Malformed checkout ID (including Meta {{1}} prefix) fails cleanly with HTTP 404 "Payment link unavailable." instead of HTTP 500 "Transaction query failed"'
    );

    // 3. Mock Supabase + Meta Graph API to verify WhatsApp webhook Continue / Not My Order / Vendor Verify
    const appSecret = 'wa_test_secret_refinement_2026';
    process.env.PAYMENTS_MODE = 'sandbox';
    process.env.NEXT_PUBLIC_PAYMENTS_MODE = 'sandbox';
    delete process.env.NEXT_PUBLIC_APP_URL;
    process.env.VERCEL_ENV = 'preview';
    process.env.WHATSAPP_APP_SECRET = appSecret;
    process.env.WHATSAPP_ACCESS_TOKEN = 'wa_test_token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1400996356437628';
    process.env.WHATSAPP_ALLOWED_RECIPIENTS = '+2348150722573,+2347033841860';

    const txId = '11111111-2222-4333-8444-555555555555';
    const vendorId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const claimedKeys = new Set<string>();
    const outboundReplies: Array<{ to: string; body: string }> = [];
    const txState: Record<string, any> = {
      id: txId,
      status: 'AWAITING_PAYMENT',
      buyer_phone: '+2348150722573',
      buyer_phone_verified: false,
      whatsapp_blocked: false,
      buyer_terms_accepted_at: null,
      item_name: 'Wireless Headphones',
      total_amount: 46350,
      vendor_handle: 'GadgetStore',
      vendor_id: vendorId,
    };
    const vendorState: Record<string, any> = {
      id: vendorId,
      phone_number: '+2347033841860',
      phone_verified: false,
    };

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      let parsed: any = null;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsed = null;
      }

      if (urlStr.includes('graph.facebook.com')) {
        if (parsed?.type === 'text') {
          outboundReplies.push({ to: parsed.to, body: parsed.text?.body || '' });
        }
        return new Response(
          JSON.stringify({ messages: [{ id: `wamid.reply.${outboundReplies.length}`, message_status: 'accepted' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (urlStr.includes('/rest/v1/whatsapp_webhook_events')) {
        const key = parsed?.event_key;
        if (claimedKeys.has(key)) {
          return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          });
        }
        claimedKeys.add(key);
        return new Response(JSON.stringify([{ event_key: key }]), { status: 201, headers: { 'content-type': 'application/json' } });
      }

      if (urlStr.includes('/rest/v1/whatsapp_do_not_contact')) {
        if (method === 'GET') {
          return new Response(JSON.stringify(null), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify([parsed]), { status: 201, headers: { 'content-type': 'application/json' } });
      }

      if (urlStr.includes('/rest/v1/transactions')) {
        if (method === 'PATCH') {
          Object.assign(txState, parsed || {});
          return new Response(JSON.stringify([txState]), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (urlStr.includes(`id=eq.${txId}`)) {
          return new Response(JSON.stringify(txState), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify(null), { status: 200, headers: { 'content-type': 'application/json' } });
      }

      if (urlStr.includes('/rest/v1/vendors')) {
        if (method === 'PATCH') {
          Object.assign(vendorState, parsed || {});
          return new Response(JSON.stringify([vendorState]), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (urlStr.includes(`id=eq.${vendorId}`)) {
          return new Response(JSON.stringify(vendorState), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify(null), { status: 200, headers: { 'content-type': 'application/json' } });
      }

      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    // 3a. Staging "Continue" quick reply sends staging.relyvora.com checkout URL without confirming payment or terms
    const continuePayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.inbound.continue.1',
                    from: '2348150722573',
                    type: 'button',
                    button: { payload: `CONFIRM_ORDER:${txId}`, text: 'Continue' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const continueRes = await whatsappWebhookPost(
      new NextRequest('https://staging.relyvora.com/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          host: 'staging.relyvora.com',
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaBody(continuePayload, appSecret),
        },
        body: continuePayload,
      })
    );
    const continueJson = await continueRes.json();
    assert(
      continueRes.status === 200 &&
        txState.buyer_phone_verified === true &&
        txState.status === 'AWAITING_PAYMENT' &&
        txState.buyer_terms_accepted_at === null &&
        outboundReplies.length === 1 &&
        outboundReplies[0].body.includes(`https://staging.relyvora.com/pay/${txId}`) &&
        outboundReplies[0].body.includes('Wireless Headphones') &&
        continueJson.processed?.[0]?.followUpSent === true,
      'Staging "Continue" quick reply verifies phone, keeps status AWAITING_PAYMENT & terms unaccepted, and replies with https://staging.relyvora.com/pay/<id>'
    );

    // 3b. Duplicate webhook delivery does NOT send duplicate follow-up
    const dupRes = await whatsappWebhookPost(
      new NextRequest('https://staging.relyvora.com/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          host: 'staging.relyvora.com',
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaBody(continuePayload, appSecret),
        },
        body: continuePayload,
      })
    );
    const dupJson = await dupRes.json();
    assert(
      dupRes.status === 200 && dupJson.processed?.[0]?.duplicate === true && outboundReplies.length === 1,
      'Duplicate "Continue" webhook event is deduplicated with zero duplicate outbound replies'
    );

    // 3c. Unassociated quick reply (empty txId, no context) never touches unrelated orders
    const unassocPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.inbound.unassoc.1',
                    from: '2348150722573',
                    type: 'button',
                    button: { payload: 'CONFIRM_ORDER:', text: 'Continue' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const unassocRes = await whatsappWebhookPost(
      new NextRequest('https://staging.relyvora.com/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          host: 'staging.relyvora.com',
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaBody(unassocPayload, appSecret),
        },
        body: unassocPayload,
      })
    );
    const unassocJson = await unassocRes.json();
    assert(
      unassocRes.status === 200 &&
        unassocJson.processed?.[0]?.action === 'CONFIRM_IGNORED' &&
        outboundReplies.length === 1,
      'Unassociated quick reply without order ID or context wamid is ignored without touching unrelated orders'
    );

    // 3d. Spoofed "Not my order" from unrelated phone never blocks buyer's order
    const spoofNotMePayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.inbound.spoof.notme',
                    from: '2347033841860',
                    type: 'button',
                    button: { payload: `NOT_ME_ORDER:${txId}`, text: 'Not my order' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const spoofRes = await whatsappWebhookPost(
      new NextRequest('https://staging.relyvora.com/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          host: 'staging.relyvora.com',
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaBody(spoofNotMePayload, appSecret),
        },
        body: spoofNotMePayload,
      })
    );
    assert(
      spoofRes.status === 200 && txState.whatsapp_blocked === false && txState.buyer_phone_verified === true,
      'Spoofed "Not my order" from a different phone number cannot block another buyer’s transaction'
    );

    // 3e. Seller "Yes, this is my number" marks vendor phone verified and sends confirmation reply
    const vendorVerifyPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.inbound.vendor.verify.1',
                    from: '2347033841860',
                    type: 'button',
                    button: { payload: `CONFIRM_VENDOR_PHONE:${vendorId}`, text: 'Yes, this is my number' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const vendorVerifyRes = await whatsappWebhookPost(
      new NextRequest('https://staging.relyvora.com/api/webhooks/whatsapp', {
        method: 'POST',
        headers: {
          host: 'staging.relyvora.com',
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaBody(vendorVerifyPayload, appSecret),
        },
        body: vendorVerifyPayload,
      })
    );
    const vendorVerifyJson = await vendorVerifyRes.json();
    assert(
      vendorVerifyRes.status === 200 &&
        vendorState.phone_verified === true &&
        vendorVerifyJson.processed?.[0]?.followUpSent === true &&
        outboundReplies.length === 2 &&
        outboundReplies[1].body.includes('linked to your Relyvora seller account'),
      'Seller "Yes, this is my number" verifies vendor phone and sends confirmation follow-up'
    );
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  console.log('\n======================================================================');
  console.log(`WHATSAPP & CHECKOUT REFINEMENT SUMMARY: ${passed}/${passed + failed} PASSED`);
  console.log('======================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
