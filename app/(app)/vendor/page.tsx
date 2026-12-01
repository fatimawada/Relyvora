import React from 'react';
import type { Metadata } from 'next';
import { VendorPortalClient } from '@/components/vendor/VendorPortalClient';
import { getVendorGateSnapshotServer } from '@/lib/launchGates';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Seller Dashboard — Relyvora Nigeria',
  description: 'Sign in with a six-digit email code to manage your Relyvora Nigeria seller account, payment links, and orders.',
};

export default async function VendorDashboardPage() {
  const initialGates = await getVendorGateSnapshotServer(null);
  return <VendorPortalClient initialGates={initialGates} />;
}
