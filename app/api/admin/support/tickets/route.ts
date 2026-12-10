import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { verifyAdminSession } from '@/lib/adminAuth';
import { VALID_SUPPORT_CATEGORIES, VALID_SUPPORT_STATUSES } from '@/lib/supportTickets';

/**
 * GET /api/admin/support/tickets
 * Authorized AAL2 Admin Support Inbox listing all tickets and recent messages.
 */
export async function GET(request: NextRequest) {
  const admin = await verifyAdminSession(request);
  if (!admin.authorized) {
    return NextResponse.json(
      { success: false, code: admin.code || 'UNAUTHORIZED', error: admin.error || 'Admin AAL2 authentication required.' },
      { status: admin.statusCode || 401 }
    );
  }

  try {
    const supabase = getServiceSupabase();
    const statusFilter = (request.nextUrl.searchParams.get('status') || '').trim().toUpperCase();
    const categoryFilter = (request.nextUrl.searchParams.get('category') || '').trim().toUpperCase();

    let query = supabase
      .from('support_tickets')
      .select('id, ticket_ref, requester_role, requester_contact_masked, transaction_id, category, subject, status, priority, created_at, updated_at, resolved_at')
      .order('updated_at', { ascending: false })
      .limit(100);

    if (statusFilter && VALID_SUPPORT_STATUSES.has(statusFilter)) {
      query = query.eq('status', statusFilter);
    }
    if (categoryFilter && VALID_SUPPORT_CATEGORIES.has(categoryFilter)) {
      query = query.eq('category', categoryFilter);
    }

    const { data: tickets, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, error: 'Support inbox unavailable.' }, { status: 503 });
    }

    return NextResponse.json({ success: true, tickets: tickets || [] });
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to load admin support inbox.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/support/tickets
 * Allows an AAL2 Admin to reply to, recategorize, or update the status of a support ticket.
 */
export async function POST(request: NextRequest) {
  const admin = await verifyAdminSession(request);
  if (!admin.authorized || !admin.user) {
    return NextResponse.json(
      { success: false, code: admin.code || 'UNAUTHORIZED', error: admin.error || 'Admin AAL2 authentication required.' },
      { status: admin.statusCode || 401 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const ticketId = String(body?.ticketId || '').trim();
    const replyMessage = typeof body?.replyMessage === 'string' ? body.replyMessage.trim() : '';
    const nextStatus = typeof body?.status === 'string' ? body.status.trim().toUpperCase() : '';
    const nextCategory = typeof body?.category === 'string' ? body.category.trim().toUpperCase() : '';

    if (!ticketId) {
      return NextResponse.json({ success: false, error: 'ticketId is required.' }, { status: 400 });
    }
    if (nextStatus && !VALID_SUPPORT_STATUSES.has(nextStatus)) {
      return NextResponse.json({ success: false, error: 'Invalid ticket status.' }, { status: 400 });
    }
    if (nextCategory && !VALID_SUPPORT_CATEGORIES.has(nextCategory)) {
      return NextResponse.json({ success: false, error: 'Invalid ticket category.' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { data: ticket } = await supabase
      .from('support_tickets')
      .select('id, ticket_ref, status')
      .eq('id', ticketId)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found.' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    if (replyMessage) {
      const { error: msgErr } = await supabase.from('support_ticket_messages').insert({
        ticket_id: ticket.id,
        sender_role: 'ADMIN',
        sender_user_id: admin.user.id,
        sender_label: 'Relyvora Support',
        body: replyMessage.slice(0, 3000),
      });
      if (msgErr) {
        return NextResponse.json({ success: false, error: 'Could not save administrator reply.' }, { status: 500 });
      }
    }

    const updates: Record<string, unknown> = { updated_at: nowIso };
    if (nextStatus) {
      updates.status = nextStatus;
      if (nextStatus === 'RESOLVED' || nextStatus === 'CLOSED') {
        updates.resolved_at = nowIso;
      }
    } else if (replyMessage) {
      updates.status = 'AWAITING_CUSTOMER';
    }
    if (nextCategory) {
      updates.category = nextCategory;
    }

    const { data: updated, error: updErr } = await supabase
      .from('support_tickets')
      .update(updates)
      .eq('id', ticket.id)
      .select('id, ticket_ref, category, status, updated_at, resolved_at')
      .single();

    if (updErr) {
      return NextResponse.json({ success: false, error: 'Could not update ticket.' }, { status: 500 });
    }

    return NextResponse.json({ success: true, ticket: updated });
  } catch {
    return NextResponse.json({ success: false, error: 'Admin support action failed.' }, { status: 500 });
  }
}
