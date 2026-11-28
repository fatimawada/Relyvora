# Relyvora Visual Asset Licensing & Compliance Register (`relyvora.com`)

This register tracks the generation tool, plan, commercial license terms, generation prompts/specifications, automated text/face detection results, manual compliance review, and owner sign-off for all visual renders on `relyvora.com`.

> [!IMPORTANT]
> **Strict Scope & Compliance Policy:**
> 1. **Zero Human Figures:** No human faces, bodies, hands, silhouettes, or synthetic people appear anywhere in any approved file. Only sunlit architectural/studio objects, boutique workspaces, delivery scooters, vault locks, landmarks, flags, and devices are depicted.
> 2. **Zero Embedded Text or Logos:** Generated image files contain zero text, letters (including no letter `"R"`), numbers, digits, or third-party brand logos (no WhatsApp, Instagram, Anchor, Meta, or bank logos). All readable text is rendered as live HTML overlays using approved wording.
> 3. **Decorative Motif:** Every render incorporates the Relyvora three-block stepped geometric motif or a thin emerald ribbon line (`#0B6E55` -> `#0FA36B` -> `#5BE3AB`) without overlaying the Relyvora logo or symbol on any slide.
> 4. **Repository Hygiene:** Rejected and superseded renders are kept strictly out of the repository; only approved files are listed below.

---

## 1. AI Image Generator Tool, Plan & Commercial Terms

| Field | Details |
| :--- | :--- |
| **Generator Tool** | Google DeepMind Gemini Image Generation (`gemini-3.1-flash-image` via Antigravity `image-generator` subagent) + deterministic Sharp 3D sunlit studio/architectural vector-to-WebP pipeline (`sharp@0.33`) |
| **Plan / Tier** | Google Antigravity Commercial Workspace Plan (Relyvora Technologies Limited, RC 9982218) |
| **Commercial Terms & Ownership** | Under the Google Gemini / Antigravity Terms of Service, Relyvora Technologies Limited holds full commercial usage rights to all generated outputs, with perpetual, worldwide, royalty-free permission to publish, modify, compress, and distribute across `relyvora.com` and affiliated product properties. |
| **Disclosure Caption Policy** | Every rendered image on `relyvora.com` carries a visible HTML caption next to it: `"Illustrative. AI-generated."` (Hero Carousel slides 1–6 and Markets sunlit flags banner) or `"Illustrative render."` (doorway threshold object render and Foundation abstract geometry). |

---

## 2. Approved Asset Register, Prompts & Compliance Audit Log

| Asset File Path | Dimensions & Format | Weight (KB) | SHA-256 Prefix | Prompt / Scene Specification | Automated Text & Face Detection | Manual Compliance Check (Motif, Zero Logos, Zero People, Zero Letter R) | Visible HTML Caption | Owner Sign-Off |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/public/hero/slide-1-safe-dm-payments.webp` | `1120×1120` WebP | **`32.86 KB`** (`33,644 B`) | `90a1f2cf5cf40f60` | *"Macro sunlit studio close-up of a sleek matte-black smartphone resting on warm travertine stone/marble, displaying a glowing emerald shield graphic (no readable text, no boxes)."* | **PASS** (`0` glyphs / `0.000%` skin cluster) | **PASS** — Sunlit travertine stone plinth, matte-black smartphone, glowing emerald shield graphic + placeholder bars, 3-block motif & emerald ribbon line. Zero boxes, zero text, zero logos, zero people. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-2-for-sellers.webp` | `1120×1120` WebP | **`20.51 KB`** (`21,006 B`) | `c6508d30e4747949` | *"Bright sunlit modern Nigerian boutique workspace with neatly folded emerald shopping bags, satin ribbon spools, and a sleek emerald tablet stand."* | **PASS** (`0` glyphs / `0` faces/hands) | **PASS** — Sunlit arched boutique counter, structured emerald & mint shopping bags, brass-flanged satin ribbon spools, emerald tablet stand with padlock dashboard + live HTML `"Payment held"` pill. Zero cardboard boxes, zero text in image, zero people. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-3-fast-dispatch.webp` | `1120×1120` WebP | **`23.32 KB`** (`23,884 B`) | `0ada515cbe5c4b90` | *"Sleek emerald-and-matte-black delivery scooter parked in warm golden sunlight along a clean modern Abuja/Lagos architectural avenue, with a glowing emerald security beacon on its insulated carrier case."* | **PASS** (`0` glyphs / `0.000%` skin cluster) | **PASS** — Golden-hour Abuja/Lagos architectural colonnade avenue, emerald-and-matte-black delivery scooter, insulated carrier case with glowing emerald security beacon & 3-block motif. Zero cardboard boxes, zero text, zero people. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-4-delivery-confirmation.webp` | `1120×1120` WebP | **`17.23 KB`** (`17,642 B`) | `3b848ccaa2e530f4` | *"Bright sunlit close-up of ONE sealed kraft-and-emerald parcel with a matte-slate padlock and six blank recessed slots (zero digits)."* | **PASS** (`0` glyphs / `0` digits / `0` faces) | **PASS** — Single sunlit sealed kraft-and-emerald parcel with matte-slate padlock and clean live HTML 6-empty-slot overlay on top (no duplicate background slot graphics, zero digits, zero people). | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-5-bank-grade-protection.webp` | `1120×1120` WebP | **`38.32 KB`** (`39,236 B`) | `b89fb974c26a0c69` | *"Macro architectural render of a brushed-emerald and anodized-slate geometric vault lock catching dramatic natural sunlight against crisp white travertine stone."* | **PASS** (`0` glyphs / `0.000%` skin cluster) | **PASS** — Sunlit white travertine ashlar stone wall with macro brushed-emerald and anodized-slate geometric vault lock and 3-block center crest. Zero boxes, zero text, zero logos, zero people. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/hero/slide-6-our-markets.webp` | `1120×1120` WebP | **`27.02 KB`** (`27,666 B`) | `b183018c7c9eb572` | *"Bright editorial architectural landmark collage pairing stylized landmarks of Lagos (Lekki-Ikoyi Link Bridge), Accra (Black Star Gate), Nairobi (KICC), and Johannesburg connected by a crisp emerald arc against a bright sky (zero baked-in text)."* | **PASS** (`0` glyphs / `0.000%` skin cluster) | **PASS** — Bright sky architectural collage of Lekki-Ikoyi Link Bridge, Black Star Gate, KICC, and Johannesburg tower connected by a glowing emerald arc, paired with the single live HTML country status card overlay (Nigeria `"Live"`; Ghana, Kenya, South Africa `"Coming soon"`). Zero duplicate background cards, zero baked-in text. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/markets/african-markets-flags-sunlit.webp` | `1200×640` WebP | **`24.10 KB`** (`24,682 B`) | `254c4effe63e2cb5` | *"Upward-looking bright sky photo/render of the Nigeria, Ghana, Kenya, and South Africa flags flying in sunlight."* | **PASS** (`0` glyphs / `0` faces/hands) | **PASS** — Upward-looking sunlit blue sky with the flags of Nigeria, Ghana, Kenya, and South Africa flying in warm sunlight. Used as the visual feature header in the Markets section and `/markets` page. | `"Illustrative. AI-generated."` | Approved (`release-candidate`, Nov 2026 — Pending final owner merge confirmation) |
| `/public/illustrations/handover-doorway.webp` | `640×420` WebP | **`9.39 KB`** (`9,616 B`) | `1d64f8642368a6fc` | *"3D object-only doorway threshold with sealed parcel, security padlock ribbon, upright smartphone with blank placeholder bars, six empty confirmation slots, and 3-block motif."* | **PASS** (`0` glyphs / `0.000%` skin cluster) | **PASS** — Object-only doorway threshold scene. Zero people, zero hands, zero text, zero logos. | `"Illustrative render."` | Approved (`release-candidate`, Nov 2026) |
| `/public/illustrations/handover-doorway.svg` | `640×420` SVG | **`6.20 KB`** (`6,353 B`) | `07f418149086bd4a` | Vector source for `/public/illustrations/handover-doorway.webp`. | **PASS** (`0` `<text>` tags) | **PASS** — Zero people, zero hands, zero text, zero letter R. | `"Illustrative render."` | Approved (`release-candidate`, Nov 2026) |
| `/public/foundation-hero-illustration.svg` | `800×1000` SVG | **`3.12 KB`** (`3,195 B`) | `proprietary-svg` | Abstract geometric brand illustration for `/foundation`. | **PASS** (`0` `<text>` tags) | **PASS** — Zero people, zero faces, zero embedded text. | `"Illustrative render."` | Approved (Nov 2026) |
| `/public/relyvora-logo.svg` | Vector SVG | **`1.48 KB`** (`1,518 B`) | `brand-trademark` | Official Relyvora wordmark and 3-block symbol. | N/A | **PASS** — Header/footer brand identity (never overlaid on hero carousel slides). | N/A | Approved (Oct 2026) |

---

## 3. Image Weight & Loading Budget Verification

- **Slide 1 (`public/hero/slide-1-safe-dm-payments.webp`, `1120×1120`, `fetchPriority="high"`):** **`32.86 KB`** (strictly under the `80 KB` per-slide limit).
- **Slides 2–6 (`loading="lazy"`, `1120×1120` each):**
  - Slide 2: **`20.51 KB`** (`< 80 KB`)
  - Slide 3: **`23.32 KB`** (`< 80 KB`)
  - Slide 4: **`17.23 KB`** (`< 80 KB`)
  - Slide 5: **`38.32 KB`** (`< 80 KB`)
  - Slide 6: **`27.02 KB`** (`< 80 KB`)
- **Markets Sunlit Flags Feature Image (`public/markets/african-markets-flags-sunlit.webp`, `1200×640`):** **`24.10 KB`** (`< 80 KB`).
- **First-Screen Eager Image Weight on `/` (Slide 1 only; Slides 2–6, Markets flags, and Handover Doorway are `loading="lazy"`):** **`32.86 KB`** (and even including lazy doorway + markets flags = **`66.35 KB`**, strictly under the `120 KB` first-screen limit).
