export type WelcomeTourStatus = 'pending' | 'completed' | 'dismissed';

export interface WelcomeTourState {
  status: WelcomeTourStatus;
  updatedAt: string | null;
  isEstablishedAccount: boolean;
  shouldShowAutomatically: boolean;
}

export function normalizeWelcomeTourStatus(raw: unknown): WelcomeTourStatus {
  if (raw === 'completed' || raw === 'dismissed') {
    return raw;
  }
  return 'pending';
}

/**
 * Resolves whether the first-time seller welcome tour should auto-open.
 *
 * Rules:
 * - Never auto-shows once the seller has completed or dismissed it (persisted on their account across devices).
 * - Never auto-shows for established seller accounts that already have transaction history.
 * - Sellers can always replay it manually from the Help section.
 */
export function resolveWelcomeTourState(params: {
  rawStatus: unknown;
  updatedAt?: unknown;
  existingTransactionCount?: number | null;
}): WelcomeTourState {
  const status = normalizeWelcomeTourStatus(params.rawStatus);
  const updatedAt =
    typeof params.updatedAt === 'string' && params.updatedAt.trim().length > 0
      ? params.updatedAt.trim()
      : null;
  const isEstablishedAccount = Number(params.existingTransactionCount || 0) > 0;
  const shouldShowAutomatically = status === 'pending' && !isEstablishedAccount;

  return {
    status,
    updatedAt,
    isEstablishedAccount,
    shouldShowAutomatically,
  };
}
