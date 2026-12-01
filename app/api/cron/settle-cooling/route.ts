import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { evaluateLiveKycGateServer } from '@/lib/launchGates';
import { settleEligibleCoolingOrders, retryStuckSettlementLegs } from '@/lib/orderLifecycle';
import { logError, logInfo } from '@/lib/logger';

function verifyCronAuth(request: NextRequest): boolean {
  const configured = (process.env.CRON_SECRET || '').trim();
  if (!configured) return false;
  const authHeader = (request.headers.get('authorization') || '').trim();
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const a = Buffer.from(token);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Dedicated Cooling-Hold Settlement & Stuck-Leg Continuation Worker
 * Safe to invoke every 10-15 minutes from a paid cron or signed external scheduler.
 * Fails closed without a valid CRON_SECRET and respects launch gates before touching funds.
 */
export async function GET(request: NextRequest) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const launchGate = await evaluateLiveKycGateServer();
    if (!launchGate.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: launchGate.code,
          error: launchGate.error,
          skipped: true,
        },
        { status: 403 }
      );
    }

    const cooling = await settleEligibleCoolingOrders();
    const stuck = await retryStuckSettlementLegs();

    logInfo('CRON_SETTLE_COOLING_COMPLETED', { cooling, stuck });

    return NextResponse.json({
      success: true,
      cooling,
      stuck,
      executedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    logError('CRON_SETTLE_COOLING_ERROR', { error: err?.message || String(err) });
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed running cooling settlement cron.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
