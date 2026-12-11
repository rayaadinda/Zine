import type { ZineManifest, ZinePage } from "../zine-catalog/types";

export type ReaderViewMode = "spread" | "single";

export interface BookLeaf {
  /** 0-based leaf index (Leaf 0 is Front Cover / Inside Front Cover). */
  index: number;
  /** Front (Right / Recto) side visible before the leaf is turned. */
  front: ZinePage;
  /** Back (Left / Verso) side visible after the leaf is turned. */
  back: ZinePage;
  /** True for Leaf 0 (Front Cover). */
  isCover: boolean;
  /** True for the final leaf when it carries the Back Cover on its verso. */
  isBackCover: boolean;
}

export interface BookSpread {
  /** 0-based spread index (0 = closed front cover, leaves.length = closed back cover). */
  index: number;
  /** Left (Verso) page visible on this spread, or null when closed on front cover. */
  left: ZinePage | null;
  /** Right (Recto) page visible on this spread, or null when closed on back cover. */
  right: ZinePage | null;
  /** True when the book is closed on the front cover (`[null, cover]`). */
  isClosedFront: boolean;
  /** True when the book is closed on the back cover (`[backCover, null]`). */
  isClosedBack: boolean;
  /** True when both left and right form a seamless cross-gutter double spread. */
  isCrossGutterSpread: boolean;
}

export interface CrossGutterPair {
  left: ZinePage;
  right: ZinePage;
}

function createBlankPaperPage(id: string, alt: string): ZinePage {
  return {
    id,
    pageNumber: null,
    layout: "blank",
    alt,
  };
}

/**
 * Canonical editorial bookbinding leaf builder:
 * - Leaf 0: Front = cover, Back = insideFront (or blank paper stock)
 * - Leaf k (k >= 1): Front = odd page (2k - 1, Right/Recto), Back = even page (2k, Left/Verso)
 * - Final leaf handles any remaining odd page + optional backCover.
 *   When interior page count is even and backCover is provided, a dedicated back-cover leaf
 *   (Front = blank inside-back, Back = backCover) closes the book cleanly onto [backCover, null].
 */
export function buildBookLeaves(manifest: ZineManifest): BookLeaf[] {
  const leaves: BookLeaf[] = [];

  const insideFront =
    manifest.insideFront ?? createBlankPaperPage("inside-front", "Inside front cover");

  leaves.push({
    index: 0,
    front: manifest.cover,
    back: insideFront,
    isCover: true,
    isBackCover: false,
  });

  const pages = manifest.pages;
  for (let i = 0; i < pages.length; i += 2) {
    const frontPage = pages[i];
    const backPage = pages[i + 1];

    if (backPage) {
      leaves.push({
        index: leaves.length,
        front: frontPage,
        back: backPage,
        isCover: false,
        isBackCover: false,
      });
    } else {
      // Remaining odd page sits on front (Recto); backCover (or blank stock) closes on verso
      const closingBack =
        manifest.backCover ?? createBlankPaperPage("back-cover", "Back cover");
      leaves.push({
        index: leaves.length,
        front: frontPage,
        back: closingBack,
        isCover: false,
        isBackCover: Boolean(manifest.backCover),
      });
    }
  }

  // Even interior page count + explicit backCover -> final leaf pairs blank inside-back with backCover
  if (pages.length % 2 === 0 && manifest.backCover) {
    leaves.push({
      index: leaves.length,
      front: createBlankPaperPage("inside-back", "Inside back cover"),
      back: manifest.backCover,
      isCover: false,
      isBackCover: true,
    });
  }

  return leaves;
}

/**
 * Builds the canonical spread list from physical leaves.
 * - Spread 0: [null, cover]
 * - Spread 1: [insideFront, 01]
 * - Spread 2: [02, 03]
 * - ...
 * - Spread leaves.length: [backCover, null]
 */
export function buildBookSpreads(leaves: readonly BookLeaf[]): BookSpread[] {
  const spreads: BookSpread[] = [];
  const totalSpreads = leaves.length + 1;

  for (let s = 0; s < totalSpreads; s++) {
    const left = s > 0 ? leaves[s - 1].back : null;
    const right = s < leaves.length ? leaves[s].front : null;
    const isCrossGutterSpread = Boolean(
      left?.layout === "spread-left" && right?.layout === "spread-right",
    );

    spreads.push({
      index: s,
      left,
      right,
      isClosedFront: s === 0,
      isClosedBack: s === leaves.length,
      isCrossGutterSpread,
    });
  }

  return spreads;
}

/**
 * Builds the ordered single-page sequence for mobile portrait reading.
 * Index 0 = cover, Index 1..N = interior pages 01..N, Index N+1 = backCover (if present).
 * Guarantees exact 1:1 parity with `pageToViewIndex(pageNumber, "single", totalPages)`.
 */
export function buildSinglePages(manifest: ZineManifest): ZinePage[] {
  const list: ZinePage[] = [manifest.cover];
  if (
    manifest.insideFront &&
    manifest.insideFront.pageNumber != null &&
    manifest.insideFront.layout !== "blank"
  ) {
    list.push(manifest.insideFront);
  }
  list.push(...manifest.pages);
  if (manifest.backCover) {
    list.push(manifest.backCover);
  }
  return list;
}

/**
 * Maps a 1-based printed page number (`?p=N`, or `0` for cover) to the canonical view index:
 * - `"spread"` mode (desktop):
 *    - Standard (`hasNumberedInsideFront = false`): 0 -> 0 (`[null, cover]`), 1 -> 1 (`[ifc, 01]`), 2|3 -> 2 (`[02, 03]`)
 *    - Numbered IFC (`hasNumberedInsideFront = true`): 0 -> 0, 1|2 -> 1 (`[01, 02]`), 3|4 -> 2 (`[03, 04]`)
 * - `"single"` mode (mobile): 0 -> 0 (cover), k -> k (Page k).
 */
export function pageToViewIndex(
  pageNumber: number,
  mode: ReaderViewMode,
  totalPages: number,
  hasNumberedInsideFront = false,
): number {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  if (!Number.isFinite(pageNumber) || pageNumber <= 0 || safeTotal === 0) {
    return 0;
  }

  const clampedPage = Math.min(safeTotal, Math.max(0, Math.floor(pageNumber)));
  if (clampedPage === 0) {
    return 0;
  }

  if (mode === "single") {
    return clampedPage;
  }

  if (hasNumberedInsideFront) {
    return Math.ceil(clampedPage / 2);
  }

  // Spread mode: Page 1 -> Spread 1, Pages 2-3 -> Spread 2, Pages 4-5 -> Spread 3, ...
  return Math.floor(clampedPage / 2) + 1;
}

/**
 * Maps a current spread or single-page view index back to a canonical printed page number
 * for silent `?p=N` URL synchronization. Returns `null` for front/back covers.
 */
export function viewIndexToPageNumber(
  viewIndex: number,
  mode: ReaderViewMode,
  manifest: ZineManifest,
): number | null {
  if (mode === "single") {
    const pages = buildSinglePages(manifest);
    const page = pages[viewIndex];
    return page?.pageNumber ?? null;
  }

  const leaves = buildBookLeaves(manifest);
  const spreads = buildBookSpreads(leaves);
  const spread = spreads[viewIndex];
  if (!spread || spread.isClosedFront || spread.isClosedBack) {
    return null;
  }
  return spread.left?.pageNumber ?? spread.right?.pageNumber ?? null;
}

/**
 * Returns the paired `[left, right]` cross-gutter pages when viewing either half
 * (`spread-left` or `spread-right`) of a double-page photograph in single-page mobile mode.
 */
export function getCrossGutterPair(
  manifest: ZineManifest,
  page: ZinePage | null | undefined,
): CrossGutterPair | null {
  if (!page || page.pageNumber == null) {
    return null;
  }
  const ordered =
    manifest.insideFront?.pageNumber != null
      ? [manifest.insideFront, ...manifest.pages]
      : manifest.pages;

  const idx = ordered.findIndex((p) => p.id === page.id);
  if (idx === -1) {
    return null;
  }

  if (page.layout === "spread-left") {
    const right = ordered[idx + 1];
    if (right && right.layout === "spread-right") {
      return { left: page, right };
    }
  } else if (page.layout === "spread-right") {
    const left = ordered[idx - 1];
    if (left && left.layout === "spread-left") {
      return { left, right: page };
    }
  }

  return null;
}

/**
 * Clamps a view index to valid bounds `[0, maxIndex]`.
 */
export function clampViewIndex(index: number, maxIndex: number): number {
  if (maxIndex <= 0) return 0;
  return Math.min(maxIndex, Math.max(0, Math.round(index)));
}

/**
 * Formats a concise human-readable counter label for the HUD and screen readers.
 * Examples: "Cover", "01", "02–03", "10", "Back".
 */
export function formatSpreadLabel(spread: BookSpread | undefined): string {
  if (!spread) return "";
  if (spread.isClosedFront) return "Cover";
  if (spread.isClosedBack) return "Back";

  const leftNum = spread.left?.pageNumber;
  const rightNum = spread.right?.pageNumber;
  const pad = (n: number) => String(n).padStart(2, "0");

  if (leftNum != null && rightNum != null) {
    return `${pad(leftNum)}–${pad(rightNum)}`;
  }
  if (leftNum != null) {
    return pad(leftNum);
  }
  if (rightNum != null) {
    return pad(rightNum);
  }
  return `Spread ${spread.index}`;
}
