import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** Immutable geometric snapshot of the originating library cover card. */
export interface CoverRectSnapshot {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface CoverOrigin {
  slug: string;
  rect: CoverRectSnapshot;
  coverUrl: string;
  aspectRatio: number;
}

export interface FlipTransformDelta {
  /** Horizontal translation (px) from target center to origin center. */
  x: number;
  /** Vertical translation (px) from target center to origin center. */
  y: number;
  /** Horizontal scale ratio (origin.width / target.width). */
  scaleX: number;
  /** Vertical scale ratio (origin.height / target.height). */
  scaleY: number;
}

export interface StageTransitionContextValue {
  /** Captured card geometry when navigating from Library -> Reader; null on direct URL entry. */
  origin: CoverOrigin | null;
  /** Capture originating card rect & trigger element immediately before navigating to /zine/:slug. */
  captureCoverOrigin: (
    slug: string,
    rect: DOMRect,
    coverUrl: string,
    aspectRatio: number,
    triggerEl?: HTMLElement | null,
  ) => void;
  /** Clears stored origin metadata after transition completes or route resets. */
  clearOrigin: () => void;
  /** Restores keyboard focus to the originating library card after closing back to '/'. */
  restoreFocus: () => void;
  /** True while an interruptible close choreography is actively flying back to the shelf. */
  isClosing: boolean;
  setIsClosing: (closing: boolean) => void;
}

/** Shared strong ease-out curve matching --ease-out-quart in theme.css. */
export const EASE_OUT_QUART = [0.23, 1, 0.32, 1] as const;

/**
 * Canonical 20% opacity translucent reader backdrop.
 * Keeps the live `/` Library Shelf clearly visible underneath while grounding
 * the floating zine and HUD chrome.
 */
export const STAGE_SCRIM_BACKDROP_COLOR = "rgba(20, 20, 19, 0.20)";

/**
 * Underlay target for the persistent `/` Library Shelf behind the open reader.
 * Intentionally stays at full opacity & natural scale (no dark blackout / heavy dimming).
 */
export const LIBRARY_UNDERLAY_TARGET = {
  opacity: 1,
  scale: 1,
} as const;

/**
 * Open Wave Choreography (continuous overlapping supple paper gesture):
 *   0ms       : Light 20% translucent backdrop fades in (280ms); `/` stays visible underneath
 *   0ms–420ms : Closed cover FLIP-glides from shelf card rect to stage center (OPEN_SPRING)
 *   180ms–740ms: Cover Leaf 0 unfolds 0deg -> -180deg with supple curved-paper timing
 *                (COVER_UNFOLD_SPRING, 0.56s) while book translates -25% -> 0%
 *   360ms–540ms: Floating HUD pills materialize cleanly (opacity 0->1, scale 0.96->1, 180ms)
 */
export const OPEN_SPRING = {
  type: "spring" as const,
  duration: 0.42,
  bounce: 0,
};

/** Symmetric interruptible close (~420ms). Critically damped, supple curved settle back to shelf. */
export const CLOSE_SPRING = {
  type: "spring" as const,
  duration: 0.42,
  bounce: 0,
};

/**
 * Supple curved cover unfold spring starting ~180ms into the open wave so cover lift
 * and air-cushioned curved paper unfold read as one fluid gesture matching fold-engine.
 */
export const COVER_UNFOLD_SPRING = {
  type: "spring" as const,
  duration: 0.56,
  bounce: 0,
};

/** Translucent 20% reader scrim fade-in (280ms ease-out-quart). */
export const STAGE_SCRIM_TRANSITION = {
  duration: 0.28,
  ease: EASE_OUT_QUART,
};

/** Faster simultaneous scrim fade-out during symmetric close. */
export const STAGE_SCRIM_CLOSE_TRANSITION = {
  duration: 0.24,
  ease: EASE_OUT_QUART,
};

/** Subtle transition if any underlay surface responds gently without heavy dimming. */
export const LIBRARY_RECEDE_TRANSITION = {
  duration: 0.26,
  ease: EASE_OUT_QUART,
};

/** Reader floating pill HUD reveal, overlapping the middle of the curved cover unfold. */
export const CHROME_REVEAL_TRANSITION = {
  duration: 0.18,
  delay: 0.36,
  ease: EASE_OUT_QUART,
};

/** Simultaneous HUD dismiss (zero delay on exit). */
export const CHROME_EXIT_TRANSITION = {
  duration: 0.14,
  delay: 0,
  ease: EASE_OUT_QUART,
};

/** Calm opacity crossfade used when prefers-reduced-motion: reduce is active. */
export const REDUCED_MOTION_TRANSITION = {
  duration: 0.2,
  delay: 0,
  ease: EASE_OUT_QUART,
};

/** Canonical millisecond anchors for coordinating JS timers/audio with Motion springs. */
export const STAGE_TIMINGS = {
  coverUnfoldDelayMs: 180,
  chromeRevealDelayMs: 360,
  openTotalMs: 740,
  closeTotalMs: 420,
  reducedMs: 200,
} as const;

export interface ResolvedStageTransitions {
  open: typeof OPEN_SPRING | typeof REDUCED_MOTION_TRANSITION;
  close: typeof CLOSE_SPRING | typeof REDUCED_MOTION_TRANSITION;
  coverUnfold: typeof COVER_UNFOLD_SPRING | typeof REDUCED_MOTION_TRANSITION;
  scrimOpen: typeof STAGE_SCRIM_TRANSITION | typeof REDUCED_MOTION_TRANSITION;
  scrimClose: typeof STAGE_SCRIM_CLOSE_TRANSITION | typeof REDUCED_MOTION_TRANSITION;
  chromeReveal: typeof CHROME_REVEAL_TRANSITION | typeof REDUCED_MOTION_TRANSITION;
  chromeExit: typeof CHROME_EXIT_TRANSITION | typeof REDUCED_MOTION_TRANSITION;
  coverUnfoldDelayMs: number;
  closeTotalMs: number;
}

/**
 * Returns full choreography configs or collapses delays & spatial springs into
 * a calm 200ms opacity crossfade when `reducedMotion` is true.
 */
export function getStageTransitions(
  reducedMotion: boolean | null | undefined,
): ResolvedStageTransitions {
  if (reducedMotion) {
    return {
      open: REDUCED_MOTION_TRANSITION,
      close: REDUCED_MOTION_TRANSITION,
      coverUnfold: REDUCED_MOTION_TRANSITION,
      scrimOpen: REDUCED_MOTION_TRANSITION,
      scrimClose: REDUCED_MOTION_TRANSITION,
      chromeReveal: REDUCED_MOTION_TRANSITION,
      chromeExit: REDUCED_MOTION_TRANSITION,
      coverUnfoldDelayMs: 0,
      closeTotalMs: STAGE_TIMINGS.reducedMs,
    };
  }

  return {
    open: OPEN_SPRING,
    close: CLOSE_SPRING,
    coverUnfold: COVER_UNFOLD_SPRING,
    scrimOpen: STAGE_SCRIM_TRANSITION,
    scrimClose: STAGE_SCRIM_CLOSE_TRANSITION,
    chromeReveal: CHROME_REVEAL_TRANSITION,
    chromeExit: CHROME_EXIT_TRANSITION,
    coverUnfoldDelayMs: STAGE_TIMINGS.coverUnfoldDelayMs,
    closeTotalMs: STAGE_TIMINGS.closeTotalMs,
  };
}

/**
 * Computes pure GPU-composited FLIP transform deltas (center-anchored translate + scale)
 * from a target stage rect back to the originating library card rect.
 */
export function computeFlipTransform(
  originRect: CoverRectSnapshot,
  targetRect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): FlipTransformDelta {
  if (targetRect.width <= 0 || targetRect.height <= 0) {
    return { x: 0, y: 0, scaleX: 1, scaleY: 1 };
  }

  const originCenterX = originRect.left + originRect.width / 2;
  const originCenterY = originRect.top + originRect.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  return {
    x: originCenterX - targetCenterX,
    y: originCenterY - targetCenterY,
    scaleX: originRect.width / targetRect.width,
    scaleY: originRect.height / targetRect.height,
  };
}

const StageTransitionContext = createContext<StageTransitionContextValue | null>(null);

export interface StageTransitionProviderProps {
  children: React.ReactNode;
}

export function StageTransitionProvider({
  children,
}: StageTransitionProviderProps): React.ReactElement {
  const [origin, setOrigin] = useState<CoverOrigin | null>(null);
  const [isClosing, setIsClosing] = useState(false);

  const triggerElRef = useRef<HTMLElement | null>(null);
  const lastSlugRef = useRef<string | null>(null);
  const focusRetryRafRef = useRef<number | null>(null);

  const cancelPendingFocusRestore = useCallback(() => {
    if (focusRetryRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(focusRetryRafRef.current);
      focusRetryRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingFocusRestore();
    };
  }, [cancelPendingFocusRestore]);

  const captureCoverOrigin = useCallback(
    (
      slug: string,
      rect: DOMRect,
      coverUrl: string,
      aspectRatio: number,
      triggerEl?: HTMLElement | null,
    ) => {
      cancelPendingFocusRestore();
      setIsClosing(false);
      triggerElRef.current = triggerEl ?? null;
      lastSlugRef.current = slug;
      setOrigin({
        slug,
        rect: {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          right: rect.right,
          bottom: rect.bottom,
        },
        coverUrl,
        aspectRatio,
      });
    },
    [cancelPendingFocusRestore],
  );

  const clearOrigin = useCallback(() => {
    setOrigin(null);
    setIsClosing(false);
  }, []);

  const restoreFocus = useCallback(() => {
    cancelPendingFocusRestore();

    const attemptFocus = (): boolean => {
      const stored = triggerElRef.current;
      if (stored && stored.isConnected) {
        stored.focus({ preventScroll: true });
        return document.activeElement === stored;
      }

      const slug = lastSlugRef.current;
      if (slug && typeof document !== "undefined") {
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(slug)
            : slug.replace(/["\\]/g, "\\$&");
        const fallbackEl = document.querySelector<HTMLElement>(
          `[data-zine-slug="${escaped}"], a[href="/zine/${escaped}"]`,
        );
        if (fallbackEl && fallbackEl.isConnected) {
          fallbackEl.focus({ preventScroll: true });
          return document.activeElement === fallbackEl;
        }
      }

      return false;
    };

    if (attemptFocus() || typeof window === "undefined") {
      return;
    }

    // LibraryRoute resolves listIssues() asynchronously after navigate("/"), so retry
    // across animation frames until the originating [data-zine-slug] card mounts.
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const MAX_RETRY_MS = 500;
    const MAX_FRAMES = 30;
    let frames = 0;

    const retry = () => {
      focusRetryRafRef.current = null;
      frames += 1;

      if (attemptFocus()) {
        return;
      }

      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (frames < MAX_FRAMES && now - startedAt < MAX_RETRY_MS) {
        focusRetryRafRef.current = window.requestAnimationFrame(retry);
      }
    };

    focusRetryRafRef.current = window.requestAnimationFrame(retry);
  }, [cancelPendingFocusRestore]);

  const value = useMemo<StageTransitionContextValue>(
    () => ({
      origin,
      captureCoverOrigin,
      clearOrigin,
      restoreFocus,
      isClosing,
      setIsClosing,
    }),
    [origin, captureCoverOrigin, clearOrigin, restoreFocus, isClosing],
  );

  return (
    <StageTransitionContext.Provider value={value}>
      {children}
    </StageTransitionContext.Provider>
  );
}

const NOOP_CONTEXT: StageTransitionContextValue = {
  origin: null,
  captureCoverOrigin: () => {},
  clearOrigin: () => {},
  restoreFocus: () => {},
  isClosing: false,
  setIsClosing: () => {},
};

export function useStageTransition(): StageTransitionContextValue {
  const ctx = useContext(StageTransitionContext);
  return ctx ?? NOOP_CONTEXT;
}
