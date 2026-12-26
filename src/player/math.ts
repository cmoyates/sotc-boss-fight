import { Matrix4, Quaternion, Vector3 } from 'three';

export const DEGREES = Math.PI / 180;
export const WORLD_UP = new Vector3(0, 1, 0);
export const clamp = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);
export const saturate = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);
export const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount;
export const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = saturate((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent blend factor for exponential approach. */
export const approach = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (angle: number) => angle - Math.PI * 2 * Math.floor((angle + Math.PI) / (Math.PI * 2));

/** Damped spring with an exact solution, so it is stable at any step size. */
export class Spring {
  value = 0;
  velocity = 0;
  constructor(value = 0) { this.value = value; }
  reset(value: number): void { this.value = value; this.velocity = 0; }
  /** frequency in hertz, damping ratio: 1 = critical, less overshoots. */
  step(goal: number, frequency: number, damping: number, dt: number): number {
    const omega = frequency * Math.PI * 2, offset = this.value - goal;
    if (damping >= 0.999) {
      const slope = this.velocity + offset * omega, decay = Math.exp(-omega * dt);
      this.value = goal + (offset + slope * dt) * decay;
      this.velocity = (this.velocity - slope * omega * dt) * decay;
    } else {
      const damped = omega * Math.sqrt(1 - damping * damping), decay = Math.exp(-damping * omega * dt);
      const sineScale = (this.velocity + damping * omega * offset) / damped;
      const c = Math.cos(damped * dt), s = Math.sin(damped * dt);
      this.value = goal + decay * (offset * c + sineScale * s);
      this.velocity = decay * ((sineScale * damped - damping * omega * offset) * c - (offset * damped + damping * omega * sineScale) * s);
    }
    return this.value;
  }
}

export class SpringVector {
  readonly x = new Spring(); readonly y = new Spring(); readonly z = new Spring();
  readonly value = new Vector3();
  step(goal: Vector3, frequency: number, damping: number, dt: number): Vector3 {
    return this.value.set(
      this.x.step(goal.x, frequency, damping, dt), this.y.step(goal.y, frequency, damping, dt), this.z.step(goal.z, frequency, damping, dt));
  }
  reset(value: Vector3): void {
    this.x.reset(value.x); this.y.reset(value.y); this.z.reset(value.z); this.value.copy(value);
  }
  addVelocity(v: Vector3, scale = 1): void {
    this.x.velocity += v.x * scale; this.y.velocity += v.y * scale; this.z.velocity += v.z * scale;
  }
}

const basisX = new Vector3(), basisY = new Vector3(), basisZ = new Vector3(), basisMatrix = new Matrix4();
/** Rotation whose +Y is `up` and whose +Z is as close to `forward` as possible. */
export function orient(up: Vector3, forward: Vector3, out: Quaternion): Quaternion {
  basisY.copy(up).normalize();
  basisZ.copy(forward).addScaledVector(basisY, -forward.dot(basisY));
  if (basisZ.lengthSq() < 1e-8) {
    basisZ.set(Math.abs(basisY.z) < 0.9 ? 0 : 1, 0, Math.abs(basisY.z) < 0.9 ? 1 : 0);
    basisZ.addScaledVector(basisY, -basisZ.dot(basisY));
  }
  basisZ.normalize();
  basisX.crossVectors(basisY, basisZ);
  return out.setFromRotationMatrix(basisMatrix.makeBasis(basisX, basisY, basisZ));
}

/** Removes the component of `vector` along unit `normal`. */
export const flatten = (vector: Vector3, normal: Vector3) => vector.addScaledVector(normal, -vector.dot(normal));

const interpolatePositionA = new Vector3(), interpolatePositionB = new Vector3(), interpolateScale = new Vector3();
const interpolateQuaternionA = new Quaternion(), interpolateQuaternionB = new Quaternion();
/** Rigid interpolation between the last two fixed steps of a frame. */
export function interpolateRigid(previous: Matrix4, current: Matrix4, alpha: number, out: Matrix4): Matrix4 {
  if (alpha >= 1) return out.copy(current);
  previous.decompose(interpolatePositionA, interpolateQuaternionA, interpolateScale);
  current.decompose(interpolatePositionB, interpolateQuaternionB, interpolateScale);
  interpolatePositionA.lerp(interpolatePositionB, alpha);
  interpolateQuaternionA.slerp(interpolateQuaternionB, alpha);
  return out.compose(interpolatePositionA, interpolateQuaternionA, interpolateScale.set(1, 1, 1));
}

/** Small deterministic value noise in -1..1 for organic drift. */
export function drift(time: number, seed: number): number {
  const hash = (n: number) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
  const cell = Math.floor(time), f = time - cell;
  return lerp(hash(cell), hash(cell + 1), f * f * (3 - 2 * f));
}
