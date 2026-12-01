/**
 * Authoritative Server-Side Authentication-Aware Routing for the Nigerian App Root (/ng, ng.relyvora.com/)
 *
 * Rules:
 * - Unauthenticated / expired / unconfirmed email -> render sign-in screen (no redirect loop).
 * - Authenticated + incomplete registration (missing store name or phone) -> /vendor/onboarding?step=1.
 * - Authenticated + registered, awaiting verification:
 *     - When KYC verification is open (kycEnabled = true) -> /vendor/onboarding?step=2.
 *     - When KYC verification is gated pre-launch (kycEnabled = false) -> /vendor (setup dashboard).
 * - Authenticated + verified seller -> /vendor (seller dashboard).
 * - Strictly read-only: NEVER auto-creates, associates, or verifies seller accounts.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getServiceSupabase } from '@/lib/supabaseServer';
import { isKycEnabledServer } from '@/lib/launchGates';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

export type NgEntryResolution =
  | { action: 'render_auth' }
  | {
      action: 'redirect';
      destination: '/vendor' | '/vendor/onboarding?step=1' | '/vendor/onboarding?step=2';
      reason:
        | 'verified_seller'
        | 'incomplete_registration'
        | 'verification_pending_kyc_open'
        | 'verification_pending_prelaunch';
    };

export interface NgEntryDecisionInput {
  authenticated: boolean;
  emailConfirmed?: boolean;
  step1Complete: boolean;
  kycStatus?: string | null;
  kycEnabled: boolean;
}

export function decideNgEntryDestination(input: NgEntryDecisionInput): NgEntryResolution {
  if (!input.authenticated || input.emailConfirmed === false) {
    return { action: 'render_auth' };
  }

  const normalizedKyc = String(input.kycStatus || '').trim().toLowerCase();
  if (normalizedKyc === 'verified') {
    return {
      action: 'redirect',
      destination: '/vendor',
      reason: 'verified_seller',
    };
  }

  if (!input.step1Complete) {
    return {
      action: 'redirect',
      destination: '/vendor/onboarding?step=1',
      reason: 'incomplete_registration',
    };
  }

  if (input.kycEnabled) {
    return {
      action: 'redirect',
      destination: '/vendor/onboarding?step=2',
      reason: 'verification_pending_kyc_open',
    };
  }

  return {
    action: 'redirect',
    destination: '/vendor',
    reason: 'verification_pending_prelaunch',
  };
}

export async function resolveNgEntryDestinationServer(): Promise<NgEntryResolution> {
  try {
    const cookieStore = await cookies();
    const allCookies = cookieStore.getAll();
    const hasSupabaseCookie = allCookies.some(
      (c) => c.name.startsWith('sb-') && c.name.includes('auth-token')
    );

    // Fast path for unauthenticated visitors: avoid unnecessary remote auth round-trip
    if (!hasSupabaseCookie) {
      return { action: 'render_auth' };
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

    const ssrClient = createServerClient(url, key, {
      cookies: {
        getAll() {
          return allCookies;
        },
        setAll() {
          // Read-only inside Server Component render
        },
      },
    });

    const { data, error } = await ssrClient.auth.getUser();
    const authUser = !error ? data?.user : null;

    if (!authUser || !authUser.id || !authUser.email || !authUser.email_confirmed_at) {
      return { action: 'render_auth' };
    }

    const normalizedEmail = String(authUser.email).trim().toLowerCase();
    const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
    const adminDb = getServiceSupabase();

    const [{ data: vendorRow }, kycEnabled] = await Promise.all([
      adminDb
        .from('vendors')
        .select('id, store_name, phone_number, kyc_status')
        .or(`user_id.eq.${authUser.id},email.eq.${normalizedEmail}`)
        .limit(1)
        .maybeSingle(),
      isKycEnabledServer(),
    ]);

    const resolvedStoreName = String(vendorRow?.store_name || meta.store_name || '').trim();
    const resolvedPhone = String(vendorRow?.phone_number || meta.phone_number || '').trim();
    const step1Complete = Boolean(resolvedStoreName && resolvedPhone);

    return decideNgEntryDestination({
      authenticated: true,
      emailConfirmed: Boolean(authUser.email_confirmed_at),
      step1Complete,
      kycStatus: vendorRow?.kyc_status || null,
      kycEnabled,
    });
  } catch {
    // Fail closed to sign-in screen if session validation fails
    return { action: 'render_auth' };
  }
}
