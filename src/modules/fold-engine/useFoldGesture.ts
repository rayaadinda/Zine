import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { animate, motionValue, type AnimationPlaybackControls, type MotionValue } from "motion/react";
import type { ZineSoundEvent } from "../foley-audio";
import {
  CLICK_TURN_SPRING,
  clamp,
  computeAngularVelocity,
  computeBoundaryFlexAngle,
  createFlickCommitSpring,
  createSnapBackSpring,
  shouldCommitTurn,
  type AngleSample,
  type TurnDirection,
} from "./physics";
import type { ReaderViewMode } from "./pagination";

const HYSTERESIS_PX = 10;
const MAX_VELOCITY_SAMPLES = 5;
const EDGE_CLICK_RATIO_SPREAD = 0.2;
const EDGE_CLICK_RATIO_SINGLE = 0.25;

export interface UseFoldGestureOptions {
  /** Number of turnable sheets (desktop: leaves.length; mobile: singlePages.length - 1). */
  sheetCount: number;
  /** Initial resting index (desktop: spread index 0..L; mobile: page index 0..P-1). */
  initialIndex: number;
  /** Desktop 2-page spread or mobile single-page mode. */
  mode: ReaderViewMode;
  /** True when prefers-reduced-motion: reduce is active. */
  reducedMotion: boolean;
  /** Fires on every logical index change (commit, click, jump). */
  onIndexChange?: (nextIndex: number) => void;
  /** Foley sound player (fired on exact causal commit/grab frame). */
  playSound?: (event: ZineSoundEvent, opts?: { velocity?: number }) => void;
  /** Unlock Web Audio on first pointerdown. */
  unlockSound?: () => void;
  /** Ref to the interactive book container used to measure width & spine center. */
  bookRef: React.RefObject<HTMLElement | null>;
  /** When true (e.g. while zoomed in for panning), disables page-fold pointer capture. */
  disabled?: boolean;
}

interface ActiveDragState {
  pointerId: number;
  startX: number;
  startY: number;
  pageWidth: number;
  spineX: number;
  bookLeft: number;
  bookWidth: number;
  /** Normalized vertical pointer position within book height (-1 top .. 0 mid .. +1 bottom). */
  grabYBias: number;
  bookTop: number;
  bookHeight: number;
  /** True once horizontal movement exceeds HYSTERESIS_PX. */
  dragging: boolean;
  /** True when pulling past spread 0 or final spread (rubber-band resistance). */
  isBoundary: boolean;
  boundaryEdge: "start" | "end" | null;
  /** Index of the sheet currently being tracked, or null before hysteresis breaks. */
  sheetIndex: number | null;
  /** Logical turn direction for the tracked sheet. */
  direction: TurnDirection | null;
  /** Live angle at the moment drag engaged (supports mid-flight grab interruption). */
  startAngle: number;
  /** True if we caught an actively animating leaf mid-flight. */
  caughtMidFlight: boolean;
  /** Sliding buffer of recent angle samples for release velocity. */
  samples: AngleSample[];
}

export interface UseFoldGestureReturn {
  activeIndex: number;
  inFlightSheets: number[];
  getSheetAngle: (index: number) => MotionValue<number>;
  getSheetGrabYBias: (index: number) => MotionValue<number>;
  isDraggingRef: React.RefObject<boolean>;
  next: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  prev: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  goToIndex: (targetIndex: number, opts?: { immediate?: boolean; silent?: boolean }) => void;
  openFromCover: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  closeToCover: (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }) => boolean;
  handlers: {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void;
  };
}

/**
 * Two-phase gesture controller for 3D zine page-fold physics.
 *
 * - Track phase: 1:1 pointer -> MotionValue mapping (0 React re-renders per frame,
 *   no inherited CSS variables, 10px horizontal hysteresis, multi-touch guard).
 * - Release phase: velocity-seeded under-damped spring on flick commit, critically
 *   damped spring on snap-back and click/keyboard turns, mid-flight grab interruption,
 *   and concurrent 2-3 leaf flight support.
 */
export function useFoldGesture({
  sheetCount,
  initialIndex,
  mode,
  reducedMotion,
  onIndexChange,
  playSound,
  unlockSound,
  bookRef,
  disabled = false,
}: UseFoldGestureOptions): UseFoldGestureReturn {
  const clampedInitial = clamp(initialIndex, 0, Math.max(0, sheetCount));
  const [activeIndex, setActiveIndex] = useState<number>(clampedInitial);
  const activeIndexRef = useRef<number>(clampedInitial);

  // Pool of stable MotionValues keyed by sheet index (never triggers React state on move)
  const anglePoolRef = useRef<Map<number, MotionValue<number>>>(new Map());
  const grabYPoolRef = useRef<Map<number, MotionValue<number>>>(new Map());
  const animationsRef = useRef<Map<number, AnimationPlaybackControls>>(new Map());
  const inFlightSetRef = useRef<Set<number>>(new Set());
  const [inFlightSheets, setInFlightSheets] = useState<number[]>([]);

  const dragRef = useRef<ActiveDragState | null>(null);
  const isDraggingRef = useRef<boolean>(false);

  // Sync latest callbacks into refs so pointer handlers never go stale
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const playSoundRef = useRef(playSound);
  playSoundRef.current = playSound;
  const unlockSoundRef = useRef(unlockSound);
  unlockSoundRef.current = unlockSound;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const sheetCountRef = useRef(sheetCount);
  sheetCountRef.current = sheetCount;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  const syncInFlightState = useCallback(() => {
    setInFlightSheets(Array.from(inFlightSetRef.current));
  }, []);

  const markInFlight = useCallback(
    (index: number) => {
      if (!inFlightSetRef.current.has(index)) {
        inFlightSetRef.current.add(index);
        syncInFlightState();
      }
    },
    [syncInFlightState],
  );

  const clearInFlight = useCallback(
    (index: number) => {
      if (inFlightSetRef.current.delete(index)) {
        syncInFlightState();
      }
    },
    [syncInFlightState],
  );

  const getSheetAngle = useCallback((index: number): MotionValue<number> => {
    let mv = anglePoolRef.current.get(index);
    if (!mv) {
      const restAngle = index < activeIndexRef.current ? -180 : 0;
      mv = motionValue(restAngle);
      anglePoolRef.current.set(index, mv);
    }
    return mv;
  }, []);

  const getSheetGrabYBias = useCallback((index: number): MotionValue<number> => {
    let mv = grabYPoolRef.current.get(index);
    if (!mv) {
      mv = motionValue(0);
      grabYPoolRef.current.set(index, mv);
    }
    return mv;
  }, []);

  const stopSheetAnimation = useCallback((index: number) => {
    const existing = animationsRef.current.get(index);
    if (existing) {
      existing.stop();
      animationsRef.current.delete(index);
    }
  }, []);

  const stopAllAnimations = useCallback(() => {
    for (const controls of animationsRef.current.values()) {
      controls.stop();
    }
    animationsRef.current.clear();
    if (inFlightSetRef.current.size > 0) {
      inFlightSetRef.current.clear();
      syncInFlightState();
    }
  }, [syncInFlightState]);

  // Clean up running animations on unmount
  useEffect(() => {
    return () => {
      for (const controls of animationsRef.current.values()) {
        controls.stop();
      }
      animationsRef.current.clear();
    };
  }, []);

  const commitIndex = useCallback((nextIdx: number) => {
    if (activeIndexRef.current !== nextIdx) {
      activeIndexRef.current = nextIdx;
      setActiveIndex(nextIdx);
      onIndexChangeRef.current?.(nextIdx);
    }
  }, []);

  const resolveSoundEvent = useCallback(
    (sheetIdx: number, direction: TurnDirection): ZineSoundEvent => {
      if (sheetIdx === 0 && direction === "forward") {
        return "zineOpen";
      }
      if (sheetIdx === 0 && direction === "backward") {
        return "zineClose";
      }
      return direction === "forward" ? "pageTurnForward" : "pageTurnBackward";
    },
    [],
  );

  const animateSheetTo = useCallback(
    (
      sheetIdx: number,
      targetAngle: number,
      springConfig: { type: "spring"; duration: number; bounce: number; velocity?: number },
    ) => {
      const mv = getSheetAngle(sheetIdx);
      stopSheetAnimation(sheetIdx);

      if (reducedMotionRef.current) {
        mv.set(targetAngle);
        clearInFlight(sheetIdx);
        return;
      }

      markInFlight(sheetIdx);
      const controls = animate(mv, targetAngle, {
        ...springConfig,
        onComplete: () => {
          animationsRef.current.delete(sheetIdx);
          getSheetGrabYBias(sheetIdx).set(0);
          clearInFlight(sheetIdx);
        },
      });
      animationsRef.current.set(sheetIdx, controls);
    },
    [clearInFlight, getSheetAngle, getSheetGrabYBias, markInFlight, stopSheetAnimation],
  );

  const next = useCallback(
    (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }): boolean => {
      const current = activeIndexRef.current;
      if (current >= sheetCountRef.current) {
        return false;
      }

      const turningSheet = current;
      const nextIdx = current + 1;
      commitIndex(nextIdx);
      playSoundRef.current?.(resolveSoundEvent(turningSheet, "forward"), { velocity: 0.55 });
      animateSheetTo(turningSheet, -180, opts?.springOverride ?? CLICK_TURN_SPRING);
      return true;
    },
    [animateSheetTo, commitIndex, resolveSoundEvent],
  );

  const prev = useCallback(
    (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }): boolean => {
      const current = activeIndexRef.current;
      if (current <= 0) {
        return false;
      }

      const turningSheet = current - 1;
      const nextIdx = current - 1;
      commitIndex(nextIdx);
      playSoundRef.current?.(resolveSoundEvent(turningSheet, "backward"), { velocity: 0.55 });
      animateSheetTo(turningSheet, 0, opts?.springOverride ?? CLICK_TURN_SPRING);
      return true;
    },
    [animateSheetTo, commitIndex, resolveSoundEvent],
  );

  const goToIndex = useCallback(
    (targetIndex: number, opts?: { immediate?: boolean; silent?: boolean }) => {
      const clamped = clamp(targetIndex, 0, Math.max(0, sheetCountRef.current));
      const current = activeIndexRef.current;

      if (opts?.immediate || reducedMotionRef.current) {
        stopAllAnimations();
        for (let i = 0; i < sheetCountRef.current; i++) {
          const mv = getSheetAngle(i);
          mv.set(i < clamped ? -180 : 0);
        }
        commitIndex(clamped);
        return;
      }

      if (clamped === current) {
        return;
      }

      if (clamped === current + 1) {
        next();
        return;
      }
      if (clamped === current - 1) {
        prev();
        return;
      }

      // Multi-spread jump (Home / End): settle intermediate leaves and animate boundary leaf
      stopAllAnimations();
      const goingForward = clamped > current;
      for (let i = 0; i < sheetCountRef.current; i++) {
        const mv = getSheetAngle(i);
        if (goingForward) {
          if (i < clamped - 1) mv.set(-180);
          else if (i >= clamped) mv.set(0);
          else mv.set(0); // Animate final boundary sheet
        } else {
          if (i < clamped) mv.set(-180);
          else if (i > clamped) mv.set(0);
          else mv.set(-180); // Animate returning boundary sheet
        }
      }

      commitIndex(clamped);
      const boundarySheet = goingForward ? clamped - 1 : clamped;
      if (!opts?.silent) {
        playSoundRef.current?.(
          resolveSoundEvent(boundarySheet, goingForward ? "forward" : "backward"),
          { velocity: 0.65 },
        );
      }
      animateSheetTo(boundarySheet, goingForward ? -180 : 0, CLICK_TURN_SPRING);
    },
    [animateSheetTo, commitIndex, getSheetAngle, next, prev, resolveSoundEvent, stopAllAnimations],
  );

  const openFromCover = useCallback(
    (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }): boolean => {
      if (activeIndexRef.current !== 0 || sheetCountRef.current <= 0) {
        return false;
      }
      return next(opts);
    },
    [next],
  );

  const closeToCover = useCallback(
    (opts?: { springOverride?: { type: "spring"; duration: number; bounce: number } }): boolean => {
      if (activeIndexRef.current === 0) {
        return false;
      }
      if (activeIndexRef.current === 1) {
        return prev(opts);
      }
      goToIndex(0);
      return true;
    },
    [goToIndex, prev],
  );

  // Find a mid-flight leaf on the side the pointer touched so the user can catch & redirect it
  const findCatchableInFlightSheet = useCallback(
    (pointerX: number, spineX: number): number | null => {
      if (inFlightSetRef.current.size === 0) {
        return null;
      }

      const pointerOnRight = modeRef.current === "single" ? true : pointerX >= spineX;
      let bestSheet: number | null = null;
      let bestDistanceFromMid = Infinity;

      for (const sheetIdx of inFlightSetRef.current) {
        const mv = anglePoolRef.current.get(sheetIdx);
        if (!mv) continue;
        const angle = mv.get();
        // Only catch sheets that are clearly mid-flight (not practically settled)
        if (angle > -8 || angle < -172) continue;

        if (modeRef.current === "spread") {
          const sheetOnRight = angle > -90;
          if (sheetOnRight !== pointerOnRight) continue;
        }

        const distFromMid = Math.abs(angle - -90);
        if (distFromMid < bestDistanceFromMid) {
          bestDistanceFromMid = distFromMid;
          bestSheet = sheetIdx;
        }
      }

      return bestSheet;
    },
    [],
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (disabledRef.current) {
        return;
      }
      // Ignore secondary mouse buttons (right/middle click)
      if (e.pointerType === "mouse" && e.button !== 0) {
        return;
      }
      // Multi-touch guard: ignore secondary touches while a pointer is active
      if (dragRef.current !== null) {
        return;
      }

      unlockSoundRef.current?.();

      const bookEl = bookRef.current;
      if (!bookEl) {
        return;
      }
      const rect = bookEl.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }

      const pageWidth = modeRef.current === "spread" ? rect.width / 2 : rect.width;
      const spineX = modeRef.current === "spread" ? rect.left + rect.width / 2 : rect.left;
      const grabYBias =
        rect.height > 0
          ? clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1)
          : 0;

      // Capture pointer on the interaction container so drags stay glued outside book bounds
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events in tests may not support pointer capture
      }

      // Check for immediate mid-flight leaf interruption!
      const caughtSheet = reducedMotionRef.current
        ? null
        : findCatchableInFlightSheet(e.clientX, spineX);

      let startAngle = 0;
      let direction: TurnDirection | null = null;
      if (caughtSheet !== null) {
        stopSheetAnimation(caughtSheet);
        const mv = getSheetAngle(caughtSheet);
        startAngle = mv.get();
        // Infer direction from which side the logical index expects
        direction = caughtSheet < activeIndexRef.current ? "forward" : "backward";
      }

      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        pageWidth,
        spineX,
        bookLeft: rect.left,
        bookWidth: rect.width,
        bookTop: rect.top,
        bookHeight: rect.height,
        grabYBias,
        dragging: caughtSheet !== null,
        isBoundary: false,
        boundaryEdge: null,
        sheetIndex: caughtSheet,
        direction,
        startAngle,
        caughtMidFlight: caughtSheet !== null,
        samples: caughtSheet !== null ? [{ angle: startAngle, time: performance.now() }] : [],
      };

      if (caughtSheet !== null) {
        getSheetGrabYBias(caughtSheet).set(grabYBias);
        isDraggingRef.current = true;
        bookEl.dataset.dragging = "true";
        playSoundRef.current?.("pageGrab", { velocity: 0.2 });
      }
    },
    [bookRef, findCatchableInFlightSheet, getSheetAngle, getSheetGrabYBias, stopSheetAnimation],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const state = dragRef.current;
      if (!state || e.pointerId !== state.pointerId) {
        return;
      }

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      // Phase 1: Horizontal hysteresis check (10px) before committing to a drag
      if (!state.dragging) {
        if (Math.abs(dx) < HYSTERESIS_PX) {
          return;
        }
        // Ignore mostly-vertical gestures
        if (Math.abs(dy) > Math.abs(dx) * 1.25) {
          return;
        }

        const dir: TurnDirection = dx < 0 ? "forward" : "backward";
        const current = activeIndexRef.current;

        if (dir === "forward" && current >= sheetCountRef.current) {
          // Boundary rubber-band at closed back cover
          const boundarySheet = Math.max(0, sheetCountRef.current - 1);
          state.dragging = true;
          state.isBoundary = true;
          state.boundaryEdge = "end";
          state.sheetIndex = boundarySheet;
          state.direction = "forward";
          state.startAngle = -180;
          markInFlight(boundarySheet);
        } else if (dir === "backward" && current <= 0) {
          // Boundary rubber-band at closed front cover
          state.dragging = true;
          state.isBoundary = true;
          state.boundaryEdge = "start";
          state.sheetIndex = 0;
          state.direction = "backward";
          state.startAngle = 0;
          markInFlight(0);
        } else {
          const targetSheet = dir === "forward" ? current : current - 1;
          stopSheetAnimation(targetSheet);
          const mv = getSheetAngle(targetSheet);
          const liveAngle = mv.get();

          state.dragging = true;
          state.isBoundary = false;
          state.sheetIndex = targetSheet;
          state.direction = dir;
          state.startAngle = liveAngle;
          state.samples = [{ angle: liveAngle, time: performance.now() }];
          getSheetGrabYBias(targetSheet).set(state.grabYBias);
          markInFlight(targetSheet);
          playSoundRef.current?.("pageGrab", { velocity: 0.25 });
        }

        isDraggingRef.current = true;
        if (bookRef.current) {
          bookRef.current.dataset.dragging = "true";
        }
      }

      if (state.sheetIndex === null || reducedMotionRef.current) {
        return;
      }

      // Remove hysteresis offset cleanly so the leaf starts moving smoothly with zero jump
      const effectiveDx =
        state.caughtMidFlight
          ? dx
          : dx > 0
            ? Math.max(0, dx - HYSTERESIS_PX)
            : Math.min(0, dx + HYSTERESIS_PX);

      const mv = getSheetAngle(state.sheetIndex);

      if (state.isBoundary) {
        if (state.boundaryEdge === "start") {
          // Closed front cover resists rightward pull (~8-12 deg flex)
          const flex = computeBoundaryFlexAngle(Math.max(0, effectiveDx), state.pageWidth, 12, 0.55);
          mv.set(flex);
        } else {
          // Closed back cover resists leftward pull (~8-12 deg flex past -180)
          const flex = computeBoundaryFlexAngle(Math.min(0, effectiveDx), state.pageWidth, 12, 0.55);
          mv.set(-180 + flex);
        }
        return;
      }

      // Direct 1:1 pointer-to-angle tracking (zero React state, zero CSS transition)
      const dragSpan = Math.max(120, state.pageWidth * 1.12);
      const rawAngle = state.startAngle + (effectiveDx / dragSpan) * 180;

      // Apply soft rubberband if dragged slightly beyond 0 or -180
      let nextAngle: number;
      if (rawAngle > 0) {
        nextAngle = computeBoundaryFlexAngle(rawAngle * 2, 180, 10, 0.55);
      } else if (rawAngle < -180) {
        nextAngle = -180 + computeBoundaryFlexAngle((rawAngle + 180) * 2, 180, 10, 0.55);
      } else {
        nextAngle = rawAngle;
      }

      mv.set(nextAngle);

      // Continuously track vertical corner-lift bias without React re-renders
      if (state.bookHeight > 0) {
        const liveBias = clamp(
          ((e.clientY - state.bookTop) / state.bookHeight) * 2 - 1,
          -1,
          1,
        );
        getSheetGrabYBias(state.sheetIndex).set(liveBias);
      }

      // Push velocity sample into trailing ring buffer (last 4-5 events)
      const now = performance.now();
      state.samples.push({ angle: nextAngle, time: now });
      if (state.samples.length > MAX_VELOCITY_SAMPLES) {
        state.samples.shift();
      }
    },
    [bookRef, getSheetAngle, getSheetGrabYBias, markInFlight, stopSheetAnimation],
  );

  const finishPointer = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = dragRef.current;
      if (!state || e.pointerId !== state.pointerId) {
        return;
      }

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture already released
      }

      dragRef.current = null;
      isDraggingRef.current = false;
      if (bookRef.current) {
        delete bookRef.current.dataset.dragging;
      }

      // Case 1: Clean click / tap (never crossed 10px hysteresis)
      if (!state.dragging) {
        if (cancelled) return;

        const relX = (e.clientX - state.bookLeft) / Math.max(1, state.bookWidth);
        const current = activeIndexRef.current;

        if (modeRef.current === "spread") {
          // Clicking anywhere on the closed front cover opens Spread 1
          if (current === 0 && relX >= 0.35 && relX <= 1.05) {
            openFromCover();
            return;
          }
          // Clicking anywhere on the closed back cover returns to final interior spread
          if (current === sheetCountRef.current && relX >= -0.05 && relX <= 0.65) {
            prev();
            return;
          }
          // Outer 20% right edge -> next spread
          if (relX >= 1 - EDGE_CLICK_RATIO_SPREAD) {
            next();
            return;
          }
          // Outer 20% left edge -> previous spread
          if (relX <= EDGE_CLICK_RATIO_SPREAD) {
            prev();
            return;
          }
        } else {
          // Mobile single-page mode: outer 25% tap zones (or cover tap to open)
          if (current === 0 && relX >= 0.3) {
            next();
            return;
          }
          if (relX >= 1 - EDGE_CLICK_RATIO_SINGLE) {
            next();
          } else if (relX <= EDGE_CLICK_RATIO_SINGLE) {
            prev();
          }
        }
        return;
      }

      // Case 2: Release from reduced-motion horizontal swipe
      if (reducedMotionRef.current) {
        if (!cancelled && !state.isBoundary && state.direction) {
          const dx = e.clientX - state.startX;
          if (Math.abs(dx) >= 36) {
            if (state.direction === "forward") next();
            else prev();
          }
        }
        return;
      }

      if (state.sheetIndex === null) {
        return;
      }

      const sheetIdx = state.sheetIndex;
      const mv = getSheetAngle(sheetIdx);
      const currentAngle = mv.get();
      const velocity = cancelled ? 0 : computeAngularVelocity(state.samples, performance.now());

      // Case 3: Boundary rubber-band spring-back
      if (state.isBoundary) {
        const restAngle = state.boundaryEdge === "start" ? 0 : -180;
        animateSheetTo(sheetIdx, restAngle, createSnapBackSpring(velocity));
        return;
      }

      // Case 4: Standard drag release — decide commit vs snap-back via distance OR momentum projection
      const direction: TurnDirection = state.direction ?? (currentAngle <= -90 ? "forward" : "backward");
      const shouldCommit = !cancelled && shouldCommitTurn(currentAngle, velocity, direction);

      if (shouldCommit) {
        const targetAngle = direction === "forward" ? -180 : 0;
        const nextIdx = direction === "forward" ? sheetIdx + 1 : sheetIdx;
        commitIndex(nextIdx);
        playSoundRef.current?.(resolveSoundEvent(sheetIdx, direction), {
          velocity: clamp(Math.abs(velocity) / 1400, 0.25, 1),
        });
        animateSheetTo(sheetIdx, targetAngle, createFlickCommitSpring(velocity));
      } else {
        const snapAngle = direction === "forward" ? 0 : -180;
        // If this leaf had already committed its index before being caught mid-flight, restore logical index
        const restoredIdx = direction === "forward" ? sheetIdx : sheetIdx + 1;
        commitIndex(restoredIdx);
        animateSheetTo(sheetIdx, snapAngle, createSnapBackSpring(velocity));
      }
    },
    [
      animateSheetTo,
      bookRef,
      commitIndex,
      getSheetAngle,
      next,
      openFromCover,
      prev,
      resolveSoundEvent,
    ],
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishPointer(e, false),
    [finishPointer],
  );

  const onPointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishPointer(e, true),
    [finishPointer],
  );

  return {
    activeIndex,
    inFlightSheets,
    getSheetAngle,
    getSheetGrabYBias,
    isDraggingRef,
    next,
    prev,
    goToIndex,
    openFromCover,
    closeToCover,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
