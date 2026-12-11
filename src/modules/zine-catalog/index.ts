import { CloudflareR2Adapter } from "./CloudflareR2Adapter";
import { LocalFixtureAdapter } from "./LocalFixtureAdapter";
import type { CatalogSource } from "./types";

export * from "./types";
export { LocalFixtureAdapter } from "./LocalFixtureAdapter";
export { CloudflareR2Adapter } from "./CloudflareR2Adapter";

let cachedSource: CatalogSource | null = null;

/**
 * Returns the active catalog source:
 * - Uses CloudflareR2Adapter when `VITE_ZINE_CDN_URL` is configured.
 * - Falls back to LocalFixtureAdapter for zero-config offline development.
 */
export function getCatalogSource(): CatalogSource {
  if (!cachedSource) {
    const cdnUrl = import.meta.env.VITE_ZINE_CDN_URL?.trim();
    cachedSource = cdnUrl
      ? new CloudflareR2Adapter(cdnUrl)
      : new LocalFixtureAdapter();
  }
  return cachedSource;
}
