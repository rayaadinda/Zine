import React from "react";
import { motion, useTransform, type MotionValue } from "motion/react";
import type { PaperStockConfig, ZinePage } from "../zine-catalog/types";
import type { BookLeaf } from "./pagination";

export interface PaperGrainUrls {
  rectoUrl: string;
  versoUrl: string;
  coverUrl: string;
  isBaked: boolean;
}

export interface Leaf3DProps {
  leaf: BookLeaf;
  totalLeaves: number;
  foldAngle: MotionValue<number>;
  /** MotionValue of leaf (index - 1) casting shadow onto this leaf's recto when opening. */
  prevLeafAngle: MotionValue<number> | null;
  /** MotionValue of leaf (index + 1) casting shadow onto this leaf's verso when closing. */
  nextLeafAngle: MotionValue<number> | null;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
  /** Use lower-res mobile asset when available on narrow viewports. */
  preferMobileAsset?: boolean;
}

interface PageFaceContentProps {
  page: ZinePage;
  side: "recto" | "verso";
  isCoverSide: boolean;
  paperStock: PaperStockConfig;
  grainUrl: string;
  isBaked: boolean;
  preferMobileAsset: boolean;
}

const PageFaceContent = React.memo(function PageFaceContent({
  page,
  side,
  isCoverSide,
  paperStock,
  grainUrl,
  isBaked,
  preferMobileAsset,
}: PageFaceContentProps) {
  const imgSrc = page.asset
    ? preferMobileAsset && page.asset.mobile
      ? page.asset.mobile
      : page.asset.full
    : undefined;

  const grainOpacity = paperStock.grainOpacity ?? 0.35;

  return (
    <>
      {/* Base uncoated paper background + optional LQIP blur placeholder */}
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

      {/* Editorial artwork plate */}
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

      {/* Baked @paper-design/shaders-react grain overlay — inside flat 2D face */}
      {grainUrl ? (
        <div
          aria-hidden="true"
          className="zine-face-grain"
          data-grain-mode={isBaked ? "baked" : "tile"}
          style={{
            backgroundImage: `url(${grainUrl})`,
            opacity: grainOpacity,
          }}
        />
      ) : null}

      {/* Spine crease shadow (softened on fullBleed spreads) or cover hinge groove */}
      {isCoverSide ? (
        <div aria-hidden="true" className="zine-cover-hinge-groove" />
      ) : side === "recto" ? (
        <div
          aria-hidden="true"
          className="zine-spine-crease-recto"
          data-full-bleed={page.fullBleed ? "true" : "false"}
        />
      ) : (
        <div
          aria-hidden="true"
          className="zine-spine-crease-verso"
          data-full-bleed={page.fullBleed ? "true" : "false"}
        />
      )}

      {/* Subtle crisp paper hairline */}
      <div aria-hidden="true" className="zine-face-edge-hairline" />
    </>
  );
});

/**
 * Cast shadow overlay rendered on the revealed recto face as the preceding leaf lifts away.
 */
const RectoCastShadow = React.memo(function RectoCastShadow({
  prevLeafAngle,
}: {
  prevLeafAngle: MotionValue<number>;
}) {
  const opacity = useTransform(prevLeafAngle, [0, -25, -75, -130, -180], [0.22, 0.32, 0.28, 0.08, 0]);
  const scaleX = useTransform(prevLeafAngle, [0, -45, -90, -140, -180], [1, 0.72, 0.42, 0.16, 0.05]);

  return (
    <motion.div
      aria-hidden="true"
      className="zine-cast-shadow-recto"
      style={{ opacity, scaleX }}
    />
  );
});

/**
 * Cast shadow overlay rendered on the revealed verso face as the following leaf turns onto it.
 */
const VersoCastShadow = React.memo(function VersoCastShadow({
  nextLeafAngle,
}: {
  nextLeafAngle: MotionValue<number>;
}) {
  const opacity = useTransform(nextLeafAngle, [0, -50, -105, -155, -180], [0, 0.08, 0.28, 0.32, 0.22]);
  const scaleX = useTransform(nextLeafAngle, [0, -40, -90, -135, -180], [0.05, 0.16, 0.42, 0.72, 1]);

  return (
    <motion.div
      aria-hidden="true"
      className="zine-cast-shadow-verso"
      style={{ opacity, scaleX }}
    />
  );
});

/**
 * Double-sided CSS 3D leaf hinged at the spine (`left center`).
 *
 * CRITICAL COMPOSITING RULE:
 * Never apply `mix-blend-mode`, `isolation: isolate`, or `overflow: hidden` to `.zine-leaf`
 * or `.zine-book-assembly`, as doing so flattens `transform-style: preserve-3d`.
 * Each flat face (`.zine-face-recto` / `.zine-face-verso`) isolates its own grain & lighting.
 */
export const Leaf3D = React.memo(function Leaf3D({
  leaf,
  totalLeaves,
  foldAngle,
  prevLeafAngle,
  nextLeafAngle,
  paperStock,
  grainUrls,
  preferMobileAsset = false,
}: Leaf3DProps): React.ReactElement {
  const zRightPx = (totalLeaves - leaf.index) * 0.28;
  const zLeftPx = (leaf.index + 1) * 0.28;

  // Dynamic 3D transform combining tiny caliper z-stacking + live rotateY angle
  const transform = useTransform(foldAngle, (angle) => {
    const t = Math.min(1, Math.max(0, -angle / 180));
    const z = zRightPx + (zLeftPx - zRightPx) * t;
    return `translateZ(${z.toFixed(2)}px) rotateY(${angle.toFixed(3)}deg)`;
  });

  // Dynamic z-index swaps cleanly at the -90 deg vertical inflection point
  const zIndex = useTransform(foldAngle, (angle) =>
    angle > -90 ? totalLeaves - leaf.index : leaf.index + 1,
  );

  // Angle-coupled oblique lighting on the turning sheet itself
  const rectoShadeOpacity = useTransform(foldAngle, [0, -45, -88, -95], [0, 0.1, 0.26, 0.3]);
  const versoShadeOpacity = useTransform(foldAngle, [-85, -92, -135, -180], [0.3, 0.26, 0.1, 0]);

  const rectoGrain = leaf.isCover ? grainUrls.coverUrl : grainUrls.rectoUrl;
  const versoGrain = leaf.isBackCover ? grainUrls.coverUrl : grainUrls.versoUrl;

  return (
    <motion.div
      className="zine-leaf"
      data-leaf-index={leaf.index}
      style={{ transform, zIndex }}
    >
      {/* Front / Right / Recto Face (rotateY 0deg) */}
      <div
        className={`zine-face zine-face-recto ${leaf.isCover ? "zine-face-cover" : ""}`}
      >
        <PageFaceContent
          page={leaf.front}
          side="recto"
          isCoverSide={leaf.isCover}
          paperStock={paperStock}
          grainUrl={rectoGrain}
          isBaked={grainUrls.isBaked}
          preferMobileAsset={preferMobileAsset}
        />
        <motion.div
          aria-hidden="true"
          className="zine-leaf-shade zine-leaf-shade-recto"
          style={{ opacity: rectoShadeOpacity }}
        />
        {prevLeafAngle ? <RectoCastShadow prevLeafAngle={prevLeafAngle} /> : null}
      </div>

      {/* Back / Left / Verso Face (rotateY 180deg) */}
      <div
        className={`zine-face zine-face-verso ${leaf.isBackCover ? "zine-face-back-cover" : ""}`}
      >
        <PageFaceContent
          page={leaf.back}
          side="verso"
          isCoverSide={false}
          paperStock={paperStock}
          grainUrl={versoGrain}
          isBaked={grainUrls.isBaked}
          preferMobileAsset={preferMobileAsset}
        />
        <motion.div
          aria-hidden="true"
          className="zine-leaf-shade zine-leaf-shade-verso"
          style={{ opacity: versoShadeOpacity }}
        />
        {nextLeafAngle ? <VersoCastShadow nextLeafAngle={nextLeafAngle} /> : null}
      </div>
    </motion.div>
  );
});
