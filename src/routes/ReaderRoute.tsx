import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
} from "motion/react";
import { ArrowLeft, X } from "lucide-react";
import { getCatalogSource, type ZineManifest } from "../modules/zine-catalog";
import { usePaperStock } from "../modules/paper-surface";
import { useZineSound } from "../modules/foley-audio";
import {
  CLOSE_SPRING,
  COVER_UNFOLD_SPRING,
  STAGE_SCRIM_BACKDROP_COLOR,
  computeFlipTransform,
  getStageTransitions,
  useStageTransition,
} from "../modules/stage-transition";
import {
  ZineBook,
  pageToViewIndex,
  useReaderViewMode,
  viewIndexToPageNumber,
  type CrossGutterPair,
  type ReaderViewMode,
  type ZineBookHandle,
  type ZineBookStateSnapshot,
} from "../modules/fold-engine";
import { ReaderHUD } from "../components/ReaderHUD";

function parseInitialPageParam(searchParams: URLSearchParams): number | null {
  const raw = searchParams.get("p");
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

const ZOOM_STEPS = [1, 1.5, 2, 2.5] as const;
const MIN_ZOOM = 1;
const MAX_ZOOM = 2.5;
const DOUBLE_CLICK_ZOOM = 1.85;

interface CrossGutterModalProps {
  pair: CrossGutterPair;
  manifest: ZineManifest;
  onClose: () => void;
}

function CrossGutterSpreadModal({ pair, manifest, onClose }: CrossGutterModalProps) {
  const { rectoUrl, versoUrl, isBaked } = usePaperStock(
    manifest.paperStock.shaderPreset,
    { priority: "immediate" },
  );
  const grainOpacity = manifest.paperStock.grainOpacity ?? 0.35;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Full double-page spread: pages ${pair.left.pageNumber ?? ""} and ${pair.right.pageNumber ?? ""}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
      className="zine-spread-modal-backdrop"
      onClick={onClose}
    >
      <div className="mb-3 flex w-full max-w-[94vw] items-center justify-between">
        <span
          className="text-sm font-medium text-white/90"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          Pages {pair.left.pageNumber ?? ""}–{pair.right.pageNumber ?? ""}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close spread view"
          className="reader-hud-pill inline-flex h-11 w-11 items-center justify-center rounded-full cursor-pointer"
        >
          <X className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="relative grid w-full max-w-[94vw] grid-cols-2 overflow-hidden rounded-[3px] shadow-2xl"
        style={{
          aspectRatio: "1.41421356 / 1",
          maxHeight: "76dvh",
          backgroundColor: manifest.paperStock.tint,
        }}
      >
        <div className="relative h-full w-full overflow-hidden" style={{ isolation: "isolate" }}>
          {pair.left.asset ? (
            <img
              src={pair.left.asset.full}
              alt={pair.left.alt}
              crossOrigin="anonymous"
              decoding="async"
              draggable={false}
              className="zine-face-img"
            />
          ) : null}
          <div
            aria-hidden="true"
            className="zine-face-grain"
            data-grain-mode={isBaked ? "baked" : "tile"}
            style={{ backgroundImage: `url(${versoUrl})`, opacity: grainOpacity }}
          />
          <div
            aria-hidden="true"
            className="zine-spine-crease-verso"
            data-full-bleed={pair.left.fullBleed ? "true" : "false"}
          />
        </div>

        <div className="relative h-full w-full overflow-hidden" style={{ isolation: "isolate" }}>
          {pair.right.asset ? (
            <img
              src={pair.right.asset.full}
              alt={pair.right.alt}
              crossOrigin="anonymous"
              decoding="async"
              draggable={false}
              className="zine-face-img"
            />
          ) : null}
          <div
            aria-hidden="true"
            className="zine-face-grain"
            data-grain-mode={isBaked ? "baked" : "tile"}
            style={{ backgroundImage: `url(${rectoUrl})`, opacity: grainOpacity }}
          />
          <div
            aria-hidden="true"
            className="zine-spine-crease-recto"
            data-full-bleed={pair.right.fullBleed ? "true" : "false"}
          />
        </div>
      </motion.div>

      {pair.left.caption || pair.right.caption ? (
        <p className="mt-3 max-w-md text-center text-xs font-normal text-[#FAF9F6]/60">
          {pair.left.caption ?? pair.right.caption}
        </p>
      ) : null}
    </motion.div>
  );
}

export function ReaderRoute(): React.ReactElement {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const mode = useReaderViewMode();
  const { origin, clearOrigin, restoreFocus, isClosing, setIsClosing } = useStageTransition();
  const { isMuted, toggleMute, unlock } = useZineSound();

  const transitions = useMemo(
    () => getStageTransitions(prefersReducedMotion),
    [prefersReducedMotion],
  );

  const [manifest, setManifest] = useState<ZineManifest | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "not-found">("loading");
  const [spreadModalOpen, setSpreadModalOpen] = useState(false);

  // Capture initial ?p=N once per slug mount
  const initialPageParamRef = useRef<number | null>(parseInitialPageParam(searchParams));
  const lastSlugRef = useRef<string | undefined>(slug);
  if (lastSlugRef.current !== slug) {
    lastSlugRef.current = slug;
    initialPageParamRef.current = parseInitialPageParam(searchParams);
  }

  // Track last known logical page number so viewport resizes across desktop/mobile keep page parity
  const currentPageNumberRef = useRef<number>(initialPageParamRef.current ?? 0);
  const [bookSnapshot, setBookSnapshot] = useState<ZineBookStateSnapshot | null>(null);

  const bookRef = useRef<ZineBookHandle | null>(null);
  const stageViewportRef = useRef<HTMLElement | null>(null);
  const zoomLayerRef = useRef<HTMLDivElement | null>(null);
  const hasPlayedEntranceRef = useRef(false);
  const closingRef = useRef(false);
  const openUnfoldTimerRef = useRef<number | null>(null);
  const closeFinishTimerRef = useRef<number | null>(null);
  const flipAnimationsRef = useRef<AnimationPlaybackControls[]>([]);

  // Imperative MotionValues for interruptible FLIP open & symmetric close
  const stageX = useMotionValue(0);
  const stageY = useMotionValue(0);
  const stageScaleX = useMotionValue(1);
  const stageScaleY = useMotionValue(1);
  const stageOpacity = useMotionValue(1);

  // Zoom & Pan state + MotionValues (0 React re-renders during pan drag)
  const [zoom, setZoom] = useState<number>(MIN_ZOOM);
  const [isPanning, setIsPanning] = useState(false);
  const zoomRef = useRef<number>(MIN_ZOOM);
  zoomRef.current = zoom;
  const zoomScale = useMotionValue(MIN_ZOOM);
  const panX = useMotionValue(0);
  const panY = useMotionValue(0);
  const zoomAnimControlsRef = useRef<AnimationPlaybackControls[]>([]);
  const panDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const lastViewIndexRef = useRef<number | null>(null);

  const stopZoomAnimations = useCallback(() => {
    for (const anim of zoomAnimControlsRef.current) {
      anim.stop();
    }
    zoomAnimControlsRef.current = [];
  }, []);

  const clampPan = useCallback((x: number, y: number, targetZoom: number) => {
    if (targetZoom <= MIN_ZOOM + 0.001) {
      return { x: 0, y: 0 };
    }
    const el = zoomLayerRef.current;
    const width = el?.offsetWidth || 720;
    const height = el?.offsetHeight || 520;
    const maxX = Math.max(48, (width * (targetZoom - 1)) / 2 + 48);
    const maxY = Math.max(48, (height * (targetZoom - 1)) / 2 + 48);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  }, []);

  const applyZoom = useCallback(
    (
      nextZoomRaw: number,
      targetPan?: { x: number; y: number },
      opts?: { immediate?: boolean },
    ) => {
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(nextZoomRaw.toFixed(3))));
      const resolvedPan =
        nextZoom <= MIN_ZOOM + 0.001
          ? { x: 0, y: 0 }
          : clampPan(
              targetPan?.x ?? panX.get(),
              targetPan?.y ?? panY.get(),
              nextZoom,
            );

      setZoom(nextZoom);
      stopZoomAnimations();

      if (opts?.immediate || prefersReducedMotion) {
        if (prefersReducedMotion && !opts?.immediate) {
          const easeTransition = { duration: 0.14, ease: [0.23, 1, 0.32, 1] as const };
          zoomAnimControlsRef.current = [
            animate(zoomScale, nextZoom, easeTransition),
            animate(panX, resolvedPan.x, easeTransition),
            animate(panY, resolvedPan.y, easeTransition),
          ];
        } else {
          zoomScale.set(nextZoom);
          panX.set(resolvedPan.x);
          panY.set(resolvedPan.y);
        }
        return;
      }

      const springTransition = { type: "spring" as const, duration: 0.28, bounce: 0 };
      zoomAnimControlsRef.current = [
        animate(zoomScale, nextZoom, springTransition),
        animate(panX, resolvedPan.x, springTransition),
        animate(panY, resolvedPan.y, springTransition),
      ];
    },
    [clampPan, panX, panY, prefersReducedMotion, stopZoomAnimations, zoomScale],
  );

  const handleZoomIn = useCallback(() => {
    const current = zoomRef.current;
    const nextStep = ZOOM_STEPS.find((step) => step > current + 0.05) ?? MAX_ZOOM;
    applyZoom(nextStep);
  }, [applyZoom]);

  const handleZoomOut = useCallback(() => {
    const current = zoomRef.current;
    const prevStep =
      [...ZOOM_STEPS].reverse().find((step) => step < current - 0.05) ?? MIN_ZOOM;
    applyZoom(prevStep);
  }, [applyZoom]);

  const handleResetZoom = useCallback(
    (opts?: { immediate?: boolean }) => {
      panDragRef.current = null;
      setIsPanning(false);
      applyZoom(MIN_ZOOM, { x: 0, y: 0 }, opts);
    },
    [applyZoom],
  );

  const stopFlipAnimations = useCallback(() => {
    for (const anim of flipAnimationsRef.current) {
      anim.stop();
    }
    flipAnimationsRef.current = [];
  }, []);

  // Load zine manifest from active CatalogSource
  useEffect(() => {
    let cancelled = false;
    setLoadStatus("loading");
    setManifest(null);
    hasPlayedEntranceRef.current = false;
    closingRef.current = false;
    setIsClosing(false);
    handleResetZoom({ immediate: true });
    lastViewIndexRef.current = null;

    if (!slug) {
      setLoadStatus("not-found");
      return;
    }

    const catalog = getCatalogSource();
    catalog
      .getIssue(slug)
      .then((issue) => {
        if (cancelled) return;
        if (!issue) {
          setLoadStatus("not-found");
          return;
        }
        setManifest(issue);
        setLoadStatus("ready");
      })
      .catch(() => {
        if (!cancelled) {
          setLoadStatus("not-found");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [setIsClosing, slug]);

  // Clean up timers & FLIP animations on unmount
  useEffect(() => {
    return () => {
      if (openUnfoldTimerRef.current !== null) {
        window.clearTimeout(openUnfoldTimerRef.current);
      }
      if (closeFinishTimerRef.current !== null) {
        window.clearTimeout(closeFinishTimerRef.current);
      }
      stopFlipAnimations();
      stopZoomAnimations();
    };
  }, [stopFlipAnimations, stopZoomAnimations]);

  // Determine whether this load is arriving via shelf card FLIP or direct deep link
  const hasMatchingShelfOrigin = Boolean(
    origin && manifest && origin.slug === manifest.slug && initialPageParamRef.current === null,
  );

  const hasNumberedInsideFront = Boolean(manifest?.insideFront?.pageNumber != null);
  const totalNumberedPages = manifest
    ? manifest.pages.length + (hasNumberedInsideFront ? 1 : 0)
    : 0;

  // Initial view index when ZineBook mounts (or remounts on desktop <-> mobile resize)
  const initialViewIndex = useMemo(() => {
    if (!manifest) return 0;
    if (!hasPlayedEntranceRef.current) {
      if (hasMatchingShelfOrigin) {
        return 0; // Start closed on front cover for shelf-to-stage FLIP + auto-unfold
      }
      if (initialPageParamRef.current !== null) {
        return pageToViewIndex(
          initialPageParamRef.current,
          mode,
          totalNumberedPages,
          hasNumberedInsideFront,
        );
      }
      return 0;
    }
    return pageToViewIndex(
      currentPageNumberRef.current,
      mode,
      totalNumberedPages,
      hasNumberedInsideFront,
    );
  }, [hasMatchingShelfOrigin, hasNumberedInsideFront, manifest, mode, totalNumberedPages]);

  // Shelf-to-stage FLIP open choreography (or calm direct-link fade-in)
  useLayoutEffect(() => {
    if (loadStatus !== "ready" || !manifest || hasPlayedEntranceRef.current) {
      return;
    }
    hasPlayedEntranceRef.current = true;
    stopFlipAnimations();

    if (hasMatchingShelfOrigin && origin && !prefersReducedMotion) {
      const targetRect = bookRef.current?.getCoverRect();
      if (targetRect) {
        const delta = computeFlipTransform(origin.rect, targetRect);
        stageX.set(delta.x);
        stageY.set(delta.y);
        stageScaleX.set(delta.scaleX);
        stageScaleY.set(delta.scaleY);
        stageOpacity.set(1);

        flipAnimationsRef.current = [
          animate(stageX, 0, transitions.open),
          animate(stageY, 0, transitions.open),
          animate(stageScaleX, 1, transitions.open),
          animate(stageScaleY, 1, transitions.open),
        ];
      }

      // Overlapping cover unfold at 220ms before flight completes
      openUnfoldTimerRef.current = window.setTimeout(() => {
        openUnfoldTimerRef.current = null;
        if (!closingRef.current) {
          bookRef.current?.openFromCover({ springOverride: COVER_UNFOLD_SPRING });
        }
      }, transitions.coverUnfoldDelayMs);
    } else if (hasMatchingShelfOrigin && prefersReducedMotion) {
      // Reduced motion: calm crossfade directly into Spread 1
      stageOpacity.set(0);
      flipAnimationsRef.current = [animate(stageOpacity, 1, transitions.open)];
      bookRef.current?.goToSpread(1, { immediate: true, silent: true });
    } else {
      // Direct URL arrival (?p=N or direct /zine/:slug)
      stageX.set(0);
      stageY.set(0);
      stageScaleX.set(prefersReducedMotion ? 1 : 0.985);
      stageScaleY.set(prefersReducedMotion ? 1 : 0.985);
      stageOpacity.set(0);

      flipAnimationsRef.current = [
        animate(stageOpacity, 1, transitions.scrimOpen),
        animate(stageScaleX, 1, transitions.open),
        animate(stageScaleY, 1, transitions.open),
      ];
    }
  }, [
    hasMatchingShelfOrigin,
    loadStatus,
    manifest,
    origin,
    prefersReducedMotion,
    stageOpacity,
    stageScaleX,
    stageScaleY,
    stageX,
    stageY,
    stopFlipAnimations,
    transitions,
  ]);

  // Interruptible symmetric close choreography back to library shelf
  const handleCloseToLibrary = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setSpreadModalOpen(false);
    setIsClosing(true);

    if (openUnfoldTimerRef.current !== null) {
      window.clearTimeout(openUnfoldTimerRef.current);
      openUnfoldTimerRef.current = null;
    }

    stopFlipAnimations();
    handleResetZoom();

    // Reverse book back to closed cover from live fold angle (interrupts mid-open cleanly)
    if (!prefersReducedMotion) {
      bookRef.current?.closeToCover({ springOverride: CLOSE_SPRING });
    }

    const canFlipBack = Boolean(
      origin && manifest && origin.slug === manifest.slug && !prefersReducedMotion,
    );

    if (canFlipBack && origin) {
      const targetRect = bookRef.current?.getCoverRect();
      if (targetRect) {
        const delta = computeFlipTransform(origin.rect, targetRect);
        flipAnimationsRef.current = [
          animate(stageX, delta.x, transitions.close),
          animate(stageY, delta.y, transitions.close),
          animate(stageScaleX, delta.scaleX, transitions.close),
          animate(stageScaleY, delta.scaleY, transitions.close),
        ];
      }
    } else {
      flipAnimationsRef.current = [
        animate(stageOpacity, 0, transitions.scrimClose),
        ...(prefersReducedMotion
          ? []
          : [
              animate(stageScaleX, 0.97, transitions.close),
              animate(stageScaleY, 0.97, transitions.close),
            ]),
      ];
    }

    closeFinishTimerRef.current = window.setTimeout(() => {
      closeFinishTimerRef.current = null;
      navigate("/", { replace: false });
      clearOrigin();
      restoreFocus();
    }, transitions.closeTotalMs);
  }, [
    clearOrigin,
    handleResetZoom,
    manifest,
    navigate,
    origin,
    prefersReducedMotion,
    restoreFocus,
    setIsClosing,
    stageOpacity,
    stageScaleX,
    stageScaleY,
    stageX,
    stageY,
    stopFlipAnimations,
    transitions,
  ]);

  // Sync ?p=N silently via window.history.replaceState and prefetch adjacent spreads
  const handleBookStateChange = useCallback(
    (snapshot: ZineBookStateSnapshot) => {
      setBookSnapshot(snapshot);
      if (
        lastViewIndexRef.current !== null &&
        lastViewIndexRef.current !== snapshot.viewIndex &&
        zoomRef.current > MIN_ZOOM + 0.001
      ) {
        handleResetZoom();
      }
      lastViewIndexRef.current = snapshot.viewIndex;
      if (!manifest) return;

      // Close spread modal if user turns away from a cross-gutter plate
      if (!snapshot.crossGutterPair) {
        setSpreadModalOpen(false);
      }

      const pageNumber = viewIndexToPageNumber(snapshot.viewIndex, snapshot.mode, manifest);
      currentPageNumberRef.current = pageNumber ?? 0;

      // Prefetch adjacent spreads using canonical spread index
      const hasNumIfc = Boolean(manifest.insideFront?.pageNumber != null);
      const totalNum = manifest.pages.length + (hasNumIfc ? 1 : 0);
      const spreadIdx =
        snapshot.mode === "spread"
          ? snapshot.viewIndex
          : pageToViewIndex(pageNumber ?? 0, "spread", totalNum, hasNumIfc);
      getCatalogSource().prefetchSpread(manifest, spreadIdx);

      // Silent URL ?p=N update (replaceState keeps browser Back pointing directly to "/")
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (pageNumber !== null && pageNumber > 0) {
          url.searchParams.set("p", String(pageNumber));
        } else {
          url.searchParams.delete("p");
        }
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (nextUrl !== currentUrl) {
          window.history.replaceState(window.history.state, "", nextUrl);
        }
      }
    },
    [handleResetZoom, manifest],
  );

  // Trackpad pinch / Ctrl+Wheel zoom on the reading stage
  useEffect(() => {
    const viewport = stageViewportRef.current;
    if (!viewport || loadStatus !== "ready") return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.006;
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRef.current + delta));
      applyZoom(next, undefined, { immediate: true });
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [applyZoom, loadStatus]);

  // Pan pointer handlers when zoomed in (> 100%)
  const handleZoomPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (zoomRef.current <= MIN_ZOOM + 0.001) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (panDragRef.current !== null) return;

      stopZoomAnimations();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if unsupported
      }
      panDragRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: panX.get(),
        startPanY: panY.get(),
      };
      setIsPanning(true);
    },
    [panX, panY, stopZoomAnimations],
  );

  const handleZoomPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const active = panDragRef.current;
      if (!active || active.pointerId !== e.pointerId) return;
      const dx = e.clientX - active.startClientX;
      const dy = e.clientY - active.startClientY;
      const clamped = clampPan(active.startPanX + dx, active.startPanY + dy, zoomRef.current);
      panX.set(clamped.x);
      panY.set(clamped.y);
    },
    [clampPan, panX, panY],
  );

  const handleZoomPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const active = panDragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    panDragRef.current = null;
    setIsPanning(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleZoomDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (spreadModalOpen) return;
      if (zoomRef.current > MIN_ZOOM + 0.05) {
        handleResetZoom();
        return;
      }
      const el = zoomLayerRef.current;
      if (!el) {
        applyZoom(DOUBLE_CLICK_ZOOM);
        return;
      }
      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const offsetX = -(e.clientX - centerX) * (DOUBLE_CLICK_ZOOM - 1);
      const offsetY = -(e.clientY - centerY) * (DOUBLE_CLICK_ZOOM - 1);
      applyZoom(DOUBLE_CLICK_ZOOM, { x: offsetX, y: offsetY });
    },
    [applyZoom, handleResetZoom, spreadModalOpen],
  );

  // Keyboard navigation: ArrowLeft, ArrowRight, Home, End, +, -, 0, M (mute), Escape (reset zoom -> close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (spreadModalOpen) {
          setSpreadModalOpen(false);
        } else if (zoomRef.current > MIN_ZOOM + 0.001) {
          handleResetZoom();
        } else {
          handleCloseToLibrary();
        }
        return;
      }

      if (spreadModalOpen) return;

      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        handleResetZoom();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        unlock();
        bookRef.current?.next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        unlock();
        bookRef.current?.prev();
      } else if (e.key === "Home") {
        e.preventDefault();
        unlock();
        bookRef.current?.goToSpread(0);
      } else if (e.key === "End" && bookSnapshot) {
        e.preventDefault();
        unlock();
        bookRef.current?.goToSpread(Math.max(0, bookSnapshot.totalViews - 1));
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    bookSnapshot,
    handleCloseToLibrary,
    handleResetZoom,
    handleZoomIn,
    handleZoomOut,
    spreadModalOpen,
    toggleMute,
    unlock,
  ]);

  const handleStageBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // Only close when clicking directly on the dark obsidian backdrop outside the book
      if (e.target === e.currentTarget) {
        handleCloseToLibrary();
      }
    },
    [handleCloseToLibrary],
  );

  const liveAnnouncement = manifest && bookSnapshot
    ? `${manifest.title}, ${bookSnapshot.spreadLabel}${
        bookSnapshot.mode === "spread" ? " spread" : " page"
      }`
    : "";

  const viewModeKey: ReaderViewMode = mode;

  return (
    <MotionConfig reducedMotion="user">
      <div className="zine-reader-root">
      {/* 20% Opacity Translucent Veil — keeps live `/` Library Shelf clearly visible behind */}
      <motion.div
        aria-hidden="true"
        data-reader-backdrop="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: isClosing ? 0 : 1 }}
        transition={isClosing ? transitions.scrimClose : transitions.scrimOpen}
        className="pointer-events-none fixed inset-0 z-0"
        style={{ backgroundColor: STAGE_SCRIM_BACKDROP_COLOR }}
      />

      {/* Screen-Reader Polite Spread Announcement */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Loading / Error / Ready States */}
      {loadStatus === "not-found" ? (
        <main
          className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center"
          onClick={handleStageBackdropClick}
        >
          <div className="max-w-sm rounded-2xl border border-black/10 bg-white px-8 py-7 text-[#111111] shadow-xl">
            <h1 className="text-lg font-semibold tracking-[-0.015em] text-[#111111]">
              Issue not found
            </h1>
            <p className="mt-1.5 text-sm font-normal text-[#666666]">
              This zine could not be found.
            </p>
            <Link
              to="/"
              className="reader-hud-pill mt-6 inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              <span>Back</span>
            </Link>
          </div>
        </main>
      ) : null}

      {loadStatus === "loading" ? (
        <div
          className="relative z-10 flex flex-1 items-center justify-center"
          aria-busy="true"
          aria-label="Loading zine issue"
        >
          <div className="h-6 w-6 rounded-full border border-[#141413]/20 border-t-[#141413]/75 animate-spin" />
        </div>
      ) : null}

      {loadStatus === "ready" && manifest ? (
        <>
          <ReaderHUD
            title={manifest.title}
            issueNumber={manifest.issueNumber}
            format={manifest.format}
            spreadLabel={bookSnapshot?.spreadLabel ?? "Cover"}
            totalPages={totalNumberedPages}
            canPrev={bookSnapshot?.canPrev ?? false}
            canNext={bookSnapshot?.canNext ?? true}
            isMuted={isMuted}
            isClosing={isClosing}
            zoom={zoom}
            canZoomIn={zoom < MAX_ZOOM - 0.01}
            canZoomOut={zoom > MIN_ZOOM + 0.01}
            showViewSpreadPill={Boolean(
              mode === "single" && bookSnapshot?.crossGutterPair,
            )}
            transitions={transitions}
            reducedMotion={prefersReducedMotion}
            onBack={handleCloseToLibrary}
            onPrev={() => {
              unlock();
              bookRef.current?.prev();
            }}
            onNext={() => {
              unlock();
              bookRef.current?.next();
            }}
            onToggleMute={toggleMute}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetZoom={() => handleResetZoom()}
            onOpenSpreadModal={() => setSpreadModalOpen(true)}
          />

          <main
            ref={stageViewportRef}
            className="zine-stage-viewport z-10"
            onClick={handleStageBackdropClick}
            aria-label={`${manifest.title} reader stage`}
          >
            <div className="zine-stage-cq" onClick={handleStageBackdropClick}>
              <motion.div
                className="zine-stage-flip-shell"
                style={{
                  x: stageX,
                  y: stageY,
                  scaleX: stageScaleX,
                  scaleY: stageScaleY,
                  opacity: stageOpacity,
                }}
              >
                <motion.div
                  ref={zoomLayerRef}
                  className="zine-zoom-layer"
                  data-zoomed={zoom > MIN_ZOOM + 0.001 ? "true" : "false"}
                  data-panning={isPanning ? "true" : "false"}
                  style={{
                    x: panX,
                    y: panY,
                    scale: zoomScale,
                  }}
                  onPointerDown={handleZoomPointerDown}
                  onPointerMove={handleZoomPointerMove}
                  onPointerUp={handleZoomPointerUp}
                  onPointerCancel={handleZoomPointerUp}
                  onDoubleClick={handleZoomDoubleClick}
                >
                  <ZineBook
                    key={`${manifest.slug}-${viewModeKey}`}
                    ref={bookRef}
                    manifest={manifest}
                    mode={mode}
                    initialViewIndex={initialViewIndex}
                    interactionsDisabled={zoom > MIN_ZOOM + 0.001}
                    onStateChange={handleBookStateChange}
                  />
                </motion.div>
              </motion.div>
            </div>
          </main>

          {/* Mobile Cross-Gutter Full-Spread Modal */}
          <AnimatePresence>
            {spreadModalOpen && bookSnapshot?.crossGutterPair ? (
              <CrossGutterSpreadModal
                pair={bookSnapshot.crossGutterPair}
                manifest={manifest}
                onClose={() => setSpreadModalOpen(false)}
              />
            ) : null}
          </AnimatePresence>
        </>
      ) : null}
      </div>
    </MotionConfig>
  );
}

export default ReaderRoute;
