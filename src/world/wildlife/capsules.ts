import { Vector3 } from 'three';
import type { MovingFrame } from '../../contracts';
import { BONES } from '../../creature/anatomy';

/**
 * Capsules that living things must not pass through: creature bones (moving) and tall ruins (static).
 * Flat arrays, refreshed once per fixed step.
 */
export class CapsuleSet {
  count = 0;
  readonly frames: (MovingFrame | null)[] = [];
  readonly names: string[] = [];
  readonly local: Float64Array;
  /** ax ay az bx by bz in world space. */
  readonly world: Float64Array;
  readonly radius: Float64Array;
  /** Bounding sphere per capsule, for culling. */
  readonly bounds: Float64Array;
  /** Bounding sphere of the moving capsules only: "where the creature is". */
  centreX = 0; centreY = 0; centreZ = 0; reach = 0;
  /** Results of `closest`. */
  distance = 0; normalX = 0; normalY = 1; normalZ = 0;

  constructor(readonly capacity = 128) {
    this.local = new Float64Array(capacity * 6);
    this.world = new Float64Array(capacity * 6);
    this.radius = new Float64Array(capacity);
    this.bounds = new Float64Array(capacity * 4);
  }

  add(frame: MovingFrame | null, a: Vector3, b: Vector3, radius: number, name = frame?.id ?? 'static'): number {
    if (this.count >= this.capacity) throw new Error('CapsuleSet is full');
    const index = this.count++;
    this.frames[index] = frame; this.names[index] = name; this.radius[index] = radius;
    this.local.set([a.x, a.y, a.z, b.x, b.y, b.z], index * 6);
    this.world.set([a.x, a.y, a.z, b.x, b.y, b.z], index * 6);
    this.update();
    return index;
  }

  update(): void {
    const { local, world, bounds } = this;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const o = i * 6, frame = this.frames[i], r = this.radius[i];
      if (frame) {
        const m = frame.matrix.elements;
        for (let k = 0; k < 6; k += 3) {
          const x = local[o + k], y = local[o + k + 1], z = local[o + k + 2];
          world[o + k] = m[0] * x + m[4] * y + m[8] * z + m[12];
          world[o + k + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          world[o + k + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
      }
      const cx = (world[o] + world[o + 3]) / 2, cy = (world[o + 1] + world[o + 4]) / 2, cz = (world[o + 2] + world[o + 5]) / 2;
      const half = Math.hypot(world[o + 3] - cx, world[o + 4] - cy, world[o + 5] - cz) + r;
      bounds[i * 4] = cx; bounds[i * 4 + 1] = cy; bounds[i * 4 + 2] = cz; bounds[i * 4 + 3] = half;
      if (frame) {
        minX = Math.min(minX, cx - half); maxX = Math.max(maxX, cx + half);
        minY = Math.min(minY, cy - half); maxY = Math.max(maxY, cy + half);
        minZ = Math.min(minZ, cz - half); maxZ = Math.max(maxZ, cz + half);
      }
    }
    if (minX <= maxX) {
      this.centreX = (minX + maxX) / 2; this.centreY = (minY + maxY) / 2; this.centreZ = (minZ + maxZ) / 2;
      this.reach = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
    }
  }

  /** Is the point within `margin` of the bounding sphere of capsule i? */
  near(i: number, x: number, y: number, z: number, margin: number): boolean {
    const b = this.bounds, o = i * 4, dx = x - b[o], dy = y - b[o + 1], dz = z - b[o + 2], r = b[o + 3] + margin;
    return dx * dx + dy * dy + dz * dz < r * r;
  }

  /** Distance from the capsule AXIS and the unit direction away from it, written to the fields above. */
  closest(i: number, x: number, y: number, z: number): number {
    const w = this.world, o = i * 6;
    const ex = w[o + 3] - w[o], ey = w[o + 4] - w[o + 1], ez = w[o + 5] - w[o + 2];
    const dx = x - w[o], dy = y - w[o + 1], dz = z - w[o + 2];
    const lengthSquared = ex * ex + ey * ey + ez * ez;
    const t = lengthSquared > 1e-9 ? Math.min(1, Math.max(0, (dx * ex + dy * ey + dz * ez) / lengthSquared)) : 0;
    const nx = dx - ex * t, ny = dy - ey * t, nz = dz - ez * t;
    const d = Math.sqrt(nx * nx + ny * ny + nz * nz);
    this.distance = d;
    if (d > 1e-6) { this.normalX = nx / d; this.normalY = ny / d; this.normalZ = nz / d; }
    else { this.normalX = 0; this.normalY = 1; this.normalZ = 0; }
    return d;
  }
}

const IGNORED_BONES = new Set(['root', 'tongue']);

/** One capsule per bone of the anatomy, in bone space (rest rotation is identity, origin at the bone head). */
export function createCreatureCapsules(frame: (bone: string) => MovingFrame, capacity = 128): CapsuleSet {
  const set = new CapsuleSet(capacity);
  const origin = new Vector3(), tail = new Vector3();
  for (const bone of BONES) {
    if (IGNORED_BONES.has(bone.name) || bone.radius <= 0) continue;
    tail.set(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]);
    set.add(frame(bone.name), origin, tail, bone.radius, bone.name);
  }
  return set;
}
