# Figma to Zine — ISO 216 Creator & Cloudflare R2 Spec

This guide is your repeatable personal workflow for designing **A5** (default) and **A4** photography zines in Figma, exporting PNGs locally, and publishing them to your Cloudflare R2 CDN.

> **Personal Figma Workflow (Zero Figma API / Plugin Setup)**
> Figma stays strictly personal and offline from the web app: there is no Figma API token, webhook, or plugin to configure. You design in Figma, export `@2x` PNG frames to a local folder, and publish to Cloudflare R2 via either the **Cloudflare Dashboard** (Path A) or the **local `pnpm zine:publish` CLI** (Path B).

---

## 1. ISO 216 Format Standard (`A5` Default & `A4`)

Both **A5** (`148 × 210 mm`) and **A4** (`210 × 297 mm`) share the exact ISO 216 aspect ratio:

- **Single page (portrait):** `1 : √2` (`0.7071`)
- **Open double spread (landscape):** `√2 : 1` (`1.4142`)

Because both formats share identical proportions, you can use the **exact same Figma pixel grid** for both A5 and A4 issues, and declare `"format": "A5"` or `"format": "A4"` in your issue metadata (`zine.json` / `manifest.json`).

| Format | Physical Trim | Figma 1× Single Frame | Export `@2x` PNG (Single) | Figma 1× Spread Frame | Export `@2x` PNG (Spread) | Suggested Type Scale (at 1×) |
| --- | --- | --- | --- | --- | --- | --- |
| **A5** *(default)* | `148 × 210 mm` | `740 × 1046 px` | `1480 × 2092 px` | `1480 × 1046 px` | `2960 × 2092 px` | Body `13–15 px`, Captions `11–12 px`, Folio `10 px` |
| **A4** *(editorial)* | `210 × 297 mm` | `740 × 1046 px` | `1480 × 2092 px` | `1480 × 1046 px` | `2960 × 2092 px` | Body `11–13 px`, Captions `9.5–11 px`, Folio `9 px` |

> **Why `740 × 1046 px` at 1×?**
> On 13"–15" laptops and tablets, an open spread typically renders around `640–780 px` tall. Designing at `740 × 1046 px` (1×) and exporting at `@2x` PNG (`1480 × 2092 px`, sRGB) keeps body text comfortably legible without pinch-zooming while giving Retina/HiDPI displays crisp photography.
>
> *Optional A4 larger canvas:* If you prefer designing A4 on a larger Figma frame (e.g., `1050 × 1485 px` at 1× → `2100 × 2970 px` at `@2x`), the publish script accepts any resolution within **±2% of `1 : √2` (single) or `√2 : 1` (spread)** and resizes cleanly to the delivery ladder.

---

## 2. Figma Frame Guides & Print-Safe Zones (at `1×`)

Keep critical typography, captions, and subject faces away from the center spine gutter and outer trim edges.

### Single Page Frame (`740 × 1046 px` at 1×)

```text
┌────────────────────────────────────────────────────────┐  ▲ 48 px top margin
│  ┌──────────────────────────────────────────────────┐  │  ▼
│  │                                                  │  │
│  │                                                  │  │
│  │                 LIVE ART & TYPE                  │  │
│◀─┼─ 64–72 px       (Safe Composition Area)    48 px─┼─▶│
│  │  inner spine                               outer │  │
│  │  safe zone                                margin │  │
│  │                                                  │  │
│  │                                                  │  │
│  ├──────────────────────────────────────────────────┤  │  ▲ 24–36 px folio band
│  │  01                               ISSUE 01       │  │  ▼ (page numbers / captions)
│  └──────────────────────────────────────────────────┘  │  ▲ 48 px bottom margin
└────────────────────────────────────────────────────────┘  ▼
   ▲ Spine side (left edge on odd/right pages, right edge on even/left pages)
```

### Double-Page Cross-Gutter Spread (`1480 × 1046 px` at 1×)

Place full-bleed cross-gutter photography across the entire `1480 × 1046 px` frame. When using the publish CLI, exported `@2x` PNGs (`2960 × 2092 px`) are automatically split at the exact horizontal midpoint `x = Math.floor(width / 2)` (`1480 px`).

```text
┌─────────────────────────────┬─────────────────────────────┐  ▲ 48 px top margin
│  48 px      64–72 px        │        64–72 px      48 px  │
│  outer      spine safe      │      spine safe      outer  │
│  ┌─────────────────────┐    │    ┌─────────────────────┐  │
│  │                     │    │    │                     │  │
│  │    LEFT PAGE        │  G │ G  │    RIGHT PAGE       │  │
│  │    (Even: 02, 04)   │  U │ U  │    (Odd: 03, 05)    │  │
│  │                     │  T │ T  │                     │  │
│  │                     │  T │ T  │                     │  │
│  │                     │  E │ E  │                     │  │
│  │                     │  R │ R  │                     │  │
│  ├─────────────────────┤    │    ├─────────────────────┤  │  ▲ 24–36 px folio band
│  │ 02                  │    │    │                  03 │  │  ▼
│  └─────────────────────┘    │    └─────────────────────┘  │  ▲ 48 px bottom margin
└─────────────────────────────┴─────────────────────────────┘  ▼
                           x = 740 px (1x)
                           x = 1480 px (@2x)
```

### Guide Checklist (at `1×`)

- **Inner spine safe zone:** `64–72 px` on the gutter edge of every page (`128–144 px` total across the center of a spread). Keep small text and faces outside the crease.
- **Outer, top & bottom margins:** `48 px` minimum for text blocks; full-bleed photos run edge-to-edge.
- **Folio band:** `24–36 px` strip directly above the bottom margin for page numbers, plate titles, and colophon notes.
- **Export settings:** PNG at **`@2x`** in **sRGB** (Figma default). Do **not** bake paper grain into your Figma exports—the reader overlays procedural uncoated paper texture dynamically so grain rotates physically with each 3D turning leaf.

---

## 3. Canonical Bookbinding Pagination & Frame Naming

The reader models real saddle-stitched / perfect-bound leaves:

- **Leaf 0:** Front = `cover` (Right), Back = `inside-front` (Left — optional artwork or automatic matte paper stock)
- **Leaf 1:** Front = `01` (Right), Back = `02` (Left)
- **Leaf 2:** Front = `03` (Right), Back = `04` (Left)
- **Leaf 3:** Front = `05` (Right), Back = `06` (Left)
- **Final Leaf:** Last interior page + `back` cover (optional)

This produces **canonical facing spreads**:

```text
Closed Cover : [    (table)    |     cover     ]
Spread 1     : [  inside-front |       01      ]
Spread 2     : [       02      |       03      ]  <-- valid spread: 02-03-spread
Spread 3     : [       04      |       05      ]  <-- valid spread: 04-05-spread
Spread 4     : [       06      |       07      ]  <-- valid spread: 06-07-spread
...
Closed Back  : [      back     |    (table)    ]
```

### Frame Naming Contract

Name your Figma frames (and exported `.png` files) inside `content/<slug>/`:

| Filename | Dimensions (`@2x`) | Required? | Role |
| --- | --- | --- | --- |
| `cover.png` | `1480 × 2092` | **Yes** | Front cover (Leaf 0 recto) + library cover thumbnail |
| `inside-front.png` | `1480 × 2092` | Optional | Inside front cover (Leaf 0 verso); omitted → clean paper stock |
| `01.png`, `02.png`, ... | `1480 × 2092` | **Yes** | Individual interior pages (1-indexed, zero-padded recommended) |
| `02-03-spread.png`, `04-05-spread.png`, ... | `2960 × 2092` | Optional | Full-bleed cross-gutter spread, auto-split into `02` (`spread-left`) + `03` (`spread-right`) |
| `back.png` | `1480 × 2092` | Optional | Back cover |
| `zine.json` | JSON | **Yes** *(CLI)* | Issue title, issue number, `A5`/`A4` format, paper stock preset |

### Spread Parity Rule (Why `03-04-spread` Is Rejected)

In physical bookbinding, **even pages sit on the left** and **odd pages sit on the right** of an open spread:

- **Valid facing pairs:** `02-03-spread`, `04-05-spread`, `06-07-spread`, `08-09-spread` (`left` is even, `right === left + 1`).
- **Invalid pairs (rejected):** `01-02-spread`, `03-04-spread`, `05-06-spread` — an odd page and the next even page sit on **opposite sides of the same physical sheet of paper**, so they can never face each other!

---

## 4. Cloudflare R2 Custom Domain Setup (`$0/month` Free Tier)

Cloudflare R2's free tier includes **10 GB storage**, **10M Class B reads/month**, and **$0 egress**. Always bind a **Custom Domain** (e.g. `cdn.yourdomain.com`) instead of `*.r2.dev`, because `*.r2.dev` URLs are rate-limited and bypass Cloudflare's edge cache.

### Step 1 — Create Bucket & Connect Custom Domain

1. In the **Cloudflare Dashboard**, go to **R2 Object Storage → Create bucket** and create `zine-assets`.
2. Open `zine-assets` → **Settings → Public Access → Custom Domains → Connect Domain**.
3. Enter `cdn.yourdomain.com` (on a zone managed by Cloudflare DNS) and confirm.

### Step 2 — Apply CORS Policy (`r2-cors.json`)

The reader fetches images with `crossOrigin="anonymous"` so `img.decode()` preloading and 3D compositing work cleanly across domains.

1. Open `zine-assets` → **Settings → CORS Policy → Edit CORS Policy**.
2. Paste [`r2-cors.json`](../r2-cors.json):

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "If-None-Match", "Content-Type"],
    "ExposeHeaders": ["ETag", "Content-Length", "CF-Cache-Status"],
    "MaxAgeSeconds": 86400
  }
]
```

3. Save the policy.

### Step 3 — Add a Cloudflare Cache Rule for `.json`

Cloudflare caches `.webp` and `.png` automatically, but **skips `.json` files by default**. Add one Cache Rule so `catalog.json` and `manifest.json` serve from the edge:

1. Open your zone in **Cloudflare Dashboard → Caching → Cache Rules → Create rule**.
2. **Rule name:** `Cache Zine JSON Manifests`
3. **Custom filter expression:**
   ```text
   (http.host eq "cdn.yourdomain.com" and ends_with(http.request.uri.path, ".json"))
   ```
4. **Cache eligibility:** `Eligible for cache`
5. **Edge TTL:** `Use cache-control header if present, bypass cache if not`
6. **Browser TTL:** `Respect origin TTL`
7. Deploy the rule.

---

## 5. Publishing Your Zine (Choose Path A or Path B)

### Path A — Simple Manual Cloudflare R2 Dashboard Upload (No CLI / API Keys Needed)

If you prefer uploading directly in the browser with zero local API keys:

1. **Generate or prepare your folder locally.**
   - *Recommended shortcut:* Export PNGs from Figma into `content/<slug>/` with a `zine.json`, then run `pnpm zine:publish content/<slug> --dry-run` (no R2 credentials required!). This automatically splits spreads, converts PNGs to compact WebP, creates LQIP placeholders, and writes the ready-to-upload `dist-zine/` folder (`catalog.json` + `zines/<slug>/manifest.json` + `zines/<slug>/v1/*.webp`).
   - *Pure manual option:* You can also upload exported single-page `.png` / `.webp` files directly into `zines/<slug>/v1/` and author `zines/<slug>/manifest.json` + root `catalog.json` matching the schema in `src/modules/zine-catalog/types.ts`.
2. **Drag and drop into R2 Dashboard:**
   - Open `zine-assets` → **Objects**.
   - Upload `zines/<slug>/v1/*` **first**, then upload `zines/<slug>/manifest.json` and `catalog.json` **last** (so visitors never read a manifest referencing missing pages).
3. **Add a Response Header Transform Rule for `Cache-Control`:**
   Because R2 Dashboard drag-and-drop uploads do not attach custom `Cache-Control` headers per file, add two lightweight rules in **Cloudflare Dashboard → Rules → Transform Rules → Modify Response Header**:
   - **Rule 1 — Immutable Zine Pages:**
     - **When:** `(http.host eq "cdn.yourdomain.com" and starts_with(http.request.uri.path, "/zines/") and not ends_with(http.request.uri.path, ".json"))`
     - **Action:** Set static header `Cache-Control` = `public, max-age=31536000, immutable`
   - **Rule 2 — Short-TTL Manifests & Catalog:**
     - **When:** `(http.host eq "cdn.yourdomain.com" and ends_with(http.request.uri.path, ".json"))`
     - **Action:** Set static header `Cache-Control` = `public, max-age=60, s-maxage=300, stale-while-revalidate=86400`

---

### Path B — Automated Local Publish CLI (`pnpm zine:publish`)

For a repeatable one-command workflow that validates aspect ratios, auto-splits spreads, encodes WebP derivatives + LQIP blur placeholders, sets exact `Cache-Control` headers on every object, and merges `catalog.json` atomically:

#### 1. Stage Your Issue in `content/<slug>/`

```text
content/autumn-rain/
├── zine.json
├── cover.png              (1480 x 2092)
├── inside-front.png       (1480 x 2092, optional)
├── 01.png                 (1480 x 2092)
├── 02-03-spread.png       (2960 x 2092 — auto-split into 02 + 03)
├── 04.png                 (1480 x 2092)
├── 05.png                 (1480 x 2092)
├── 06-07-spread.png       (2960 x 2092 — auto-split into 06 + 07)
├── 08.png                 (1480 x 2092)
└── back.png               (1480 x 2092, optional)
```

Example `content/autumn-rain/zine.json`:

```json
{
  "slug": "autumn-rain",
  "issueNumber": 3,
  "title": "Autumn Rain",
  "subtitle": "Monochrome studies after October storms",
  "description": "Eight pages of quiet architectural rain studies photographed on 35mm.",
  "publishedAt": "2026-10-18",
  "format": "A5",
  "paperStock": {
    "shaderPreset": "matte-cotton",
    "tint": "#F6F4EE",
    "stageBg": "#0C0C0B"
  },
  "accentColor": "#5E5B52",
  "revision": 1
}
```

Valid `paperStock.shaderPreset` values: `"matte-cotton"`, `"archival-white"`, `"warm-newsprint"`, `"uncoated-cream"`.

#### 2. Dry-Run Locally First (No Credentials Needed)

```bash
pnpm zine:publish content/autumn-rain --dry-run
```

*(On Windows PowerShell where `pnpm.ps1` is restricted by execution policy, use `pnpm.cmd zine:publish content/autumn-rain --dry-run`.)*

Inspect the generated `dist-zine/` folder to verify every split spread, WebP file size, and `manifest.json`.

#### 3. Configure R2 Credentials in `.env`

In **Cloudflare Dashboard → R2 Object Storage → Manage R2 API Tokens → Create API token** (`Object Read & Write` scoped to `zine-assets`), then copy values into `.env` (gitignored):

```bash
# Public Custom Domain (used by Vite frontend build)
VITE_ZINE_CDN_URL=https://cdn.yourdomain.com

# R2 Upload Credentials (used ONLY by scripts/publish-zine.ts, never prefixed with VITE_)
R2_ACCOUNT_ID=your_cloudflare_account_id
R2_ACCESS_KEY_ID=your_r2_access_key_id
R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
R2_BUCKET_NAME=zine-assets
R2_PUBLIC_URL=https://cdn.yourdomain.com
```

#### 4. Publish to R2

```bash
pnpm zine:publish content/autumn-rain
```

What happens under the hood:
1. Validates every PNG's ISO 216 aspect ratio (`1:√2 ±2%` or `√2:1 ±2%`) and canonical spread parity.
2. Splits `NN-MM-spread.png` cleanly at `x = Math.floor(width / 2)` via `sharp`.
3. Generates sRGB WebP derivatives (`effort: 6`, `smartSubsample: true`):
   - `1480 × 2092` full (`q=84`)
   - `740 × 1046` mobile (`q=82`)
   - `560 × 792` cover-thumb (`q=80`)
   - `420 × 594` peek-thumb (`q=76`)
   - `16 × 23` inline base64 WebP `blurDataURL`
4. Uploads immutable `zines/<slug>/v<rev>/*.webp` **first** (concurrency `8`, `Cache-Control: public, max-age=31536000, immutable`).
5. Merges your issue into `catalog.json` and uploads `zines/<slug>/manifest.json` and `catalog.json` **last** (`Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=86400`).

> **Updating an existing issue:** Bump `"revision"` in `zine.json` (or pass `--revision 2`) before re-publishing. Versioned `v<rev>/` folders guarantee clean cache busting without purging Cloudflare's cache.

---

## 6. Deploying the Web App on Cloudflare Workers Static Assets

1. Set `VITE_ZINE_CDN_URL=https://cdn.yourdomain.com` in your build environment.
2. Set `vars.ZINE_CDN_URL` in [`wrangler.jsonc`](../wrangler.jsonc) to `"https://cdn.yourdomain.com"` so [`worker/og-meta.ts`](../worker/og-meta.ts) injects per-issue OpenGraph cards (`og:title`, `og:description`, `og:image`) when friends share `/zine/<slug>` links.
3. Build and deploy:

```bash
pnpm build
npx wrangler deploy
```

Verify edge headers after publishing:

```bash
curl -I https://cdn.yourdomain.com/catalog.json
# Expect:
#   CF-Cache-Status: HIT (on second request)
#   Access-Control-Allow-Origin: *
#   Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=86400
```
