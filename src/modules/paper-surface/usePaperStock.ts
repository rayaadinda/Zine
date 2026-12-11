import { useEffect, useMemo } from "react";
import type { PaperShaderPreset } from "../zine-catalog/types";
import { usePaperStockContext, type BakePriority } from "./PaperStockBaker";
import { getFallbackPaperStock, type PaperStockUrls } from "./presets";

export interface UsePaperStockOptions {
  priority?: BakePriority;
  skipBake?: boolean;
}

/**
 * Returns deterministic paper grain URLs (`rectoUrl`, `versoUrl`, `coverUrl`)
 * for a given `PaperShaderPreset`.
 *
 * Immediately yields the lightweight static WebP paper-grain tile on frame 1
 * (`isBaked: false`), then transparently swaps to WebGL2-baked Blob URLs once
 * `<PaperStockProvider>` finishes baking and disposes its transient context.
 */
export function usePaperStock(
  preset: PaperShaderPreset,
  options?: UsePaperStockOptions,
): PaperStockUrls {
  const ctx = usePaperStockContext();
  const requestBake = ctx?.requestBake;
  const getStock = ctx?.getStock;
  const version = ctx?.version ?? 0;

  const skipBake = options?.skipBake ?? false;
  const priority = options?.priority ?? "idle";

  useEffect(() => {
    if (skipBake) return;
    requestBake?.(preset, { priority });
  }, [preset, priority, requestBake, skipBake]);

  return useMemo(() => {
    if (!getStock) {
      return getFallbackPaperStock(preset);
    }
    return getStock(preset);
    // `version` triggers recomputation when a preset finishes baking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, getStock, version]);
}
