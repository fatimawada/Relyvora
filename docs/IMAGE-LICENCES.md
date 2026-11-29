# Relyvora Visual Asset Licensing & Compliance Register (`relyvora.com`)

This register tracks the official supplied media assets, poster frames, conversion/optimisation specifications, brand verification, and licensing for `relyvora.com`.

> [!IMPORTANT]
> **Transparency & Brand Verification Policy (Final Media Implementation Addendum):**
> 1. **AI Disclosure:** Synthetic imagery and videos carry the visible disclosure `"AI-generated imagery for illustrative purposes."`
> 2. **Conceptual Padlock & Interface Disclosure:** Conceptual padlock graphics and generated smartphone screens illustrate digital escrow custody and confirmation workflows; Relyvora does not physically lock customer packages.
> 3. **Brand Verification on `release-code.webp`:** During pre-deployment visual inspection of the supplied `release-code.webp.png`, an AI-generated green leaf icon was detected next to `"Relyvora"` on the smartphone screen. During the WebP conversion pipeline, this non-brand leaf icon was replaced with Relyvora's official three-block brand symbol so the asset displays the authentic Relyvora mark.
> 4. **Silent Ambient Video Playback:** Both supplied MP4 videos (`relyvora-notification.mp4` and `africa-expansion.mp4`) have had their AAC (`mp4a`) audio streams stripped so they play silently as ambient inline loops with `prefers-reduced-motion` static poster fallback and an accessible Pause/Play control.

---

## 1. Supplied Media Inventory (`public/media/`)

### A. Optimised WebP Images (`public/media/images/`)

| Asset Filename | Path | Source Format & Dimensions | Optimised Dimensions & Format | Weight (KB) | Mandatory Placement | Brand & Accuracy Check |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `merchant-packing.webp` | `/public/media/images/merchant-packing.webp` | `2048×1365` PNG (`3,994.5 KB`) | `1200×800` WebP | **`91.7 KB`** | `/about` — Mission section supporting merchant order preparation imagery | **PASS** — Editorial merchant workspace packing scene (`object-top` framing). |
| `seller-payment-confidence.webp` | `/public/media/images/seller-payment-confidence.webp` | `2048×1262` PNG (`2,366.0 KB`) | `1000×616` WebP | **`43.1 KB`** | `/` — *Fair for sellers* value card | **PASS** — Confident merchant with packaged order and smartphone. |
| `buyer-unboxing.webp` | `/public/media/images/buyer-unboxing.webp` | `2048×1366` PNG (`3,588.3 KB`) | `1000×667` WebP | **`83.7 KB`** | `/` — *Safe for buyers* value card | **PASS** — Buyer unboxing her delivered parcel at home. |
| `delivery-handover.webp` | `/public/media/images/delivery-handover.webp` | `1402×1122` PNG (`2,205.8 KB`) | `1000×800` WebP | **`100.9 KB`** | `/how-it-works` — Stage 04 delivery confirmation; `/trust-and-safety` — delivery inspection | **PASS** — Doorstep parcel handover between dispatch rider and buyer. |
| `buyer-payment-concern.webp` | `/public/media/images/buyer-payment-concern.webp` | `2048×1080` PNG (`2,594.3 KB`) | `1000×527` WebP | **`32.6 KB`** | `/` and `/problem` — *Paying and hoping* (Card 03) | **PASS** — Buyer looking concerned while holding smartphone before delivery. |
| `secure-payment.webp` | `/public/media/images/secure-payment.webp` | `1254×1254` JPEG (`523.7 KB`) | `1080×1080` WebP | **`95.0 KB`** | `/` — Hero static fallback; `/how-it-works` — Stage 01 secure payment link | **PASS** — Sealed parcel with emerald ribbon and padlock beside smartphone with generic message card. |
| `release-code.webp` | `/public/media/images/release-code.webp` | `1536×1024` PNG (`2,258.3 KB`) | `1080×720` WebP | **`81.3 KB`** | `/how-it-works` and `/trust-and-safety` — Six-digit release code explanation | **PASS (Patched)** — Original AI leaf icon on phone screen replaced with official 3-block Relyvora symbol; six boxes remain blank (zero digits). |
| `payment-protection.webp` | `/public/media/images/payment-protection.webp` | `1254×1254` PNG (`2,258.3 KB`) | `1080×1080` WebP | **`116.7 KB`** | `/trust-and-safety` — Payment protection card; `/how-it-works` — Stage 02 money held | **PASS** — Brushed-emerald padlock on sunlit travertine stone. |
| `merchant-desk.webp` | `/public/media/images/merchant-desk.webp` | `1536×1024` PNG (`2,225.1 KB`) | `1080×720` WebP | **`85.3 KB`** | `/how-it-works` — Stage 03 order preparation and dispatch | **PASS** — Sunlit merchant desk with open parcel, emerald tissue paper, tape dispenser, notebook, laptop, and smartphone. |
| `delivery-no-show.webp` | `/public/media/images/delivery-no-show.webp` | `1536×1024` PNG (`2,222.3 KB`) | `1000×667` WebP | **`69.6 KB`** | `/` and `/problem` — *Pay-on-delivery no-shows* (Card 01) | **PASS** — Dispatch rider holding undelivered parcel at unanswered gate. |
| `fake-transfer-alert.webp` | `/public/media/images/fake-transfer-alert.webp` | `1536×1024` PNG (`2,117.9 KB`) | `1000×667` WebP | **`60.7 KB`** | `/` and `/problem` — *Fake transfer alerts* (Card 02) | **PASS** — Seller examining unverified transfer alert on smartphone beside packed parcel. |

### B. Silent H.264 Videos (`public/media/videos/`) & Extracted WebP Posters (`public/media/posters/`)

| Asset Filename | Path | Format & Resolution | Duration & Audio | Weight | Poster Frame Path | Mandatory Placement |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `relyvora-notification.mp4` | `/public/media/videos/relyvora-notification.mp4` | `1920×1080` (16:9) H.264 (`avc1`) | `7.93 s`, **Silent** (`mp4a` audio track stripped) | **`4.80 MB`** | `/public/media/posters/relyvora-notification-poster.webp` (`1280×720`, `113.4 KB`) + `/public/media/images/secure-payment.webp` fallback | `/` — Homepage hero visual (right column, 16:9 container, zero text overlaid on video) |
| `africa-expansion.mp4` | `/public/media/videos/africa-expansion.mp4` | `1920×1080` (16:9) H.264 (`avc1`) | `10.00 s`, **Silent** (`mp4a` audio track stripped) | **`14.65 MB`** | `/public/media/posters/africa-expansion-poster.webp` (`1280×720`, `130.3 KB`) | `/` — Markets section and `/markets` — Markets page header banner with caption `"An illustrative vision for Relyvora’s future across Africa and beyond."` |

---

## 2. Supporting Corporate & Brand Assets

- `/public/hero/slide-1-safe-dm-payments.webp` through `/public/hero/slide-6-our-markets.webp` (`1120×1120` WebP, `< 40 KB` each) — Preserved in repository for `HeroCarousel` component compatibility.
- `/public/markets/african-markets-flags-sunlit.webp` (`1200×640` WebP, `24.10 KB`) — Preserved in repository.
- `/public/illustrations/handover-doorway.webp` (`640×420` WebP, `9.39 KB`) & `/public/illustrations/handover-doorway.svg` (`6.20 KB`) — Preserved in repository.
- `/public/foundation-hero-illustration.svg` (`3.12 KB`) — Foundation page geometric vector.
- `/public/relyvora-logo.svg` (`1.48 KB`) — Official Relyvora wordmark and 3-block symbol.
