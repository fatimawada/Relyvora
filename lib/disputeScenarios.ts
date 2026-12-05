/**
 * Relyvora Internal Dispute Resolution Scenarios & Business-Day SLA Schedule
 *
 * Updated operating schedule (Mon–Fri WAT, excluding applicable Nigerian public holidays):
 * - Buyer dispute reporting: within 2 business days of delivery or applicable missed deadline
 * - Counterparty response: within 2 business days of notification (16 business hours @ 08:00–20:00? -> 2 full business days = 24 business hours at 12h/day)
 * - Relyvora acknowledgement target: 1 business day
 * - Relyvora decision target: within 5 business days after evidence collection closes
 *
 * Notice: No funds are awarded automatically solely because one party fails to respond.
 * Statutory consumer rights outside the internal dispute window remain preserved.
 */

export type RefundClassification =
  | 'FULL_REFUND_ALL_CHARGES'
  | 'ORDER_REFUND_FEE_RETAINED'
  | 'PARTIAL_REFUND'
  | 'DUPLICATE_OR_EXCESS_REFUND'
  | 'RELYVORA_PROCESSING_ERROR'
  | 'SELLER_PAYOUT_NO_REFUND';

export interface DisputeScenario {
  id: number;
  name: string;
  /** Plain-language customer-facing category label without internal scenario numbering */
  plainTitle: string;
  /** Roles permitted to open this dispute category (enforced both client- and server-side) */
  allowedRoles: readonly ('BUYER' | 'VENDOR')[];
  /** Transaction statuses in which this dispute category is eligible */
  allowedStatuses: readonly ('FUNDS_LOCKED' | 'DISPATCHED')[];
  badge: string;
  slaBusinessDays: 2 | 5;
  slaHours: 24;
  slaLabel: string;
  resolutionType: 'FULL_REFUND_BUYER' | 'FULL_PAYOUT_VENDOR' | 'SPLIT_MINUS_DELIVERY' | 'CUSTOM_SPLIT';
  defaultRefundClassification: RefundClassification;
  description: string;
  evidenceRequired: string;
  policyResolution: string;
}

export const DISPUTE_OPERATING_TARGETS = {
  buyerReportBusinessDays: 2,
  counterpartyResponseBusinessDays: 2,
  acknowledgementBusinessDays: 1,
  decisionTargetBusinessDays: 5,
} as const;

export const DISPUTE_SCENARIOS: DisputeScenario[] = [
  {
    id: 1,
    name: 'Quality Mismatch ("What I Ordered vs. What I Got")',
    plainTitle: 'Item does not match what I ordered',
    allowedRoles: ['BUYER'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Order Amount Refund',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'FULL_REFUND_BUYER',
    defaultRefundClassification: 'ORDER_REFUND_FEE_RETAINED',
    description: "The delivered item materially differs from the seller's agreed description, size, or photos.",
    evidenceRequired:
      'Buyer uploads clear photos or unboxing video within 2 business days where reasonably possible. Seller provides original listing or chat agreement.',
    policyResolution:
      'Once verified following review, Relyvora issues a refund of the order amount (protection fee is retained under current configurable rules unless a Relyvora processing error or statutory exception applies).',
  },
  {
    id: 2,
    name: 'Buyer Refuses Delivery / Unreachable',
    plainTitle: 'Buyer unreachable or refused delivery',
    allowedRoles: ['VENDOR'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Partial Split (Minus Delivery)',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'SPLIT_MINUS_DELIVERY',
    defaultRefundClassification: 'PARTIAL_REFUND',
    description:
      'The seller dispatches the item, but the buyer is unreachable or declines delivery despite prior arrangement.',
    evidenceRequired:
      'Seller submits dispatch waybill, rider call logs showing repeated attempts, and arrival proof.',
    policyResolution:
      'If agreed delivery charges are recorded or verified by evidence, Relyvora pays the verified delivery charge to the seller and refunds the remaining order amount to the buyer.',
  },
  {
    id: 3,
    name: 'Item Taken, Code Withheld',
    plainTitle: 'Buyer received item but withheld release code',
    allowedRoles: ['VENDOR'],
    allowedStatuses: ['DISPATCHED'],
    badge: '2 Business Days Review',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'FULL_PAYOUT_VENDOR',
    defaultRefundClassification: 'SELLER_PAYOUT_NO_REFUND',
    description:
      'The buyer takes physical possession of the order without providing the 6-digit confirmation code and does not return the item or open a valid dispute.',
    evidenceRequired:
      'Seller submits verifiable handover proof (signed waybill, handover photo, or buyer chat acknowledging receipt).',
    policyResolution:
      'Relyvora notifies the buyer with a 2 business day response deadline to submit valid defect evidence or confirm delivery. Relyvora reviews all evidence manually before deciding settlement.',
  },
  {
    id: 4,
    name: 'Item Damaged in Transit',
    plainTitle: 'Item arrived damaged',
    allowedRoles: ['BUYER'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Order Amount Refund',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'FULL_REFUND_BUYER',
    defaultRefundClassification: 'ORDER_REFUND_FEE_RETAINED',
    description: 'The item arrives broken, spilled, or physically damaged on delivery.',
    evidenceRequired:
      'Buyer provides clear photos or unboxing video documenting the damage and packaging.',
    policyResolution:
      'Following review, Relyvora refunds the order amount to the buyer (protection fee retained unless a Relyvora error or statutory exception applies). Seller handles courier claims with their logistics provider.',
  },
  {
    id: 5,
    name: 'Partial Acceptance (Multi-Item Orders)',
    plainTitle: 'Only some items are acceptable (multi-item order)',
    allowedRoles: ['BUYER'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Evidence-Based Split',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'CUSTOM_SPLIT',
    defaultRefundClassification: 'PARTIAL_REFUND',
    description:
      'A buyer receives multiple items under a single order, accepts some, and rejects others due to defects or mismatch.',
    evidenceRequired:
      'Evidence of agreed per-item values, photos of rejected item(s), and confirmation of items accepted.',
    policyResolution:
      'Relyvora determines an evidence-based split from agreed item values (never an arbitrary 50/50 split). Sellers are not charged the protection fee again during partial settlement.',
  },
  {
    id: 6,
    name: 'Seller Failure to Dispatch ("Unfulfilled Dispatch")',
    plainTitle: 'Seller has not dispatched my order',
    allowedRoles: ['BUYER'],
    allowedStatuses: ['FUNDS_LOCKED'],
    badge: 'Admin Review & Refund',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'FULL_REFUND_BUYER',
    defaultRefundClassification: 'ORDER_REFUND_FEE_RETAINED',
    description:
      'Payment was confirmed, but the seller fails to provide valid dispatch proof within 3 calendar days (same-city) or 7 calendar days (interstate).',
    evidenceRequired:
      'System dispatch records and any seller courier waybill or chat explanation submitted within 2 business days of notice.',
    policyResolution:
      'Overdue orders are flagged for administrative review. If no valid dispatch proof is established after review, Relyvora refunds the buyer and records a compliance strike.',
  },
  {
    id: 7,
    name: 'Buyer Declines Matching Order at Delivery',
    plainTitle: 'Buyer declined matching item at delivery',
    allowedRoles: ['VENDOR'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Minus Agreed Delivery',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'SPLIT_MINUS_DELIVERY',
    defaultRefundClassification: 'PARTIAL_REFUND',
    description:
      'The delivered item matches the seller description accurately, but the buyer declines acceptance at delivery.',
    evidenceRequired:
      'Seller provides original listing/agreement alongside photos of the delivered item and verified dispatch/delivery receipt.',
    policyResolution:
      'Where delivery charges are recorded or verifiably established, Relyvora refunds the buyer minus the agreed delivery fee and pays the delivery fee to the seller.',
  },
  {
    id: 8,
    name: 'Lost or Incomplete Delivery in Transit',
    plainTitle: 'Package lost in transit or never arrived',
    allowedRoles: ['BUYER'],
    allowedStatuses: ['DISPATCHED'],
    badge: 'Order Amount Refund',
    slaBusinessDays: 2,
    slaHours: 24,
    slaLabel: '2 Business Days Response Window',
    resolutionType: 'FULL_REFUND_BUYER',
    defaultRefundClassification: 'ORDER_REFUND_FEE_RETAINED',
    description:
      'The package is lost in transit, fails to arrive, or arrives incomplete and non-delivery is confirmed.',
    evidenceRequired: 'Seller dispatch waybill/tracking status and buyer non-receipt confirmation.',
    policyResolution:
      'Incomplete delivery does not independently authorise seller payment. Following review, Relyvora refunds the buyer; seller pursues recovery from their logistics provider.',
  },
];

export function getScenarioById(id: number): DisputeScenario | undefined {
  return DISPUTE_SCENARIOS.find((s) => s.id === id);
}

/**
 * Returns dispute categories eligible for the given actor role and transaction status.
 */
export function getEligibleDisputeScenarios(
  role: 'BUYER' | 'VENDOR',
  status: string
): DisputeScenario[] {
  const normalizedStatus = String(status || '').toUpperCase();
  return DISPUTE_SCENARIOS.filter(
    (s) =>
      s.allowedRoles.includes(role) &&
      s.allowedStatuses.includes(normalizedStatus as 'FUNDS_LOCKED' | 'DISPATCHED')
  );
}

/**
 * Authoritative server-side eligibility check for a submitted dispute scenario.
 */
export function validateDisputeScenarioEligibility(
  scenarioId: number | null,
  role: 'BUYER' | 'VENDOR',
  status: string
): { valid: boolean; error?: string; scenario?: DisputeScenario } {
  if (scenarioId === null) {
    return { valid: true };
  }
  const sc = getScenarioById(scenarioId);
  if (!sc) {
    return { valid: false, error: 'Selected dispute category is invalid.' };
  }
  if (!sc.allowedRoles.includes(role)) {
    return {
      valid: false,
      error: 'That dispute category is not available for your role on this order.',
    };
  }
  const normalizedStatus = String(status || '').toUpperCase();
  if (!sc.allowedStatuses.includes(normalizedStatus as 'FUNDS_LOCKED' | 'DISPATCHED')) {
    return {
      valid: false,
      error:
        normalizedStatus === 'FUNDS_LOCKED'
          ? 'Delivery disputes can only be opened after the order has been dispatched.'
          : 'That dispute category is not available for this order stage.',
    };
  }
  return { valid: true, scenario: sc };
}

/**
 * Legacy helper kept for countdown UI compatibility; uses wall-clock hours cleanly.
 */
export function calculateSlaCountdown(
  disputedAtIso: string,
  slaHours: number
): {
  deadline: Date;
  isExpired: boolean;
  hoursRemaining: number;
  minutesRemaining: number;
  secondsRemaining: number;
  formattedRemaining: string;
  percentElapsed: number;
} {
  const disputedAt = new Date(disputedAtIso).getTime();
  const deadlineMs = disputedAt + slaHours * 3600 * 1000;
  const nowMs = Date.now();
  const diffMs = deadlineMs - nowMs;

  const totalSlaMs = Math.max(60000, slaHours * 3600 * 1000);
  const elapsedMs = Math.max(0, nowMs - disputedAt);
  const percentElapsed = Math.min(100, Math.max(0, Math.round((elapsedMs / totalSlaMs) * 100)));

  if (diffMs <= 0) {
    return {
      deadline: new Date(deadlineMs),
      isExpired: true,
      hoursRemaining: 0,
      minutesRemaining: 0,
      secondsRemaining: 0,
      formattedRemaining: 'DEADLINE PASSED',
      percentElapsed: 100,
    };
  }

  const hours = Math.floor(diffMs / (3600 * 1000));
  const minutes = Math.floor((diffMs % (3600 * 1000)) / (60 * 1000));
  const seconds = Math.floor((diffMs % (60 * 1000)) / 1000);

  return {
    deadline: new Date(deadlineMs),
    isExpired: false,
    hoursRemaining: hours,
    minutesRemaining: minutes,
    secondsRemaining: seconds,
    formattedRemaining: `${hours.toString().padStart(2, '0')}:${minutes
      .toString()
      .padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`,
    percentElapsed,
  };
}

export interface BusinessHoursConfig {
  timezone?: string;
  start_hour?: number; // Default 8 (08:00 WAT)
  end_hour?: number;   // Default 20 (20:00 WAT)
  work_days?: number[]; // 0=Sun..6=Sat; Monday–Friday [1,2,3,4,5]
  holidays?: string[];  // Optional YYYY-MM-DD Nigerian public holidays in WAT
}

export const DISPUTE_POLICY_BUSINESS_HOURS_DEFAULT: Required<BusinessHoursConfig> = {
  timezone: 'Africa/Lagos',
  start_hour: 8,
  end_hour: 20,
  work_days: [1, 2, 3, 4, 5],
  holidays: [],
};

function getZonedParts(
  date: Date,
  timeZone: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
  isoDate: string;
} {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = Number(map.get('year') || 1970);
  const month = Number(map.get('month') || 1);
  const day = Number(map.get('day') || 1);
  const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    year,
    month,
    day,
    hour: Number(map.get('hour') || 0) % 24,
    minute: Number(map.get('minute') || 0),
    second: Number(map.get('second') || 0),
    weekday: weekdayMap[map.get('weekday') || 'Mon'] ?? 1,
    isoDate,
  };
}

/**
 * Adds `slaHours` of business-hour time starting from `startIso`.
 * Monday–Friday WAT (08:00–20:00, 12h/business-day -> 24h = 2 business days),
 * excluding configurable Nigerian public holidays (`holidays`).
 */
export function calculateBusinessHoursDeadline(
  startIso: string,
  slaHours: number,
  config?: BusinessHoursConfig
): Date {
  const tz = config?.timezone || DISPUTE_POLICY_BUSINESS_HOURS_DEFAULT.timezone;
  const startHour = Number(config?.start_hour ?? DISPUTE_POLICY_BUSINESS_HOURS_DEFAULT.start_hour);
  const endHour = Number(config?.end_hour ?? DISPUTE_POLICY_BUSINESS_HOURS_DEFAULT.end_hour);
  const workDays = new Set(
    Array.isArray(config?.work_days) && config!.work_days.length > 0
      ? config!.work_days
      : DISPUTE_POLICY_BUSINESS_HOURS_DEFAULT.work_days
  );
  const holidays = new Set(Array.isArray(config?.holidays) ? config!.holidays : []);

  let remainingMinutes = Math.max(1, Math.round(slaHours * 60));
  let cursorMs = new Date(startIso).getTime();
  if (Number.isNaN(cursorMs)) cursorMs = Date.now();

  const MAX_ITER = 60 * 24 * 12; // up to 60 days safety guard
  const stepMs = 5 * 60 * 1000;
  let guard = 0;
  while (remainingMinutes > 0 && guard < MAX_ITER) {
    guard++;
    const z = getZonedParts(new Date(cursorMs), tz);
    const inWorkDay = workDays.has(z.weekday) && !holidays.has(z.isoDate);
    const minuteOfDay = z.hour * 60 + z.minute;
    if (inWorkDay && minuteOfDay >= startHour * 60 && minuteOfDay < endHour * 60) {
      remainingMinutes -= 5;
    }
    cursorMs += stepMs;
  }

  return new Date(cursorMs);
}

/**
 * Business-hour aware countdown against either an explicit precomputed deadline ISO or SLA hours.
 */
export function calculateBusinessSlaCountdown(
  disputedAtIso: string,
  slaHours: number,
  explicitDeadlineIso?: string | null,
  config?: BusinessHoursConfig
): {
  deadline: Date;
  isExpired: boolean;
  hoursRemaining: number;
  minutesRemaining: number;
  secondsRemaining: number;
  formattedRemaining: string;
  percentElapsed: number;
} {
  const disputedMs = new Date(disputedAtIso).getTime();
  const deadline = explicitDeadlineIso
    ? new Date(explicitDeadlineIso)
    : calculateBusinessHoursDeadline(disputedAtIso, slaHours, config);
  const deadlineMs = deadline.getTime();
  const nowMs = Date.now();
  const diffMs = deadlineMs - nowMs;
  const spanMs = Math.max(60000, deadlineMs - disputedMs);
  const percentElapsed = Math.min(100, Math.max(0, Math.round(((nowMs - disputedMs) / spanMs) * 100)));

  if (diffMs <= 0) {
    return {
      deadline,
      isExpired: true,
      hoursRemaining: 0,
      minutesRemaining: 0,
      secondsRemaining: 0,
      formattedRemaining: 'DEADLINE PASSED',
      percentElapsed: 100,
    };
  }

  const hours = Math.floor(diffMs / (3600 * 1000));
  const minutes = Math.floor((diffMs % (3600 * 1000)) / (60 * 1000));
  const seconds = Math.floor((diffMs % (60 * 1000)) / 1000);
  const formattedRemaining = `${hours.toString().padStart(2, '0')}:${minutes
    .toString()
    .padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

  return {
    deadline,
    isExpired: false,
    hoursRemaining: hours,
    minutesRemaining: minutes,
    secondsRemaining: seconds,
    formattedRemaining,
    percentElapsed,
  };
}
