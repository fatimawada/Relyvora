import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { sendSystemAlert } from '@/lib/alerts';
import { confirmSettlementAccountChange } from '@/lib/payoutSafety';
import { recordDisputeAndDemoteIfNeeded } from '@/lib/vendorTiers';
import { updateTransactionStrict } from '@/lib/orderLifecycle';
import {
  addPhoneToDoNotContact,
  applyWhatsappVerificationRedaction,
  checkAndAlertWhatsappAnomalies,
  claimWhatsappWebhookEvent,
  formatNairaForTemplate,
  getPayBaseUrl,
  handleFailedOrUndeliveredWhatsappStatus,
  isPhoneOnDoNotContact,
  maskWhatsappNumber,
  normalizeWhatsappPhone,
  recordBuyerPhoneVerification,
  revokeBuyerPhoneVerification,
  selectTransactionWithWhatsapp,
  sendWhatsappSessionReply,
  updateTransactionWhatsappState,
  verifyMetaWebhookSignature,
  WhatsappDeliveryStatus,
} from '@/lib/whatsapp';

/**
 * Meta WhatsApp Cloud API Webhook Verification (GET)
 */
export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get('hub.mode');
  const token = request.nextUrl.searchParams.get('hub.verify_token');
  const challenge = request.nextUrl.searchParams.get('hub.challenge');

  const expectedToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();
  if (!mode || !token || !challenge || !expectedToken) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const tokenBuf = Buffer.from(token);
  const expectedBuf = Buffer.from(expectedToken);
  if (
    mode === 'subscribe' &&
    tokenBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(tokenBuf, expectedBuf)
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  return NextResponse.json({ error: 'Invalid verify token' }, { status: 403 });
}

function isStopOptOutMessage(text: string): boolean {
  return /^(stop|stopall|unsubscribe|cancel|end|quit|block|opt[\s-]?out)$/i.test(text.trim());
}

/**
 * Resolves a transaction strictly from an explicit server-stamped payload ID
 * or an exact Meta `context.id` (wamid) recorded in whatsapp_message_log / transactions.
 * Never falls back to guessing an unrelated order from sender phone alone.
 */
async function resolveTransactionIdStrictly(
  supabase: ReturnType<typeof getServiceSupabase>,
  explicitTxId: string | null,
  contextWamid: string | null
): Promise<string | null> {
  if (explicitTxId) return explicitTxId;

  if (contextWamid) {
    const { data: logRow, error: logErr } = await supabase
      .from('whatsapp_message_log')
      .select('transaction_id')
      .eq('message_id', contextWamid)
      .maybeSingle();

    if (logErr) {
      throw new Error(`whatsapp_message_log query failed: ${logErr.message}`);
    }
    if (logRow?.transaction_id) return logRow.transaction_id;

    const { data: txRow, error: txErr } = await supabase
      .from('transactions')
      .select('id')
      .eq('whatsapp_message_id', contextWamid)
      .maybeSingle();

    if (txErr) {
      throw new Error(`transactions.whatsapp_message_id query failed: ${txErr.message}`);
    }
    if (txRow?.id) return txRow.id;
  }

  return null;
}

async function writeWhatsappAuditLog(
  supabase: ReturnType<typeof getServiceSupabase>,
  row: {
    admin_email: string;
    action: string;
    target_type: string;
    target_id: string;
    metadata?: Record<string, any>;
  }
) {
  const { error } = await supabase.from('admin_audit_log').insert(row);
  if (error) {
    throw new Error(`Failed writing WhatsApp audit log (${row.action}): ${error.message}`);
  }
}

/**
 * Meta WhatsApp Cloud API Webhook Receiver (POST)
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-hub-signature-256');

    if (!verifyMetaWebhookSignature(rawBody, signature)) {
      return NextResponse.json(
        { success: false, error: 'Invalid or missing X-Hub-Signature-256' },
        { status: 401 }
      );
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const requestHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const payBaseUrl = getPayBaseUrl(requestHost);
    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    const results: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value || {};
        const messages = Array.isArray(value.messages) ? value.messages : [];
        const statuses = Array.isArray(value.statuses) ? value.statuses : [];

        for (const msg of messages) {
          const wamid = String(msg?.id || '');
          const eventKey = wamid
            ? `msg:${wamid}`
            : `msg_hash:${crypto.createHash('sha256').update(JSON.stringify(msg)).digest('hex')}`;

          const isNew = await claimWhatsappWebhookEvent(eventKey, 'inbound_message', supabase);
          if (!isNew) {
            results.push({ type: 'message', id: wamid || eventKey, duplicate: true });
            continue;
          }

          const senderE164 = normalizeWhatsappPhone(msg?.from);
          const buttonPayload = String(
            msg?.button?.payload || msg?.interactive?.button_reply?.id || ''
          ).trim();
          const freeTextBody = msg?.type === 'text' ? String(msg?.text?.body || '').trim() : '';
          const contextWamid = msg?.context?.id ? String(msg.context.id) : null;
          const maskedSender = maskWhatsappNumber(senderE164 || msg?.from);

          if (!senderE164) {
            results.push({ type: 'message', ignored: true, reason: 'invalid_sender' });
            continue;
          }

          // 1. Honour STOP-style free-text opt-out replies globally (regulatory opt-out)
          if (freeTextBody && isStopOptOutMessage(freeTextBody)) {
            await addPhoneToDoNotContact(
              { phone: senderE164, reason: 'STOP_REPLY' },
              supabase
            );

            const localZero = senderE164.startsWith('+234')
              ? `0${senderE164.slice(4)}`
              : senderE164;
            const { data: openTxs, error: openErr } = await supabase
              .from('transactions')
              .select('id, buyer_phone')
              .eq('status', 'AWAITING_PAYMENT')
              .or(`buyer_phone.eq.${senderE164},buyer_phone.eq.${localZero}`);

            if (openErr) {
              throw new Error(`Failed querying open transactions on STOP: ${openErr.message}`);
            }

            for (const openTx of openTxs || []) {
              if (normalizeWhatsappPhone(openTx.buyer_phone) === senderE164) {
                await updateTransactionWhatsappState(
                  openTx.id,
                  { whatsapp_blocked: true, buyer_phone_verified: false },
                  supabase
                );
                await revokeBuyerPhoneVerification(openTx.id, supabase);
              }
            }

            await writeWhatsappAuditLog(supabase, {
              admin_email: 'system:whatsapp_webhook',
              action: 'WHATSAPP_GLOBAL_STOP_OPT_OUT',
              target_type: 'whatsapp_dnc',
              target_id: maskedSender,
              metadata: { masked_phone: maskedSender },
            });

            await checkAndAlertWhatsappAnomalies(
              { eventType: 'stop', maskedPhone: maskedSender },
              supabase
            );

            results.push({ type: 'message', action: 'STOP_OPT_OUT', maskedPhone: maskedSender });
            continue;
          }

          // 2. Quick Reply payload "NOT_ME_ORDER:<txId>" (never act on button label text)
          if (buttonPayload.startsWith('NOT_ME_ORDER:')) {
            const explicitTxId = buttonPayload.slice('NOT_ME_ORDER:'.length).trim();
            const txId = await resolveTransactionIdStrictly(
              supabase,
              explicitTxId || null,
              contextWamid
            );

            let matchedTxId: string | null = null;
            if (txId) {
              const { data: nmTx, error: nmErr } = await supabase
                .from('transactions')
                .select('id, buyer_phone')
                .eq('id', txId)
                .maybeSingle();
              if (nmErr) {
                throw new Error(`Transaction lookup failed during NOT_ME: ${nmErr.message}`);
              }
              if (nmTx && normalizeWhatsappPhone(nmTx.buyer_phone) === senderE164) {
                matchedTxId = nmTx.id;
              }
            }

            await addPhoneToDoNotContact(
              { phone: senderE164, reason: 'NOT_ME', transactionId: matchedTxId },
              supabase
            );

            if (matchedTxId) {
              await updateTransactionWhatsappState(
                matchedTxId,
                { whatsapp_blocked: true, buyer_phone_verified: false },
                supabase
              );
              await revokeBuyerPhoneVerification(matchedTxId, supabase);
            }

            await writeWhatsappAuditLog(supabase, {
              admin_email: 'system:whatsapp_webhook',
              action: 'WHATSAPP_NOT_ME_BLOCKED',
              target_type: 'transaction',
              target_id: matchedTxId || maskedSender,
              metadata: { masked_phone: maskedSender },
            });

            await checkAndAlertWhatsappAnomalies(
              { eventType: 'not_me', transactionId: matchedTxId, maskedPhone: maskedSender },
              supabase
            );

            results.push({ type: 'message', action: 'NOT_ME_BLOCKED', transactionId: matchedTxId });
            continue;
          }

          // 3. Quick Reply payload "CONFIRM_ORDER:<txId>" (never act on button label text)
          if (buttonPayload.startsWith('CONFIRM_ORDER:')) {
            const explicitTxId = buttonPayload.slice('CONFIRM_ORDER:'.length).trim();
            const txId = await resolveTransactionIdStrictly(
              supabase,
              explicitTxId || null,
              contextWamid
            );

            if (!txId) {
              results.push({ type: 'message', action: 'CONFIRM_IGNORED', reason: 'order_not_found' });
              continue;
            }

            const { data: tx, error: txLookupErr } = await selectTransactionWithWhatsapp<any>(
              supabase,
              txId,
              'id, buyer_phone, status, item_name, total_amount, vendor_handle, vendor_id'
            );

            if (txLookupErr) {
              throw new Error(`Transaction lookup failed during WhatsApp confirm: ${txLookupErr.message}`);
            }

            if (!tx) {
              results.push({ type: 'message', action: 'CONFIRM_IGNORED', reason: 'order_not_found' });
              continue;
            }

            const txState = applyWhatsappVerificationRedaction(tx);
            const expectedPhone = normalizeWhatsappPhone(tx.buyer_phone);
            const dnc = await isPhoneOnDoNotContact(senderE164, supabase);

            if (dnc.blocked || txState.whatsapp_blocked) {
              results.push({
                type: 'message',
                action: 'CONFIRM_REJECTED_BLOCKED',
                transactionId: txId,
              });
              continue;
            }

            if (expectedPhone !== senderE164) {
              results.push({
                type: 'message',
                action: 'CONFIRM_REJECTED_PHONE_MISMATCH',
                transactionId: txId,
              });
              continue;
            }

            const itemLabel = String(tx.item_name || 'your order');
            const sellerLabel = String(tx.vendor_handle || 'the seller');
            const totalLabel = formatNairaForTemplate(Number(tx.total_amount || 0));

            if (tx.status === 'EXPIRED' || tx.status === 'CANCELLED') {
              const replyRes = await sendWhatsappSessionReply(
                {
                  to: senderE164,
                  transactionId: txId,
                  vendorId: tx.vendor_id || null,
                  vendorHandle: sellerLabel,
                  replyTag: 'continue_followup_inactive',
                  bodyText: `This payment link for ${itemLabel} from ${sellerLabel} is no longer active (${tx.status === 'EXPIRED' ? 'expired' : 'cancelled'}). Please contact ${sellerLabel} for a fresh payment link.`,
                },
                supabase
              );
              results.push({
                type: 'message',
                action: 'CONFIRM_INACTIVE_ORDER',
                transactionId: txId,
                status: tx.status,
                followUpSent: replyRes.ok,
              });
              continue;
            }

            if (tx.status !== 'AWAITING_PAYMENT') {
              const trackerUrl = `${payBaseUrl}/order/${txId}`;
              const replyRes = await sendWhatsappSessionReply(
                {
                  to: senderE164,
                  transactionId: txId,
                  vendorId: tx.vendor_id || null,
                  vendorHandle: sellerLabel,
                  replyTag: 'continue_followup_order_tracker',
                  bodyText: `Your order for ${itemLabel} (${totalLabel}) from ${sellerLabel} is already in progress. Open your order page here:\n${trackerUrl}`,
                },
                supabase
              );
              results.push({
                type: 'message',
                action: 'CONFIRM_ALREADY_FUNDED',
                transactionId: txId,
                status: tx.status,
                followUpSent: replyRes.ok,
              });
              continue;
            }

            const verifiedAt = new Date().toISOString();
            await updateTransactionWhatsappState(
              txId,
              {
                buyer_phone_verified: true,
                buyer_phone_verified_at: verifiedAt,
              },
              supabase
            );
            await recordBuyerPhoneVerification(
              {
                transactionId: txId,
                phone: senderE164,
                verificationMethod: 'WHATSAPP_QUICK_REPLY',
                verifiedAt,
              },
              supabase
            );

            await writeWhatsappAuditLog(supabase, {
              admin_email: 'system:whatsapp_webhook',
              action: 'WHATSAPP_PHONE_VERIFIED',
              target_type: 'transaction',
              target_id: txId,
              metadata: { masked_phone: maskedSender },
            });

            // Send 24-hour customer service window follow-up guiding buyer to exact environment checkout URL
            // (does NOT create another order, confirm payment, or accept terms).
            const checkoutUrl = `${payBaseUrl}/pay/${txId}`;
            const followUpRes = await sendWhatsappSessionReply(
              {
                to: senderE164,
                transactionId: txId,
                vendorId: tx.vendor_id || null,
                vendorHandle: sellerLabel,
                replyTag: 'continue_followup_checkout',
                bodyText: `Number confirmed for ${itemLabel} (${totalLabel}) from ${sellerLabel}.\n\nOpen your Relyvora payment page to review the order details, accept the terms, and view your bank transfer details:\n${checkoutUrl}`,
              },
              supabase
            );

            results.push({
              type: 'message',
              action: 'PHONE_VERIFIED',
              transactionId: txId,
              checkoutUrl,
              followUpSent: followUpRes.ok,
            });
            continue;
          }

          // 4. Cooling Window / Delivery Reminder Dispute Freeze ("PROBLEM_ORDER:" or "DISPUTE_ORDER:" payload only)
          if (
            buttonPayload.startsWith('PROBLEM_ORDER:') ||
            buttonPayload.startsWith('DISPUTE_ORDER:')
          ) {
            const explicitTxId = buttonPayload.startsWith('PROBLEM_ORDER:')
              ? buttonPayload.slice('PROBLEM_ORDER:'.length).trim()
              : buttonPayload.slice('DISPUTE_ORDER:'.length).trim();

            const txId = await resolveTransactionIdStrictly(
              supabase,
              explicitTxId || null,
              contextWamid
            );

            if (!txId) {
              results.push({ type: 'message', action: 'PROBLEM_IGNORED', reason: 'order_not_found' });
              continue;
            }

            const { data: tx, error: pTxErr } = await supabase
              .from('transactions')
              .select('id, vendor_id, vendor_handle, buyer_phone, status')
              .eq('id', txId)
              .maybeSingle();

            if (pTxErr) {
              throw new Error(`Failed loading order for PROBLEM dispute: ${pTxErr.message}`);
            }

            if (!tx) {
              results.push({ type: 'message', action: 'PROBLEM_IGNORED', reason: 'order_not_found' });
              continue;
            }

            const expectedPhone = normalizeWhatsappPhone(tx.buyer_phone);
            if (expectedPhone && expectedPhone !== senderE164) {
              results.push({ type: 'message', action: 'PROBLEM_REJECTED_PHONE_MISMATCH', transactionId: txId });
              continue;
            }

            if (['RELEASED', 'RELEASING', 'VENDOR_PAID', 'REFUNDED', 'EXPIRED', 'CANCELLED'].includes(tx.status)) {
              results.push({
                type: 'message',
                action: 'PROBLEM_ALREADY_FINALIZED',
                transactionId: txId,
                status: tx.status,
              });
              continue;
            }

            const frozenAt = new Date().toISOString();
            const isReminderButton = buttonPayload.startsWith('DISPUTE_ORDER:');
            const reasonText = isReminderButton
              ? 'Buyer reported issue from delivery reminder WhatsApp alert.'
              : 'Buyer reported PROBLEM via WhatsApp during release/cooling window.';

            // Use the single authoritative row-locked Postgres RPC to eliminate race conditions vs /api/escrow/release
            const { data: lockRes, error: lockErr } = await supabase.rpc('rpc_raise_dispute_with_lock', {
              p_transaction_id: txId,
              p_raised_by: 'BUYER',
              p_scenario_id: null,
              p_reason: reasonText,
              p_response_deadline_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
            });

            if (lockErr || !lockRes) {
              throw new Error(`Failed atomic dispute lock from WhatsApp webhook: ${lockErr?.message || 'Empty RPC response'}`);
            }

            if (!lockRes.success) {
              results.push({
                type: 'message',
                action: 'PROBLEM_ALREADY_FINALIZED',
                transactionId: txId,
                status: tx.status,
                reason: lockRes.error,
              });
              continue;
            }

            if (tx.vendor_id) {
              await recordDisputeAndDemoteIfNeeded({
                vendorId: tx.vendor_id,
                transactionId: txId,
                reason: reasonText,
                supabaseClient: supabase,
              });
            }

            await writeWhatsappAuditLog(supabase, {
              admin_email: 'system:whatsapp_webhook',
              action: isReminderButton ? 'WHATSAPP_REMINDER_DISPUTED' : 'WHATSAPP_PROBLEM_PAYOUT_FROZEN',
              target_type: 'transaction',
              target_id: txId,
              metadata: { masked_phone: maskedSender, previous_status: tx.status },
            });

            await sendSystemAlert({
              type: 'NEW_DISPUTE',
              severity: 'CRITICAL',
              title: isReminderButton
                ? 'CRITICAL: Buyer Flagged Problem from Delivery Reminder — Status Frozen to DISPUTED'
                : 'CRITICAL: Buyer Sent PROBLEM on WhatsApp — Payout Frozen to DISPUTED',
              transactionId: txId,
              vendorHandle: tx.vendor_handle,
              details: {
                maskedPhone: maskedSender,
                previousStatus: tx.status,
                frozenAt,
              },
            }).catch(() => {});

            results.push({ type: 'message', action: 'PAYOUT_FROZEN_DISPUTED', transactionId: txId });
            continue;
          }

          // 5. Vendor Settlement Bank Change Confirmation ("CONFIRM_SETTLEMENT_CHANGE:<vendorId>")
          if (buttonPayload.startsWith('CONFIRM_SETTLEMENT_CHANGE:')) {
            const vendorId = buttonPayload.slice('CONFIRM_SETTLEMENT_CHANGE:'.length).trim();
            const { data: vRow, error: vErr } = await supabase
              .from('vendors')
              .select('id, phone_number')
              .eq('id', vendorId)
              .maybeSingle();

            if (vErr) {
              throw new Error(`Vendor lookup failed for settlement confirmation: ${vErr.message}`);
            }

            if (!vRow) {
              results.push({ type: 'message', action: 'SETTLEMENT_CHANGE_VENDOR_NOT_FOUND', vendorId });
              continue;
            }

            if (normalizeWhatsappPhone(vRow.phone_number) !== senderE164) {
              results.push({ type: 'message', action: 'SETTLEMENT_CHANGE_PHONE_MISMATCH', vendorId });
              continue;
            }

            const confirmRes = await confirmSettlementAccountChange({
              vendorId,
              actorEmail: 'system:whatsapp_webhook',
              supabaseClient: supabase,
            });
            results.push({
              type: 'message',
              action: confirmRes.success ? 'SETTLEMENT_CHANGE_CONFIRMED' : 'SETTLEMENT_CHANGE_FAILED',
              vendorId,
              payoutHoldUntil: confirmRes.payoutHoldUntil || null,
            });
            continue;
          }

          // 6. Vendor Open-Signup Phone Confirmation ("CONFIRM_VENDOR_PHONE:<vendorId>")
          if (buttonPayload.startsWith('CONFIRM_VENDOR_PHONE:')) {
            const vendorId = buttonPayload.slice('CONFIRM_VENDOR_PHONE:'.length).trim();
            const { data: vRow, error: vLookupErr } = await supabase
              .from('vendors')
              .select('id, phone_number')
              .eq('id', vendorId)
              .maybeSingle();

            if (vLookupErr) {
              throw new Error(`Vendor lookup failed for phone confirmation: ${vLookupErr.message}`);
            }

            if (!vRow || normalizeWhatsappPhone(vRow.phone_number) !== senderE164) {
              results.push({ type: 'message', action: 'VENDOR_PHONE_REJECTED', vendorId });
              continue;
            }

            const nowIso = new Date().toISOString();
            const { error: vUpdErr } = await supabase
              .from('vendors')
              .update({
                phone_verified: true,
                phone_verified_at: nowIso,
                updated_at: nowIso,
              })
              .eq('id', vendorId);

            if (vUpdErr) {
              throw new Error(`Failed updating vendor phone_verified: ${vUpdErr.message}`);
            }

            const vendorReplyRes = await sendWhatsappSessionReply(
              {
                to: senderE164,
                vendorId,
                replyTag: 'vendor_phone_verified_followup',
                bodyText: 'Your WhatsApp number is now linked to your Relyvora seller account. You can return to your seller dashboard to manage protected orders.',
              },
              supabase
            );

            results.push({
              type: 'message',
              action: 'VENDOR_PHONE_VERIFIED',
              vendorId,
              followUpSent: vendorReplyRes.ok,
            });
            continue;
          }

          results.push({ type: 'message', action: 'UNHANDLED', maskedPhone: maskedSender });
        }

        for (const st of statuses) {
          const wamid = String(st?.id || '');
          const rawStatus = String(st?.status || '').toLowerCase();
          const timestamp = String(st?.timestamp || '');
          if (!wamid || !rawStatus) continue;

          const eventKey = `status:${wamid}:${rawStatus}:${timestamp}`;
          const isNew = await claimWhatsappWebhookEvent(eventKey, 'delivery_status', supabase);
          if (!isNew) {
            results.push({ type: 'status', id: wamid, duplicate: true });
            continue;
          }

          const mappedStatus: WhatsappDeliveryStatus =
            rawStatus === 'delivered' || rawStatus === 'read'
              ? (rawStatus as WhatsappDeliveryStatus)
              : rawStatus === 'failed' || rawStatus === 'undelivered'
                ? 'failed'
                : 'sent';

          const errorCode = st?.errors?.[0]?.code ? String(st.errors[0].code) : null;
          const errorTitle = st?.errors?.[0]?.title ? String(st.errors[0].title) : null;

          const { data: logUpdatedRows, error: logErr } = await supabase
            .from('whatsapp_message_log')
            .update({
              status: mappedStatus,
              error_code: errorCode,
              updated_at: new Date().toISOString(),
            })
            .eq('message_id', wamid)
            .select('transaction_id');

          if (logErr) {
            throw new Error(`Failed updating whatsapp_message_log status: ${logErr.message}`);
          }

          let txId: string | null = logUpdatedRows?.[0]?.transaction_id || null;
          if (!txId) {
            const { data: txByWamid, error: txLookupErr } = await supabase
              .from('transactions')
              .select('id')
              .eq('whatsapp_message_id', wamid)
              .maybeSingle();
            if (txLookupErr) {
              throw new Error(`Failed looking up transaction by whatsapp_message_id: ${txLookupErr.message}`);
            }
            if (txByWamid?.id) txId = txByWamid.id;
          }

          let retryOutcome: { retried: boolean; retryMessageId?: string } | null = null;
          if (mappedStatus === 'failed') {
            retryOutcome = await handleFailedOrUndeliveredWhatsappStatus(
              {
                wamid,
                transactionId: txId,
                errorCode: errorCode || rawStatus,
                errorTitle,
              },
              supabase
            );
            await checkAndAlertWhatsappAnomalies(
              { eventType: 'failed', transactionId: txId },
              supabase
            );
          } else if (txId) {
            await updateTransactionWhatsappState(
              txId,
              { whatsapp_delivery_status: mappedStatus },
              supabase
            );
          }

          results.push({
            type: 'status',
            id: wamid,
            status: mappedStatus,
            transactionId: txId,
            ...(retryOutcome ? { retryOutcome } : {}),
          });
        }
      }
    }

    return NextResponse.json({ success: true, processed: results }, { status: 200 });
  } catch (err: any) {
    console.error('Unhandled error in WhatsApp webhook route:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
