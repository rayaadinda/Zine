import React, { useMemo } from "react";

export interface PageStackEdgeProps {
  /** Side of the open book where the stacked paper edges appear. */
  side: "left" | "right";
  /** Number of physical leaves currently resting on this side. */
  leafCount: number;
  /** Total leaves in the zine (used to normalize slice visibility). */
  totalLeaves: number;
  /** Uncoated paper tint hex color from manifest.paperStock.tint. */
  paperTint: string;
}

const MAX_VISIBLE_SLICES = 5;

/**
 * Renders 3-5 stepped matte-paper edge slices along the left or right margin
 * of the open book, scaling organically with turned vs remaining leaf counts.
 */
export const PageStackEdge = React.memo(function PageStackEdge({
  side,
  leafCount,
  totalLeaves,
  paperTint,
}: PageStackEdgeProps): React.ReactElement | null {
  const sliceCount = useMemo(() => {
    if (leafCount <= 1 || totalLeaves <= 1) {
      return 0;
    }
    const ratio = Math.min(1, leafCount / Math.max(1, totalLeaves));
    // Show between 1 and MAX_VISIBLE_SLICES thin matte paper edges
    return Math.min(
      MAX_VISIBLE_SLICES,
      Math.max(1, Math.min(leafCount - 1, Math.round(ratio * MAX_VISIBLE_SLICES) + 1)),
    );
  }, [leafCount, totalLeaves]);

  if (sliceCount === 0) {
    return null;
  }

  const slices = Array.from({ length: sliceCount }, (_, idx) => {
    const step = idx + 1;
    const offsetX = side === "right" ? step * 2.2 : -step * 2.2;
    const offsetY = step * 0.6;
    const offsetZ = -step * 0.45;
    // Slight warm tonal step down for deeper paper edges in the stack
    const shadeAlpha = 0.05 + step * 0.032;

    return (
      <div
        key={`${side}-slice-${step}`}
        aria-hidden="true"
        className={`zine-stack-slice ${
          side === "right" ? "zine-stack-slice-right" : "zine-stack-slice-left"
        }`}
        style={{
          backgroundColor: paperTint,
          backgroundImage: `linear-gradient(${
            side === "right" ? "270deg" : "90deg"
          }, rgba(20,20,19,${shadeAlpha.toFixed(3)}) 0%, rgba(20,20,19,0.01) 18%, transparent 45%)`,
          transform: `translate3d(${offsetX}px, ${offsetY}px, ${offsetZ}px)`,
          opacity: Math.max(0.45, 1 - idx * 0.11),
        }}
      />
    );
  });

  return <>{slices}</>;
});
