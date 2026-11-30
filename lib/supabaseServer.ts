import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://bepvqjqjybhhpsfbblqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJlcHZxanFqeWJoaHBzZmJibHFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NzY2MjUsImV4cCI6MjEwODI1MjYyNX0.odSrmH_vTuWNS4RRwWhGJ7Q5ifGbk2AolWoS-P7_OXQ';

/**
 * Server-side Supabase client with Service Role privileges.
 * Bypasses RLS to securely execute state transitions, webhooks, and ledger entries.
 * STRICTLY SERVER-SIDE: Never import in client components.
 */
export function getServiceSupabase() {
  const isStrictEnv =
    (process.env.PAYMENTS_MODE === 'live' || process.env.VERCEL_ENV === 'production') &&
    process.env.NEXT_PHASE !== 'phase-production-build';

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (isStrictEnv && (!url || !serviceKey)) {
    throw new Error(
      'CRITICAL CONFIGURATION ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in live/production runtime.'
    );
  }

  const resolvedUrl = url || DEFAULT_SUPABASE_URL;
  const resolvedKey = serviceKey || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

  return createClient(resolvedUrl, resolvedKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
