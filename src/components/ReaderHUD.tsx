import React from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ZineFormat } from "../modules/zine-catalog/types";
import type { ResolvedStageTransitions } from "../modules/stage-transition";

export interface ReaderHUDProps {
  title: string;
  issueNumber?: number;
  format?: ZineFormat;
  spreadLabel: string;
  totalPages: number;
  canPrev: boolean;
  canNext: boolean;
  isMuted: boolean;
  isClosing: boolean;
  /** When true (mobile single-page mode on a cross-gutter spread), shows the "View spread" pill. */
  showViewSpreadPill: boolean;
  transitions: ResolvedStageTransitions;
  reducedMotion: boolean;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleMute: () => void;
  onOpenSpreadModal: () => void;
}

/**
 * Clean, flat matte-white reader controls.
 * - 44x44px minimum hit targets
 * - Strict Plus Jakarta Sans <= 500 weight, tabular-nums counters
 * - Zero decorative eyebrows, badges, or frosted-glass blur clutter
 */
export const ReaderHUD = React.memo(function ReaderHUD({
  title,
  spreadLabel,
  totalPages,
  canPrev,
  canNext,
  isMuted,
  isClosing,
  showViewSpreadPill,
  transitions,
  reducedMotion,
  onBack,
  onPrev,
  onNext,
  onToggleMute,
  onOpenSpreadModal,
}: ReaderHUDProps): React.ReactElement {
  const animateState = isClosing
    ? { opacity: 0, scale: reducedMotion ? 1 : 0.96 }
    : { opacity: 1, scale: 1 };

  const activeTransition = isClosing ? transitions.chromeExit : transitions.chromeReveal;

  return (
    <>
      {/* Top Floating Controls */}
      <motion.header
        initial={{ opacity: 0, scale: reducedMotion ? 1 : 0.96 }}
        animate={animateState}
        transition={activeTransition}
        className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-4"
        style={{ paddingTop: "max(0.875rem, env(safe-area-inset-top))" }}
      >
        {/* Left: Single unified Back + Title button */}
        <div className="pointer-events-auto">
          <button
            type="button"
            onClick={onBack}
            aria-label={`Back to library (${title})`}
            className="reader-hud-pill inline-flex h-11 max-w-[260px] items-center gap-2.5 rounded-full pl-3.5 pr-4 text-[13px] font-medium tracking-[-0.01em] cursor-pointer"
          >
            <ArrowLeft className="h-[17px] w-[17px] shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span className="truncate">{title}</span>
          </button>
        </div>

        {/* Right: Sound Toggle */}
        <div className="pointer-events-auto">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? "Unmute sound" : "Mute sound"}
            aria-pressed={!isMuted}
            title={isMuted ? "Unmute sound (M)" : "Mute sound (M)"}
            className="reader-hud-pill inline-flex h-11 w-11 items-center justify-center rounded-full cursor-pointer"
          >
            {isMuted ? (
              <VolumeX className="h-[18px] w-[18px] text-[#666666]" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Volume2 className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>
      </motion.header>

      {/* Bottom Floating Navigation Capsule */}
      <motion.nav
        aria-label="Page navigation"
        initial={{ opacity: 0, scale: reducedMotion ? 1 : 0.96 }}
        animate={animateState}
        transition={activeTransition}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2.5 px-4 pb-4 sm:pb-5"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        {showViewSpreadPill ? (
          <button
            type="button"
            onClick={onOpenSpreadModal}
            className="reader-hud-pill pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full px-4 text-[13px] font-medium tracking-[-0.01em] cursor-pointer"
          >
            <Columns2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>View spread</span>
          </button>
        ) : null}

        <div className="reader-hud-group pointer-events-auto inline-flex h-11 items-center overflow-hidden rounded-full">
          <button
            type="button"
            onClick={onPrev}
            disabled={!canPrev}
            aria-label="Previous spread"
            className="reader-hud-segment inline-flex h-11 w-11 items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
          </button>

          <span className="h-4 w-px bg-black/[0.08]" aria-hidden="true" />

          <div
            className="inline-flex h-11 min-w-[78px] items-center justify-center gap-1.5 px-3.5 text-[13px] font-medium tracking-[0.01em] text-[#111111]"
            style={{ fontVariantNumeric: "tabular-nums" }}
            aria-label={`Current view: ${spreadLabel} of ${totalPages} pages`}
          >
            <span>{spreadLabel}</span>
            {totalPages > 0 && spreadLabel !== "Cover" && spreadLabel !== "Back" ? (
              <span className="text-xs font-normal text-[#666666]">
                / {String(totalPages).padStart(2, "0")}
              </span>
            ) : null}
          </div>

          <span className="h-4 w-px bg-black/[0.08]" aria-hidden="true" />

          <button
            type="button"
            onClick={onNext}
            disabled={!canNext}
            aria-label="Next spread"
            className="reader-hud-segment inline-flex h-11 w-11 items-center justify-center cursor-pointer"
          >
            <ChevronRight className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </motion.nav>
    </>
  );
});
