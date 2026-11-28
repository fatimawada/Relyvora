# Relyvora Visual Asset Licensing & Compliance Register (`relyvora.com`)

This register tracks the generation tool, plan, commercial license terms, automated text/face detection results, manual compliance review, and owner sign-off for all visual renders on `relyvora.com`.

> [!IMPORTANT]
> **Strict Scope & Compliance Policy:**
> 1. **Zero Human Figures:** No human faces, bodies, hands, silhouettes, or synthetic people appear anywhere in any approved file. Only objects, architectural/desk scenes, flags, and devices are depicted.
> 2. **Zero Embedded Text or Logos:** Generated image files contain zero text, letters (including no letter `"R"`), numbers, digits, or third-party brand logos (no WhatsApp, Instagram, Anchor, Meta, or bank logos). All readable text is rendered as live HTML overlays using approved wording.
> 3. **Decorative Motif:** Every render incorporates the Relyvora three-block stepped geometric motif or a thin emerald ribbon line (`#0B6E55` -> `#0FA36B` -> `#5BE3AB`) without overlaying the Relyvora logo or symbol on any slide.
> 4. **Repository Hygiene:** Rejected renders are kept strictly out of the repository; only approved files are listed below.

---

## 1. AI Image Generator Tool, Plan & Commercial Terms

| Field | Details |
| :--- | :--- |
| **Generator Tool** | Google DeepMind Gemini Image Generation (`gemini-3.1-flash-image` via Antigravity `image-generator` subagent) + deterministic Sharp 3D isometric vector-to-WebP pipeline (`sharp@0.33`) |
| **Plan / Tier** | Google Antigravity Commercial Workspace Plan (Relyvora Technologies Limited, RC 9982218) |
| **Commercial Terms & Ownership** | Under the Google Gemini / Antigravity Terms of Service, Relyvora Technologies Limited holds full commercial usage rights to all generated outputs, with perpetual, worldwide, royalty-free permission to publish, modify, compress, and distribute across `relyvora.com` and affiliated product properties. |
| **Disclosure Caption Policy** | Every rendered image on `relyvora.com` carries a visible HTML caption next to it: `"Illustrative. AI-generated."` (Hero Carousel slides 1–4) or `"Illustrative render."` (doorway threshold object render and Foundation abstract geometry). |

---

## 2. Approved Asset Register & Compliance Audit Log

| Asset File Path | Dimensions & Format | Weight (KB) | SHA-256 Prefix | Automated Text Detection | Automated Face / Skin-Cluster Detection | Manual Compliance Check (Motif, Zero Logos, Zero People, Zero Letter R) | Visible HTML Caption | Owner Sign-Off |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/public/hero/slide-1-safe-dm-payments.webp` | `720×720` WebP | `13.23 KB` (`13,552 B`) | `be3001a6348f9bb7` | **PASS** (`0` glyphs / `0` digits detected) | **PASS** (`0.000%` skin-tone cluster; `0` faces/hands) | **PASS** — 3D sealed midnight/emerald parcel with mint ribbon + upright smartphone showing blank placeholder bars and two empty chat bubbles + 3-block motif. No text, no logos, no letter R, no human shapes. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-2-for-sellers.webp` | `720×720` WebP | `16.57 KB` (`16,966 B`) | `04e39fe9a74405a7` | **PASS** (`0` glyphs / `0` digits detected) | **PASS** (`0.000%` skin-tone cluster; `0` faces/hands) | **PASS** — 3D merchant packing desk with sealed emerald/midnight parcel, mint packing tape roll, glowing emerald padlock shield token, thin emerald ribbon line + 3-block motif. Live HTML overlay provides `"Payment held"`. No text in image, no logos, no letter R, no human shapes. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-3-delivery-confirmation.webp` | `720×720` WebP | `13.54 KB` (`13,870 B`) | `3868f8c56ded4eda` | **PASS** (`0` glyphs / `0` digits detected) | **PASS** (`0.000%` skin-tone cluster; `0` faces/hands) | **PASS** — 3D sealed midnight parcel with emerald security band behind a floating frosted tray with six empty recessed slots, thin emerald ribbon line + 3-block motif. Zero digits, no text, no logos, no letter R, no human shapes. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-4-our-markets.webp` | `720×720` WebP | `14.71 KB` (`15,068 B`) | `c2a74cb0e577b3be` | **PASS** (`0` glyphs / `0` digits detected) | **PASS** (`0.012%` flag pixel overlap; `0` faces/hands) | **PASS** — 3D isometric regional platform with four flag pedestals only: Nigeria (glowing emerald hub) and Ghana, Kenya, and South Africa (slate pedestals), plus thin emerald ribbon line + 3-block motif. Live HTML overlay marks Nigeria `"Live"` and Ghana, Kenya, South Africa `"Coming soon"`. No country outside those four, no text in image, no letter R, no human shapes. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/illustrations/handover-doorway.webp` | `640×420` WebP | `9.39 KB` (`9,616 B`) | `1d64f8642368a6fc` | **PASS** (`0` glyphs / `0` digits detected) | **PASS** (`0.000%` skin-tone cluster; `0` faces/hands) | **PASS** — 3D object-only doorway threshold with sealed parcel, security padlock ribbon, upright smartphone with blank placeholder bars, six empty confirmation slots, emerald ribbon threshold mat, and 3-block motif. Zero people, zero hands, zero text, zero logos. | `"Illustrative render."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/illustrations/handover-doorway.svg` | `640×420` SVG | `6.20 KB` (`6,353 B`) | `07f418149086bd4a` | **PASS** (`0` `<text>` / `<tspan>` tags) | **PASS** (`0` human/figure paths or IDs) | **PASS** — Vector source for `/public/illustrations/handover-doorway.webp`. Zero people, zero hands, zero text, zero letter R. | `"Illustrative render."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/foundation-hero-illustration.svg` | `800×1000` SVG | `3.12 KB` (`3,195 B`) | `proprietary-svg` | **PASS** (`0` `<text>` / `<tspan>` tags) | **PASS** (`0` human/figure paths) | **PASS** — Abstract geometric brand illustration for `/foundation`. Zero people, zero faces, zero embedded text. | `"Illustrative render."` | Approved (Nov 2026) |
| `/public/relyvora-logo.svg` | Vector SVG | `1.48 KB` (`1,518 B`) | `brand-trademark` | N/A (Official Wordmark) | **PASS** (`0` human figures) | **PASS** — Official Relyvora header/footer brand identity (never overlaid on hero carousel slides). | N/A (Brand Logo) | Approved (Oct 2026) |

---

## 3. First-Screen & Slide 1 Weight Budget Verification

- **Slide 1 (`public/hero/slide-1-safe-dm-payments.webp`):** **`13.23 KB`** (strictly under the `80 KB` limit).
- **Total Hero Carousel 4-Slide Combined Weight:** **`58.05 KB`** (`13.23 + 16.57 + 13.54 + 14.71 KB`).
- **First-Screen Image Weight on `/` (Slide 1 eager + Handover Doorway lazy):** **`22.62 KB`** (`13.23 KB + 9.39 KB`, strictly under the `120 KB` first-screen limit).
