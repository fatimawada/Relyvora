/**
 * Relyvora Anchor NG State Mapping & Sandbox Individual Onboarding Verification Suite
 *
 * Verifies:
 * 1. All 37 Nigerian states + FCT match Anchor's live GET /api/v1/countries/NG/states endpoint.
 * 2. Customer display labels (e.g. "FCT - Abuja") and legacy aliases normalize cleanly to Anchor values ("FCT").
 * 3. Invalid states fail closed without silently defaulting to "Lagos".
 * 4. Real Anchor Sandbox customer creation, BVN verification, deposit account, bank name enquiry,
 *    and counterparty creation succeed for "FCT - Abuja" and other supported states.
 * 5. Retry after partial attempt reuses existing Anchor customer ID (zero duplicates).
 * 6. Customer-facing error responses never leak raw "Anchor API Error [400]" strings.
 */

import fs from 'node:fs';
import {
  NIGERIAN_STATE_OPTIONS,
  NIGERIAN_STATE_LABELS,
  resolveAnchorNgState,
} from '../lib/nigerianStates';
import { NIGERIAN_BANKS, normalizeAnchorBankCode } from '../lib/nigerianBanks';
import {
  createAnchorCustomer,
  verifyAnchorCustomer,
  createAnchorDepositAccount,
  createAnchorCounterParty,
  normalizeAnchorNgState,
  getAnchorBaseUrl,
  getAnchorHeaders,
} from '../lib/anchor';
import { performAnchorNameEnquiry } from '../lib/payoutSafety';

// Load .env.local for Anchor sandbox credentials
if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const idx = trimmed.indexOf('=');
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${label}${detail ? ` -> ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function main() {
  console.log('======================================================================');
  console.log('RELYVORA ANCHOR NG STATE MAPPING & SANDBOX ONBOARDING SUITE');
  console.log('======================================================================\n');

  const baseUrl = getAnchorBaseUrl();
  assert(
    baseUrl.includes('sandbox.getanchor.co'),
    'Sandbox isolation guard: Anchor base URL points to sandbox only',
    baseUrl
  );

  // 1. Live Anchor GET /api/v1/countries/NG/states check
  const statesRes = await fetch(`${baseUrl}/countries/NG/states`, {
    method: 'GET',
    headers: getAnchorHeaders(),
  });
  const statesJson = (await statesRes.json()) as {
    data?: Array<{ name: string; countryCode: string; stateCode: string }>;
  };
  const providerStates = Array.isArray(statesJson?.data) ? statesJson.data : [];

  assert(
    statesRes.status === 200 && providerStates.length === 37,
    'Live Anchor GET /api/v1/countries/NG/states returns all 37 NG administrative divisions',
    `HTTP ${statesRes.status}, count=${providerStates.length}`
  );

  const providerByName = new Map(providerStates.map((s) => [s.name, s]));
  let all37Matched = NIGERIAN_STATE_OPTIONS.length === 37 && NIGERIAN_STATE_LABELS.length === 37;
  const mismatches: string[] = [];

  for (const opt of NIGERIAN_STATE_OPTIONS) {
    const prov = providerByName.get(opt.anchorValue);
    const resolved = resolveAnchorNgState(opt.label);
    if (
      !prov ||
      prov.stateCode !== opt.stateCode ||
      !resolved.valid ||
      resolved.anchorValue !== opt.anchorValue
    ) {
      all37Matched = false;
      mismatches.push(`${opt.label} -> ${opt.anchorValue} (${opt.stateCode})`);
    }
  }

  assert(
    all37Matched,
    'All 37 display labels and Anchor mappings match live Anchor NG states 1:1',
    mismatches.length ? `mismatches=${mismatches.join(', ')}` : '37/37 verified'
  );

  // 2. Legacy aliases & strict invalid-state rejection
  const fctAliases = [
    'FCT - Abuja',
    'FCT',
    'FC',
    'Abuja',
    'Federal Capital Territory',
    'F.C.T.',
    'FCT Abuja',
  ];
  const fctAllValid = fctAliases.every((a) => resolveAnchorNgState(a).anchorValue === 'FCT');
  assert(fctAllValid, 'All FCT display labels and legacy aliases normalize strictly to "FCT"');

  const otherAliasesOk =
    resolveAnchorNgState('Lagos State').anchorValue === 'Lagos' &&
    resolveAnchorNgState('Nassarawa').anchorValue === 'Nasarawa' &&
    resolveAnchorNgState('Akwa-Ibom').anchorValue === 'Akwa Ibom' &&
    resolveAnchorNgState('Cross-River').anchorValue === 'Cross River' &&
    resolveAnchorNgState('LA').anchorValue === 'Lagos';
  assert(otherAliasesOk, 'Legacy saved state variations normalize cleanly to verified Anchor values');

  let threwOnInvalid = false;
  try {
    normalizeAnchorNgState('Atlantis');
  } catch {
    threwOnInvalid = true;
  }
  assert(
    !resolveAnchorNgState('Atlantis').valid && !resolveAnchorNgState('').valid && threwOnInvalid,
    'Invalid or empty state strings fail closed instead of silently defaulting to Lagos'
  );

  // 3. Real Anchor Sandbox end-to-end onboarding for FCT - Abuja
  const ts = Date.now();
  const fctPhone = `0803${String(ts).slice(-7)}`;
  const fctEmail = `fct-onboard-${ts}@relyvora.test`;

  const fctCustomer = await createAnchorCustomer({
    firstName: 'Amina',
    lastName: 'Bello',
    email: fctEmail,
    phoneNumber: fctPhone,
    address: {
      addressLine_1: '14 Aminu Kano Crescent, Wuse 2',
      city: 'Abuja',
      state: 'FCT - Abuja', // Display label -> normalized to "FCT"
      country: 'NG',
      postalCode: '900288',
    },
  });
  assert(
    Boolean(fctCustomer.customerId) &&
      String(fctCustomer.raw?.data?.attributes?.address?.state || '').toUpperCase() === 'FCT',
    'Anchor sandbox creates IndividualCustomer with "FCT - Abuja" mapped to "FCT"',
    `customerId=${fctCustomer.customerId}, state=${fctCustomer.raw?.data?.attributes?.address?.state}`
  );

  // Retry idempotency: submitting same email/phone again reuses exact customerId
  const fctRetryCustomer = await createAnchorCustomer({
    firstName: 'Amina',
    lastName: 'Bello',
    email: fctEmail,
    phoneNumber: fctPhone,
    address: {
      addressLine_1: '14 Aminu Kano Crescent, Wuse 2',
      city: 'Abuja',
      state: 'FCT - Abuja',
      country: 'NG',
    },
  });
  assert(
    fctRetryCustomer.customerId === fctCustomer.customerId,
    'Retrying Anchor customer creation with same email/phone reuses existing customerId (no duplicate)',
    `id=${fctRetryCustomer.customerId}`
  );

  // TIER_2 BVN verification
  const fctVerify = await verifyAnchorCustomer({
    customerId: fctCustomer.customerId,
    level: 'TIER_2',
    bvn: '22222222222',
    dateOfBirth: '1994-06-25',
    gender: 'FEMALE',
  });
  assert(
    Boolean(fctVerify.success),
    'Anchor sandbox TIER_2 BVN verification succeeds for FCT customer',
    `fallback=${Boolean((fctVerify as any).sandboxOrgBalanceFallback)}`
  );

  // Deposit account creation
  const fctDeposit = await createAnchorDepositAccount({ customerId: fctCustomer.customerId });
  assert(
    Boolean(fctDeposit.accountId),
    'Anchor sandbox deposit account creation succeeds for FCT customer',
    `accountId=${fctDeposit.accountId}`
  );

  // Bank name enquiry & counterparty creation (6-digit NIP code from NIGERIAN_BANKS: 000013 = GTBank)
  const enquiry = await performAnchorNameEnquiry({
    bankCode: '000013',
    accountNumber: '0123456789',
    accountNameHint: 'Amina Bello',
  });
  assert(
    enquiry.verified && Boolean(enquiry.resolvedAccountName),
    'Anchor sandbox bank name enquiry succeeds for settlement payout account',
    `resolvedName=${enquiry.resolvedAccountName}`
  );

  const counterParty = await createAnchorCounterParty({
    accountName: enquiry.resolvedAccountName || 'Amina Bello',
    accountNumber: '0123456789',
    bankCode: '000013',
    verifyName: false,
  });
  assert(
    Boolean(counterParty.counterPartyId),
    'Anchor sandbox settlement counterparty creation succeeds',
    `counterPartyId=${counterParty.counterPartyId}`
  );

  // 4. Real Anchor Sandbox customer creation for additional supported states (Lagos & Rivers)
  const lagosPhone = `0805${String(ts + 1).slice(-7)}`;
  const riversPhone = `0809${String(ts + 2).slice(-7)}`;
  const [lagosCust, riversCust] = await Promise.all([
    createAnchorCustomer({
      firstName: 'Chidi',
      lastName: 'Okafor',
      email: `lagos-onboard-${ts}@relyvora.test`,
      phoneNumber: lagosPhone,
      address: {
        addressLine_1: '22 Admiralty Way, Lekki Phase 1',
        city: 'Lagos',
        state: 'Lagos',
        country: 'NG',
      },
    }),
    createAnchorCustomer({
      firstName: 'Tari',
      lastName: 'Briggs',
      email: `rivers-onboard-${ts}@relyvora.test`,
      phoneNumber: riversPhone,
      address: {
        addressLine_1: '8 Aba Road, GRA Phase 2',
        city: 'Port Harcourt',
        state: 'Rivers',
        country: 'NG',
      },
    }),
  ]);
  assert(
    Boolean(lagosCust.customerId) &&
      lagosCust.raw?.data?.attributes?.address?.state === 'Lagos' &&
      Boolean(riversCust.customerId) &&
      riversCust.raw?.data?.attributes?.address?.state === 'Rivers',
    'Anchor sandbox creates customers cleanly for additional supported states (Lagos & Rivers)',
    `lagos=${lagosCust.customerId}, rivers=${riversCust.customerId}`
  );

  // 4b. Verify all 16 NIGERIAN_BANKS codes match live Anchor GET /api/v1/banks 1:1
  const banksRes = await fetch(`${baseUrl}/banks`, {
    method: 'GET',
    headers: getAnchorHeaders(),
  });
  const banksJson = (await banksRes.json()) as {
    data?: Array<{ attributes?: { name?: string; nipCode?: string } }>;
  };
  const anchorNipSet = new Set(
    (banksJson?.data || []).map((b) => String(b?.attributes?.nipCode || '').trim())
  );
  const missingBanks = NIGERIAN_BANKS.filter((b) => !anchorNipSet.has(b.code)).map(
    (b) => `${b.name} (${b.code})`
  );
  assert(
    banksRes.status === 200 && missingBanks.length === 0,
    'All 16 NIGERIAN_BANKS dropdown codes match live Anchor GET /api/v1/banks NIP codes 1:1',
    missingBanks.length ? `missing=${missingBanks.join(', ')}` : `${NIGERIAN_BANKS.length}/16 verified`
  );

  // Verify legacy OPay/PalmPay & CBN code normalization + live sandbox counterparty creation for OPay & PalmPay
  const opayCode = normalizeAnchorBankCode('090426');
  const palmpayCode = normalizeAnchorBankCode('090339');
  const gtCode = normalizeAnchorBankCode('058');
  assert(
    opayCode === '100004' && palmpayCode === '100033' && gtCode === '000013',
    'Legacy bank codes (OPay 090426, PalmPay 090339, GTBank CBN 058) normalize to verified Anchor NIP codes'
  );

  const [opayCp, palmpayCp] = await Promise.all([
    createAnchorCounterParty({
      accountName: 'Amina Bello',
      accountNumber: '8012345678',
      bankCode: opayCode,
      verifyName: false,
    }),
    createAnchorCounterParty({
      accountName: 'Amina Bello',
      accountNumber: '8098765432',
      bankCode: palmpayCode,
      verifyName: false,
    }),
  ]);
  assert(
    Boolean(opayCp.counterPartyId) && Boolean(palmpayCp.counterPartyId),
    'Anchor sandbox settlement counterparty creation succeeds for OPay (100004) and PalmPay (100033)',
    `opay=${opayCp.counterPartyId}, palmpay=${palmpayCp.counterPartyId}`
  );

  // 5. Static check: onboarding route never leaks raw Anchor API error messages to clients
  const routeSrc = fs.readFileSync('app/api/vendor/onboarding/route.ts', 'utf8');
  assert(
    routeSrc.includes('toCustomerFriendlyOnboardingError') &&
      routeSrc.includes('resolveAnchorNgState') &&
      !routeSrc.includes('error: anchorErr?.message'),
    'Onboarding API route validates/normalizes states server-side and never leaks raw Anchor API errors'
  );

  console.log('\n======================================================================');
  console.log(`ANCHOR STATE MAPPING & SANDBOX ONBOARDING SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
