import React from "react";
import { motion, useTransform, type MotionValue } from "motion/react";
import type { PaperStockConfig, ZinePage } from "../zine-catalog/types";
import type { BookLeaf } from "./pagination";
import type { PaperGrainUrls } from "./Leaf3D";
import {
  CURVED_STRIP_COUNT,
  clamp,
  computeCornerTwistDeg,
  computeCurvedStripKinematics,
} from "./physics";

export interface CurvedLeaf3DProps {
  leaf: BookLeaf;
  totalLeaves: number;
  foldAngle: MotionValue<number>;
  /** Normalized vertical pointer grab bias (`-1` top edge .. `0` middle .. `+1` bottom edge). */
  grabYBias: MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
  preferMobileAsset?: boolean;
}

interface StripLightingProps {
  stripIndex: number;
  side: "recto" | "verso";
  foldAngle: MotionValue<number>;
}

/**
 * Traveling cylindrical specular highlight + concave oblique shading per curved strip.
 * Driven purely by `useTransform(foldAngle)` — 0 React re-renders per frame.
 */
const StripCylindricalLighting = React.memo(function StripCylindricalLighting({
  stripIndex,
  side,
  foldAngle,
}: StripLightingProps) {
  const shadeOpacity = useTransform(foldAngle, (angle) => {
    const t = clamp(-angle / 180, 0, 1);
    if (t <= 0.001 || t >= 0.999) return 0;
    const { worldAngles } = computeCurvedStripKinematics(angle, foldAngle.getVelocity());
    const world = worldAngles[stripIndex];

    if (side === "recto") {
      if (world >= 0) return 0;
      const grazing = clamp(-world / 92, 0, 1);
      const trough = stripIndex <= 2 ? Math.sin(t * Math.PI) * 0.06 : 0;
      return clamp(Math.pow(grazing, 1.35) * 0.28 + trough, 0, 0.34);
    }

    if (world <= -180) return 0;
    const grazing = clamp((180 + world) / 92, 0, 1);
    const trough = stripIndex <= 2 ? Math.sin(t * Math.PI) * 0.06 : 0;
    return clamp(Math.pow(grazing, 1.35) * 0.28 + trough, 0, 0.34);
  });

  const highlightOpacity = useTransform(foldAngle, (angle) => {
    const t = clamp(-angle / 180, 0, 1);
    if (t <= 0.001 || t >= 0.999) return 0;
    const wave = Math.sin(t * Math.PI);
    const { worldAngles } = computeCurvedStripKinematics(angle, foldAngle.getVelocity());
    const world = worldAngles[stripIndex];

    if (side === "recto") {
      const dist = (world - -46) / 21;
      return clamp(0.18 * Math.exp(-(dist * dist)) * wave, 0, 0.2);
    }

    const dist = (world - -134) / 21;
    return clamp(0.16 * Math.exp(-(dist * dist)) * wave, 0, 0.18);
  });

  return (
    <>
      <motion.div
        aria-hidden="true"
        className={
          side === "recto"
            ? "zine-strip-lighting zine-strip-shade-recto"
            : "zine-strip-lighting zine-strip-shade-verso"
        }
        style={{ opacity: shadeOpacity }}
      />
      <motion.div
        aria-hidden="true"
        className={
          side === "recto"
            ? "zine-strip-lighting zine-strip-highlight-recto"
            : "zine-strip-lighting zine-strip-highlight-verso"
        }
        style={{ opacity: highlightOpacity }}
      />
    </>
  );
});

interface StripFaceSliceProps {
  stripIndex: number;
  page: ZinePage;
  side: "recto" | "verso";
  isCoverSide: boolean;
  isBackCoverSide: boolean;
  foldAngle: MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrl: string;
  isBaked: boolean;
  preferMobileAsset: boolean;
}

const StripFaceSlice = React.memo(function StripFaceSlice({
  stripIndex,
  page,
  side,
  isCoverSide,
  isBackCoverSide,
  foldAngle,
  paperStock,
  grainUrl,
  isBaked,
  preferMobileAsset,
}: StripFaceSliceProps) {
  const isOuterStrip = stripIndex === CURVED_STRIP_COUNT - 1;
  const imgSrc = page.asset
    ? preferMobileAsset && page.asset.mobile
      ? page.asset.mobile
      : page.asset.full
    : undefined;

  const grainOpacity = paperStock.grainOpacity ?? 0.35;

  // Recto slices run left->right (0..7); Verso slices run right->left (7..0) from spine
  const sliceLeftPercent =
    side === "recto"
      ? -(stripIndex * 100)
      : -((CURVED_STRIP_COUNT - 1 - stripIndex) * 100);

  const outerRadiusStyle: React.CSSProperties | undefined = isOuterStrip
    ? side === "recto"
      ? { borderRadius: isCoverSide ? "0 4px 4px 0" : "0 3px 3px 0" }
      : { borderRadius: isBackCoverSide ? "4px 0 0 4px" : "3px 0 0 3px" }
    : undefined;

  return (
    <div
      className={
        side === "recto"
          ? `zine-strip-face zine-strip-face-recto ${isOuterStrip ? "zine-strip-face-outer" : ""}`
          : `zine-strip-face zine-strip-face-verso ${isOuterStrip ? "zine-strip-face-outer" : ""}`
      }
      style={outerRadiusStyle}
    >
      {/* Reference box locks exact 1/8 leaf width so +0.9px seam overlap never distorts UVs */}
      <div
        className={
          side === "recto"
            ? `zine-strip-ref zine-strip-ref-recto ${isOuterStrip ? "zine-strip-ref-outer" : ""}`
            : `zine-strip-ref zine-strip-ref-verso ${isOuterStrip ? "zine-strip-ref-outer" : ""}`
        }
      >
        <div
          className="zine-strip-canvas"
          style={{ left: `${sliceLeftPercent}%` }}
        >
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
              alt={stripIndex === 0 ? page.alt : ""}
              aria-hidden={stripIndex === 0 ? undefined : true}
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

          {isCoverSide && side === "recto" ? (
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

          <div aria-hidden="true" className="zine-face-edge-hairline" />
        </div>
      </div>

      {/* Traveling cylindrical specular highlight + concave oblique shading */}
      <StripCylindricalLighting stripIndex={stripIndex} side={side} foldAngle={foldAngle} />
    </div>
  );
});

interface CurvedStripNodeProps {
  stripIndex: number;
  leaf: BookLeaf;
  foldAngle: MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
  preferMobileAsset: boolean;
}

const CurvedStripNode = React.memo(function CurvedStripNode({
  stripIndex,
  leaf,
  foldAngle,
  paperStock,
  grainUrls,
  preferMobileAsset,
}: CurvedStripNodeProps) {
  const transform = useTransform(foldAngle, (angle) => {
    const { localAngles } = computeCurvedStripKinematics(angle, foldAngle.getVelocity());
    return `rotateY(${localAngles[stripIndex].toFixed(3)}deg)`;
  });

  const rectoGrain = leaf.isCover ? grainUrls.coverUrl : grainUrls.rectoUrl;
  const versoGrain = leaf.isBackCover ? grainUrls.coverUrl : grainUrls.versoUrl;

  return (
    <motion.div
      className={stripIndex === 0 ? "zine-strip zine-strip-root" : "zine-strip zine-strip-child"}
      data-strip-index={stripIndex}
      style={{ transform }}
    >
      <StripFaceSlice
        stripIndex={stripIndex}
        page={leaf.front}
        side="recto"
        isCoverSide={leaf.isCover}
        isBackCoverSide={leaf.isBackCover}
        foldAngle={foldAngle}
        paperStock={paperStock}
        grainUrl={rectoGrain}
        isBaked={grainUrls.isBaked}
        preferMobileAsset={preferMobileAsset}
      />

      <StripFaceSlice
        stripIndex={stripIndex}
        page={leaf.back}
        side="verso"
        isCoverSide={leaf.isCover}
        isBackCoverSide={leaf.isBackCover}
        foldAngle={foldAngle}
        paperStock={paperStock}
        grainUrl={versoGrain}
        isBaked={grainUrls.isBaked}
        preferMobileAsset={preferMobileAsset}
      />

      {stripIndex + 1 < CURVED_STRIP_COUNT ? (
        <CurvedStripNode
          stripIndex={stripIndex + 1}
          leaf={leaf}
          foldAngle={foldAngle}
          paperStock={paperStock}
          grainUrls={grainUrls}
          preferMobileAsset={preferMobileAsset}
        />
      ) : null}
    </motion.div>
  );
});

/**
 * Flexible 8-strip curved 3D paper leaf used whenever a page is actively turning or dragged.
 *
 * CRITICAL COMPOSITING RULE:
 * Never apply `mix-blend-mode`, `isolation: isolate`, or `overflow: hidden` to `.zine-leaf`
 * or `.zine-strip` containers — only each flat 2D `.zine-strip-face` isolates its grain.
 */
export const CurvedLeaf3D = React.memo(function CurvedLeaf3D({
  leaf,
  totalLeaves,
  foldAngle,
  grabYBias,
  paperStock,
  grainUrls,
  preferMobileAsset = false,
}: CurvedLeaf3DProps): React.ReactElement {
  const zRightPx = (totalLeaves - leaf.index) * 0.28;
  const zLeftPx = (leaf.index + 1) * 0.28;

  const rootTransform = useTransform([foldAngle, grabYBias], (values: number[]) => {
    const angle = values[0] ?? 0;
    const yBias = values[1] ?? 0;
    const t = clamp(-angle / 180, 0, 1);
    const z = zRightPx + (zLeftPx - zRightPx) * t + Math.sin(t * Math.PI) * 0.9;
    const twistDeg = computeCornerTwistDeg(angle, yBias);
    if (Math.abs(twistDeg) < 0.01) {
      return `translateZ(${z.toFixed(2)}px)`;
    }
    return `translateZ(${z.toFixed(2)}px) rotateZ(${twistDeg.toFixed(3)}deg)`;
  });

  const zIndex = useTransform(foldAngle, (angle) =>
    angle > -90 ? totalLeaves - leaf.index : leaf.index + 1,
  );

  return (
    <motion.div
      className="zine-leaf zine-leaf-curved"
      data-leaf-index={leaf.index}
      data-curved="true"
      style={{ transform: rootTransform, zIndex }}
    >
      <CurvedStripNode
        stripIndex={0}
        leaf={leaf}
        foldAngle={foldAngle}
        paperStock={paperStock}
        grainUrls={grainUrls}
        preferMobileAsset={preferMobileAsset}
      />
    </motion.div>
  );
});

/* ==========================================================================
   Mobile Single-Page 8-Strip Flexible Curved Peel (0 deg -> -115 deg)
   ========================================================================== */

export interface CurvedSinglePage3DProps {
  page: ZinePage;
  index: number;
  totalPages: number;
  foldAngle: MotionValue<number>;
  grabYBias: MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrls: PaperGrainUrls;
}

const CurvedSingleStripNode = React.memo(function CurvedSingleStripNode({
  stripIndex,
  page,
  isCover,
  foldAngle,
  paperStock,
  grainUrl,
  isBaked,
}: {
  stripIndex: number;
  page: ZinePage;
  isCover: boolean;
  foldAngle: MotionValue<number>;
  paperStock: PaperStockConfig;
  grainUrl: string;
  isBaked: boolean;
}) {
  const transform = useTransform(foldAngle, (angle) => {
    const { localAngles } = computeCurvedStripKinematics(angle, foldAngle.getVelocity());
    const scaled = localAngles[stripIndex] * (115 / 180);
    return `rotateY(${scaled.toFixed(3)}deg)`;
  });

  // Apply exit fade strictly on flat 2D face (never on preserve-3d parent!)
  const faceOpacity = useTransform(foldAngle, [0, -125, -175], [1, 1, 0]);

  return (
    <motion.div
      className={stripIndex === 0 ? "zine-strip zine-strip-root" : "zine-strip zine-strip-child"}
      data-strip-index={stripIndex}
      style={{ transform }}
    >
      <motion.div
        style={{
          position: "absolute",
          inset: 0,
          opacity: faceOpacity,
          pointerEvents: "none",
        }}
      >
        <StripFaceSlice
          stripIndex={stripIndex}
          page={page}
          side="recto"
          isCoverSide={isCover}
          isBackCoverSide={false}
          foldAngle={foldAngle}
          paperStock={paperStock}
          grainUrl={grainUrl}
          isBaked={isBaked}
          preferMobileAsset={true}
        />
      </motion.div>

      {stripIndex + 1 < CURVED_STRIP_COUNT ? (
        <CurvedSingleStripNode
          stripIndex={stripIndex + 1}
          page={page}
          isCover={isCover}
          foldAngle={foldAngle}
          paperStock={paperStock}
          grainUrl={grainUrl}
          isBaked={isBaked}
        />
      ) : null}
    </motion.div>
  );
});

export const CurvedSinglePage3D = React.memo(function CurvedSinglePage3D({
  page,
  index,
  totalPages,
  foldAngle,
  grabYBias,
  paperStock,
  grainUrls,
}: CurvedSinglePage3DProps): React.ReactElement {
  const isCover = index === 0;
  const grainUrl = isCover ? grainUrls.coverUrl : grainUrls.rectoUrl;
  const baseZ = (totalPages - index) * 0.25;

  const rootTransform = useTransform([foldAngle, grabYBias], (values: number[]) => {
    const angle = values[0] ?? 0;
    const yBias = values[1] ?? 0;
    const t = clamp(-angle / 180, 0, 1);
    const z = baseZ + Math.sin(t * Math.PI) * 0.8;
    const twistDeg = computeCornerTwistDeg(angle, yBias);
    if (Math.abs(twistDeg) < 0.01) {
      return `translateZ(${z.toFixed(2)}px)`;
    }
    return `translateZ(${z.toFixed(2)}px) rotateZ(${twistDeg.toFixed(3)}deg)`;
  });

  return (
    <motion.div
      className="zine-leaf-single zine-leaf-curved"
      data-single-page-index={index}
      data-curved="true"
      style={{ transform: rootTransform, zIndex: totalPages - index }}
    >
      <CurvedSingleStripNode
        stripIndex={0}
        page={page}
        isCover={isCover}
        foldAngle={foldAngle}
        paperStock={paperStock}
        grainUrl={grainUrl}
        isBaked={grainUrls.isBaked}
      />
    </motion.div>
  );
});
