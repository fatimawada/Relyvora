'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Image as ImageIcon, PackageCheck, X } from 'lucide-react';
import { extractPublicOrderAgreement } from '@/lib/orderAgreement';

export interface AgreedProductDetailsCardProps {
  transactionId: string;
  pricingSnapshot: unknown;
  collapsible?: boolean;
  defaultOpen?: boolean;
  title?: string;
}

export function AgreedProductDetailsCard({
  transactionId,
  pricingSnapshot,
  collapsible = false,
  defaultOpen = true,
  title = 'Agreed product details',
}: AgreedProductDetailsCardProps) {
  const agreement = extractPublicOrderAgreement(pricingSnapshot);
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  if (!agreement) return null;

  const photoUrl = (index: number) =>
    `/api/escrow/${encodeURIComponent(transactionId)}/product-photo?index=${index}`;

  return (
    <div
      data-testid="agreed-product-details-card"
      className="bg-surface border border-border rounded-2xl p-4 sm:p-5 space-y-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <PackageCheck className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
          <h3 className="text-xs sm:text-sm font-heading font-semibold text-main truncate">
            {title}
          </h3>
          {agreement.condition && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/10 text-accent border border-accent/20 shrink-0">
              {agreement.condition}
            </span>
          )}
        </div>
        {collapsible && (
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            aria-expanded={isOpen}
            className="text-[11px] font-semibold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span>{isOpen ? 'Hide details' : 'View details'}</span>
            {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {(!collapsible || isOpen) && (
        <div className="space-y-3.5 pt-1">
          {agreement.photos.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-muted flex items-center gap-1">
                <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Seller product photographs ({agreement.photos.length})</span>
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {agreement.photos.map((photo) => (
                  <button
                    key={photo.index}
                    type="button"
                    onClick={() => setLightboxIndex(photo.index)}
                    className="group relative aspect-square rounded-xl overflow-hidden border border-border bg-site hover:border-accent transition-colors cursor-pointer"
                    title={`View ${photo.filename}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoUrl(photo.index)}
                      alt={`Product photograph ${photo.index + 1}`}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {agreement.description && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-muted">Description</p>
              <p className="text-xs text-main whitespace-pre-wrap leading-relaxed bg-site border border-border rounded-xl p-3">
                {agreement.description}
              </p>
            </div>
          )}

          {agreement.specifications.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-muted">Agreed specifications</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {agreement.specifications.map((spec, idx) => (
                  <div
                    key={`${spec.label}-${idx}`}
                    className="px-3 py-2 rounded-xl bg-site border border-border flex items-center justify-between gap-2"
                  >
                    <span className="text-[11px] text-muted truncate">{spec.label}</span>
                    <strong className="text-xs font-semibold text-main text-right">{spec.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-muted leading-relaxed">
            Product details and photographs are supplied by the seller to document the agreed item and are not independently verified by Relyvora. Inspect your item upon delivery before sharing your 6-digit release code.
          </p>
        </div>
      )}

      {lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Product photograph preview"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A1B3D]/80 backdrop-blur-xs"
          onClick={() => setLightboxIndex(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-surface rounded-2xl overflow-hidden border border-border shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <span className="text-xs font-semibold text-main">
                Product photograph {lightboxIndex + 1} of {agreement.photos.length}
              </span>
              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                aria-label="Close photograph preview"
                className="p-1 rounded-lg text-muted hover:text-main hover:bg-site cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-site flex items-center justify-center max-h-[75vh]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl(lightboxIndex)}
                alt={`Product photograph ${lightboxIndex + 1}`}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
