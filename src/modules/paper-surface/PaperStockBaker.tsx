import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PaperShaderElement } from "@paper-design/shaders-react";
import type { PaperShaderPreset } from "../zine-catalog/types";
import {
  PAPER_BAKE_DIMENSIONS,
  PAPER_SHADER_PRESETS,
  PAPER_SHEET_SEEDS,
  getFallbackPaperStock,
  type PaperSheetVariant,
  type PaperStockUrls,
} from "./presets";

const LazyPaperTexture = React.lazy(() =>
  import("@paper-design/shaders-react").then((m) => ({
    default: m.PaperTexture,
  })),
);

const SHEET_ORDER: readonly PaperSheetVariant[] = [
  "recto",
  "verso",
  "coverCardstock",
];

const BAKER_WEBGL_ATTRIBUTES: WebGLContextAttributes = {
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: true,
};

/**
 * Shared module-level cache of baked Blob URLs so presets are baked at most once
 * per browser session (even across route changes or StrictMode remounts).
 */
const bakedStockCache = new Map<PaperShaderPreset, PaperStockUrls>();
const failedPresets = new Set<PaperShaderPreset>();

let cachedWebGL2Support: boolean | null = null;

function isWebGL2Supported(): boolean {
  if (cachedWebGL2Support !== null) return cachedWebGL2Support;
  if (typeof document === "undefined") {
    cachedWebGL2Support = false;
    return false;
  }
  try {
    const probeCanvas = document.createElement("canvas");
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl = probeCanvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) {
      cachedWebGL2Support = false;
      return false;
    }
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    cachedWebGL2Support = true;
    return true;
  } catch {
    cachedWebGL2Support = false;
    return false;
  }
}

function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  callback: (blob: Blob | null) => void,
): void {
  canvas.toBlob(
    (webpBlob) => {
      if (webpBlob && webpBlob.size > 0) {
        callback(webpBlob);
        return;
      }
      // Graceful fallback for browsers without canvas WebP encode support
      canvas.toBlob(callback, "image/png");
    },
    "image/webp",
    0.8,
  );
}

export type BakePriority = "idle" | "immediate";

export interface RequestBakeOptions {
  priority?: BakePriority;
}

export interface PaperStockContextValue {
  getStock: (preset: PaperShaderPreset) => PaperStockUrls;
  requestBake: (preset: PaperShaderPreset, options?: RequestBakeOptions) => void;
  /** Monotonic counter incremented when a preset finishes baking to refresh subscribers. */
  version: number;
}

export const PaperStockContext = createContext<PaperStockContextValue | null>(null);

interface ActiveBakeJob {
  preset: PaperShaderPreset;
  sheetIndex: number;
}

export interface PaperStockProviderProps {
  children: React.ReactNode;
}

/**
 * Transient offscreen PaperTexture shader baker.
 *
 * - Lazy-loads `@paper-design/shaders-react` only when baking actually runs (0 initial bundle cost on `/`).
 * - Idle requests defer WebGL2 probe + baking until after `load` + `requestIdleCallback` so FCP/LCP/TBT stay untouched.
 * - Immediate requests (when opening a zine) bake right away in small `setTimeout` slices with 0 Long Tasks.
 * - Disposes and unmounts the WebGL2 context immediately once the queue drains (0 persistent WebGL contexts).
 */
export function PaperStockProvider({
  children,
}: PaperStockProviderProps): React.ReactElement {
  const [version, setVersion] = useState(0);
  const [activeJob, setActiveJob] = useState<ActiveBakeJob | null>(null);

  const queueRef = useRef<PaperShaderPreset[]>([]);
  const idleQueueRef = useRef<PaperShaderPreset[]>([]);
  const activeJobRef = useRef<ActiveBakeJob | null>(null);
  const pendingSheetsRef = useRef<Partial<Record<PaperSheetVariant, string>>>({});
  const shaderElRef = useRef<PaperShaderElement | null>(null);
  const webglDisabledRef = useRef<boolean>(false);
  const idleTimerRef = useRef<number | null>(null);
  const idleHandleRef = useRef<number | null>(null);
  const stepTimerRef = useRef<number | null>(null);

  activeJobRef.current = activeJob;

  const disposeActiveMount = useCallback(() => {
    const el = shaderElRef.current;
    if (el?.paperShaderMount) {
      try {
        el.paperShaderMount.dispose();
      } catch {
        // Already disposed or context lost.
      }
    }
  }, []);

  const clearIdleSchedule = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    if (idleHandleRef.current !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleHandleRef.current);
      idleHandleRef.current = null;
    }
  }, []);

  const startImmediatePreset = useCallback((preset: PaperShaderPreset) => {
    if (webglDisabledRef.current) return;
    if (bakedStockCache.has(preset) || failedPresets.has(preset)) return;
    if (!isWebGL2Supported()) {
      webglDisabledRef.current = true;
      return;
    }

    const current = activeJobRef.current;
    if (current?.preset === preset) return;

    if (!current) {
      pendingSheetsRef.current = {};
      setActiveJob({ preset, sheetIndex: 0 });
    } else if (!queueRef.current.includes(preset)) {
      queueRef.current.push(preset);
    }
  }, []);

  const flushIdleQueue = useCallback(() => {
    if (idleQueueRef.current.length === 0) return;
    const pending = idleQueueRef.current.splice(0, idleQueueRef.current.length);
    for (const preset of pending) {
      startImmediatePreset(preset);
    }
  }, [startImmediatePreset]);

  const scheduleIdleBake = useCallback(() => {
    if (typeof window === "undefined") return;
    if (idleTimerRef.current !== null || idleHandleRef.current !== null) return;

    const triggerIdle = () => {
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null;
        if (typeof window.requestIdleCallback === "function") {
          idleHandleRef.current = window.requestIdleCallback(
            () => {
              idleHandleRef.current = null;
              flushIdleQueue();
            },
            { timeout: 3000 },
          );
        } else {
          flushIdleQueue();
        }
      }, 1500);
    };

    if (document.readyState === "complete") {
      triggerIdle();
    } else {
      window.addEventListener("load", triggerIdle, { once: true });
    }
  }, [flushIdleQueue]);

  const advanceQueue = useCallback(() => {
    while (queueRef.current.length > 0) {
      const next = queueRef.current.shift()!;
      if (!bakedStockCache.has(next) && !failedPresets.has(next)) {
        pendingSheetsRef.current = {};
        if (stepTimerRef.current !== null) window.clearTimeout(stepTimerRef.current);
        stepTimerRef.current = window.setTimeout(() => {
          stepTimerRef.current = null;
          setActiveJob({ preset: next, sheetIndex: 0 });
        }, 32);
        return;
      }
    }
    disposeActiveMount();
    pendingSheetsRef.current = {};
    setActiveJob(null);
  }, [disposeActiveMount]);

  const requestBake = useCallback(
    (preset: PaperShaderPreset, options?: RequestBakeOptions) => {
      if (webglDisabledRef.current) return;
      if (bakedStockCache.has(preset) || failedPresets.has(preset)) return;

      const priority: BakePriority = options?.priority ?? "idle";

      if (priority === "immediate") {
        clearIdleSchedule();
        const remainingIdle = idleQueueRef.current.filter((p) => p !== preset);
        idleQueueRef.current = [];
        startImmediatePreset(preset);
        for (const p of remainingIdle) {
          startImmediatePreset(p);
        }
        return;
      }

      if (activeJobRef.current?.preset === preset) return;
      if (queueRef.current.includes(preset)) return;
      if (!idleQueueRef.current.includes(preset)) {
        idleQueueRef.current.push(preset);
      }
      scheduleIdleBake();
    },
    [clearIdleSchedule, scheduleIdleBake, startImmediatePreset],
  );

  const getStock = useCallback((preset: PaperShaderPreset): PaperStockUrls => {
    return bakedStockCache.get(preset) ?? getFallbackPaperStock(preset);
  }, []);

  // Capture each sheet sequentially once the lazy-loaded WebGL2 frame has rendered.
  useEffect(() => {
    if (!activeJob) return;

    const { preset, sheetIndex } = activeJob;
    const sheetVariant = SHEET_ORDER[sheetIndex];
    if (!sheetVariant) {
      advanceQueue();
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let yieldTimerId = 0;
    let pollFrames = 0;
    let boundCanvas: HTMLCanvasElement | null = null;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (cancelled) return;
      cancelled = true;
      webglDisabledRef.current = true;
      failedPresets.add(preset);
      queueRef.current = [];
      idleQueueRef.current = [];
      disposeActiveMount();
      pendingSheetsRef.current = {};
      setActiveJob(null);
    };

    const failPresetAndContinue = () => {
      if (cancelled) return;
      failedPresets.add(preset);
      pendingSheetsRef.current = {};
      advanceQueue();
    };

    const captureCanvasBlob = (canvas: HTMLCanvasElement) => {
      if (cancelled) return;
      try {
        encodeCanvasToBlob(canvas, (blob) => {
          if (cancelled) return;
          if (!blob || blob.size === 0) {
            failPresetAndContinue();
            return;
          }

          const blobUrl = URL.createObjectURL(blob);
          pendingSheetsRef.current[sheetVariant] = blobUrl;

          if (sheetIndex + 1 < SHEET_ORDER.length) {
            // Yield briefly between sheets to prevent long-task stacking on main thread
            yieldTimerId = window.setTimeout(() => {
              if (!cancelled) {
                setActiveJob({ preset, sheetIndex: sheetIndex + 1 });
              }
            }, 32);
          } else {
            const fallback = getFallbackPaperStock(preset);
            bakedStockCache.set(preset, {
              rectoUrl: pendingSheetsRef.current.recto ?? fallback.rectoUrl,
              versoUrl: pendingSheetsRef.current.verso ?? fallback.versoUrl,
              coverUrl:
                pendingSheetsRef.current.coverCardstock ?? fallback.coverUrl,
              isBaked: true,
            });
            setVersion((v) => v + 1);
            advanceQueue();
          }
        });
      } catch {
        failPresetAndContinue();
      }
    };

    const waitForReadyFrame = () => {
      if (cancelled) return;
      pollFrames += 1;

      const mount = shaderElRef.current?.paperShaderMount;
      const canvas = mount?.canvasElement ?? null;

      if (canvas && canvas !== boundCanvas) {
        boundCanvas?.removeEventListener("webglcontextlost", handleContextLost);
        boundCanvas = canvas;
        canvas.addEventListener("webglcontextlost", handleContextLost, {
          once: true,
        });
      }

      if (canvas && canvas.width > 0 && canvas.height > 0) {
        rafId = window.requestAnimationFrame(() => {
          if (cancelled) return;
          rafId = window.requestAnimationFrame(() => {
            if (cancelled) return;
            captureCanvasBlob(canvas);
          });
        });
        return;
      }

      // Allow extra frames while the lazy chunk downloads on slower connections
      if (pollFrames >= 240) {
        failPresetAndContinue();
        return;
      }

      rafId = window.requestAnimationFrame(waitForReadyFrame);
    };

    rafId = window.requestAnimationFrame(waitForReadyFrame);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (yieldTimerId) window.clearTimeout(yieldTimerId);
      boundCanvas?.removeEventListener("webglcontextlost", handleContextLost);
    };
  }, [activeJob, advanceQueue, disposeActiveMount]);

  useEffect(() => {
    return () => {
      clearIdleSchedule();
      if (stepTimerRef.current !== null) {
        window.clearTimeout(stepTimerRef.current);
      }
      disposeActiveMount();
    };
  }, [clearIdleSchedule, disposeActiveMount]);

  const contextValue = useMemo<PaperStockContextValue>(
    () => ({
      getStock,
      requestBake,
      version,
    }),
    [getStock, requestBake, version],
  );

  const activePresetDef = activeJob
    ? PAPER_SHADER_PRESETS[activeJob.preset] ?? PAPER_SHADER_PRESETS["matte-cotton"]
    : null;
  const activeSheetVariant = activeJob ? SHEET_ORDER[activeJob.sheetIndex] : null;
  const activeSeed = activeSheetVariant ? PAPER_SHEET_SEEDS[activeSheetVariant] : 4;
  const isCoverSheet = activeSheetVariant === "coverCardstock";

  return (
    <PaperStockContext.Provider value={contextValue}>
      {children}
      {activeJob && activePresetDef ? (
        <Suspense fallback={null}>
          <div
            aria-hidden="true"
            data-paper-baker="transient"
            style={{
              position: "fixed",
              left: -9999,
              top: 0,
              width: PAPER_BAKE_DIMENSIONS.width,
              height: PAPER_BAKE_DIMENSIONS.height,
              opacity: 0,
              visibility: "hidden",
              pointerEvents: "none",
              overflow: "hidden",
            }}
          >
            <LazyPaperTexture
              ref={shaderElRef}
              width={PAPER_BAKE_DIMENSIONS.width}
              height={PAPER_BAKE_DIMENSIONS.height}
              speed={0}
              frame={0}
              fit="cover"
              scale={1}
              minPixelRatio={1}
              maxPixelCount={PAPER_BAKE_DIMENSIONS.maxPixelCount}
              webGlContextAttributes={BAKER_WEBGL_ATTRIBUTES}
              seed={activeSeed}
              colorBack={activePresetDef.shader.colorBack}
              colorPaper={activePresetDef.shader.colorPaper}
              colorShadow={activePresetDef.shader.colorShadow}
              roughness={
                isCoverSheet
                  ? Math.min(1, activePresetDef.shader.roughness + 0.06)
                  : activePresetDef.shader.roughness
              }
              roughnessSize={activePresetDef.shader.roughnessSize}
              roughnessRows={activePresetDef.shader.roughnessRows}
              fiber={
                isCoverSheet
                  ? Math.min(1, activePresetDef.shader.fiber + 0.05)
                  : activePresetDef.shader.fiber
              }
              fiberSize={activePresetDef.shader.fiberSize}
              folds={activePresetDef.shader.folds}
              foldSizeX={activePresetDef.shader.foldSizeX}
              foldSizeY={activePresetDef.shader.foldSizeY}
              wrinkles={activePresetDef.shader.wrinkles}
              wrinkleSize={activePresetDef.shader.wrinkleSize}
              crumples={0}
              drops={activePresetDef.shader.drops}
              angle={activePresetDef.shader.angle}
              blending={activePresetDef.shader.blending}
              distortion={activePresetDef.shader.distortion}
            />
          </div>
        </Suspense>
      ) : null}
    </PaperStockContext.Provider>
  );
}

export function usePaperStockContext(): PaperStockContextValue | null {
  return useContext(PaperStockContext);
}
