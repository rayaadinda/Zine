import type { CatalogSource, ZineCatalog, ZineManifest, ZinePage } from "./types";

const PREWARM_DEBOUNCE_MS = 80;
const MOBILE_BREAKPOINT_PX = 900;

interface DecodedEntry {
  img: HTMLImageElement;
  spreadIndex: number;
}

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
  const leftIdx = (spreadIndex - 1) * 2 - 1;
  const rightIdx = leftIdx + 1;
  const out: ZinePage[] = [];
  if (issue.pages[leftIdx]) out.push(issue.pages[leftIdx]);
  if (issue.pages[rightIdx]) {
    out.push(issue.pages[rightIdx]);
  } else if (issue.backCover && leftIdx <= issue.pages.length) {
    out.push(issue.backCover);
  }
  return out;
}

function selectAssetUrl(page: ZinePage): string | null {
  if (!page.asset) return null;
  if (
    typeof window !== "undefined" &&
    window.innerWidth < MOBILE_BREAKPOINT_PX &&
    page.asset.mobile
  ) {
    return page.asset.mobile;
  }
  return page.asset.full;
}

export class CloudflareR2Adapter implements CatalogSource {
  private readonly baseUrl: string;
  private catalogPromise: Promise<ZineCatalog> | null = null;
  private readonly manifestCache = new Map<string, Promise<ZineManifest | null>>();
  private readonly decodedByUrl = new Map<string, DecodedEntry>();
  private readonly prewarmTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(cdnBaseUrl: string) {
    this.baseUrl = cdnBaseUrl.replace(/\/+$/, "");
  }

  async listIssues(): Promise<ZineCatalog> {
    if (!this.catalogPromise) {
      this.catalogPromise = fetch(`${this.baseUrl}/catalog.json`, {
        mode: "cors",
        credentials: "omit",
      }).then(async (res) => {
        if (!res.ok) {
          this.catalogPromise = null;
          throw new Error(`Failed to fetch zine catalog (${res.status})`);
        }
        return (await res.json()) as ZineCatalog;
      });
    }
    return this.catalogPromise;
  }

  async getIssue(slug: string): Promise<ZineManifest | null> {
    const existing = this.manifestCache.get(slug);
    if (existing) return existing;

    const promise = fetch(
      `${this.baseUrl}/zines/${encodeURIComponent(slug)}/manifest.json`,
      {
        mode: "cors",
        credentials: "omit",
      },
    ).then(async (res) => {
      if (res.status === 404) return null;
      if (!res.ok) {
        this.manifestCache.delete(slug);
        throw new Error(`Failed to fetch manifest for "${slug}" (${res.status})`);
      }
      return (await res.json()) as ZineManifest;
    });

    this.manifestCache.set(slug, promise);
    return promise;
  }

  /**
   * 80ms debounced hover/focus prewarm: fetches manifest.json + decodes cover & Spread 1.
   */
  prewarmIssue(slug: string): void {
    if (typeof window === "undefined") return;
    const prevTimer = this.prewarmTimers.get(slug);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      this.prewarmTimers.delete(slug);
      void this.getIssue(slug)
        .then((issue) => {
          if (!issue) return;
          this.decodePage(issue.cover, 0);
          if (issue.insideFront) this.decodePage(issue.insideFront, 1);
          if (issue.pages[0]) this.decodePage(issue.pages[0], 1);
        })
        .catch(() => {
          // Prewarm is best-effort
        });
    }, PREWARM_DEBOUNCE_MS);

    this.prewarmTimers.set(slug, timer);
  }

  /**
   * Sliding-window decode for S+1, S+2, and S-1; bounds decoded references on mobile
   * to |spread - S| <= 3 to keep memory stable across rapid flips.
   */
  prefetchSpread(issue: ZineManifest, spreadIndex: number): void {
    if (typeof window === "undefined" || typeof Image === "undefined") return;

    const isMobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
    const windowOffsets = [0, 1, 2, -1];

    for (const offset of windowOffsets) {
      const targetSpread = spreadIndex + offset;
      if (targetSpread < 0) continue;
      for (const page of getPagesForSpread(issue, targetSpread)) {
        this.decodePage(page, targetSpread);
      }
    }

    if (isMobile) {
      for (const [url, entry] of this.decodedByUrl.entries()) {
        if (Math.abs(entry.spreadIndex - spreadIndex) > 3) {
          this.decodedByUrl.delete(url);
        }
      }
    }
  }

  private decodePage(page: ZinePage, spreadIndex: number): void {
    if (typeof window === "undefined" || typeof Image === "undefined") return;
    const url = selectAssetUrl(page);
    if (!url) return;

    const existing = this.decodedByUrl.get(url);
    if (existing) {
      existing.spreadIndex = spreadIndex;
      return;
    }

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = url;
    if (typeof img.decode === "function") {
      img.decode().catch(() => {
        // Ignore decode failures for evicted or aborted prefetches
      });
    }

    this.decodedByUrl.set(url, { img, spreadIndex });
  }
}
