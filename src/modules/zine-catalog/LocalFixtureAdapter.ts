import { FIXTURE_CATALOG, FIXTURE_MANIFESTS } from "./fixturesData";
import type { CatalogSource, ZineCatalog, ZineManifest, ZinePage } from "./types";

const MAX_DECODED_CACHE = 24;

function getPagesForSpread(issue: ZineManifest, spreadIndex: number): ZinePage[] {
  if (spreadIndex <= 0) {
    return [issue.cover];
  }
  if (spreadIndex === 1) {
    const out: ZinePage[] = [];
    if (issue.insideFront) out.push(issue.insideFront);
    if (issue.pages[0]) out.push(issue.pages[0]);
    return out;
  }
  const leftIdx = (spreadIndex - 1) * 2 - 1; // Spread 2 -> pages[1] (Page 02)
  const rightIdx = leftIdx + 1; // Spread 2 -> pages[2] (Page 03)
  const out: ZinePage[] = [];
  if (issue.pages[leftIdx]) out.push(issue.pages[leftIdx]);
  if (issue.pages[rightIdx]) {
    out.push(issue.pages[rightIdx]);
  } else if (issue.backCover && leftIdx <= issue.pages.length) {
    out.push(issue.backCover);
  }
  return out;
}

export class LocalFixtureAdapter implements CatalogSource {
  private readonly decodedCache = new Map<string, HTMLImageElement>();

  getInitialCatalog(): ZineCatalog {
    return FIXTURE_CATALOG;
  }

  async listIssues(): Promise<ZineCatalog> {
    return FIXTURE_CATALOG;
  }

  async getIssue(slug: string): Promise<ZineManifest | null> {
    return FIXTURE_MANIFESTS[slug] ?? null;
  }

  prewarmIssue(slug: string): void {
    const issue = FIXTURE_MANIFESTS[slug];
    if (!issue) return;
    this.decodePage(issue.cover);
    if (issue.insideFront) this.decodePage(issue.insideFront);
    if (issue.pages[0]) this.decodePage(issue.pages[0]);
  }

  prefetchSpread(issue: ZineManifest, spreadIndex: number): void {
    if (typeof window === "undefined" || typeof Image === "undefined") return;
    const targets = [spreadIndex, spreadIndex + 1, spreadIndex + 2, spreadIndex - 1];
    for (const s of targets) {
      if (s < 0) continue;
      for (const page of getPagesForSpread(issue, s)) {
        this.decodePage(page);
      }
    }
  }

  private decodePage(page: ZinePage): void {
    if (typeof window === "undefined" || typeof Image === "undefined") return;
    const url = page.asset?.full;
    if (!url || this.decodedCache.has(url)) return;

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = url;
    if (typeof img.decode === "function") {
      img.decode().catch(() => {
        // Ignore decode errors for unmounted or aborted images
      });
    }

    this.decodedCache.set(url, img);
    if (this.decodedCache.size > MAX_DECODED_CACHE) {
      const oldestKey = this.decodedCache.keys().next().value;
      if (oldestKey) this.decodedCache.delete(oldestKey);
    }
  }
}
