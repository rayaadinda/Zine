export type TurnDirection = "forward" | "backward";

export interface AngleSample {
  angle: number;
  time: number;
}

/** 42% of a 180-degree leaf turn (0.42 * 180 = 75.6 deg). */
export const COMMIT_PROGRESS_DEGREES = 75.6;

/** Halfway inflection angle of a 180-degree leaf turn. */
export const MIDPOINT_ANGLE = -90;

/** Default Apple exponential deceleration rate for snappy page flicks. */
export const DEFAULT_DECELERATION_RATE = 0.99;

/** Default boundary rubberband coefficient (Apple WWDC Fluid Interfaces). */
export const DEFAULT_RUBBERBAND_COEFF = 0.55;

/** Maximum velocity passed into a release spring (deg/s) to guard against 1ms jitter spikes. */
export const MAX_RELEASE_VELOCITY = 2800;

/** Number of chained 3D vertical strips used for flexible curved turning leaves. */
export const CURVED_STRIP_COUNT = 8;

/**
 * Smooth cantilever-like bend weights across strips 1..7 (sum = 1.0).
 * Slightly fuller through the middle-outer belly so the page bows like supple cotton paper.
 */
const STRIP_BEND_WEIGHTS = [0.09, 0.13, 0.16, 0.18, 0.17, 0.15, 0.12] as const;

export const CLICK_TURN_SPRING = {
  type: "spring" as const,
  duration: 0.6,
  bounce: 0,
};

export function createFlickCommitSpring(velocityDegPerSec: number) {
  return {
    type: "spring" as const,
    duration: 0.56,
    bounce: 0.06,
    velocity: clamp(velocityDegPerSec, -MAX_RELEASE_VELOCITY, MAX_RELEASE_VELOCITY),
  };
}

export function createSnapBackSpring(velocityDegPerSec: number) {
  return {
    type: "spring" as const,
    duration: 0.34,
    bounce: 0,
    velocity: clamp(velocityDegPerSec, -MAX_RELEASE_VELOCITY, MAX_RELEASE_VELOCITY),
  };
}

export interface CurvedStripKinematics {
  /** Local rotateY angles (deg) for each chained strip 0..7. */
  localAngles: number[];
  /** Cumulative world rotateY orientation (deg) for each strip 0..7 (for cylindrical shading). */
  worldAngles: number[];
}

/**
 * Computes organic 8-strip paper curl kinematics for a leaf at `foldAngle` (0 -> -180 deg).
 *
 * - At rest (0 deg or -180 deg): all outer strip bends vanish cleanly (0 deg) for seamless
 *   hand-off with flat resting leaves.
 * - Early lift (0 -> -45 deg): outer edge peels and lifts first into a graceful C-curve while
 *   the inner spine stays flatter.
 * - Mid-turn (-45 -> -135 deg): supple parabolic arch influenced softly by live angular velocity.
 * - Landing (-135 -> -180 deg): inner spine settles first while the outer edge trails gently
 *   with air-cushioned deceleration before laying flat.
 */
export function computeCurvedStripKinematics(
  foldAngle: number,
  velocityDegPerSec = 0,
): CurvedStripKinematics {
  const localAngles = new Array<number>(CURVED_STRIP_COUNT).fill(0);
  const worldAngles = new Array<number>(CURVED_STRIP_COUNT).fill(0);

  // Soft boundary rubberband flex outside [0, -180]
  if (foldAngle > 0) {
    localAngles[0] = foldAngle * 0.35;
    const outerFlex = foldAngle * 0.65;
    let accum = localAngles[0];
    worldAngles[0] = accum;
    for (let i = 1; i < CURVED_STRIP_COUNT; i++) {
      const a = outerFlex * STRIP_BEND_WEIGHTS[i - 1];
      localAngles[i] = a;
      accum += a;
      worldAngles[i] = accum;
    }
    return { localAngles, worldAngles };
  }

  if (foldAngle < -180) {
    const overshoot = foldAngle + 180; // negative
    localAngles[0] = -180 + overshoot * 0.35;
    const outerFlex = overshoot * 0.65;
    let accum = localAngles[0];
    worldAngles[0] = accum;
    for (let i = 1; i < CURVED_STRIP_COUNT; i++) {
      const a = outerFlex * STRIP_BEND_WEIGHTS[i - 1];
      localAngles[i] = a;
      accum += a;
      worldAngles[i] = accum;
    }
    return { localAngles, worldAngles };
  }

  const t = clamp(-foldAngle / 180, 0, 1);

  // Exact flatness at boundaries so swapping to/from resting flat Leaf3D has zero pop
  if (t <= 0.0005 || t >= 0.9995) {
    const flat = t <= 0.0005 ? 0 : -180;
    localAngles[0] = flat;
    worldAngles.fill(flat);
    return { localAngles, worldAngles };
  }

  const wave1 = Math.sin(t * Math.PI); // 0 -> 1 -> 0 (mid-flight arch)
  const wave2 = Math.sin(t * 2 * Math.PI); // 0 -> +1 -> 0 -> -1 -> 0 (peel-first / settle-trail)
  const safeVel = Number.isFinite(velocityDegPerSec) ? velocityDegPerSec : 0;
  // Positive during forward (0 -> -180) motion, negative during backward (-180 -> 0) motion
  const velBias = clamp(-safeVel / 1400, -1, 1);

  // Spine lags slightly on lift and leads slightly into landing
  const spineOffset = 22 * wave2 + 7 * velBias * wave1 + 5 * wave1;
  const theta0 = clamp(foldAngle + spineOffset, -180, 0);

  // Total curvature distributed smoothly across outer strips 1..7
  const totalBend = -48 * wave2 - 14 * velBias * wave1 - 12 * wave1;

  localAngles[0] = theta0;
  let accum = theta0;
  worldAngles[0] = accum;

  for (let i = 1; i < CURVED_STRIP_COUNT; i++) {
    const a = totalBend * STRIP_BEND_WEIGHTS[i - 1];
    localAngles[i] = a;
    accum += a;
    worldAngles[i] = accum;
  }

  return { localAngles, worldAngles };
}

/**
 * Computes subtle organic corner-lift twist (rotateZ in degrees) from pointer grab Y bias
 * (`-1` top edge .. `0` middle .. `+1` bottom edge), peaking gently mid-turn and returning to 0 at rest.
 */
export function computeCornerTwistDeg(foldAngle: number, grabYBias: number): number {
  const t = clamp(-foldAngle / 180, 0, 1);
  if (t <= 0.0005 || t >= 0.9995 || Math.abs(grabYBias) < 0.01) {
    return 0;
  }
  const wave = Math.sin(t * Math.PI);
  return -clamp(grabYBias, -1, 1) * 2.4 * wave;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Apple rubberband boundary resistance curve.
 * Progressive asymptotic damping past an edge instead of a hard stop.
 */
export function rubberband(
  overshoot: number,
  dimension: number,
  coeff = DEFAULT_RUBBERBAND_COEFF,
): number {
  if (dimension <= 0 || coeff <= 0 || overshoot === 0) {
    return 0;
  }
  return (overshoot * dimension * coeff) / (dimension + coeff * Math.abs(overshoot));
}

/**
 * Maps pixel overshoot at closed front/back cover boundaries into a soft
 * asymptotic flex angle (~8-12 deg on a full-page pull, strictly bounded by maxDeg).
 */
export function computeBoundaryFlexAngle(
  overshootPx: number,
  pageWidth: number,
  maxDeg = 12,
  coeff = DEFAULT_RUBBERBAND_COEFF,
): number {
  if (pageWidth <= 0 || overshootPx === 0) {
    return 0;
  }
  const linearDeg = (overshootPx / pageWidth) * 60;
  return rubberband(linearDeg, maxDeg, coeff);
}

/**
 * Apple exponential decay momentum projection (Designing Fluid Interfaces).
 * Projects the resting angle given current angle and release velocity (deg/s).
 */
export function projectAngle(
  angle: number,
  velocityDegPerSec: number,
  decelerationRate = DEFAULT_DECELERATION_RATE,
): number {
  if (decelerationRate <= 0 || decelerationRate >= 1) {
    return angle;
  }
  const projectedDelta =
    ((velocityDegPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
  return angle + projectedDelta;
}

/**
 * Decides whether a released leaf should commit to completing the page turn
 * or snap back to its starting side.
 *
 * Leaf angle space:
 *  - Right/unturned resting angle = 0 deg
 *  - Left/turned resting angle    = -180 deg
 *  - Forward turn moves 0 -> -180 (negative velocity)
 *  - Backward turn moves -180 -> 0 (positive velocity)
 */
export function shouldCommitTurn(
  angle: number,
  velocityDegPerSec: number,
  direction: TurnDirection,
  decelerationRate = DEFAULT_DECELERATION_RATE,
): boolean {
  const projected = projectAngle(angle, velocityDegPerSec, decelerationRate);

  if (direction === "forward") {
    // Allow deliberate mid-drag reversal flick back toward 0 deg
    if (velocityDegPerSec > 500 && projected > -45) {
      return false;
    }
    return Math.abs(angle) >= COMMIT_PROGRESS_DEGREES || projected <= MIDPOINT_ANGLE;
  }

  // Backward turn: starts at -180 deg and moves toward 0 deg
  if (velocityDegPerSec < -500 && projected < -135) {
    return false;
  }
  const progressFromBack = 180 + angle; // 0 at -180 deg, 180 at 0 deg
  return progressFromBack >= COMMIT_PROGRESS_DEGREES || projected >= MIDPOINT_ANGLE;
}

/**
 * Computes angular velocity (deg/s) across the last 4-5 recent pointer samples.
 * Ignores stale samples older than 120ms so a pause before lifting produces ~0 velocity.
 */
export function computeAngularVelocity(
  samples: readonly AngleSample[],
  nowMs?: number,
): number {
  if (samples.length < 2) {
    return 0;
  }
  const latest = samples[samples.length - 1];
  const refTime = nowMs ?? latest.time;

  // If the user paused for >120ms before releasing, velocity is effectively zero
  if (refTime - latest.time > 120) {
    return 0;
  }

  // Find the earliest sample within the trailing 120ms window
  const windowStart = refTime - 120;
  let firstIdx = samples.length - 1;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (samples[i].time >= windowStart) {
      firstIdx = i;
    } else {
      break;
    }
  }

  const first = samples[firstIdx];
  const dtMs = latest.time - first.time;
  if (dtMs <= 0) {
    return 0;
  }

  const rawVel = ((latest.angle - first.angle) / dtMs) * 1000;
  return clamp(rawVel, -MAX_RELEASE_VELOCITY, MAX_RELEASE_VELOCITY);
}
