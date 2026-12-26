import { Box3, BufferGeometry, Matrix4, Quaternion, Ray, Triangle, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { MovingFrame, PhysicsWorld, SurfaceHit, SurfaceMaterial } from '../contracts';

export const MATERIALS: SurfaceMaterial[] = [
  'grass', 'earth', 'sand', 'rock', 'paving', 'water', 'stone', 'moss', 'bronze', 'root', 'wood', 'bone',
];
export const DEFAULT_GRIP: Record<SurfaceMaterial, number> = {
  grass: 0.35, earth: 0.3, sand: 0.1, rock: 0.5, paving: 0.4, water: 0, stone: 0.45, moss: 1, bronze: 0, root: 1,
  wood: 0.8, bone: 0.4,
};

export interface TerrainSource {
  height(x: number, z: number): number;
  material(x: number, z: number): SurfaceMaterial;
  water(x: number, z: number): number;
}

export const makeHit = (): SurfaceHit => ({
  point: new Vector3(), normal: new Vector3(0, 1, 0), distance: Infinity, material: 'stone', grip: 0.45, frame: null,
});
export function copyHit(from: SurfaceHit, to: SurfaceHit): SurfaceHit {
  to.point.copy(from.point); to.normal.copy(from.normal); to.distance = from.distance;
  to.material = from.material; to.grip = from.grip; to.frame = from.frame;
  return to;
}

/** Rigid moving frame with velocity derived from the last two fixed steps. */
export class Frame implements MovingFrame {
  readonly matrix = new Matrix4();
  readonly previousMatrix = new Matrix4();
  readonly inverse = new Matrix4();
  readonly angularVelocity = new Vector3();
  private readonly linear = new Vector3();
  private readonly origin = new Vector3();
  private started = false;
  constructor(readonly id: string) {}

  /** Call once per fixed step with the new local-to-world matrix. */
  advance(next: Matrix4, dt: number): void {
    if (!this.started) { this.previousMatrix.copy(next); this.started = true; }
    else this.previousMatrix.copy(this.matrix);
    this.matrix.copy(next);
    this.inverse.copy(next).invert();
    this.origin.setFromMatrixPosition(next);
    tmpA.setFromMatrixPosition(this.previousMatrix);
    this.linear.copy(this.origin).sub(tmpA).divideScalar(dt);
    quatA.setFromRotationMatrix(this.matrix);
    quatB.setFromRotationMatrix(this.previousMatrix).invert();
    quatA.multiply(quatB);
    if (quatA.w < 0) quatA.set(-quatA.x, -quatA.y, -quatA.z, -quatA.w);
    const sine = Math.hypot(quatA.x, quatA.y, quatA.z);
    const angle = 2 * Math.atan2(sine, quatA.w);
    const scale = sine > 1e-9 ? angle / sine / dt : 0;
    this.angularVelocity.set(quatA.x * scale, quatA.y * scale, quatA.z * scale);
  }
  /** Teleport: no velocity is generated. */
  reset(next: Matrix4): void { this.started = false; this.advance(next, 1); }

  velocityAt(worldPoint: Vector3, out: Vector3): Vector3 {
    tmpB.copy(worldPoint).sub(this.origin);
    return out.crossVectors(this.angularVelocity, tmpB).add(this.linear);
  }
}

export interface ColliderOptions {
  /** null / omitted for static world geometry in world space. */
  frame?: Frame | null;
  material?: SurfaceMaterial;
  grip?: number;
  /** Optional per-vertex overrides: index into MATERIALS, and grip 0..1. */
  vertexMaterial?: Uint8Array;
  vertexGrip?: Float32Array;
  /** Reuse a prebuilt BVH. */
  bvh?: MeshBVH;
}

export class Collider {
  readonly bvh: MeshBVH;
  readonly frame: Frame | null;
  readonly material: SurfaceMaterial;
  readonly grip: number;
  readonly vertexMaterial?: Uint8Array;
  readonly vertexGrip?: Float32Array;
  readonly localBox: Box3;
  readonly worldBox = new Box3();
  enabled = true;
  /** The last broad-phase query that looked at this collider. */
  stamp = 0;
  constructor(readonly geometry: BufferGeometry, options: ColliderOptions = {}) {
    this.bvh = options.bvh ?? new MeshBVH(geometry, { maxLeafSize: 8 } as never);
    this.frame = options.frame ?? null;
    this.material = options.material ?? 'stone';
    this.grip = options.grip ?? DEFAULT_GRIP[this.material];
    this.vertexMaterial = options.vertexMaterial;
    this.vertexGrip = options.vertexGrip;
    this.localBox = this.bvh.getBoundingBox(new Box3());
    this.refresh();
  }
  refresh(): void {
    this.worldBox.copy(this.localBox);
    if (this.frame) this.worldBox.applyMatrix4(this.frame.matrix);
  }
}

const tmpA = new Vector3(), tmpB = new Vector3(), localPoint = new Vector3(), localDirection = new Vector3();
const quatA = new Quaternion(), quatB = new Quaternion();
const triangle = new Triangle();
const ray = new Ray();
const boxTarget = new Vector3();
const closestInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };

const CELL = 24;
const overlaps = ({ min, max }: Box3, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): boolean =>
  min.x <= maxX && max.x >= minX && min.y <= maxY && max.y >= minY && min.z <= maxZ && max.z >= minZ;

export class World implements PhysicsWorld {
  terrain: TerrainSource | null = null;
  readonly statics: Collider[] = [];
  readonly movers: Collider[] = [];
  private readonly grid = new Map<number, Collider[]>();
  private readonly pool: SurfaceHit[] = Array.from({ length: 24 }, makeHit);
  private readonly result: { count: number; hits: SurfaceHit[] } = { count: 0, hits: [] };
  private readonly scratch = makeHit();
  private readonly candidates: Collider[] = [];
  private stamp = 0;

  add(collider: Collider): Collider {
    if (collider.frame) { this.movers.push(collider); return collider; }
    this.statics.push(collider);
    const box = collider.worldBox;
    for (let i = Math.floor(box.min.x / CELL); i <= Math.floor(box.max.x / CELL); i++)
      for (let j = Math.floor(box.min.z / CELL); j <= Math.floor(box.max.z / CELL); j++) {
        const key = i * 4096 + j;
        const list = this.grid.get(key);
        if (list) list.push(collider); else this.grid.set(key, [collider]);
      }
    return collider;
  }
  remove(collider: Collider): void {
    for (const list of [this.statics, this.movers, ...this.grid.values()]) {
      const index = list.indexOf(collider);
      if (index >= 0) list.splice(index, 1);
    }
  }
  /** Call after frames have advanced each fixed step. */
  refreshMovers(): void { for (const mover of this.movers) mover.refresh(); }

  terrainHeight(x: number, z: number): number { return this.terrain ? this.terrain.height(x, z) : -Infinity; }
  terrainNormal(x: number, z: number, out: Vector3): Vector3 {
    if (!this.terrain) return out.set(0, 1, 0);
    const e = 0.25, t = this.terrain;
    return out.set(t.height(x - e, z) - t.height(x + e, z), 2 * e, t.height(x, z - e) - t.height(x, z + e)).normalize();
  }
  terrainMaterial(x: number, z: number): SurfaceMaterial { return this.terrain?.material(x, z) ?? 'earth'; }
  waterHeight(x: number, z: number): number { return this.terrain?.water(x, z) ?? -Infinity; }

  private gather(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): Collider[] {
    const found = this.candidates, stamp = ++this.stamp; found.length = 0;
    for (let i = Math.floor(minX / CELL); i <= Math.floor(maxX / CELL); i++)
      for (let j = Math.floor(minZ / CELL); j <= Math.floor(maxZ / CELL); j++) {
        const list = this.grid.get(i * 4096 + j);
        if (list) for (const c of list) if (c.stamp !== stamp) { c.stamp = stamp; if (c.enabled && overlaps(c.worldBox, minX, minY, minZ, maxX, maxY, maxZ)) found.push(c); }
      }
    for (const c of this.movers) if (c.enabled && overlaps(c.worldBox, minX, minY, minZ, maxX, maxY, maxZ)) found.push(c);
    return found;
  }

  private describe(c: Collider, faceIndex: number, out: SurfaceHit): void {
    out.frame = c.frame; out.material = c.material; out.grip = c.grip;
    if (c.vertexMaterial || c.vertexGrip) {
      const vertex = c.geometry.index ? c.geometry.index.getX(faceIndex * 3) : faceIndex * 3;
      if (c.vertexMaterial) { out.material = MATERIALS[c.vertexMaterial[vertex]!]!; out.grip = DEFAULT_GRIP[out.material]; }
      if (c.vertexGrip) out.grip = c.vertexGrip[vertex]!;
    }
  }
  private faceNormal(c: Collider, faceIndex: number, out: Vector3): Vector3 {
    const position = c.geometry.attributes.position!, index = c.geometry.index;
    const a = index ? index.getX(faceIndex * 3) : faceIndex * 3;
    const b = index ? index.getX(faceIndex * 3 + 1) : faceIndex * 3 + 1;
    const d = index ? index.getX(faceIndex * 3 + 2) : faceIndex * 3 + 2;
    triangle.a.fromBufferAttribute(position, a); triangle.b.fromBufferAttribute(position, b); triangle.c.fromBufferAttribute(position, d);
    return triangle.getNormal(out);
  }

  /** Closest point on one collider. Sign comes from the face normal, so thin penetrations resolve outward. */
  private closestOn(c: Collider, point: Vector3, maxDistance: number, out: SurfaceHit): boolean {
    localPoint.copy(point);
    if (c.frame) localPoint.applyMatrix4(c.frame.inverse);
    c.localBox.clampPoint(localPoint, boxTarget);
    if (boxTarget.distanceToSquared(localPoint) > maxDistance * maxDistance) return false;
    const info = c.bvh.closestPointToPoint(localPoint, closestInfo as never, 0, maxDistance) as typeof closestInfo | null;
    if (!info || info.distance > maxDistance) return false;
    this.faceNormal(c, info.faceIndex, tmpA);
    tmpB.copy(localPoint).sub(info.point);
    const inside = tmpB.dot(tmpA) < 0;
    const distance = info.distance;
    if (distance > 1e-5) out.normal.copy(tmpB).multiplyScalar((inside ? -1 : 1) / distance); else out.normal.copy(tmpA);
    out.point.copy(info.point);
    out.distance = inside ? -distance : distance;
    this.describe(c, info.faceIndex, out);
    if (c.frame) { out.point.applyMatrix4(c.frame.matrix); out.normal.transformDirection(c.frame.matrix); }
    return true;
  }

  closestSurface(point: Vector3, maxDistance: number, out: SurfaceHit): boolean {
    let best = Infinity;
    const r = maxDistance;
    for (const c of this.gather(point.x - r, point.y - r, point.z - r, point.x + r, point.y + r, point.z + r)) {
      if (this.closestOn(c, point, Math.min(maxDistance, best), this.scratch) && Math.abs(this.scratch.distance) < best) {
        best = Math.abs(this.scratch.distance);
        copyHit(this.scratch, out);
      }
    }
    if (this.terrainContact(point, this.scratch) && Math.abs(this.scratch.distance) < Math.min(best, maxDistance)) {
      best = Math.abs(this.scratch.distance);
      copyHit(this.scratch, out);
    }
    return best <= maxDistance;
  }

  private terrainContact(point: Vector3, out: SurfaceHit): boolean {
    if (!this.terrain) return false;
    const height = this.terrain.height(point.x, point.z);
    this.terrainNormal(point.x, point.z, out.normal);
    out.distance = (point.y - height) * out.normal.y;
    out.point.copy(point).addScaledVector(out.normal, -out.distance);
    out.material = this.terrain.material(point.x, point.z);
    out.grip = DEFAULT_GRIP[out.material];
    out.frame = null;
    return true;
  }

  sphereContacts(centre: Vector3, radius: number, margin: number): { count: number; hits: SurfaceHit[] } {
    const reach = radius + margin;
    let count = 0;
    const list = this.gather(centre.x - reach, centre.y - reach, centre.z - reach, centre.x + reach, centre.y + reach, centre.z + reach);
    for (const c of list) {
      if (count >= this.pool.length - 1) break;
      const hit = this.pool[count]!;
      if (this.closestOn(c, centre, reach, hit)) { hit.distance -= radius; count++; }
    }
    const hit = this.pool[count]!;
    if (this.terrainContact(centre, hit) && hit.distance <= reach) { hit.distance -= radius; count++; }
    const hits = this.result.hits; hits.length = 0;
    for (let i = 0; i < count; i++) hits.push(this.pool[i]!);
    hits.sort((a, b) => a.distance - b.distance);
    this.result.count = count;
    return this.result;
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, out: SurfaceHit): boolean {
    let best = maxDistance, found = false;
    const ex = origin.x + direction.x * maxDistance, ey = origin.y + direction.y * maxDistance, ez = origin.z + direction.z * maxDistance;
    const list = this.gather(Math.min(origin.x, ex), Math.min(origin.y, ey), Math.min(origin.z, ez), Math.max(origin.x, ex), Math.max(origin.y, ey), Math.max(origin.z, ez));
    for (const c of list) {
      localPoint.copy(origin); localDirection.copy(direction);
      if (c.frame) { localPoint.applyMatrix4(c.frame.inverse); localDirection.transformDirection(c.frame.inverse); }
      ray.origin.copy(localPoint); ray.direction.copy(localDirection);
      if (!ray.intersectBox(c.localBox, boxTarget)) continue;
      const hit = c.bvh.raycastFirst(ray, 0 as never, 0, best);
      if (!hit || hit.distance > best) continue;
      best = hit.distance; found = true;
      this.faceNormal(c, hit.faceIndex!, out.normal);
      this.describe(c, hit.faceIndex!, out);
      if (c.frame) out.normal.transformDirection(c.frame.matrix);
    }
    if (this.terrain) {
      const t = this.raycastTerrain(origin, direction, best);
      if (t >= 0) {
        best = t; found = true;
        const x = origin.x + direction.x * t, z = origin.z + direction.z * t;
        this.terrainNormal(x, z, out.normal);
        out.material = this.terrain.material(x, z); out.grip = DEFAULT_GRIP[out.material]; out.frame = null;
      }
    }
    if (found) { out.distance = best; out.point.copy(origin).addScaledVector(direction, best); }
    return found;
  }

  private raycastTerrain(o: Vector3, d: Vector3, max: number): number {
    const terrain = this.terrain!;
    let previous = 0, previousGap = o.y - terrain.height(o.x, o.z);
    if (previousGap < 0) return -1;
    let t = 0;
    while (t < max) {
      t = Math.min(max, t + Math.max(0.25, previousGap * 0.5));
      const gap = o.y + d.y * t - terrain.height(o.x + d.x * t, o.z + d.z * t);
      if (gap < 0) {
        let lo = previous, hi = t;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          if (o.y + d.y * mid - terrain.height(o.x + d.x * mid, o.z + d.z * mid) < 0) hi = mid; else lo = mid;
        }
        return hi;
      }
      previous = t; previousGap = gap;
    }
    return -1;
  }
}
