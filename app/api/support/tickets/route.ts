import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { verifyBuyerSessionForOrder } from '@/lib/buyerSession';
import { sendSystemAlert } from '@/lib/alerts';
import { validateEvidenceFileInput } from '@/lib/evidenceStorage';
import {
  generateSupportTicketRef,
  hashSupportContact,
  maskSupportContact,
  VALID_SUPPORT_CATEGORIES,
} from '@/lib/supportTickets';
import { logError } from '@/lib/logger';

const EVIDENCE_BUCKET = 'relyvora-evidence';

function isMissingSupportTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('support_tickets') && (msg.includes('does not exist') || msg.includes('schema cache'))
  );
}

/**
 * GET /api/support/tickets
 * Lists support tickets for:
 * - Authenticated Seller (their own tickets, optionally filtered by transactionId), OR
 * - Verified Order-Scoped Buyer (tickets attached to that specific order when ?transactionId=... is provided).
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = getServiceSupabase();
    const transactionId = (request.nextUrl.searchParams.get('transactionId') || '').trim();
    const contextHint = (request.nextUrl.searchParams.get('context') || '').trim().toLowerCase();

    // Buyer context: requires verified order-scoped buyer cookie + transactionId
    if (contextHint === 'buyer') {
      if (!transactionId) {
        return NextResponse.json(
          { success: false, code: 'TRANSACTION_ID_REQUIRED', error: 'Order reference is required to view buyer support tickets.' },
          { status: 400 }
        );
      }
      const { data: tx } = await supabase
        .from('transactions')
        .select('id, buyer_phone, buyer_phone_verified, whatsapp_blocked')
        .eq('id', transactionId)
        .maybeSingle();
      if (!tx) {
        return NextResponse.json({ success: false, error: 'Order not found.' }, { status: 404 });
      }
      const buyerAuth = await verifyBuyerSessionForOrder(request, tx, supabase);
      if (!buyerAuth.valid) {
        return NextResponse.json(
          { success: false, code: buyerAuth.code || 'AUTH_REQUIRED', error: buyerAuth.error || 'Verify your order session to view tickets.' },
          { status: buyerAuth.statusCode || 401 }
        );
      }

      const { data: tickets, error } = await supabase
        .from('support_tickets')
        .select('id, ticket_ref, requester_role, transaction_id, category, subject, status, priority, created_at, updated_at, resolved_at')
        .eq('transaction_id', transactionId)
        .eq('requester_role', 'BUYER')
        .order('updated_at', { ascending: false })
        .limit(20);

      if (error) {
        if (isMissingSupportTableError(error)) {
          return NextResponse.json(
            { success: false, code: 'SUPPORT_STORAGE_UNAVAILABLE', error: 'Support ticket storage is pending migration.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ success: false, error: 'Could not load support tickets.' }, { status: 500 });
      }

      return NextResponse.json({ success: true, tickets: tickets || [] });
    }

    // Seller context
    const sellerSession = await verifyVendorOnboardingSession(request);
    if (!sellerSession.authorized || !sellerSession.user) {
      return NextResponse.json(
        { success: false, code: sellerSession.code || 'UNAUTHORIZED', error: 'Sign in to view your support tickets.' },
        { status: sellerSession.statusCode || 401 }
      );
    }

    let query = supabase
      .from('support_tickets')
      .select('id, ticket_ref, requester_role, transaction_id, category, subject, status, priority, created_at, updated_at, resolved_at')
      .eq('requester_user_id', sellerSession.user.id)
      .order('updated_at', { ascending: false })
      .limit(30);

    if (transactionId) {
      query = query.eq('transaction_id', transactionId);
    }

    const { data: tickets, error } = await query;
    if (error) {
      if (isMissingSupportTableError(error)) {
        return NextResponse.json(
          { success: false, code: 'SUPPORT_STORAGE_UNAVAILABLE', error: 'Support ticket storage is pending migration.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ success: false, error: 'Could not load support tickets.' }, { status: 500 });
    }

    return NextResponse.json({ success: true, tickets: tickets || [] });
  } catch (err: any) {
    logError('support_tickets_get_error', { message: String(err?.message || err).slice(0, 200) });
    return NextResponse.json({ success: false, error: 'Could not load support tickets.' }, { status: 500 });
  }
}

/**
 * POST /api/support/tickets
 * Creates a persistent support ticket (strictly decoupled from escrow state — never freezes/releases funds).
 * Supports both guest/verified buyers (no seller account required) and authenticated sellers.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = getServiceSupabase();
    const clientIp = getClientIp(request);

    const ipRl = await checkSharedRateLimit(`${clientIp}:support_ticket_create`, 6, 30 * 60 * 1000, supabase);
    if (!ipRl.allowed) {
      return NextResponse.json(
        { success: false, code: 'RATE_LIMITED', error: 'Too many support requests. Please wait a few minutes or email support@relyvora.com.' },
        { status: 429 }
      );
    }

    const contentType = request.headers.get('content-type') || '';
    let category = '';
    let subject = '';
    let messageBody = '';
    let transactionId = '';
    let contactInput = '';
    let actorContext = '';
    let attachmentFile: { buffer: Buffer; mimeType: string; fileName: string } | null = null;

    if (contentType.includes('multipart/form-data')) {
      const fd = await request.formData();
      category = String(fd.get('category') || '').trim().toUpperCase();
      subject = String(fd.get('subject') || '').trim();
      messageBody = String(fd.get('message') || '').trim();
      transactionId = String(fd.get('transactionId') || '').trim();
      contactInput = String(fd.get('contact') || '').trim();
      actorContext = String(fd.get('actorContext') || '').trim().toLowerCase();
      const file = fd.get('file') as File | null;
      if (file && file.size > 0) {
        attachmentFile = {
          buffer: Buffer.from(await file.arrayBuffer()),
          mimeType: file.type || 'application/octet-stream',
          fileName: file.name || 'attachment',
        };
      }
    } else {
      const body = await request.json().catch(() => ({}));
      category = String(body?.category || '').trim().toUpperCase();
      subject = String(body?.subject || '').trim();
      messageBody = String(body?.message || '').trim();
      transactionId = String(body?.transactionId || '').trim();
      contactInput = String(body?.contact || '').trim();
      actorContext = String(body?.actorContext || '').trim().toLowerCase();
    }

    if (!VALID_SUPPORT_CATEGORIES.has(category)) {
      return NextResponse.json(
        { success: false, code: 'INVALID_CATEGORY', error: 'Please select a valid support category.' },
        { status: 400 }
      );
    }
    if (messageBody.length < 10 || messageBody.length > 3000) {
      return NextResponse.json(
        { success: false, code: 'INVALID_MESSAGE', error: 'Please describe your enquiry in between 10 and 3,000 characters.' },
        { status: 400 }
      );
    }

    if (attachmentFile) {
      const fileCheck = await validateEvidenceFileInput({
        mimeType: attachmentFile.mimeType,
        fileSizeBytes: attachmentFile.buffer.byteLength,
        fileBuffer: attachmentFile.buffer,
        originalFilename: attachmentFile.fileName,
        supabaseClient: supabase,
      });
      if (!fileCheck.valid) {
        return NextResponse.json({ success: false, error: fileCheck.error }, { status: 400 });
      }
    }

    let requesterRole: 'BUYER' | 'SELLER' = 'BUYER';
    let requesterUserId: string | null = null;
    let rawContactForHash = contactInput || clientIp;
    let maskedContact = maskSupportContact(contactInput);
    let validatedTxId: string | null = null;

    if (transactionId) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transactionId);
      if (isUuid) {
        const { data: tx } = await supabase
          .from('transactions')
          .select('id, buyer_phone, buyer_phone_verified, whatsapp_blocked, vendor_id')
          .eq('id', transactionId)
          .maybeSingle();
        if (tx) {
          validatedTxId = tx.id;
          if (actorContext !== 'vendor') {
            const buyerCheck = await verifyBuyerSessionForOrder(request, tx, supabase);
            if (buyerCheck.valid) {
              requesterRole = 'BUYER';
              rawContactForHash = tx.buyer_phone || rawContactForHash;
              maskedContact = buyerCheck.maskedPhone || maskSupportContact(tx.buyer_phone);
            } else if (tx.buyer_phone && !contactInput) {
              maskedContact = maskSupportContact(tx.buyer_phone);
            }
          }
        }
      }
    }

    if (actorContext === 'vendor' || actorContext === 'seller') {
      const sellerSession = await verifyVendorOnboardingSession(request);
      if (!sellerSession.authorized || !sellerSession.user) {
        return NextResponse.json(
          { success: false, code: 'UNAUTHORIZED', error: 'Sign in to submit a seller support ticket.' },
          { status: 401 }
        );
      }
      requesterRole = 'SELLER';
      requesterUserId = sellerSession.user.id;
      rawContactForHash = sellerSession.user.email || sellerSession.user.id;
      maskedContact = maskSupportContact(sellerSession.user.email);
    }

    const ticketRef = generateSupportTicketRef();
    const resolvedSubject =
      subject.slice(0, 140) ||
      `${category.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}${validatedTxId ? ` (Order ${validatedTxId.slice(0, 8).toUpperCase()})` : ''}`;

    const { data: ticket, error: insertErr } = await supabase
      .from('support_tickets')
      .insert({
        ticket_ref: ticketRef,
        requester_role: requesterRole,
        requester_user_id: requesterUserId,
        requester_contact_hash: hashSupportContact(rawContactForHash),
        requester_contact_masked: maskedContact,
        transaction_id: validatedTxId,
        category,
        subject: resolvedSubject,
        status: 'OPEN',
        priority: category === 'SETTLEMENT_QUESTION' || category === 'DISPUTE_QUESTION' ? 'HIGH' : 'NORMAL',
      })
      .select('id, ticket_ref, requester_role, transaction_id, category, subject, status, created_at')
      .single();

    if (insertErr || !ticket) {
      if (isMissingSupportTableError(insertErr)) {
        return NextResponse.json(
          {
            success: false,
            code: 'SUPPORT_STORAGE_UNAVAILABLE',
            error: 'In-app support ticketing is being activated. Please email support@relyvora.com with your order reference in the meantime.',
          },
          { status: 503 }
        );
      }
      logError('support_ticket_insert_failed', { error: insertErr?.message || 'empty_result' });
      return NextResponse.json({ success: false, error: 'Could not create support ticket. Please try again.' }, { status: 500 });
    }

    let attachmentPath: string | null = null;
    if (attachmentFile) {
      const safeExt = (attachmentFile.fileName.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
      const storagePath = `support/${ticket.id}/${Date.now()}.${safeExt}`;
      const { error: uploadErr } = await supabase.storage
        .from(EVIDENCE_BUCKET)
        .upload(storagePath, attachmentFile.buffer, {
          contentType: attachmentFile.mimeType,
          upsert: false,
        });
      if (!uploadErr) {
        attachmentPath = storagePath;
      }
    }

    await supabase.from('support_ticket_messages').insert({
      ticket_id: ticket.id,
      sender_role: requesterRole,
      sender_label: requesterRole === 'SELLER' ? 'Seller' : 'Buyer',
      body: messageBody,
      attachment_storage_path: attachmentPath,
      attachment_filename: attachmentPath ? attachmentFile?.fileName || null : null,
    });

    await sendSystemAlert({
      type: 'NEW_DISPUTE',
      severity: 'WARNING',
      title: `New Support Ticket ${ticket.ticket_ref} (${requesterRole})`,
      transactionId: validatedTxId || undefined,
      details: {
        ticketRef: ticket.ticket_ref,
        category,
        requesterRole,
        contactMasked: maskedContact,
        note: 'General support enquiry — escrow settlement state untouched.',
      },
    }).catch(() => {});

    return NextResponse.json(
      {
        success: true,
        ticket,
        message: `Support request submitted (${ticket.ticket_ref}). Our team will review your request.`,
      },
      { status: 201 }
    );
  } catch (err: any) {
    logError('support_tickets_post_error', { message: String(err?.message || err).slice(0, 200) });
    return NextResponse.json({ success: false, error: 'Could not submit support request right now.' }, { status: 500 });
  }
}
