/**
 * Frame-rate independent math primitives and analytical critically damped springs.
 * Zero allocations in hot paths.
 */

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Frame-rate independent exponential smoothing toward target with time constant tau (seconds). */
export function expDamp(current: number, target: number, tau: number, dt: number): number {
  if (tau <= 1e-5 || dt <= 0) return target;
  const alpha = 1 - Math.exp(-dt / tau);
  return current + (target - current) * alpha;
}

/** Wrap angle into [-PI, PI]. */
export function wrapAngle(rad: number): number {
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** Shortest signed angular delta from `from` to `to` in [-PI, PI]. */
export function shortestAngleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

/**
 * Exact analytical critically damped spring (Game Programming Gems 4 / closed-form e^-wt).
 * Identical trajectory regardless of frame rate for piecewise-constant targets.
 */
export class CriticallyDampedSpring {
  value: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  reset(value: number, velocity = 0): void {
    this.value = value;
    this.velocity = velocity;
  }

  /**
   * Advance spring toward `target` with `smoothTime` (approx time to settle, seconds).
   */
  step(target: number, smoothTime: number, dt: number): number {
    if (dt <= 0) return this.value;
    if (smoothTime <= 1e-4) {
      this.value = target;
      this.velocity = 0;
      return this.value;
    }
    const omega = 2 / smoothTime;
    const x = this.value - target;
    const e = Math.exp(-omega * dt);
    const c1 = x;
    const c2 = this.velocity + omega * x;
    this.value = target + (c1 + c2 * dt) * e;
    this.velocity = (c2 - omega * (c1 + c2 * dt)) * e;
    return this.value;
  }
}

/**
 * Analytical critically damped spring over circular angles (radians).
 */
export class AngularSpring {
  value: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = wrapAngle(initial);
  }

  reset(value: number, velocity = 0): void {
    this.value = wrapAngle(value);
    this.velocity = velocity;
  }

  step(target: number, smoothTime: number, dt: number): number {
    if (dt <= 0) return this.value;
    if (smoothTime <= 1e-4) {
      this.value = wrapAngle(target);
      this.velocity = 0;
      return this.value;
    }
    const omega = 2 / smoothTime;
    const x = -shortestAngleDelta(this.value, target);
    const e = Math.exp(-omega * dt);
    const c1 = x;
    const c2 = this.velocity + omega * x;
    this.value = wrapAngle(target + (c1 + c2 * dt) * e);
    this.velocity = (c2 - omega * (c1 + c2 * dt)) * e;
    return this.value;
  }
}

/**
 * Exact analytical underdamped harmonic oscillator for physical camera shake impulses.
 */
export class DampedOscillator {
  value = 0;
  velocity = 0;

  reset(): void {
    this.value = 0;
    this.velocity = 0;
  }

  impulse(deltaVelocity: number): void {
    this.velocity += deltaVelocity;
  }

  step(omega: number, zeta: number, dt: number): number {
    if (dt <= 0) return this.value;
    const z = clamp(zeta, 0.05, 0.99);
    const wd = omega * Math.sqrt(1 - z * z);
    const e = Math.exp(-z * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);

    const x0 = this.value;
    const v0 = this.velocity;
    const a = x0;
    const b = (v0 + z * omega * x0) / wd;

    this.value = e * (a * cos + b * sin);
    this.velocity = e * ((b * wd - a * z * omega) * cos - (a * wd + b * z * omega) * sin);
    if (Math.abs(this.value) < 1e-6 && Math.abs(this.velocity) < 1e-6) {
      this.value = 0;
      this.velocity = 0;
    }
    return this.value;
  }
}
