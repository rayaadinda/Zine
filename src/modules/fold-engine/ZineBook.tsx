import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import type { PaperStockConfig, ZineManifest, ZinePage } from "../zine-catalog/types";
import { usePaperStock } from "../paper-surface";
import { useZineSound } from "../foley-audio";
import { CurvedLeaf3D, CurvedSinglePage3D } from "./CurvedLeaf3D";
import { Leaf3D, type PaperGrainUrls } from "./Leaf3D";
import { PageStackEdge } from "./PageStackEdge";
import {
  buildBookLeaves,
  buildBookSpreads,
  buildSinglePages,
  clampViewIndex,
  formatSpreadLabel,
  getCrossGutterPair,
  type BookLeaf,
  type BookSpread,
  type CrossGutterPair,
  type ReaderViewMode,
} from "./pagination";
import { useFoldGesture } from "./useFoldGesture";
import "./fold-engine.css";

const DESKTOP_SPREAD_QUERY = "(min-width: 900px) and (min-aspect-ratio: 11/10)";

export interface ZineBookStateSnapshot {
  mode: ReaderViewMode;
  viewIndex: number;
  totalViews: number;
  spreadLabel: string;
  canPrev: boolean;
  canNext: boolean;
  isClosedFront: boolean;
  isClosedBack: boolean;
  currentSpread: BookSpread | null;
  currentSinglePage: ZinePage | null;
  crossGutterPair: CrossGutterPair | null;
}

export interface ZineBookHandle {
  next: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  prev: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  goToSpread: (index: number, opts?: { immediate?: boolean; silent?: boolean }) => void;
  openFromCover: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  closeToCover: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  /** Measures the centered closed-cover rect on stage for FLIP open/close choreography. */
  getCoverRect: () => DOMRect | null;
}

export interface ZineBookProps {
  manifest: ZineManifest;
  /** Responsive mode determined by container/viewport media query. */
  mode: ReaderViewMode;
  /** Initial view index (desktop: spread index; mobile: single page index). */
  initialViewIndex: number;
  /** Disables page-fold pointer capture while the reader is zoomed in for panning. */
  interactionsDisabled?: boolean;
  /** Notifies parent whenever view index or derived metadata updates. */
  onStateChange?: (snapshot: ZineBookStateSnapshot) => void;
}

/**
 * Reactive media-query hook synchronized with the ISO 216 desktop spread breakpoint:
 * `(min-width: 900px) and (min-aspect-ratio: 11/10)`.
 */
export function useReaderViewMode(): ReaderViewMode {
  const [mode, setMode] = useState<ReaderViewMode>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return "spread";
    }
    return window.matchMedia(DESKTOP_SPREAD_QUERY).matches ? "spread" : "single";
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia(DESKTOP_SPREAD_QUERY);
    const update = () => setMode(mql.matches ? "spread" : "single");
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return mode;
}

/* ==========================================================================
   Mobile Single-Page 3D Left-Hinge Sheet (0 deg -> -115 deg peel)
   ========================================================================== */

interface SinglePage3DProps {
  page: ZinePage;
  index: number;
  totalPages: number;
  foldAngle: MotionValue<number>;
  prevPageAngle: MotionValue<number> | null;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
}

const SinglePageCastShadow = React.memo(function SinglePageCastShadow({
  prevPageAngle,
}: {
  prevPageAngle: MotionValue<number>;
}) {
  const opacity = useTransform(prevPageAngle, [0, -35, -100, -170], [0.22, 0.3, 0.16, 0]);
  const scaleX = useTransform(prevPageAngle, [0, -60, -140, -180], [1, 0.6, 0.2, 0.05]);
  return (
    <motion.div
      aria-hidden="true"
      className="zine-cast-shadow-recto"
      style={{ opacity, scaleX }}
    />
  );
});

const SinglePage3D = React.memo(function SinglePage3D({
  page,
  index,
  totalPages,
  foldAngle,
  prevPageAngle,
  paperStock,
  grainUrls,
}: SinglePage3DProps) {
  const isCover = index === 0;
  const imgSrc = page.asset ? page.asset.mobile ?? page.asset.full : undefined;
  const grainUrl = isCover ? grainUrls.coverUrl : grainUrls.rectoUrl;
  const isBaked = grainUrls.isBaked;
  const grainOpacity = paperStock.grainOpacity ?? 0.35;

  // Map canonical 0 -> -180 fold space into a crisp 0 -> -115 deg mobile left-hinge peel
  const transform = useTransform(foldAngle, (a) => {
    const peelDeg = (a / 180) * 115;
    const z = (totalPages - index) * 0.25;
    return `translateZ(${z.toFixed(2)}px) rotateY(${peelDeg.toFixed(3)}deg)`;
  });

  const opacity = useTransform(foldAngle, [0, -125, -175], [1, 1, 0]);
  const shadeOpacity = useTransform(foldAngle, [0, -60, -135], [0, 0.14, 0.28]);

  return (
    <motion.div
      className="zine-leaf-single"
      data-single-page-index={index}
      style={{
        transform,
        opacity,
        zIndex: totalPages - index,
      }}
    >
      <div className="zine-face zine-face-single">
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: paperStock.tint,
            backgroundImage: page.asset?.blurDataURL
              ? `url(${page.asset.blurDataURL})`
              : undefined,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
        {imgSrc && page.layout !== "blank" ? (
          <img
            src={imgSrc}
            alt={page.alt}
            crossOrigin="anonymous"
            decoding="async"
            draggable={false}
            className="zine-face-img"
          />
        ) : null}
        {grainUrl ? (
          <div
            aria-hidden="true"
            className="zine-face-grain"
            data-grain-mode={isBaked ? "baked" : "tile"}
            style={{ backgroundImage: `url(${grainUrl})`, opacity: grainOpacity }}
          />
        ) : null}
        {isCover ? (
          <div aria-hidden="true" className="zine-cover-hinge-groove" />
        ) : (
          <div
            aria-hidden="true"
            className="zine-spine-crease-recto"
            data-full-bleed={page.fullBleed ? "true" : "false"}
          />
        )}
        <div aria-hidden="true" className="zine-face-edge-hairline" />
        <motion.div
          aria-hidden="true"
          className="zine-leaf-shade zine-leaf-shade-recto"
          style={{ opacity: shadeOpacity }}
        />
        {prevPageAngle ? <SinglePageCastShadow prevPageAngle={prevPageAngle} /> : null}
      </div>
    </motion.div>
  );
});

/* ==========================================================================
   Reduced-Motion Calm 180ms Crossfade Renderer
   ========================================================================== */

function ReducedMotionFace({
  page,
  side,
  paperStock,
  grainUrl,
  isBaked,
  preferMobile,
}: {
  page: ZinePage;
  side: "recto" | "verso" | "single";
  paperStock: PaperStockConfig;
  grainUrl: string;
  isBaked: boolean;
  preferMobile: boolean;
}) {
  const imgSrc = page.asset
    ? preferMobile && page.asset.mobile
      ? page.asset.mobile
      : page.asset.full
    : undefined;
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        isolation: "isolate",
        backgroundColor: paperStock.tint,
        borderRadius:
          side === "verso"
            ? "3px 0 0 3px"
            : side === "recto"
              ? "0 3px 3px 0"
              : "1.5px 4px 4px 1.5px",
      }}
    >
      {imgSrc && page.layout !== "blank" ? (
        <img
          src={imgSrc}
          alt={page.alt}
          crossOrigin="anonymous"
          decoding="async"
          draggable={false}
          className="zine-face-img"
        />
      ) : null}
      {grainUrl ? (
        <div
          aria-hidden="true"
          className="zine-face-grain"
          data-grain-mode={isBaked ? "baked" : "tile"}
          style={{
            backgroundImage: `url(${grainUrl})`,
            opacity: paperStock.grainOpacity ?? 0.35,
          }}
        />
      ) : null}
      {side === "recto" ? (
        <div
          aria-hidden="true"
          className="zine-spine-crease-recto"
          data-full-bleed={page.fullBleed ? "true" : "false"}
        />
      ) : side === "verso" ? (
        <div
          aria-hidden="true"
          className="zine-spine-crease-verso"
          data-full-bleed={page.fullBleed ? "true" : "false"}
        />
      ) : null}
      <div aria-hidden="true" className="zine-face-edge-hairline" />
    </div>
  );
}

/* ==========================================================================
   Desktop 3D Book Assembly (with live cover-angle linked translateX centering)
   ========================================================================== */

interface DesktopBookAssemblyProps {
  format: ZineManifest["format"];
  leaves: readonly BookLeaf[];
  activeSpread: number;
  inFlightSheets: number[];
  getSheetAngle: (index: number) => MotionValue<number>;
  getSheetGrabYBias: (index: number) => MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
  bookRef: React.RefObject<HTMLDivElement | null>;
  handlers: ReturnType<typeof useFoldGesture>["handlers"];
}

function DesktopBookAssembly({
  format,
  leaves,
  activeSpread,
  inFlightSheets,
  getSheetAngle,
  getSheetGrabYBias,
  paperStock,
  grainUrls,
  bookRef,
  handlers,
}: DesktopBookAssemblyProps) {
  const totalLeaves = leaves.length;
  const firstLeafAngle = getSheetAngle(0);
  const lastLeafAngle = getSheetAngle(Math.max(0, totalLeaves - 1));

  // Smooth horizontal centering directly linked to Leaf 0 (-25% -> 0%) and Final Leaf (0% -> +25%)
  const bookX = useTransform([firstLeafAngle, lastLeafAngle], (values: number[]) => {
    const a0 = Math.min(0, Math.max(-180, values[0] ?? 0));
    const aLast = Math.min(0, Math.max(-180, values[1] ?? 0));

    if (totalLeaves <= 1) {
      const pct = (-a0 / 180) * 50 - 25;
      return `${pct.toFixed(3)}%`;
    }

    const frontShift = -25 * (1 - -a0 / 180); // -25% at 0deg -> 0% at -180deg
    const backShift = 25 * (-aLast / 180); // 0% at 0deg -> +25% at -180deg
    return `${(frontShift + backShift).toFixed(3)}%`;
  });

  // Windowed virtualization: resting neighborhood [activeSpread - 2 .. activeSpread + 1] + in-flight pool
  const visibleLeafIndices = useMemo(() => {
    const set = new Set<number>();
    const minIdx = Math.max(0, activeSpread - 2);
    const maxIdx = Math.min(totalLeaves - 1, activeSpread + 1);
    for (let i = minIdx; i <= maxIdx; i++) {
      set.add(i);
    }
    for (const flying of inFlightSheets) {
      if (flying >= 0 && flying < totalLeaves) {
        set.add(flying);
        if (flying - 1 >= 0) set.add(flying - 1);
        if (flying + 1 < totalLeaves) set.add(flying + 1);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [activeSpread, inFlightSheets, totalLeaves]);

  const inFlightSet = useMemo(() => new Set(inFlightSheets), [inFlightSheets]);
  const leftLeafCount = activeSpread;
  const rightLeafCount = Math.max(0, totalLeaves - activeSpread);

  return (
    <motion.div
      ref={bookRef}
      className="zine-book-assembly"
      data-format={format}
      style={{ x: bookX }}
      {...handlers}
    >
      {/* Grounded floating elevation shadow under the book over the 20% translucent backdrop */}
      <div
        aria-hidden="true"
        className="zine-book-table-shadow"
        style={{
          left: activeSpread === 0 ? "50%" : "0.5%",
          right: activeSpread === totalLeaves ? "50%" : "0.5%",
        }}
      />

      {/* Stepped matte-paper thickness stack along left & right outer edges */}
      <PageStackEdge
        side="left"
        leafCount={leftLeafCount}
        totalLeaves={totalLeaves}
        paperTint={paperStock.tint}
      />
      <PageStackEdge
        side="right"
        leafCount={rightLeafCount}
        totalLeaves={totalLeaves}
        paperTint={paperStock.tint}
      />

      {/* Windowed leaves: flexible 8-strip CurvedLeaf3D while turning/dragged, fast flat Leaf3D at rest */}
      {visibleLeafIndices.map((idx) =>
        inFlightSet.has(idx) ? (
          <CurvedLeaf3D
            key={leaves[idx].index}
            leaf={leaves[idx]}
            totalLeaves={totalLeaves}
            foldAngle={getSheetAngle(idx)}
            grabYBias={getSheetGrabYBias(idx)}
            paperStock={paperStock}
            grainUrls={grainUrls}
          />
        ) : (
          <Leaf3D
            key={leaves[idx].index}
            leaf={leaves[idx]}
            totalLeaves={totalLeaves}
            foldAngle={getSheetAngle(idx)}
            prevLeafAngle={idx > 0 ? getSheetAngle(idx - 1) : null}
            nextLeafAngle={idx < totalLeaves - 1 ? getSheetAngle(idx + 1) : null}
            paperStock={paperStock}
            grainUrls={grainUrls}
          />
        ),
      )}
    </motion.div>
  );
}

/* ==========================================================================
   Main Exported ZineBook Component
   ========================================================================== */

export const ZineBook = forwardRef<ZineBookHandle, ZineBookProps>(function ZineBook(
  { manifest, mode, initialViewIndex, interactionsDisabled = false, onStateChange },
  ref,
) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const paperStockTextures = usePaperStock(manifest.paperStock.shaderPreset, {
    priority: "immediate",
  });
  const { play, unlock } = useZineSound();
  const bookRef = useRef<HTMLDivElement | null>(null);

  const leaves = useMemo(() => buildBookLeaves(manifest), [manifest]);
  const spreads = useMemo(() => buildBookSpreads(leaves), [leaves]);
  const singlePages = useMemo(() => buildSinglePages(manifest), [manifest]);

  const sheetCount = mode === "spread" ? leaves.length : Math.max(0, singlePages.length - 1);
  const maxViewIndex = mode === "spread" ? spreads.length - 1 : singlePages.length - 1;

  const gesture = useFoldGesture({
    sheetCount,
    initialIndex: clampViewIndex(initialViewIndex, maxViewIndex),
    mode,
    reducedMotion: prefersReducedMotion,
    playSound: play,
    unlockSound: unlock,
    bookRef,
    disabled: interactionsDisabled,
  });

  const grainUrls = useMemo<PaperGrainUrls>(
    () => ({
      rectoUrl: paperStockTextures.rectoUrl,
      versoUrl: paperStockTextures.versoUrl,
      coverUrl: paperStockTextures.coverUrl,
      isBaked: paperStockTextures.isBaked,
    }),
    [
      paperStockTextures.coverUrl,
      paperStockTextures.isBaked,
      paperStockTextures.rectoUrl,
      paperStockTextures.versoUrl,
    ],
  );

  // Derive snapshot & notify ReaderRoute whenever logical index/mode changes
  const snapshot = useMemo<ZineBookStateSnapshot>(() => {
    if (mode === "spread") {
      const idx = clampViewIndex(gesture.activeIndex, spreads.length - 1);
      const spread = spreads[idx] ?? null;
      return {
        mode,
        viewIndex: idx,
        totalViews: spreads.length,
        spreadLabel: formatSpreadLabel(spread ?? undefined),
        canPrev: idx > 0,
        canNext: idx < spreads.length - 1,
        isClosedFront: Boolean(spread?.isClosedFront),
        isClosedBack: Boolean(spread?.isClosedBack),
        currentSpread: spread,
        currentSinglePage: null,
        crossGutterPair: null,
      };
    }

    const idx = clampViewIndex(gesture.activeIndex, singlePages.length - 1);
    const page = singlePages[idx] ?? null;
    const label =
      idx === 0
        ? "Cover"
        : page?.pageNumber != null
          ? String(page.pageNumber).padStart(2, "0")
          : "Back";
    return {
      mode,
      viewIndex: idx,
      totalViews: singlePages.length,
      spreadLabel: label,
      canPrev: idx > 0,
      canNext: idx < singlePages.length - 1,
      isClosedFront: idx === 0,
      isClosedBack: idx === singlePages.length - 1 && page?.pageNumber == null,
      currentSpread: null,
      currentSinglePage: page,
      crossGutterPair: getCrossGutterPair(manifest, page),
    };
  }, [gesture.activeIndex, manifest, mode, singlePages, spreads]);

  useEffect(() => {
    onStateChange?.(snapshot);
  }, [onStateChange, snapshot]);

  useImperativeHandle(
    ref,
    () => ({
      next: gesture.next,
      prev: gesture.prev,
      goToSpread: gesture.goToIndex,
      openFromCover: gesture.openFromCover,
      closeToCover: gesture.closeToCover,
      getCoverRect: () => {
        const el = bookRef.current;
        if (!el) return null;
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        if (width <= 0 || height <= 0) return null;

        // Measure the untransformed stage center so mid-flight FLIP interruption stays exact
        const stageEl = el.closest(".zine-stage-cq");
        const stageRect = stageEl?.getBoundingClientRect() ?? el.getBoundingClientRect();
        const centerX = stageRect.left + stageRect.width / 2;
        const centerY = stageRect.top + stageRect.height / 2;
        const coverWidth = mode === "spread" ? width / 2 : width;
        return new DOMRect(centerX - coverWidth / 2, centerY - height / 2, coverWidth, height);
      },
    }),
    [gesture.closeToCover, gesture.goToIndex, gesture.next, gesture.openFromCover, gesture.prev, mode],
  );

  // Mobile single-page windowed indices
  const visibleSingleIndices = useMemo(() => {
    if (mode !== "single") return [];
    const set = new Set<number>();
    const minIdx = Math.max(0, gesture.activeIndex - 1);
    const maxIdx = Math.min(singlePages.length - 1, gesture.activeIndex + 1);
    for (let i = minIdx; i <= maxIdx; i++) {
      set.add(i);
    }
    for (const flying of gesture.inFlightSheets) {
      if (flying >= 0 && flying < singlePages.length) {
        set.add(flying);
        if (flying + 1 < singlePages.length) set.add(flying + 1);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [gesture.activeIndex, gesture.inFlightSheets, mode, singlePages.length]);

  /* ---------------- Reduced Motion: Calm 180ms Opacity Crossfade ---------------- */
  if (prefersReducedMotion) {
    if (mode === "spread") {
      const spread = spreads[clampViewIndex(gesture.activeIndex, spreads.length - 1)];
      return (
        <div
          ref={bookRef}
          className="zine-book-assembly"
          data-format={manifest.format}
          {...gesture.handlers}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`rm-spread-${spread.index}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              className="flex h-full w-full items-stretch justify-center"
            >
              {spread.isClosedFront && spread.right ? (
                <div className="h-full w-1/2 shadow-2xl">
                  <ReducedMotionFace
                    page={spread.right}
                    side="single"
                    paperStock={manifest.paperStock}
                    grainUrl={grainUrls.coverUrl}
                    isBaked={grainUrls.isBaked}
                    preferMobile={false}
                  />
                </div>
              ) : spread.isClosedBack && spread.left ? (
                <div className="h-full w-1/2 shadow-2xl">
                  <ReducedMotionFace
                    page={spread.left}
                    side="single"
                    paperStock={manifest.paperStock}
                    grainUrl={grainUrls.coverUrl}
                    isBaked={grainUrls.isBaked}
                    preferMobile={false}
                  />
                </div>
              ) : (
                <div className="grid h-full w-full grid-cols-2 shadow-2xl">
                  <div className="h-full w-full">
                    {spread.left ? (
                      <ReducedMotionFace
                        page={spread.left}
                        side="verso"
                        paperStock={manifest.paperStock}
                        grainUrl={grainUrls.versoUrl}
                        isBaked={grainUrls.isBaked}
                        preferMobile={false}
                      />
                    ) : null}
                  </div>
                  <div className="h-full w-full">
                    {spread.right ? (
                      <ReducedMotionFace
                        page={spread.right}
                        side="recto"
                        paperStock={manifest.paperStock}
                        grainUrl={grainUrls.rectoUrl}
                        isBaked={grainUrls.isBaked}
                        preferMobile={false}
                      />
                    ) : null}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      );
    }

    const page = singlePages[clampViewIndex(gesture.activeIndex, singlePages.length - 1)];
    return (
      <div
      ref={bookRef}
      className="zine-book-single"
      data-format={manifest.format}
      {...gesture.handlers}
    >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`rm-single-${gesture.activeIndex}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            className="h-full w-full shadow-2xl"
          >
            <ReducedMotionFace
              page={page}
              side="single"
              paperStock={manifest.paperStock}
              grainUrl={gesture.activeIndex === 0 ? grainUrls.coverUrl : grainUrls.rectoUrl}
              isBaked={grainUrls.isBaked}
              preferMobile={true}
            />
          </motion.div>
        </AnimatePresence>
      </div>
    );
  }

  /* ---------------- Full 3D Spread Mode (Desktop) ---------------- */
  if (mode === "spread") {
    return (
      <DesktopBookAssembly
        format={manifest.format}
        leaves={leaves}
        activeSpread={gesture.activeIndex}
        inFlightSheets={gesture.inFlightSheets}
        getSheetAngle={gesture.getSheetAngle}
        getSheetGrabYBias={gesture.getSheetGrabYBias}
        paperStock={manifest.paperStock}
        grainUrls={grainUrls}
        bookRef={bookRef}
        handlers={gesture.handlers}
      />
    );
  }

  const inFlightSingleSet = useMemo(
    () => new Set(gesture.inFlightSheets),
    [gesture.inFlightSheets],
  );

  /* ---------------- Full 3D Single-Page Mode (Mobile Portrait) ---------------- */
  return (
    <div
      ref={bookRef}
      className="zine-book-single"
      data-format={manifest.format}
      {...gesture.handlers}
    >
      <div aria-hidden="true" className="zine-book-table-shadow" />
      {visibleSingleIndices.map((idx) =>
        inFlightSingleSet.has(idx) ? (
          <CurvedSinglePage3D
            key={singlePages[idx].id}
            page={singlePages[idx]}
            index={idx}
            totalPages={singlePages.length}
            foldAngle={gesture.getSheetAngle(idx)}
            grabYBias={gesture.getSheetGrabYBias(idx)}
            paperStock={manifest.paperStock}
            grainUrls={grainUrls}
          />
        ) : (
          <SinglePage3D
            key={singlePages[idx].id}
            page={singlePages[idx]}
            index={idx}
            totalPages={singlePages.length}
            foldAngle={gesture.getSheetAngle(idx)}
            prevPageAngle={idx > 0 ? gesture.getSheetAngle(idx - 1) : null}
            paperStock={manifest.paperStock}
            grainUrls={grainUrls}
          />
        ),
      )}
    </div>
  );
});
