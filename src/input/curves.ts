/**
 * Stick response shaping: radial dead zones, gentle movement curve, and
 * exponential look curve with full-tilt acceleration ramp and separate X/Y speeds.
 */

export interface StickOutput {
  x: number;
  y: number;
  magnitude: number;
  rawMagnitude: number;
}

export interface MoveStickConfig {
  deadZone: number;
  outerDeadZone: number;
  curveExponent: number;
}

export const DEFAULT_MOVE_STICK_CONFIG: Readonly<MoveStickConfig> = Object.freeze({
  deadZone: 0.12,
  outerDeadZone: 0.98,
  curveExponent: 1.35,
});

export interface LookStickConfig {
  deadZone: number;
  outerDeadZone: number;
  /** Expo curve (~1.8) gives fine micro-aim near center and authority near edge. */
  expo: number;
  /** Base yaw rate at full stick before boost (rad/s). */
  speedX: number;
  /** Base pitch rate at full stick before boost (rad/s). */
  speedY: number;
  /** Stick magnitude threshold where turn-acceleration ramp engages. */
  accelThreshold: number;
  /** Maximum multiplier added on top of 1.0 at sustained full tilt (e.g. 0.65 -> 1.65x). */
  accelBoost: number;
  /** Seconds of sustained full tilt to reach full boost. */
  accelRampTime: number;
  /** Seconds to decay boost once stick backs off below threshold. */
  accelDecayTime: number;
}

export const DEFAULT_LOOK_STICK_CONFIG: Readonly<LookStickConfig> = Object.freeze({
  deadZone: 0.12,
  outerDeadZone: 0.98,
  expo: 1.8,
  speedX: 2.35,
  speedY: 1.68,
  accelThreshold: 0.92,
  accelBoost: 0.65,
  accelRampTime: 0.35,
  accelDecayTime: 0.12,
});

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Radial dead zone with smooth re-normalization and gentle power curve.
 * Guarantees circular symmetry so diagonal micro-drift never leaks through.
 */
export function shapeMoveStick(
  rawX: number,
  rawY: number,
  out: StickOutput,
  config: MoveStickConfig = DEFAULT_MOVE_STICK_CONFIG,
): StickOutput {
  const rawMag = Math.hypot(rawX, rawY);
  out.rawMagnitude = rawMag;
  if (rawMag <= config.deadZone || rawMag < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.magnitude = 0;
    return out;
  }
  const span = Math.max(1e-4, config.outerDeadZone - config.deadZone);
  const normalized = clamp01((rawMag - config.deadZone) / span);
  const curved = Math.pow(normalized, config.curveExponent);
  const invRaw = 1 / rawMag;
  out.x = rawX * invRaw * curved;
  out.y = rawY * invRaw * curved;
  out.magnitude = curved;
  return out;
}

export interface LookStickSampleOptions {
  sensitivity: number;
  invertY: boolean;
}

/**
 * Stateful look-stick processor tracking the full-tilt acceleration ramp.
 * Produces radians for one fixed step (`dt`).
 */
export class LookStickProcessor {
  private accelCharge = 0;
  readonly config: LookStickConfig;

  constructor(config: Partial<LookStickConfig> = {}) {
    this.config = { ...DEFAULT_LOOK_STICK_CONFIG, ...config };
  }

  get boostMultiplier(): number {
    return 1 + this.accelCharge * this.config.accelBoost;
  }

  reset(): void {
    this.accelCharge = 0;
  }

  /**
   * Transform raw stick axes (`rawX` right +, `rawY` up +) into radians (`out.x` yaw, `out.y` pitch).
   */
  sample(
    rawX: number,
    rawY: number,
    dt: number,
    options: LookStickSampleOptions,
    out: StickOutput,
  ): StickOutput {
    const cfg = this.config;
    const rawMag = Math.hypot(rawX, rawY);
    out.rawMagnitude = rawMag;

    if (rawMag <= cfg.deadZone || rawMag < 1e-6) {
      if (this.accelCharge > 0 && dt > 0) {
        this.accelCharge = Math.max(0, this.accelCharge - dt / Math.max(1e-4, cfg.accelDecayTime));
      }
      out.x = 0;
      out.y = 0;
      out.magnitude = 0;
      return out;
    }

    const span = Math.max(1e-4, cfg.outerDeadZone - cfg.deadZone);
    const normalized = clamp01((rawMag - cfg.deadZone) / span);

    if (rawMag >= cfg.accelThreshold) {
      this.accelCharge = Math.min(1, this.accelCharge + dt / Math.max(1e-4, cfg.accelRampTime));
    } else if (this.accelCharge > 0) {
      this.accelCharge = Math.max(0, this.accelCharge - dt / Math.max(1e-4, cfg.accelDecayTime));
    }

    // Smoothstep the boost charge so turn speed never kicks abruptly.
    const smoothBoost = this.accelCharge * this.accelCharge * (3 - 2 * this.accelCharge);
    const boost = 1 + smoothBoost * cfg.accelBoost;

    const curved = Math.pow(normalized, cfg.expo);
    const invRaw = 1 / rawMag;
    const dirX = rawX * invRaw;
    const dirY = rawY * invRaw;

    const sens = options.sensitivity;
    const ySign = options.invertY ? -1 : 1;

    out.x = dirX * curved * cfg.speedX * boost * sens * dt;
    out.y = dirY * curved * cfg.speedY * boost * sens * ySign * dt;
    out.magnitude = curved;
    return out;
  }
}
