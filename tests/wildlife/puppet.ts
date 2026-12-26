import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { SurfaceMaterial } from '../../src/contracts';
import { BONES } from '../../src/creature/anatomy';
import { Frame, World } from '../../src/physics/world';
import { windState } from '../../src/core/wind';

export const DT = 1 / 120;

/** Rough stand-in for the real valley: lake basin, meadow rising south, west cliff. */
export function valleyHeight(x: number, z: number): number {
  const lake = Math.hypot((x + 25) / 110, (z + 15) / 75);
  const basin = lake < 1 ? -0.75 * (1 - lake * lake) : Math.min(1, lake - 1) * 1.5;
  const meadow = z > 60 ? ((Math.min(z, 215) - 60) / 155) * 24 + Math.sin(x * 0.05) * Math.min(1, (z - 60) / 30) * 1.5 : 0;
  const cliff = 58 / (1 + Math.exp((x + 176) / 2.5));
  return basin + meadow + cliff;
}
export function createValley(): World {
  const world = new World();
  world.terrain = {
    height: valleyHeight,
    water: (x, z) => (Math.hypot((x + 25) / 110, (z + 15) / 75) < 1 ? 0 : -Infinity),
    material: (x, z): SurfaceMaterial => (x < -165 ? 'rock' : z > 58 ? 'grass' : 'sand'),
  };
  return world;
}

const CIRCUIT = [[-70, -120], [0, -135], [70, -110], [72, -20], [62, 60], [-10, 88], [-85, 72], [-128, 10], [-100, -60]];

/** The Tenor as a walking puppet: only good enough to shake birds and ribbons with plausible motion. */
export class Puppet {
  readonly frames = new Map<string, Frame>();
  private readonly local = new Map<string, Matrix4>();
  time = 0;
  private readonly matrices = new Map<string, Matrix4>();
  private readonly offset = new Vector3();
  private readonly euler = new Euler();
  private readonly rotation = new Quaternion();
  private readonly unit = new Vector3(1, 1, 1);
  constructor(readonly walking = true, private readonly startX = 0, private readonly startZ = 0) {
    for (const bone of BONES) {
      this.frames.set(bone.name, new Frame(bone.name));
      this.local.set(bone.name, new Matrix4()); this.matrices.set(bone.name, new Matrix4());
    }
    this.step(0);
    for (const bone of BONES) this.frames.get(bone.name)!.reset(this.matrices.get(bone.name)!);
    // Already moving when the test begins: a start from rest in one step would be a violent jolt.
    this.step(DT); this.step(DT);
  }
  frame = (name: string): Frame => this.frames.get(name)!;

  /** Extra whole-body offset, for violent shakes. */
  shake = new Vector3();

  step(dt: number): void {
    this.time += dt;
    const stride = this.time * 0.85, swing = this.walking ? 1 : 0;
    let x = this.startX, z = this.startZ, yaw = 0;
    if (this.walking) {
      const s = (this.time * 1.6 / 85) % CIRCUIT.length, k = Math.floor(s), t = s - k;
      const p = (o: number) => CIRCUIT[(k + o + CIRCUIT.length) % CIRCUIT.length];
      const spline = (c: number) => {
        const a = p(-1)[c], b = p(0)[c], d = p(1)[c], e = p(2)[c];
        return 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
      };
      const slope = (c: number) => {
        const a = p(-1)[c], b = p(0)[c], d = p(1)[c], e = p(2)[c];
        return 0.5 * ((d - a) + 2 * (2 * a - 5 * b + 4 * d - e) * t + 3 * (3 * b - a - 3 * d + e) * t * t);
      };
      x = spline(0); z = spline(1); yaw = Math.atan2(slope(0), slope(1));
    }
    for (const bone of BONES) {
      const parent = bone.parent ? BONES.find((b) => b.name === bone.parent)! : null;
      this.euler.set(0, 0, 0);
      const side = bone.name.endsWith('L') ? 1 : -1;
      if (bone.name === 'root') {
        this.offset.set(x + this.shake.x, (0.5 - 0.5 * Math.cos(stride * 2)) * 0.7 * swing + this.shake.y, z + this.shake.z);
        this.euler.y = yaw;
      } else this.offset.set(bone.head[0] - parent!.head[0], bone.head[1] - parent!.head[1], bone.head[2] - parent!.head[2]);
      if (bone.name === 'pelvis') this.euler.z = Math.sin(stride) * 0.05 * swing;
      if (bone.name.startsWith('thigh')) this.euler.x = Math.sin(stride) * 0.32 * side * swing;
      if (bone.name.startsWith('shin')) this.euler.x = Math.max(0, Math.cos(stride) * side) * 0.5 * swing;
      if (bone.name.startsWith('upperArm')) this.euler.x = -Math.sin(stride) * 0.25 * side * swing;
      if (bone.name === 'chest') this.euler.y = Math.sin(stride) * 0.06 * swing;
      if (bone.name === 'neck1') this.euler.y = Math.sin(this.time * 0.21) * 0.3 * swing;
      this.rotation.setFromEuler(this.euler);
      const matrix = this.matrices.get(bone.name)!.compose(this.offset, this.rotation, this.unit);
      if (parent) matrix.premultiply(this.matrices.get(parent.name)!);
      if (dt > 0) this.frames.get(bone.name)!.advance(matrix, dt);
    }
    windState.time = this.time;
  }
}

export function resetWind(strength = 1): void {
  windState.time = 0; windState.strength = strength;
  windState.gustX = windState.gustZ = windState.gustRadius = windState.gustAmplitude = 0;
}
export const percentile = (values: number[], p: number): number =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];
