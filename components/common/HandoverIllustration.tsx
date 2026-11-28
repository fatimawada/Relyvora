import React from 'react';

export const HANDOVER_ALT_TEXT =
  'A sealed parcel and smartphone with six empty confirmation slots at a doorway threshold before delivery confirmation.';

export const HANDOVER_ILLUSTRATIVE_CAPTION = 'Illustrative render.';

export interface HandoverIllustrationProps {
  className?: string;
}

/**
 * Reused object-only 3D doorway parcel & smartphone render (zero faces, bodies, hands, or people).
 * Brand palette only: deep emerald (#0B6E55), emerald (#0FA36B), mint (#5BE3AB),
 * midnight (#0A1B3D), cloud (#F4F6F9).
 * Carries a visible caption "Illustrative render." next to the image.
 */
export function HandoverIllustration({ className = '' }: HandoverIllustrationProps) {
  return (
    <figure
      data-testid="handover-illustration"
      className={`space-y-2 ${className}`}
    >
      <div className="overflow-hidden rounded-2xl border border-border bg-[#071229]">
        <picture>
          <source srcSet="/illustrations/handover-doorway.webp" type="image/webp" />
          <source srcSet="/illustrations/handover-doorway.svg" type="image/svg+xml" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/illustrations/handover-doorway.webp"
            alt={HANDOVER_ALT_TEXT}
            width={640}
            height={420}
            loading="lazy"
            decoding="async"
            className="w-full h-auto block object-cover"
          />
        </picture>
      </div>
      <figcaption
        data-testid="handover-illustrative-caption"
        className="text-xs text-muted px-1"
      >
        {HANDOVER_ILLUSTRATIVE_CAPTION}
      </figcaption>
    </figure>
  );
}
