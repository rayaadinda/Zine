/**
 * Canonical ISO 216 digital zine catalog and manifest types.
 *
 * Both A5 (148 × 210 mm) and A4 (210 × 297 mm) share the exact 1 : √2 portrait
 * single-page aspect ratio (0.70710678) and √2 : 1 open-spread ratio (1.41421356).
 */

export type ZineFormat = "A5" | "A4";

export type PaperShaderPreset =
  | "matte-cotton"
  | "archival-white"
  | "warm-newsprint"
  | "uncoated-cream";

export interface PaperStockConfig {
  /** Preset used by the offscreen PaperTexture shader baker */
  shaderPreset: PaperShaderPreset;
  /** Base uncoated paper background hex color (e.g. "#F6F4EE", "#FAF9F6") */
  tint: string;
  /** Dark reading table backdrop hex color (e.g. "#0C0C0B") */
  stageBg: string;
  /** Optional grain overlay opacity (defaults to 0.35 in renderer) */
  grainOpacity?: number;
}

export type PageLayoutKind = "single" | "spread-left" | "spread-right" | "blank";

export interface ZinePageAsset {
  /** High-resolution desktop asset URL (e.g. 1480×2092 WebP or ISO 216 SVG) */
  full: string;
  /** Mobile 1× asset URL (e.g. 740×1046 WebP; optional when `full` is SVG) */
  mobile?: string;
  /** Inline base64 low-quality image placeholder (~16×23 WebP) */
  blurDataURL?: string;
  /** Intrinsic pixel width (e.g. 1480 or 740) */
  width: number;
  /** Intrinsic pixel height (e.g. 2092 or 1046) */
  height: number;
}

export interface ZinePage {
  /** Stable page ID: "cover", "inside-front", "01", "02", ..., "back" */
  id: string;
  /** 1-based printed page number for interior pages; null for cover/IFC/back */
  pageNumber: number | null;
  /** Single plate, cross-gutter left/right half, or blank matte paper stock */
  layout: PageLayoutKind;
  /** True for full-bleed plates (softens central spine crease shadow) */
  fullBleed?: boolean;
  /** Image asset URLs and dimensions (omitted when layout === "blank") */
  asset?: ZinePageAsset;
  /** Accessible alternative text describing the plate or cover */
  alt: string;
  /** Optional editorial caption */
  caption?: string;
}

export interface ZineCatalogEntry {
  slug: string;
  issueNumber: number;
  title: string;
  subtitle?: string;
  description: string;
  format: ZineFormat;
  /** ISO-8601 publication date string, e.g. "2026-03-14" */
  publishedAt: string;
  /** Total interior page count (excluding cover/IFC/back) */
  pageCount: number;
  /** Cover thumbnail URL (560×792 WebP or ISO 216 SVG) */
  coverThumb: string;
  /** Optional inline base64 blur placeholder for cover */
  coverBlurDataURL?: string;
  /** Two inner-page thumbnail URLs fanned behind the cover on desktop hover */
  previewSpreadThumbs: [string, string];
  paperStock: PaperStockConfig;
  /** Optional editorial spine/accent color token */
  accentColor?: string;
  /** Immutable asset revision counter */
  revision?: number;
}

export interface ZineCatalog {
  version: number;
  updatedAt: string;
  issues: ZineCatalogEntry[];
}

export interface ZineManifest {
  slug: string;
  issueNumber: number;
  title: string;
  subtitle?: string;
  description: string;
  format: ZineFormat;
  publishedAt: string;
  revision: number;
  paperStock: PaperStockConfig;
  cover: ZinePage;
  insideFront?: ZinePage;
  /**
   * Ordered interior pages in canonical bookbinding order:
   * - pages[0] = Page 01 (right/recto, faces insideFront)
   * - pages[1] = Page 02 (left/verso)
   * - pages[2] = Page 03 (right/recto)
   * Facing spreads: [insideFront, 01], [02, 03], [04, 05], ...
   */
  pages: ZinePage[];
  backCover?: ZinePage;
  colophon?: string;
}

export interface CatalogSource {
  /** Optional synchronous catalog for instant frame-1 rendering (e.g. bundled fixtures) */
  getInitialCatalog?(): ZineCatalog | null;
  listIssues(): Promise<ZineCatalog>;
  getIssue(slug: string): Promise<ZineManifest | null>;
  /** Optional debounced hover/focus prewarm of manifest + cover + spread 1 */
  prewarmIssue?(slug: string): void;
  /** Sliding-window decode/prefetch for spreads adjacent to `spreadIndex` */
  prefetchSpread(issue: ZineManifest, spreadIndex: number): void;
}
