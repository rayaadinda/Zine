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
    };
  }, [stopFlipAnimations]);

  // Determine whether this load is arriving via shelf card FLIP or direct deep link
  const hasMatchingShelfOrigin = Boolean(
    origin && manifest && origin.slug === manifest.slug && initialPageParamRef.current === null,
  );

  // Initial view index when ZineBook mounts (or remounts on desktop <-> mobile resize)
  const initialViewIndex = useMemo(() => {
    if (!manifest) return 0;
    if (!hasPlayedEntranceRef.current) {
      if (hasMatchingShelfOrigin) {
        return 0; // Start closed on front cover for shelf-to-stage FLIP + auto-unfold
      }
      if (initialPageParamRef.current !== null) {
        return pageToViewIndex(initialPageParamRef.current, mode, manifest.pages.length);
      }
      return 0;
    }
    return pageToViewIndex(currentPageNumberRef.current, mode, manifest.pages.length);
  }, [hasMatchingShelfOrigin, manifest, mode]);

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
      if (!manifest) return;

      // Close spread modal if user turns away from a cross-gutter plate
      if (!snapshot.crossGutterPair) {
        setSpreadModalOpen(false);
      }

      const pageNumber = viewIndexToPageNumber(snapshot.viewIndex, snapshot.mode, manifest);
      currentPageNumberRef.current = pageNumber ?? 0;

      // Prefetch adjacent spreads using canonical spread index
      const spreadIdx =
        snapshot.mode === "spread"
          ? snapshot.viewIndex
          : pageToViewIndex(pageNumber ?? 0, "spread", manifest.pages.length);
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
    [manifest],
  );

  // Keyboard navigation: ArrowLeft, ArrowRight, Home, End, M (mute), Escape (close)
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
        } else {
          handleCloseToLibrary();
        }
        return;
      }

      if (spreadModalOpen) return;

      if (e.key === "ArrowRight") {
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
  }, [bookSnapshot, handleCloseToLibrary, spreadModalOpen, toggleMute, unlock]);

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
            totalPages={manifest.pages.length}
            canPrev={bookSnapshot?.canPrev ?? false}
            canNext={bookSnapshot?.canNext ?? true}
            isMuted={isMuted}
            isClosing={isClosing}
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
            onOpenSpreadModal={() => setSpreadModalOpen(true)}
          />

          <main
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
                <ZineBook
                  key={`${manifest.slug}-${viewModeKey}`}
                  ref={bookRef}
                  manifest={manifest}
                  mode={mode}
                  initialViewIndex={initialViewIndex}
                  onStateChange={handleBookStateChange}
                />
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
