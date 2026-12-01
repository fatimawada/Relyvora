import React from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { resolveNgEntryDestinationServer } from '@/lib/ngEntryRouting';
import { SellerAuthScreen } from '@/components/auth/SellerAuthScreen';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign In — Relyvora Nigeria',
  description:
    'Sign in to your Relyvora Nigeria seller account to create payment links, track protected orders, and manage settlements.',
};

export default async function NigerianAppEntryPage() {
  const entry = await resolveNgEntryDestinationServer();

  if (entry.action === 'redirect') {
    redirect(entry.destination);
  }

  return <SellerAuthScreen autoRouteActiveSession />;
}
