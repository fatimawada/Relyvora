/**
 * Consistent Nigerian date & time formatting in West Africa Time (Africa/Lagos, UTC+1).
 */

const WAT_TIMEZONE = 'Africa/Lagos';

export function formatWatDateTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    const formatted = new Intl.DateTimeFormat('en-NG', {
      timeZone: WAT_TIMEZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return `${formatted} WAT`;
  } catch {
    return date.toISOString();
  }
}

export function formatWatDate(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat('en-NG', {
      timeZone: WAT_TIMEZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatShortOrderRef(id: string | null | undefined): string {
  if (!id) return 'REF-ORDER';
  return `REF-${id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}`;
}
