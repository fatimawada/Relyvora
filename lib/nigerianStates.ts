/**
 * Centralized Nigerian State & FCT Mapping
 *
 * Separates customer-facing display labels from verified Anchor BaaS API values.
 * Verified against Anchor endpoint: GET /api/v1/countries/NG/states (37 administrative divisions).
 */

export interface NigerianStateOption {
  /** Human-readable label shown to sellers in registration/onboarding UI */
  readonly label: string;
  /** Exact state value accepted by Anchor API (GET /api/v1/countries/NG/states -> name) */
  readonly anchorValue: string;
  /** Official 2-letter Anchor stateCode */
  readonly stateCode: string;
  /** Accepted legacy/saved aliases normalized to this state */
  readonly aliases?: readonly string[];
}

export const NIGERIAN_STATE_OPTIONS: readonly NigerianStateOption[] = [
  { label: 'Abia', anchorValue: 'Abia', stateCode: 'AB' },
  { label: 'Adamawa', anchorValue: 'Adamawa', stateCode: 'AD' },
  { label: 'Akwa Ibom', anchorValue: 'Akwa Ibom', stateCode: 'AK', aliases: ['akwa-ibom', 'akwaibom'] },
  { label: 'Anambra', anchorValue: 'Anambra', stateCode: 'AN' },
  { label: 'Bauchi', anchorValue: 'Bauchi', stateCode: 'BA' },
  { label: 'Bayelsa', anchorValue: 'Bayelsa', stateCode: 'BY' },
  { label: 'Benue', anchorValue: 'Benue', stateCode: 'BE' },
  { label: 'Borno', anchorValue: 'Borno', stateCode: 'BO' },
  { label: 'Cross River', anchorValue: 'Cross River', stateCode: 'CR', aliases: ['cross-river', 'crossriver'] },
  { label: 'Delta', anchorValue: 'Delta', stateCode: 'DE' },
  { label: 'Ebonyi', anchorValue: 'Ebonyi', stateCode: 'EB' },
  { label: 'Edo', anchorValue: 'Edo', stateCode: 'ED' },
  { label: 'Ekiti', anchorValue: 'Ekiti', stateCode: 'EK' },
  { label: 'Enugu', anchorValue: 'Enugu', stateCode: 'EN' },
  {
    label: 'FCT - Abuja',
    anchorValue: 'FCT',
    stateCode: 'FC',
    aliases: [
      'fct',
      'fct abuja',
      'fct - abuja',
      'fct-abuja',
      'abuja',
      'abuja fct',
      'abuja - fct',
      'federal capital territory',
      'federal capital territory abuja',
      'federal capital territory - abuja',
      'f.c.t',
      'f.c.t.',
      'f.c.t. abuja',
      'f.c.t - abuja',
    ],
  },
  { label: 'Gombe', anchorValue: 'Gombe', stateCode: 'GO' },
  { label: 'Imo', anchorValue: 'Imo', stateCode: 'IM' },
  { label: 'Jigawa', anchorValue: 'Jigawa', stateCode: 'JI' },
  { label: 'Kaduna', anchorValue: 'Kaduna', stateCode: 'KD' },
  { label: 'Kano', anchorValue: 'Kano', stateCode: 'KN' },
  { label: 'Katsina', anchorValue: 'Katsina', stateCode: 'KT' },
  { label: 'Kebbi', anchorValue: 'Kebbi', stateCode: 'KE' },
  { label: 'Kogi', anchorValue: 'Kogi', stateCode: 'KO' },
  { label: 'Kwara', anchorValue: 'Kwara', stateCode: 'KW' },
  { label: 'Lagos', anchorValue: 'Lagos', stateCode: 'LA' },
  { label: 'Nasarawa', anchorValue: 'Nasarawa', stateCode: 'NA', aliases: ['nassarawa'] },
  { label: 'Niger', anchorValue: 'Niger', stateCode: 'NI' },
  { label: 'Ogun', anchorValue: 'Ogun', stateCode: 'OG' },
  { label: 'Ondo', anchorValue: 'Ondo', stateCode: 'ON' },
  { label: 'Osun', anchorValue: 'Osun', stateCode: 'OS' },
  { label: 'Oyo', anchorValue: 'Oyo', stateCode: 'OY' },
  { label: 'Plateau', anchorValue: 'Plateau', stateCode: 'PL' },
  { label: 'Rivers', anchorValue: 'Rivers', stateCode: 'RI', aliases: ['river'] },
  { label: 'Sokoto', anchorValue: 'Sokoto', stateCode: 'SO' },
  { label: 'Taraba', anchorValue: 'Taraba', stateCode: 'TA' },
  { label: 'Yobe', anchorValue: 'Yobe', stateCode: 'YO' },
  { label: 'Zamfara', anchorValue: 'Zamfara', stateCode: 'ZA' },
] as const;

export const NIGERIAN_STATE_LABELS: readonly string[] = NIGERIAN_STATE_OPTIONS.map((s) => s.label);

export const ANCHOR_NG_STATE_VALUES: ReadonlySet<string> = new Set(
  NIGERIAN_STATE_OPTIONS.map((s) => s.anchorValue)
);

function normalizeStateKey(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bstate\b/gi, ' ')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const LOOKUP_BY_KEY = new Map<string, NigerianStateOption>();
for (const option of NIGERIAN_STATE_OPTIONS) {
  LOOKUP_BY_KEY.set(normalizeStateKey(option.label), option);
  LOOKUP_BY_KEY.set(normalizeStateKey(option.anchorValue), option);
  LOOKUP_BY_KEY.set(option.stateCode.toLowerCase(), option);
  LOOKUP_BY_KEY.set(normalizeStateKey(option.label.replace(/-/g, ' ')), option);
  for (const alias of option.aliases || []) {
    LOOKUP_BY_KEY.set(normalizeStateKey(alias), option);
  }
}

export interface ResolvedNigerianState {
  valid: boolean;
  anchorValue: string | null;
  displayLabel: string | null;
  stateCode: string | null;
}

/**
 * Normalizes any customer-facing display label, saved address state, state code,
 * or Anchor value to the verified Anchor-compatible state string.
 */
export function resolveAnchorNgState(rawState?: string | null): ResolvedNigerianState {
  if (typeof rawState !== 'string' || !rawState.trim()) {
    return { valid: false, anchorValue: null, displayLabel: null, stateCode: null };
  }

  const key = normalizeStateKey(rawState);
  const direct = LOOKUP_BY_KEY.get(key) || LOOKUP_BY_KEY.get(key.replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' '));
  if (!direct) {
    return { valid: false, anchorValue: null, displayLabel: null, stateCode: null };
  }

  return {
    valid: true,
    anchorValue: direct.anchorValue,
    displayLabel: direct.label,
    stateCode: direct.stateCode,
  };
}
