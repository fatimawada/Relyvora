/**
 * Structured Order Agreement & Product Photograph Helpers
 *
 * Stored immutably inside `transactions.pricing_snapshot.order_agreement` at link creation.
 * Product photographs live strictly under `product-photos/{transactionId}/` in the private
 * `relyvora-evidence` bucket and are NEVER exposed as raw storage paths to clients.
 */

export const MAX_PRODUCT_PHOTOS = 5;
export const MAX_PRODUCT_SPECS = 10;
export const MAX_PRODUCT_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB per product photo

export const PRODUCT_CONDITION_OPTIONS = [
  'Brand new (sealed)',
  'Open box / Like new',
  'Pre-owned — Grade A',
  'Pre-owned — Good condition',
  'Custom / Made to order',
] as const;

export type ProductCondition = (typeof PRODUCT_CONDITION_OPTIONS)[number];

export interface OrderSpecificationItem {
  label: string;
  value: string;
}

export interface StoredProductPhotoMeta {
  index: number;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Server-only storage path inside relyvora-evidence (`product-photos/{txId}/...`). Stripped before sending to client! */
  storagePath: string;
}

export interface PublicProductPhotoMeta {
  index: number;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StoredOrderAgreement {
  description: string | null;
  condition: string | null;
  specifications: OrderSpecificationItem[];
  photos: StoredProductPhotoMeta[];
  capturedAt: string;
}

export interface PublicOrderAgreement {
  description: string | null;
  condition: string | null;
  specifications: OrderSpecificationItem[];
  photos: PublicProductPhotoMeta[];
  capturedAt: string | null;
}

export interface ProductPhotoUploadInput {
  fileName: string;
  mimeType: string;
  base64Data: string;
}

export function sanitizeOrderAgreementInput(raw: {
  description?: unknown;
  condition?: unknown;
  specifications?: unknown;
}): {
  description: string | null;
  condition: string | null;
  specifications: OrderSpecificationItem[];
} {
  const description =
    typeof raw.description === 'string' && raw.description.trim().length > 0
      ? raw.description.trim().slice(0, 1000)
      : null;

  const conditionStr = typeof raw.condition === 'string' ? raw.condition.trim() : '';
  const condition = (PRODUCT_CONDITION_OPTIONS as readonly string[]).includes(conditionStr)
    ? conditionStr
    : null;

  const specifications: OrderSpecificationItem[] = [];
  if (Array.isArray(raw.specifications)) {
    for (const item of raw.specifications.slice(0, MAX_PRODUCT_SPECS)) {
      const label = typeof item?.label === 'string' ? item.label.trim().slice(0, 60) : '';
      const value = typeof item?.value === 'string' ? item.value.trim().slice(0, 140) : '';
      if (label && value) {
        specifications.push({ label, value });
      }
    }
  }

  return { description, condition, specifications };
}

/**
 * Extracts a client-safe PublicOrderAgreement from `transaction.pricing_snapshot`,
 * strictly stripping internal `storagePath` strings so private paths are never leaked.
 */
export function extractPublicOrderAgreement(pricingSnapshot: unknown): PublicOrderAgreement | null {
  if (!pricingSnapshot || typeof pricingSnapshot !== 'object') return null;
  const raw = (pricingSnapshot as Record<string, any>).order_agreement;
  if (!raw || typeof raw !== 'object') return null;

  const description = typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim() : null;
  const condition = typeof raw.condition === 'string' && raw.condition.trim() ? raw.condition.trim() : null;
  const specifications: OrderSpecificationItem[] = Array.isArray(raw.specifications)
    ? raw.specifications
        .filter((s: any) => typeof s?.label === 'string' && typeof s?.value === 'string')
        .map((s: any) => ({ label: s.label.trim(), value: s.value.trim() }))
        .filter((s: OrderSpecificationItem) => s.label && s.value)
    : [];
  const photos: PublicProductPhotoMeta[] = Array.isArray(raw.photos)
    ? raw.photos
        .filter((p: any) => typeof p?.index === 'number')
        .map((p: any) => ({
          index: Number(p.index),
          filename: String(p.filename || `photo-${p.index + 1}`),
          mimeType: String(p.mimeType || 'image/jpeg'),
          sizeBytes: Number(p.sizeBytes || 0),
        }))
    : [];

  if (!description && !condition && specifications.length === 0 && photos.length === 0) {
    return null;
  }

  return {
    description,
    condition,
    specifications,
    photos,
    capturedAt: typeof raw.capturedAt === 'string' ? raw.capturedAt : null,
  };
}

/**
 * Returns a copy of `pricing_snapshot` with internal `storagePath` stripped from
 * `order_agreement.photos` so private storage paths are never exposed in API JSON.
 */
export function sanitizePricingSnapshotForClient(pricingSnapshot: unknown): unknown {
  if (!pricingSnapshot || typeof pricingSnapshot !== 'object') return pricingSnapshot;
  const snap = pricingSnapshot as Record<string, any>;
  if (!snap.order_agreement || typeof snap.order_agreement !== 'object') return pricingSnapshot;
  const pubAgreement = extractPublicOrderAgreement(snap);
  return {
    ...snap,
    order_agreement: pubAgreement,
  };
}
