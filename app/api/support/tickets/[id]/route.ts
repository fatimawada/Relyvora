import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { verifyAdminSession } from '@/lib/adminAuth';
import { verifyVendorOnboardingSession } from '@/lib/vendorAuth';
import { verifyBuyerSessionForOrder } from '@/lib/buyerSession';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';

async function authorizeTicketAccess(
  request: NextRequest,
  ticket: any,
  supabase: ReturnType<typeof getServiceSupabase>
): Promise<{ authorized: boolean; role: 'BUYER' | 'SELLER' | 'ADMIN' | null; userId: string | null; statusCode: number; error?: string }> {
  // 1. Check Admin AAL2
  const adminCheck = await verifyAdminSession(request);
  if (adminCheck.authorized && adminCheck.user) {
    return { authorized: true, role: 'ADMIN', userId: adminCheck.user.id, statusCode: 200 };
  }

  // 2. Buyer ticket scoped to an order
  if (ticket.requester_role === 'BUYER' && ticket.transaction_id) {
    const { data: tx } = await supabase
      .from('transactions')
      .select('id, buyer_phone, buyer_phone_verified, whatsapp_blocked')
      .eq('id', ticket.transaction_id)
      .maybeSingle();
    if (tx) {
      const buyerAuth = await verifyBuyerSessionForOrder(request, tx, supabase);
      if (buyerAuth.valid) {
        return { authorized: true, role: 'BUYER', userId: null, statusCode: 200 };
      }
    }
  }

  // 3. Owning Seller ticket
  if (ticket.requester_role === 'SELLER' && ticket.requester_user_id) {
    const sellerAuth = await verifyVendorOnboardingSession(request);
    if (sellerAuth.authorized && sellerAuth.user && sellerAuth.user.id === ticket.requester_user_id) {
      return { authorized: true, role: 'SELLER', userId: sellerAuth.user.id, statusCode: 200 };
    }
  }

  return {
    authorized: false,
    role: null,
    userId: null,
    statusCode: 403,
    error: 'You are not authorised to view or reply to this support ticket.',
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = getServiceSupabase();

    const { data: ticket, error } = await supabase
      .from('support_tickets')
      .select('id, ticket_ref, requester_role, requester_user_id, requester_contact_masked, transaction_id, category, subject, status, priority, created_at, updated_at, resolved_at')
      .eq('id', id)
      .maybeSingle();

    if (error || !ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found.' }, { status: 404 });
    }

    const auth = await authorizeTicketAccess(request, ticket, supabase);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.statusCode });
    }

    const { data: messages } = await supabase
      .from('support_ticket_messages')
      .select('id, sender_role, sender_label, body, attachment_filename, created_at')
      .eq('ticket_id', ticket.id)
      .order('created_at', { ascending: true });

    const { requester_user_id: _omit, ...safeTicket } = ticket;
    return NextResponse.json({
      success: true,
      ticket: safeTicket,
      messages: messages || [],
      viewerRole: auth.role,
    });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not load support ticket.' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const message = String(body?.message || '').trim();
    if (message.length < 2 || message.length > 3000) {
      return NextResponse.json(
        { success: false, error: 'Reply must be between 2 and 3,000 characters.' },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();
    const clientIp = getClientIp(request);
    const rl = await checkSharedRateLimit(`${clientIp}:support_reply:${id}`, 10, 15 * 60 * 1000, supabase);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Too many replies. Please wait a moment.' }, { status: 429 });
    }

    const { data: ticket } = await supabase
      .from('support_tickets')
      .select('id, ticket_ref, requester_role, requester_user_id, transaction_id, status')
      .eq('id', id)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found.' }, { status: 404 });
    }

    const auth = await authorizeTicketAccess(request, ticket, supabase);
    if (!auth.authorized || !auth.role) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.statusCode });
    }

    if (ticket.status === 'CLOSED') {
      return NextResponse.json(
        { success: false, error: 'This ticket is closed. Open a new support request if you need more help.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const senderLabel =
      auth.role === 'ADMIN' ? 'Relyvora Support' : auth.role === 'SELLER' ? 'Seller' : 'Buyer';

    const { error: msgErr } = await supabase.from('support_ticket_messages').insert({
      ticket_id: ticket.id,
      sender_role: auth.role,
      sender_user_id: auth.userId,
      sender_label: senderLabel,
      body: message,
    });
    if (msgErr) {
      return NextResponse.json({ success: false, error: 'Could not save reply.' }, { status: 500 });
    }

    const nextStatus =
      auth.role === 'ADMIN' ? 'AWAITING_CUSTOMER' : ticket.status === 'AWAITING_CUSTOMER' ? 'IN_REVIEW' : ticket.status;

    await supabase
      .from('support_tickets')
      .update({ status: nextStatus, updated_at: nowIso })
      .eq('id', ticket.id);

    return NextResponse.json({ success: true, status: nextStatus });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not send reply.' }, { status: 500 });
  }
}
