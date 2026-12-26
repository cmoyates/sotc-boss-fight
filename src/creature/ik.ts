import { Quaternion, Vector3 } from 'three';
import type { Joint } from './rig';

export const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const angle = (value: number) => Math.atan2(Math.sin(value), Math.cos(value));
export function smooth(value: number) {
  const fraction = clamp(value);
  return fraction * fraction * (3 - 2 * fraction);
}

export class Spring {
  velocity = 0;
  constructor(public value = 0) {}
  update(target: number, dt: number, frequency: number, damping = 0.9, maxAcceleration = Infinity) {
    const force = (target - this.value) * frequency * frequency - 2 * damping * frequency * this.velocity;
    this.velocity += clamp(force, -maxAcceleration, maxAcceleration) * dt;
    return this.value += this.velocity * dt;
  }
}

const direction = new Vector3(), bend = new Vector3(), segment = new Vector3();
const rest = new Vector3(), adjustment = new Quaternion();

function orient(joint: Joint, offset: Vector3, displacement: Vector3, basis: Quaternion) {
  rest.copy(offset).normalize().applyQuaternion(basis);
  adjustment.setFromUnitVectors(rest, displacement.normalize());
  joint.rotation.multiplyQuaternions(adjustment, basis);
}

// Analytic two-link solve. Keep a little flex at extension, where the bend otherwise has infinite derivative.
export class Limb {
  readonly upperLength: number;
  readonly lowerLength: number;
  readonly maxReach: number;
  readonly minReach: number;
  constructor(readonly upper: Joint, readonly lower: Joint, readonly end: Joint, maxFlex = 2.65) {
    this.upperLength = lower.offset.length();
    this.lowerLength = end.offset.length();
    this.maxReach = this.upperLength + this.lowerLength - 0.075;
    this.minReach = Math.sqrt(this.upperLength ** 2 + this.lowerLength ** 2 +
      2 * this.upperLength * this.lowerLength * Math.cos(maxFlex));
  }

  solve(target: Vector3, pole: Vector3, basis: Quaternion) {
    const origin = this.upper.pose().position;
    direction.subVectors(target, origin);
    const requested = direction.length();
    if (requested < 1e-6) direction.set(0, -1, 0);
    else direction.divideScalar(requested);
    const reach = clamp(requested, this.minReach, this.maxReach);
    const along = (reach * reach + this.upperLength ** 2 - this.lowerLength ** 2) / (2 * reach);
    const across = Math.sqrt(Math.max(0, this.upperLength ** 2 - along * along));
    bend.copy(pole).addScaledVector(direction, -pole.dot(direction));
    if (bend.lengthSq() < 1e-6) bend.set(1, 0, 0).cross(direction);
    if (bend.lengthSq() < 1e-6) bend.set(0, 0, 1);
    bend.normalize();
    segment.copy(direction).multiplyScalar(along).addScaledVector(bend, across);
    this.lower.position.copy(origin).add(segment);
    orient(this.upper, this.lower.offset, segment, basis);
    this.end.position.copy(origin).addScaledVector(direction, reach);
    segment.subVectors(this.end.position, this.lower.position);
    orient(this.lower, this.end.offset, segment, basis);
    return Math.abs(requested - reach);
  }
}
