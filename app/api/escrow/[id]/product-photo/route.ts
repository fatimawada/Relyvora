import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabaseServer';

const EVIDENCE_BUCKET = 'relyvora-evidence';
const SIGNED_URL_TTL_SECONDS = 90;

/**
 * GET /api/escrow/[id]/product-photo?index=0
 *
 * Serves a seller's uploaded product photograph strictly scoped to the order's
 * frozen `pricing_snapshot.order_agreement.photos` metadata.
 *
 * Security Guarantees:
 * - Never accepts arbitrary client-supplied storage paths.
 * - Verifies stored path strictly begins with `product-photos/${transactionId}/`
 *   and contains zero path traversal (`..`).
 * - Completely isolated from private dispatch, handover, dispute, and support evidence.
 * - Streams the image directly with safe content-type & no-sniff headers so private
 *   storage URLs/paths are never exposed to the browser.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: transactionId } = await params;
    const indexRaw = request.nextUrl.searchParams.get('index');
    const photoIndex = Number(indexRaw);

    if (
      !transactionId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transactionId) ||
      !Number.isInteger(photoIndex) ||
      photoIndex < 0 ||
      photoIndex > 4
    ) {
      return NextResponse.json({ success: false, error: 'Invalid order or photo index.' }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { data: tx, error } = await supabase
      .from('transactions')
      .select('id, pricing_snapshot')
      .eq('id', transactionId)
      .maybeSingle();

    if (error || !tx) {
      return NextResponse.json({ success: false, error: 'Order not found.' }, { status: 404 });
    }

    const photos = Array.isArray((tx.pricing_snapshot as any)?.order_agreement?.photos)
      ? (tx.pricing_snapshot as any).order_agreement.photos
      : [];
    const target = photos.find((p: any) => Number(p?.index) === photoIndex);

    if (!target || typeof target.storagePath !== 'string') {
      return NextResponse.json({ success: false, error: 'Product photograph not found.' }, { status: 404 });
    }

    const storagePath = String(target.storagePath);
    const expectedPrefix = `product-photos/${transactionId}/`;
    if (!storagePath.startsWith(expectedPrefix) || storagePath.includes('..')) {
      return NextResponse.json(
        { success: false, error: 'Product photograph path is outside allowed order scope.' },
        { status: 403 }
      );
    }

    const { data: blob, error: dlErr } = await supabase.storage
      .from(EVIDENCE_BUCKET)
      .download(storagePath);

    if (dlErr || !blob) {
      // Fallback: short-lived signed URL redirect if direct download fails
      const { data: signed } = await supabase.storage
        .from(EVIDENCE_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
      if (signed?.signedUrl) {
        return NextResponse.redirect(signed.signedUrl, { status: 302 });
      }
      return NextResponse.json({ success: false, error: 'Could not load product photograph.' }, { status: 404 });
    }

    const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const mimeType = allowedMimes.has(String(target.mimeType)) ? String(target.mimeType) : 'image/jpeg';
    const arrayBuffer = await blob.arrayBuffer();

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not load product photograph.' }, { status: 500 });
  }
}
