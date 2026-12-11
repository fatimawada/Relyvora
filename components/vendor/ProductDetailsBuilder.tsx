'use client';

import React, { useState } from 'react';
import { Camera, ChevronDown, ChevronUp, Plus, Trash2, Upload } from 'lucide-react';
import {
  MAX_PRODUCT_PHOTO_BYTES,
  MAX_PRODUCT_PHOTOS,
  MAX_PRODUCT_SPECS,
  PRODUCT_CONDITION_OPTIONS,
  type OrderSpecificationItem,
  type ProductPhotoUploadInput,
} from '@/lib/orderAgreement';

export interface ProductDetailsDraft {
  description: string;
  condition: string;
  specifications: OrderSpecificationItem[];
  photos: (ProductPhotoUploadInput & { previewUrl: string })[];
}

export const EMPTY_PRODUCT_DETAILS_DRAFT: ProductDetailsDraft = {
  description: '',
  condition: '',
  specifications: [],
  photos: [],
};

interface ProductDetailsBuilderProps {
  value: ProductDetailsDraft;
  onChange: (next: ProductDetailsDraft) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

export function ProductDetailsBuilder({ value, onChange }: ProductDetailsBuilderProps) {
  const [expanded, setExpanded] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const filledSummaryCount =
    (value.description.trim() ? 1 : 0) +
    (value.condition ? 1 : 0) +
    value.specifications.filter((s) => s.label.trim() && s.value.trim()).length +
    value.photos.length;

  const handlePhotoFiles = async (fileList: FileList | null, replaceIndex?: number) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoError(null);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const nextPhotos = [...value.photos];

    for (const file of Array.from(fileList)) {
      if (!allowed.has(file.type)) {
        setPhotoError('Only JPEG, PNG, or WebP images are supported.');
        continue;
      }
      if (file.size > MAX_PRODUCT_PHOTO_BYTES) {
        setPhotoError('Each product photograph must be 5MB or smaller.');
        continue;
      }
      if (replaceIndex === undefined && nextPhotos.length >= MAX_PRODUCT_PHOTOS) {
        setPhotoError(`You can attach up to ${MAX_PRODUCT_PHOTOS} product photographs.`);
        break;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const item = {
          fileName: file.name || 'product-photo.jpg',
          mimeType: file.type,
          base64Data: dataUrl,
          previewUrl: dataUrl,
        };
        if (replaceIndex !== undefined) {
          nextPhotos[replaceIndex] = item;
          break;
        } else {
          nextPhotos.push(item);
        }
      } catch {
        setPhotoError('Could not read selected photograph.');
      }
    }
    onChange({ ...value, photos: nextPhotos });
  };

  const addSpecRow = () => {
    if (value.specifications.length >= MAX_PRODUCT_SPECS) return;
    onChange({
      ...value,
      specifications: [...value.specifications, { label: '', value: '' }],
    });
  };

  const updateSpecRow = (idx: number, field: 'label' | 'value', text: string) => {
    const next = value.specifications.map((row, i) => (i === idx ? { ...row, [field]: text } : row));
    onChange({ ...value, specifications: next });
  };

  const removeSpecRow = (idx: number) => {
    onChange({
      ...value,
      specifications: value.specifications.filter((_, i) => i !== idx),
    });
  };

  return (
    <div
      data-testid="product-details-builder"
      className="rounded-xl border border-border bg-site/60 overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-site transition-colors cursor-pointer"
      >
        <div className="min-w-0">
          <span className="text-xs font-semibold text-main block">
            Product description, specifications &amp; photos (optional)
          </span>
          <span className="text-[11px] text-muted block">
            Recommended for gadgets, electronics, hair &amp; fashion — frozen into the buyer agreement.
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {filledSummaryCount > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20">
              {filledSummaryCount} added
            </span>
          )}
          {expanded ? <ChevronUp className="w-4 h-4 text-muted" /> : <ChevronDown className="w-4 h-4 text-muted" />}
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-2 border-t border-border space-y-4 text-xs bg-surface/60">
          {/* Condition */}
          <div className="space-y-1">
            <label htmlFor="pl-condition" className="block text-xs font-semibold text-main">
              Item condition (optional)
            </label>
            <select
              id="pl-condition"
              value={value.condition}
              onChange={(e) => onChange({ ...value, condition: e.target.value })}
              className="w-full bg-site border border-border rounded-xl px-3 py-2 text-xs text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
            >
              <option value="">Not specified</option>
              {PRODUCT_CONDITION_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {/* Description */}
          <div className="space-y-1">
            <label htmlFor="pl-description" className="block text-xs font-semibold text-main">
              Product description
            </label>
            <textarea
              id="pl-description"
              rows={3}
              maxLength={1000}
              value={value.description}
              onChange={(e) => onChange({ ...value, description: e.target.value })}
              placeholder="Describe exact model, accessories included, colour, flaws, or warranty terms agreed with the buyer..."
              className="w-full bg-site border border-border rounded-xl p-3 text-xs text-main placeholder:text-muted focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
            />
          </div>

          {/* Key-Value Specifications */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-main">
                Agreed specifications (optional)
              </span>
              {value.specifications.length < MAX_PRODUCT_SPECS && (
                <button
                  type="button"
                  onClick={addSpecRow}
                  className="text-[11px] font-semibold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add specification</span>
                </button>
              )}
            </div>
            {value.specifications.length === 0 ? (
              <p className="text-[11px] text-muted">
                e.g. Storage: 256GB · Battery health: 94% · Length: 24 inches · Colour: Natural Black
              </p>
            ) : (
              <div className="space-y-2">
                {value.specifications.map((spec, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={60}
                      value={spec.label}
                      onChange={(e) => updateSpecRow(idx, 'label', e.target.value)}
                      placeholder="Label (e.g. Storage)"
                      className="w-2/5 bg-site border border-border rounded-lg px-2.5 py-2 text-xs text-main placeholder:text-muted"
                    />
                    <input
                      type="text"
                      maxLength={140}
                      value={spec.value}
                      onChange={(e) => updateSpecRow(idx, 'value', e.target.value)}
                      placeholder="Value (e.g. 256GB)"
                      className="flex-1 bg-site border border-border rounded-lg px-2.5 py-2 text-xs text-main placeholder:text-muted"
                    />
                    <button
                      type="button"
                      onClick={() => removeSpecRow(idx)}
                      aria-label="Remove specification"
                      className="p-2 rounded-lg text-muted hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Product Photographs (up to 5) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-main">
                Product photographs ({value.photos.length}/{MAX_PRODUCT_PHOTOS})
              </span>
              {value.photos.length < MAX_PRODUCT_PHOTOS && (
                <div className="flex items-center gap-2">
                  <label className="px-2.5 py-1.5 rounded-lg bg-site border border-border hover:bg-border/20 text-[11px] font-semibold text-main inline-flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-muted" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      onChange={(e) => {
                        handlePhotoFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                  <label className="px-2.5 py-1.5 rounded-lg bg-site border border-border hover:bg-border/20 text-[11px] font-semibold text-main inline-flex items-center gap-1 cursor-pointer sm:hidden">
                    <Camera className="w-3.5 h-3.5 text-muted" />
                    <span>Camera</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      onChange={(e) => {
                        handlePhotoFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}
            </div>

            {photoError && (
              <p className="text-[11px] text-rose-700 font-medium">{photoError}</p>
            )}

            {value.photos.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {value.photos.map((photo, idx) => (
                  <div
                    key={`${photo.fileName}-${idx}`}
                    className="relative aspect-square rounded-xl overflow-hidden border border-border bg-site group"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.previewUrl}
                      alt={`Product preview ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 p-1 bg-[#0A1B3D]/70 flex items-center justify-between gap-1">
                      <label className="text-[10px] text-white font-semibold hover:underline cursor-pointer px-1">
                        Replace
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => {
                            handlePhotoFiles(e.target.files, idx);
                            e.target.value = '';
                          }}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...value,
                            photos: value.photos.filter((_, i) => i !== idx),
                          })
                        }
                        aria-label={`Remove photo ${idx + 1}`}
                        className="text-[10px] text-rose-200 hover:text-white font-semibold px-1 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-muted">
              JPEG, PNG, or WebP up to 5MB each. Photos document the item being sold and are shown to the buyer on checkout.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
