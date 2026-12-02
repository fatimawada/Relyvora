import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { createRequestSsrClient, extractRequestBearerToken } from '@/lib/vendorAuth';

const ALLOWED_TOUR_STATUSES = new Set(['completed', 'dismissed']);

/**
 * POST /api/vendor/preferences
 *
 * Persists authenticated seller UI preferences (starting with welcome tour completion/dismissal)
 * on the seller's Supabase Auth user metadata so preference state synchronises across devices
 * and browsers for both newly registered and verified sellers.
 */
export async function POST(request: NextRequest) {
  try {
    const ssrClient = createRequestSsrClient(request);
    const bearerToken = extractRequestBearerToken(request);

    let authUser: any = null;
    try {
      const userRes = bearerToken
        ? await ssrClient.auth.getUser(bearerToken)
        : await ssrClient.auth.getUser();
      if (!userRes?.error && userRes?.data?.user?.id) {
        authUser = userRes.data.user;
      }
    } catch {
      authUser = null;
    }

    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    if (!authUser.email_confirmed_at) {
      return NextResponse.json(
        { success: false, error: 'Confirmed seller email required.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);
    const welcomeTourStatus =
      typeof body?.welcomeTourStatus === 'string' ? body.welcomeTourStatus.trim() : '';

    if (!ALLOWED_TOUR_STATUSES.has(welcomeTourStatus)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid welcomeTourStatus. Expected "completed" or "dismissed".',
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const existingMeta =
      authUser.user_metadata && typeof authUser.user_metadata === 'object'
        ? authUser.user_metadata
        : {};

    const adminDb = getServiceSupabase();
    const { error: updateErr } = await adminDb.auth.admin.updateUserById(String(authUser.id), {
      user_metadata: {
        ...existingMeta,
        welcome_tour_status: welcomeTourStatus,
        welcome_tour_updated_at: nowIso,
      },
    });

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: 'Could not save seller preference.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      welcomeTour: {
        status: welcomeTourStatus,
        updatedAt: nowIso,
        shouldShowAutomatically: false,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to save seller preference.' },
      { status: 500 }
    );
  }
}
