import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { verifyAdminSession } from '@/lib/adminAuth';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { verifyBuyerSessionForOrder } from '@/lib/buyerSession';

const EVIDENCE_BUCKET = 'relyvora-evidence';
const SIGNED_URL_TTL_SECONDS = 60;

/**
 * GET /api/support/tickets/[id]/attachment?messageId=...
 *
 * Returns a short-lived (60s) signed URL for a private support ticket attachment.
 * Security guarantees:
 * - Never accepts an arbitrary client-supplied storage path; looks up the DB record by (ticketId, messageId).
 * - Verifies path strictly begins with `support/` and contains no path traversal (`..`).
 * - Independently enforces server-side ticket ownership (AAL2 Admin, owning Seller, or verified order-scoped Buyer).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: ticketId } = await params;
    const messageId = (request.nextUrl.searchParams.get('messageId') || '').trim();
    if (!ticketId || !messageId) {
      return NextResponse.json(
        { success: false, error: 'ticketId and messageId are required.' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    const { data: ticket, error: ticketErr } = await supabase
      .from('support_tickets')
      .select('id, requester_role, requester_user_id, transaction_id')
      .eq('id', ticketId)
      .maybeSingle();

    if (ticketErr || !ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found.' }, { status: 404 });
    }

    // Independent server-side authorization (service_role bypasses RLS)
    let authorized = false;

    const adminCheck = await verifyAdminSession(request);
    if (adminCheck.authorized) {
      authorized = true;
    } else if (ticket.requester_role === 'BUYER' && ticket.transaction_id) {
      const { data: tx } = await supabase
        .from('transactions')
        .select('id, buyer_phone, buyer_phone_verified, whatsapp_blocked')
        .eq('id', ticket.transaction_id)
        .maybeSingle();
      if (tx) {
        const buyerAuth = await verifyBuyerSessionForOrder(request, tx, supabase);
        if (buyerAuth.valid) authorized = true;
      }
    } else if (ticket.requester_role === 'SELLER' && ticket.requester_user_id) {
      const sellerAuth = await verifyVendorOnboardingSession(request);
      if (sellerAuth.authorized && sellerAuth.user?.id === ticket.requester_user_id) {
        authorized = true;
      }
    }

    if (!authorized) {
      return NextResponse.json(
        { success: false, code: 'FORBIDDEN', error: 'You are not authorised to access this attachment.' },
        { status: 403 }
      );
    }

    const { data: message, error: msgErr } = await supabase
      .from('support_ticket_messages')
      .select('id, ticket_id, attachment_storage_path, attachment_filename')
      .eq('id', messageId)
      .eq('ticket_id', ticket.id)
      .maybeSingle();

    if (msgErr || !message || !message.attachment_storage_path) {
      return NextResponse.json({ success: false, error: 'Attachment not found.' }, { status: 404 });
    }

    const storagePath = String(message.attachment_storage_path);
    if (!storagePath.startsWith('support/') || storagePath.includes('..')) {
      return NextResponse.json(
        { success: false, code: 'INVALID_STORAGE_SCOPE', error: 'Attachment path is outside the allowed support scope.' },
        { status: 403 }
      );
    }

    const { data: signed, error: signErr } = await supabase.storage
      .from(EVIDENCE_BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

    if (signErr || !signed?.signedUrl) {
      return NextResponse.json({ success: false, error: 'Could not generate attachment link.' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      signedUrl: signed.signedUrl,
      filename: message.attachment_filename || 'attachment',
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not load attachment.' }, { status: 500 });
  }
}
