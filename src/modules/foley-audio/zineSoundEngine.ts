/**
 * Zero-dependency Web Audio API paper-fold foley engine.
 *
 * Two-tier architecture:
 * - Tier 2 (Day-1 default, zero network): Reusable 1.5s pink-noise buffer routed
 *   through shaped highpass/bandpass/lowpass filter stages + soft body thump to
 *   synthesize organic paper acoustics (edge lift -> sheet flex -> settle).
 * - Tier 1 (Opt-in studio clips): Decodes `/sounds/<event>-1.mp3` when explicitly
 *   enabled (`VITE_ZINE_AUDIO_SAMPLES=true` or `configure({ useSampledClips: true })`),
 *   seamlessly falling back to Tier 2 procedural synth per event with zero 404 noise.
 */

export type ZineSoundEvent =
  | "zineOpen"
  | "pageTurnForward"
  | "pageTurnBackward"
  | "zineClose"
  | "pageGrab";

export interface PlaySoundOptions {
  /** Normalized gesture speed / intensity, typically 0..1+ (clamped internally). */
  velocity?: number;
  /** Optional explicit stereo pan override (-1..1). */
  pan?: number;
}

export interface SoundEngineConfig {
  /** Enable probing `/sounds/<event>-1.mp3` drop-in clips. Default: false (or VITE_ZINE_AUDIO_SAMPLES === "true"). */
  useSampledClips?: boolean;
  /** Base path for drop-in audio clips. Default: "/sounds". */
  sampleBaseUrl?: string;
}

const MUTE_STORAGE_KEY = "zine:sound:muted";
const EVENT_DEBOUNCE_MS = 45;
const MAX_POLYPHONY = 4;
const PINK_NOISE_DURATION_SEC = 1.5;

const ALL_EVENTS: readonly ZineSoundEvent[] = [
  "zineOpen",
  "pageTurnForward",
  "pageTurnBackward",
  "zineClose",
  "pageGrab",
];

function readEnvSamplesFlag(): boolean {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return env?.VITE_ZINE_AUDIO_SAMPLES === "true";
  } catch {
    return false;
  }
}

function readStoredMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? "true" : "false");
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Generates a reusable pink-noise AudioBuffer using Paul Kellet's 7-stage filter.
 * Pink noise (-3 dB/octave) naturally resembles matte uncoated paper fiber friction.
 */
function createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let peak = 0.001;

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    data[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  // Normalize to -1 dBFS headroom
  const norm = 0.88 / peak;
  for (let i = 0; i < length; i++) {
    data[i] *= norm;
  }

  return buffer;
}

/** Returns a micro-variation multiplier within [1 - span, 1 + span] (default ±6%). */
function jitter(span = 0.06): number {
  return 1 + (Math.random() * 2 - 1) * span;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

class ZineSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  private muted: boolean = readStoredMuted();
  private listeners = new Set<(muted: boolean) => void>();
  private lastPlayedAt = new Map<ZineSoundEvent, number>();
  private activeVoices = 0;
  private visibilityBound = false;

  private useSampledClips: boolean = readEnvSamplesFlag();
  private sampleBaseUrl = "/sounds";
  private sampleBuffers = new Map<ZineSoundEvent, AudioBuffer | null>();
  private sampleLoadPromises = new Map<ZineSoundEvent, Promise<void>>();

  /**
   * Optional runtime configuration (e.g., opt-in Tier 1 studio mp3 clips).
   */
  public configure(config: SoundEngineConfig): void {
    if (typeof config.useSampledClips === "boolean") {
      this.useSampledClips = config.useSampledClips;
    }
    if (typeof config.sampleBaseUrl === "string" && config.sampleBaseUrl.length > 0) {
      this.sampleBaseUrl = config.sampleBaseUrl.replace(/\/+$/, "");
    }
    if (this.useSampledClips && this.ctx) {
      void this.preloadSamples();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    if (this.muted === nextMuted) return;
    this.muted = nextMuted;
    writeStoredMuted(nextMuted);

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      // Smooth click-free exponential ramp (~18ms time constant)
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(nextMuted ? 0 : 0.92, now, 0.018);
    }

    for (const listener of this.listeners) {
      listener(this.muted);
    }
  }

  public toggleMute(): boolean {
    const next = !this.muted;
    this.setMuted(next);
    if (!next) {
      this.unlock();
    }
    return next;
  }

  public subscribe(listener: (muted: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Lazily initializes & unlocks the Web Audio context inside a user gesture
   * (pointerdown / keydown / click). Safe to call repeatedly.
   */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {
        // Autoplay policy may block outside a user gesture; next interaction unlocks.
      });
    }

    if (this.useSampledClips && this.sampleLoadPromises.size === 0) {
      void this.preloadSamples();
    }
  }

  /**
   * Opt-in Tier 1 loader: attempts to fetch and decode `/sounds/<event>-1.mp3`.
   * Only runs when explicitly called or when `useSampledClips` is enabled.
   */
  public async preloadSamples(events: readonly ZineSoundEvent[] = ALL_EVENTS): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;

    await Promise.all(
      events.map((event) => {
        const existing = this.sampleLoadPromises.get(event);
        if (existing) return existing;

        const p = (async () => {
          try {
            const url = `${this.sampleBaseUrl}/${event}-1.mp3`;
            const res = await fetch(url);
            if (!res.ok) {
              this.sampleBuffers.set(event, null);
              return;
            }
            const arrayBuffer = await res.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arrayBuffer);
            this.sampleBuffers.set(event, decoded);
          } catch {
            this.sampleBuffers.set(event, null);
          }
        })();

        this.sampleLoadPromises.set(event, p);
        return p;
      }),
    );
  }

  /**
   * Plays a tactile paper-fold sound event with velocity scaling,
   * 45ms per-event debounce, 4-voice polyphony cap, and ±6% organic variation.
   */
  public play(event: ZineSoundEvent, opts?: PlaySoundOptions): void {
    if (this.muted) return;

    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const prevMs = this.lastPlayedAt.get(event) ?? -Infinity;
    if (nowMs - prevMs < EVENT_DEBOUNCE_MS) return;

    if (this.activeVoices >= MAX_POLYPHONY) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state === "suspended") {
      // Attempt to resume cleanly if called during a gesture
      ctx.resume().catch(() => {});
    }

    this.lastPlayedAt.set(event, nowMs);

    const velocity = clamp(opts?.velocity ?? 0.65, 0.15, 1.5);
    const sampleBuffer = this.useSampledClips ? this.sampleBuffers.get(event) : null;

    if (sampleBuffer) {
      this.playSampledVoice(ctx, event, sampleBuffer, velocity, opts?.pan);
    } else {
      this.playProceduralVoice(ctx, event, velocity, opts?.pan);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;

    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : 0.92;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.pinkNoiseBuffer = createPinkNoiseBuffer(ctx, PINK_NOISE_DURATION_SEC);

      this.bindVisibilityHandler();
      return ctx;
    } catch {
      return null;
    }
  }

  private bindVisibilityHandler(): void {
    if (this.visibilityBound || typeof document === "undefined") return;
    this.visibilityBound = true;

    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.visibilityState === "hidden") {
        if (this.ctx.state === "running") {
          this.ctx.suspend().catch(() => {});
        }
      } else if (!this.muted && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  private createPanner(ctx: AudioContext, startPan: number, endPan: number, startTime: number, duration: number): AudioNode {
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(startPan, -1, 1), startTime);
      if (Math.abs(endPan - startPan) > 0.001) {
        panner.pan.linearRampToValueAtTime(clamp(endPan, -1, 1), startTime + duration);
      }
      return panner;
    }
    // Fallback transparent gain node for environments without StereoPannerNode
    const passthrough = ctx.createGain();
    passthrough.gain.value = 1;
    return passthrough;
  }

  private getPanTrajectory(event: ZineSoundEvent, explicitPan?: number): [number, number] {
    if (typeof explicitPan === "number") {
      const p = clamp(explicitPan, -1, 1);
      return [p, p];
    }
    switch (event) {
      case "pageTurnForward":
        return [0.22, -0.18];
      case "pageTurnBackward":
        return [-0.22, 0.18];
      case "pageGrab":
        return [0.12, 0.04];
      case "zineOpen":
      case "zineClose":
      default:
        return [0, 0];
    }
  }

  private trackVoice(durationSec: number): void {
    this.activeVoices += 1;
    const releaseMs = Math.ceil(durationSec * 1000) + 40;
    setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, releaseMs);
  }

  private playSampledVoice(
    ctx: AudioContext,
    event: ZineSoundEvent,
    buffer: AudioBuffer,
    velocity: number,
    explicitPan?: number,
  ): void {
    if (!this.masterGain) return;

    const now = ctx.currentTime + 0.002;
    const rate = jitter(0.06);
    const duration = buffer.duration / rate;
    this.trackVoice(duration);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(rate, now);

    // Subtle tonal jitter filter
    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = "highshelf";
    toneFilter.frequency.setValueAtTime(2400 * jitter(0.06), now);
    toneFilter.gain.setValueAtTime((velocity - 0.65) * 3.5, now);

    const voiceGain = ctx.createGain();
    const gainLevel = clamp(0.45 + velocity * 0.42, 0.25, 1.0);
    voiceGain.gain.setValueAtTime(gainLevel, now);

    const [startPan, endPan] = this.getPanTrajectory(event, explicitPan);
    const panner = this.createPanner(ctx, startPan, endPan, now, Math.min(duration, 0.35));

    src.connect(toneFilter);
    toneFilter.connect(panner);
    panner.connect(voiceGain);
    voiceGain.connect(this.masterGain);

    src.start(now);
    src.stop(now + duration + 0.02);
  }

  /**
   * Tier 2 procedural tactile paper synthesizer.
   * Each event layers three physical acoustic cues from a single reusable pink-noise buffer:
   *   1. Edge lift: crisp highpass rustle (3.0–4.2 kHz)
   *   2. Sheet flex: swept resonant bandpass air-sweep (600 -> 1850 -> 850 Hz)
   *   3. Paper settle: damped lowpass brush + subtle cardstock body thump (95 -> 52 Hz)
   */
  private playProceduralVoice(
    ctx: AudioContext,
    event: ZineSoundEvent,
    velocity: number,
    explicitPan?: number,
  ): void {
    if (!this.masterGain || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime + 0.002;
    const pitchVar = jitter(0.06);
    const filterVar = jitter(0.06);

    // Velocity adjusts energy & slightly compresses duration for brisk flicks
    const speedScale = clamp(1.18 - velocity * 0.28, 0.72, 1.2);
    const gainScale = clamp(0.32 + velocity * 0.42, 0.22, 0.92);

    const [startPan, endPan] = this.getPanTrajectory(event, explicitPan);

    // Voice output bus: panner -> velocity gain -> masterGain
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(gainScale, now);

    const baseDuration = this.getEventDuration(event) * speedScale;
    this.trackVoice(baseDuration);

    const panner = this.createPanner(ctx, startPan, endPan, now, baseDuration);
    panner.connect(voiceGain);
    voiceGain.connect(this.masterGain);

    // Helper to spawn a noise segment at a random offset inside our 1.5s pink-noise buffer
    const spawnNoise = (
      startOffsetSec: number,
      durSec: number,
      rateMul: number,
    ): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      src.loop = true;
      src.playbackRate.setValueAtTime(clamp(rateMul * pitchVar, 0.65, 1.45), now + startOffsetSec);
      const maxBufferStart = Math.max(0.01, PINK_NOISE_DURATION_SEC - durSec - 0.05);
      const bufferOffset = Math.random() * maxBufferStart;
      src.start(now + startOffsetSec, bufferOffset, durSec + 0.03);
      return src;
    };

    switch (event) {
      case "pageTurnForward": {
        this.synthPageTurn(ctx, panner, spawnNoise, now, speedScale, filterVar, false);
        break;
      }
      case "pageTurnBackward": {
        this.synthPageTurn(ctx, panner, spawnNoise, now, speedScale, filterVar, true);
        break;
      }
      case "zineOpen": {
        this.synthZineOpen(ctx, panner, spawnNoise, now, speedScale, filterVar);
        break;
      }
      case "zineClose": {
        this.synthZineClose(ctx, panner, spawnNoise, now, speedScale, filterVar);
        break;
      }
      case "pageGrab": {
        this.synthPageGrab(ctx, panner, spawnNoise, now, filterVar);
        break;
      }
    }
  }

  private getEventDuration(event: ZineSoundEvent): number {
    switch (event) {
      case "zineOpen":
        return 0.36;
      case "zineClose":
        return 0.28;
      case "pageTurnForward":
      case "pageTurnBackward":
        return 0.29;
      case "pageGrab":
        return 0.095;
    }
  }

  private synthPageTurn(
    ctx: AudioContext,
    dest: AudioNode,
    spawnNoise: (offset: number, dur: number, rateMul: number) => AudioBufferSourceNode,
    now: number,
    speedScale: number,
    filterVar: number,
    isBackward: boolean,
  ): void {
    // Stage 1: Crisp paper-edge lift (highpass 3.0–4.2 kHz)
    const liftDur = 0.065 * speedScale;
    const liftSrc = spawnNoise(0, liftDur, isBackward ? 0.96 : 1.04);
    const liftFilter = ctx.createBiquadFilter();
    liftFilter.type = "highpass";
    liftFilter.frequency.setValueAtTime((isBackward ? 3200 : 3750) * filterVar, now);
    liftFilter.Q.setValueAtTime(0.9, now);

    const liftEnv = ctx.createGain();
    liftEnv.gain.setValueAtTime(0.0001, now);
    liftEnv.gain.linearRampToValueAtTime(0.26, now + 0.012);
    liftEnv.gain.exponentialRampToValueAtTime(0.0001, now + liftDur);

    liftSrc.connect(liftFilter);
    liftFilter.connect(liftEnv);
    liftEnv.connect(dest);

    // Stage 2: Sheet flex sweep (bandpass 600 -> 1850 -> 850 Hz)
    const flexStart = 0.022 * speedScale;
    const flexDur = 0.21 * speedScale;
    const flexSrc = spawnNoise(flexStart, flexDur, isBackward ? 0.95 : 1.0);
    const flexFilter = ctx.createBiquadFilter();
    flexFilter.type = "bandpass";
    flexFilter.Q.setValueAtTime(1.55, now + flexStart);

    const startHz = (isBackward ? 720 : 600) * filterVar;
    const peakHz = (isBackward ? 1680 : 1850) * filterVar;
    const endHz = (isBackward ? 780 : 850) * filterVar;

    flexFilter.frequency.setValueAtTime(startHz, now + flexStart);
    flexFilter.frequency.exponentialRampToValueAtTime(peakHz, now + flexStart + flexDur * 0.44);
    flexFilter.frequency.exponentialRampToValueAtTime(endHz, now + flexStart + flexDur);

    const flexEnv = ctx.createGain();
    flexEnv.gain.setValueAtTime(0.0001, now + flexStart);
    flexEnv.gain.linearRampToValueAtTime(0.54, now + flexStart + flexDur * 0.36);
    flexEnv.gain.exponentialRampToValueAtTime(0.0001, now + flexStart + flexDur);

    flexSrc.connect(flexFilter);
    flexFilter.connect(flexEnv);
    flexEnv.connect(dest);

    // Stage 3: Soft paper settle (damped lowpass + subtle 95 -> 52 Hz body thump)
    const settleStart = 0.165 * speedScale;
    const settleDur = 0.115 * speedScale;
    const settleSrc = spawnNoise(settleStart, settleDur, 0.88);
    const settleFilter = ctx.createBiquadFilter();
    settleFilter.type = "lowpass";
    settleFilter.frequency.setValueAtTime(1250 * filterVar, now + settleStart);
    settleFilter.frequency.exponentialRampToValueAtTime(340 * filterVar, now + settleStart + settleDur);

    const settleEnv = ctx.createGain();
    settleEnv.gain.setValueAtTime(0.0001, now + settleStart);
    settleEnv.gain.linearRampToValueAtTime(0.32, now + settleStart + 0.018);
    settleEnv.gain.exponentialRampToValueAtTime(0.0001, now + settleStart + settleDur);

    settleSrc.connect(settleFilter);
    settleFilter.connect(settleEnv);
    settleEnv.connect(dest);

    this.synthBodyThump(ctx, dest, now + settleStart + 0.006, 95 * filterVar, 52, 0.065, 0.12);
  }

  private synthZineOpen(
    ctx: AudioContext,
    dest: AudioNode,
    spawnNoise: (offset: number, dur: number, rateMul: number) => AudioBufferSourceNode,
    now: number,
    speedScale: number,
    filterVar: number,
  ): void {
    // Cardstock cover lift: deeper, fuller sweep than an inner leaf
    const liftDur = 0.08 * speedScale;
    const liftSrc = spawnNoise(0, liftDur, 0.9);
    const liftFilter = ctx.createBiquadFilter();
    liftFilter.type = "highpass";
    liftFilter.frequency.setValueAtTime(2950 * filterVar, now);

    const liftEnv = ctx.createGain();
    liftEnv.gain.setValueAtTime(0.0001, now);
    liftEnv.gain.linearRampToValueAtTime(0.22, now + 0.018);
    liftEnv.gain.exponentialRampToValueAtTime(0.0001, now + liftDur);

    liftSrc.connect(liftFilter);
    liftFilter.connect(liftEnv);
    liftEnv.connect(dest);

    // Broad cardstock unfold whoosh + spine creak warmth
    const flexStart = 0.025 * speedScale;
    const flexDur = 0.27 * speedScale;
    const flexSrc = spawnNoise(flexStart, flexDur, 0.86);
    const flexFilter = ctx.createBiquadFilter();
    flexFilter.type = "bandpass";
    flexFilter.Q.setValueAtTime(1.15, now + flexStart);
    flexFilter.frequency.setValueAtTime(420 * filterVar, now + flexStart);
    flexFilter.frequency.exponentialRampToValueAtTime(1420 * filterVar, now + flexStart + flexDur * 0.48);
    flexFilter.frequency.exponentialRampToValueAtTime(560 * filterVar, now + flexStart + flexDur);

    const flexEnv = ctx.createGain();
    flexEnv.gain.setValueAtTime(0.0001, now + flexStart);
    flexEnv.gain.linearRampToValueAtTime(0.58, now + flexStart + flexDur * 0.38);
    flexEnv.gain.exponentialRampToValueAtTime(0.0001, now + flexStart + flexDur);

    flexSrc.connect(flexFilter);
    flexFilter.connect(flexEnv);
    flexEnv.connect(dest);

    // Cover settling onto dark table
    const settleStart = 0.21 * speedScale;
    const settleDur = 0.13 * speedScale;
    const settleSrc = spawnNoise(settleStart, settleDur, 0.8);
    const settleFilter = ctx.createBiquadFilter();
    settleFilter.type = "lowpass";
    settleFilter.frequency.setValueAtTime(920 * filterVar, now + settleStart);
    settleFilter.frequency.exponentialRampToValueAtTime(260 * filterVar, now + settleStart + settleDur);

    const settleEnv = ctx.createGain();
    settleEnv.gain.setValueAtTime(0.0001, now + settleStart);
    settleEnv.gain.linearRampToValueAtTime(0.36, now + settleStart + 0.022);
    settleEnv.gain.exponentialRampToValueAtTime(0.0001, now + settleStart + settleDur);

    settleSrc.connect(settleFilter);
    settleFilter.connect(settleEnv);
    settleEnv.connect(dest);

    this.synthBodyThump(ctx, dest, now + settleStart + 0.005, 88 * filterVar, 46, 0.095, 0.22);
  }

  private synthZineClose(
    ctx: AudioContext,
    dest: AudioNode,
    spawnNoise: (offset: number, dur: number, rateMul: number) => AudioBufferSourceNode,
    now: number,
    speedScale: number,
    filterVar: number,
  ): void {
    // Quick downward sweep + crisp book-close thump
    const sweepDur = 0.16 * speedScale;
    const sweepSrc = spawnNoise(0, sweepDur, 0.85);
    const sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = "bandpass";
    sweepFilter.Q.setValueAtTime(1.1, now);
    sweepFilter.frequency.setValueAtTime(1320 * filterVar, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(380 * filterVar, now + sweepDur);

    const sweepEnv = ctx.createGain();
    sweepEnv.gain.setValueAtTime(0.0001, now);
    sweepEnv.gain.linearRampToValueAtTime(0.42, now + 0.035);
    sweepEnv.gain.exponentialRampToValueAtTime(0.0001, now + sweepDur);

    sweepSrc.connect(sweepFilter);
    sweepFilter.connect(sweepEnv);
    sweepEnv.connect(dest);

    // Firm closed cover slap/puff
    const shutStart = 0.11 * speedScale;
    const shutDur = 0.11 * speedScale;
    const shutSrc = spawnNoise(shutStart, shutDur, 0.78);
    const shutFilter = ctx.createBiquadFilter();
    shutFilter.type = "lowpass";
    shutFilter.frequency.setValueAtTime(760 * filterVar, now + shutStart);
    shutFilter.frequency.exponentialRampToValueAtTime(180 * filterVar, now + shutStart + shutDur);

    const shutEnv = ctx.createGain();
    shutEnv.gain.setValueAtTime(0.0001, now + shutStart);
    shutEnv.gain.linearRampToValueAtTime(0.48, now + shutStart + 0.012);
    shutEnv.gain.exponentialRampToValueAtTime(0.0001, now + shutStart + shutDur);

    shutSrc.connect(shutFilter);
    shutFilter.connect(shutEnv);
    shutEnv.connect(dest);

    this.synthBodyThump(ctx, dest, now + shutStart + 0.004, 102 * filterVar, 44, 0.11, 0.34);
  }

  private synthPageGrab(
    ctx: AudioContext,
    dest: AudioNode,
    spawnNoise: (offset: number, dur: number, rateMul: number) => AudioBufferSourceNode,
    now: number,
    filterVar: number,
  ): void {
    // Delicate fingertip-on-paper micro-rustle
    const dur = 0.072;
    const src = spawnNoise(0, dur, 1.08);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(3400 * filterVar, now);
    hp.Q.setValueAtTime(0.7, now);

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(4100 * filterVar, now);
    bp.Q.setValueAtTime(1.2, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.18, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(env);
    env.connect(dest);
  }

  private synthBodyThump(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    startHz: number,
    endHz: number,
    durSec: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(startHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(endHz, startTime + durSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durSec);

    osc.connect(env);
    env.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + durSec + 0.02);
  }
}

export const zineSoundEngine = new ZineSoundEngine();
