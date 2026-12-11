import { describe, expect, it } from "vitest";
import {
  COMMIT_PROGRESS_DEGREES,
  CURVED_STRIP_COUNT,
  computeAngularVelocity,
  computeBoundaryFlexAngle,
  computeCornerTwistDeg,
  computeCurvedStripKinematics,
  projectAngle,
  rubberband,
  shouldCommitTurn,
} from "./physics";

describe("physics — rubberband", () => {
  it("returns 0 when overshoot is 0 or dimension is non-positive", () => {
    expect(rubberband(0, 300)).toBe(0);
    expect(rubberband(50, 0)).toBe(0);
    expect(rubberband(50, -100)).toBe(0);
  });

  it("dampens overshoot progressively and never reaches dimension", () => {
    const dim = 100;
    const r1 = rubberband(20, dim, 0.55);
    const r2 = rubberband(100, dim, 0.55);
    const r3 = rubberband(1000, dim, 0.55);

    expect(r1).toBeGreaterThan(0);
    expect(r1).toBeLessThan(20);
    expect(r2).toBeGreaterThan(r1);
    expect(r3).toBeGreaterThan(r2);
    expect(r3).toBeLessThan(dim);

    // Exact Apple formula check: (100 * 100 * 0.55) / (100 + 55) = 5500 / 155
    expect(r2).toBeCloseTo(5500 / 155, 5);
  });

  it("is odd-symmetric for negative overshoot", () => {
    expect(rubberband(-80, 200, 0.55)).toBeCloseTo(-rubberband(80, 200, 0.55), 8);
  });

  it("caps cover boundary flex smoothly around 8-12 degrees", () => {
    const halfPull = computeBoundaryFlexAngle(180, 360, 12, 0.55);
    const fullPull = computeBoundaryFlexAngle(360, 360, 12, 0.55);
    const extremePull = computeBoundaryFlexAngle(1800, 360, 12, 0.55);

    expect(halfPull).toBeGreaterThan(5);
    expect(fullPull).toBeGreaterThan(8);
    expect(fullPull).toBeLessThan(12);
    expect(extremePull).toBeLessThan(12);
    expect(computeBoundaryFlexAngle(-360, 360, 12, 0.55)).toBeCloseTo(-fullPull, 6);
  });
});

describe("physics — projectAngle", () => {
  it("matches Apple exponential decay formula", () => {
    // -10 + (-900 / 1000) * 0.99 / 0.01 = -10 - 89.1 = -99.1
    expect(projectAngle(-10, -900, 0.99)).toBeCloseTo(-99.1, 4);
    expect(projectAngle(-170, 900, 0.99)).toBeCloseTo(-80.9, 4);
    expect(projectAngle(-45, 0, 0.99)).toBe(-45);
  });
});

describe("physics — shouldCommitTurn", () => {
  it("commits forward turn when |angle| >= 75.6 with zero velocity", () => {
    expect(shouldCommitTurn(-COMMIT_PROGRESS_DEGREES, 0, "forward")).toBe(true);
    expect(shouldCommitTurn(-80, 0, "forward")).toBe(true);
    expect(shouldCommitTurn(-75.5, 0, "forward")).toBe(false);
    expect(shouldCommitTurn(-20, 0, "forward")).toBe(false);
  });

  it("commits forward turn on a fast flick from a small angle", () => {
    // Projected = -15 + (-850 / 1000 * 99) = -99.15 <= -90
    expect(shouldCommitTurn(-15, -850, "forward")).toBe(true);
    // Gentle drift does not cross -90
    expect(shouldCommitTurn(-15, -200, "forward")).toBe(false);
  });

  it("respects deliberate reverse flick during a forward drag", () => {
    // Dragged past 75.6 deg, then aggressively flicked back right
    expect(shouldCommitTurn(-82, 1000, "forward")).toBe(false);
  });

  it("commits backward turn symmetrically from -180 deg toward 0 deg", () => {
    // 180 + (-104.4) = 75.6 -> commit
    expect(shouldCommitTurn(-104.4, 0, "backward")).toBe(true);
    expect(shouldCommitTurn(-95, 0, "backward")).toBe(true);
    expect(shouldCommitTurn(-104.6, 0, "backward")).toBe(false);
    expect(shouldCommitTurn(-160, 0, "backward")).toBe(false);

    // Fast flick right from -165 deg crosses -90 deg
    expect(shouldCommitTurn(-165, 850, "backward")).toBe(true);
    // Gentle drift does not commit
    expect(shouldCommitTurn(-165, 200, "backward")).toBe(false);
    // Deliberate reverse flick back to -180 cancels
    expect(shouldCommitTurn(-98, -1000, "backward")).toBe(false);
  });
});

describe("physics — computeAngularVelocity", () => {
  it("computes angular velocity across recent samples", () => {
    const samples = [
      { angle: -10, time: 100 },
      { angle: -25, time: 116 },
      { angle: -40, time: 132 },
      { angle: -60, time: 150 },
    ];
    // (-60 - -10) / 50ms * 1000 = -1000 deg/s
    expect(computeAngularVelocity(samples, 150)).toBeCloseTo(-1000, 3);
  });

  it("returns 0 when the pointer paused before release", () => {
    const samples = [
      { angle: -10, time: 100 },
      { angle: -50, time: 140 },
    ];
    expect(computeAngularVelocity(samples, 300)).toBe(0);
  });
});

describe("physics — 8-strip curved paper kinematics", () => {
  it("is completely flat at rest (0 deg and -180 deg) for seamless handoff", () => {
    const restRight = computeCurvedStripKinematics(0, 0);
    expect(restRight.localAngles).toHaveLength(CURVED_STRIP_COUNT);
    expect(restRight.localAngles).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(restRight.worldAngles).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    const restLeft = computeCurvedStripKinematics(-180, 0);
    expect(restLeft.localAngles).toEqual([-180, 0, 0, 0, 0, 0, 0, 0]);
    expect(restLeft.worldAngles).toEqual([-180, -180, -180, -180, -180, -180, -180, -180]);
  });

  it("lifts the outer edge first into a C-curve on early turn (0 -> -45 deg)", () => {
    const early = computeCurvedStripKinematics(-30, -500);
    // Spine lags flatter than outer strips, outer edge curls ahead
    expect(early.worldAngles[0]).toBeGreaterThan(-30);
    expect(early.worldAngles[CURVED_STRIP_COUNT - 1]).toBeLessThan(early.worldAngles[0] - 25);
    // Each outer strip adds negative curvature during lift
    for (let i = 1; i < CURVED_STRIP_COUNT; i++) {
      expect(early.localAngles[i]).toBeLessThan(0);
    }
  });

  it("settles the inner spine first while outer edge trails gently during landing (-135 -> -180 deg)", () => {
    const landing = computeCurvedStripKinematics(-145, -300);
    // Spine is closer to -180 than the trailing outer edge
    expect(landing.worldAngles[0]).toBeLessThan(-145);
    expect(landing.worldAngles[CURVED_STRIP_COUNT - 1]).toBeGreaterThan(landing.worldAngles[0] + 15);
    for (let i = 1; i < CURVED_STRIP_COUNT; i++) {
      expect(landing.localAngles[i]).toBeGreaterThan(0);
    }
  });

  it("maintains subtle organic corner-lift twist mid-turn and returns to 0 at rest", () => {
    expect(computeCornerTwistDeg(0, 1)).toBe(0);
    expect(computeCornerTwistDeg(-180, -1)).toBe(0);
    expect(Math.abs(computeCornerTwistDeg(-90, 1))).toBeGreaterThan(1.5);
    expect(Math.abs(computeCornerTwistDeg(-90, 1))).toBeLessThanOrEqual(3);
    expect(computeCornerTwistDeg(-90, -1)).toBeCloseTo(-computeCornerTwistDeg(-90, 1), 6);
  });
});
