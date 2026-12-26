/**
 * Rigid bodies for debris. One flat Float64Array per system, warm-started sequential impulses, speculative contacts for
 * continuous collision, split impulses for overlap (so pushing out never adds kinetic energy).
 *
 * Small pieces are advanced at 1/60 s, half of them on each 1/120 s step, and only collide with the world. Pieces with a
 * bounding radius over PAIR_RADIUS run at 1/120 s and also collide with each other.
 *
 * Hot functions take and return integers only. V8 boxes every float that crosses a call it does not inline, which would be
 * hundreds of kilobytes of garbage per step, so floats travel through the typed arrays (`scratch` for loose values).
 * Math.hypot also allocates there and is slow, so the step uses Math.sqrt.
 */
import type { Quaternion, Vector3 } from 'three';
import { Matrix4, Vector3 as Vec3 } from 'three';
import type { MovingFrame, PhysicsWorld, SurfaceHit } from '../../contracts';
import { Frame, makeHit } from '../../physics/world';
import { MAX_PLANES, MAX_POINTS, pieceShapes, type PieceShape } from './shapes';

export const GRAVITY = 9.81;
/** Bounding radius from which bodies collide with each other. */
export const PAIR_RADIUS = 0.6;
const SMALL_RADIUS = 0.35;
const SLOP = 0.004;
const MAX_PUSH_SPEED = 3;
/** Overlapping bodies part gently: a fast push would lift whatever lies on top. */
const MAX_PAIR_PUSH_SPEED = 0.8;
/**
 * A moving frame has no mass, so a piece caught between it and the ground would build up impulses without limit and shoot
 * out on release. Its push is capped at this many times the weight of the piece; beyond that the piece just sinks in.
 */
const FRAME_LOAD = 25;
const RESTITUTION_SPEED = 0.7;
const WAKE_SPEED = 0.25;
const LOWEST = -2000;

/** Values of DebrisBodies.state. */
export const FREE = 0, AWAKE = 1, ASLEEP = 2, KINEMATIC = 3;

/** Frame that follows a debris body or structure. Bodies big enough for pair contacts skip frames that have a body. */
export class DebrisFrame extends Frame { bodyId = -1; }

/** Render data of one piece type. Matrices are column-major 4x4, world space, including scale. */
export interface PieceBatch {
  readonly geometryKey: string;
  readonly geometry: PieceShape['geometry'];
  count: number;
  /** Interpolated transform for this rendered frame. */
  readonly matrices: Float32Array;
  /** Transform of the same piece in the previously rendered frame (for motion vectors), in the same slot. */
  readonly previousMatrices: Float32Array;
  /** False when nothing in the batch differs from the last call: the upload can be skipped. */
  changed: boolean;
}

export type DebrisEventKind = 'impact' | 'splash';
export interface DebrisEvent { kind: DebrisEventKind; position: Vector3; /** m/s */ speed: number; mass: number; radius: number }
export interface Danger { position: Vector3; velocity: Vector3; speed: number; mass: number; radius: number }

// Offsets into the per-body record.
const X = 0, Q = 3, V = 7, W = 10, X0 = 13, Q0 = 16, INV_M = 20, INV_I = 21, SCALE = 24, RADIUS = 27, FRICTION = 28,
  RESTITUTION = 29, MASS = 30, QUIET = 31, CONTACT_TIME = 32, AGE = 33, BREAK_SPEED = 34, LIFE = 35, FADE = 36, R = 37, WI = 46,
  PV = 52, PW = 55, COOLDOWN = 58, WET = 59, GHOST = 60, ROLLING = 61, THIN = 62, CLEAR = 63, STEP = 64, PHASE = 65,
  DENSITY = 66, HALF = 67, LOAD = 70, IMPACT = 71, FULL_RATE = 72, EXPENDABLE = 73, PLANE_AGE = 74, ENERGY = 75, KINETIC = 76, SOLITARY = 77, STRIDE = 78;

// Offsets into a contact record.
const RA = 0, RB = 3, N = 6, T1 = 9, T2 = 12, MN = 15, M1 = 16, M2 = 17, LN = 18, L1 = 19, L2 = 20, LP = 21, SN = 22, S1 = 23,
  S2 = 24, GAP = 25, PUSH = 26, VN0 = 27, MU = 28, REST = 29, CA = 30, IA = 39, CB = 48, IB = 57, CAP = 66, CONTACT_STRIDE = 67;

// Offsets into `scratch`.
const GN = 0, GROUND = 3, GAP_A = 4, GAP_B = 5, AXIS = 6, BEST = 9, PAIR_N = 10, CLOSING = 13, POINT = 14, PAIR_GAP = 17, MID = 18;

const PLANES_PER_BODY = 4; // three from sphereContacts, one from the sweep
const PLANE = 8; // n, d, surface velocity, moving flag
const SWEEP_SLOT = 3;
const MAX_CONTACTS = 9000;
const SLOTS = MAX_POINTS * 2;
const PAIR_TABLE = 8192;
const GRID_BUCKETS = 2048, GRID_CELL = 4, GRID_ENTRIES = 12000;
const EVENT_CAPACITY = 128;

const probe = new Vec3(), direction = new Vec3(), normalOut = new Vec3(), velocityOut = new Vec3();

export class DebrisBodies {
  readonly shapes: readonly PieceShape[] = pieceShapes();
  readonly capacity: number;
  readonly state: Uint8Array;
  readonly shapeOf: Uint8Array;
  /** Counters of the last step, except recycled and lost, which add up. */
  readonly stats = { awake: 0, asleep: 0, contacts: 0, pairs: 0, recycled: 0, lost: 0 };
  readonly events: DebrisEvent[] = Array.from({ length: EVENT_CAPACITY }, () => ({ kind: 'impact' as DebrisEventKind, position: new Vec3(), speed: 0, mass: 0, radius: 0 }));
  /** Events since the last clearEvents(). */
  eventCount = 0;
  /** Called after a step for each body with a breakSpeed that hit harder than that. The body still exists. */
  onBreak: ((id: number, impactSpeed: number) => void) | null = null;
  readonly batches: PieceBatch[];

  private readonly b: Float64Array;
  private readonly warm: Float32Array;
  private readonly planes: Float64Array;
  private readonly planeCount: Uint8Array;
  private readonly supports: (MovingFrame | null)[];
  private readonly facePlanes: Float64Array; // local, scaled
  private readonly worldPoints: Float64Array;
  private readonly c = new Float64Array(MAX_CONTACTS * CONTACT_STRIDE);
  private readonly contactA = new Int32Array(MAX_CONTACTS);
  private readonly contactB = new Int32Array(MAX_CONTACTS);
  private readonly contactKey = new Int32Array(MAX_CONTACTS);
  private readonly scratch = new Float64Array(24);
  private contactCount = 0;
  private readonly large: Int32Array;
  private largeCount = 0;
  private readonly free: Int32Array;
  private freeCount: number;
  private pairKeys = new Int32Array(PAIR_TABLE);
  private pairValues = new Float32Array(PAIR_TABLE * 3);
  private oldPairKeys = new Int32Array(PAIR_TABLE);
  private oldPairValues = new Float32Array(PAIR_TABLE * 3);
  private pairStored = 0;
  private readonly gridHead = new Int32Array(GRID_BUCKETS);
  private readonly gridNext = new Int32Array(GRID_ENTRIES);
  private readonly gridBody = new Int32Array(GRID_ENTRIES);
  private readonly gridKey = new Int32Array(GRID_ENTRIES);
  private readonly cellMin: Int32Array;
  private readonly cellMax: Int32Array;
  private readonly breaking: Int32Array;
  private breakingCount = 0;
  private readonly lastMatrix: Float32Array;
  private readonly rendered: Uint8Array;
  /** Bodies drawn by somebody else: simulated, but given a zero-size instance. */
  private readonly hidden: Uint8Array;
  private readonly dirty: Uint8Array;
  private readonly danger: Danger = { position: new Vec3(), velocity: new Vec3(), speed: 0, mass: 0, radius: 0 };
  private readonly rayHit: SurfaceHit = makeHit();
  private tick = 0;
  private dt = 1 / 120;

  constructor(readonly world: PhysicsWorld, capacity = 600) {
    if (capacity > 1000) throw new Error('pair keys allow at most 1000 bodies');
    this.capacity = capacity;
    this.b = new Float64Array(capacity * STRIDE); this.hidden = new Uint8Array(capacity);
    this.state = new Uint8Array(capacity); this.shapeOf = new Uint8Array(capacity);
    this.warm = new Float32Array(capacity * SLOTS * 3);
    this.planes = new Float64Array(capacity * PLANES_PER_BODY * PLANE);
    this.planeCount = new Uint8Array(capacity * 2); // [sphere planes, sweep plane lifetime]
    this.supports = Array.from({ length: capacity }, () => null);
    this.facePlanes = new Float64Array(capacity * MAX_PLANES * 4);
    this.worldPoints = new Float64Array(capacity * MAX_POINTS * 3);
    this.large = new Int32Array(capacity); this.breaking = new Int32Array(capacity);
    this.cellMin = new Int32Array(capacity * 3); this.cellMax = new Int32Array(capacity * 3);
    this.free = new Int32Array(capacity); this.freeCount = capacity;
    for (let i = 0; i < capacity; i++) this.free[i] = capacity - 1 - i;
    this.lastMatrix = new Float32Array(capacity * 16); this.rendered = new Uint8Array(capacity);
    this.dirty = new Uint8Array(this.shapes.length).fill(1);
    this.batches = this.shapes.map((shape) => ({
      geometryKey: shape.key, geometry: shape.geometry, count: 0, changed: false,
      matrices: new Float32Array(capacity * 16), previousMatrices: new Float32Array(capacity * 16),
    }));
  }

  // ---------------------------------------------------------------- creation

  /**
   * Adds a body of the given full size in metres (along the piece's own axes). Returns its id, or -1 when full and
   * nothing expendable can be recycled. Ids are reused: owners must release their body before forgetting it.
   */
  spawn(shape: number, position: Vector3, rotation: Quaternion, sizeX: number, sizeY: number, sizeZ: number, density = 2300): number {
    if (this.freeCount === 0 && !this.recycle()) return -1;
    const id = this.free[--this.freeCount]!, b = this.b, o = id * STRIDE, def = this.shapes[shape]!;
    b.fill(0, o, o + STRIDE);
    this.warm.fill(0, id * SLOTS * 3, (id + 1) * SLOTS * 3);
    this.planeCount[id * 2] = 0; this.planeCount[id * 2 + 1] = 0; this.supports[id] = null;
    this.shapeOf[id] = shape; this.state[id] = AWAKE; this.rendered[id] = 0; this.hidden[id] = 0; this.dirty[shape] = 1;
    b[o + X] = position.x; b[o + X + 1] = position.y; b[o + X + 2] = position.z;
    b[o + Q] = rotation.x; b[o + Q + 1] = rotation.y; b[o + Q + 2] = rotation.z; b[o + Q + 3] = rotation.w;
    const sx = sizeX / def.extent[0], sy = sizeY / def.extent[1], sz = sizeZ / def.extent[2];
    b[o + SCALE] = sx; b[o + SCALE + 1] = sy; b[o + SCALE + 2] = sz;
    b[o + HALF] = sizeX / 2; b[o + HALF + 1] = sizeY / 2; b[o + HALF + 2] = sizeZ / 2;
    const mass = density * def.volume * sx * sy * sz;
    const mx = def.moments[0] * sx * sx, my = def.moments[1] * sy * sy, mz = def.moments[2] * sz * sz;
    b[o + MASS] = mass; b[o + INV_M] = 1 / mass; b[o + DENSITY] = density;
    b[o + INV_I] = 1 / (mass * (my + mz)); b[o + INV_I + 1] = 1 / (mass * (mx + mz)); b[o + INV_I + 2] = 1 / (mass * (mx + my));
    let radius = 0;
    for (let p = 0; p < def.points.length; p += 3) radius = Math.max(radius, Math.hypot(def.points[p]! * sx, def.points[p + 1]! * sy, def.points[p + 2]! * sz));
    b[o + RADIUS] = radius; b[o + THIN] = Math.min(sizeX, sizeY, sizeZ) / 2;
    b[o + FRICTION] = 0.65; b[o + RESTITUTION] = 0.15; b[o + ROLLING] = 0.05; b[o + LIFE] = Infinity; b[o + FADE] = 1;
    for (let p = 0, f = id * MAX_PLANES * 4; p < def.planes.length; p += 4, f += 4) {
      const nx = def.planes[p]! / sx, ny = def.planes[p + 1]! / sy, nz = def.planes[p + 2]! / sz, l = Math.hypot(nx, ny, nz);
      this.facePlanes[f] = nx / l; this.facePlanes[f + 1] = ny / l; this.facePlanes[f + 2] = nz / l; this.facePlanes[f + 3] = def.planes[p + 3]! / l;
    }
    this.savePrevious(o); this.updateRotation(o); this.updatePoints(id);
    return id;
  }

  /** Drops the least noticeable expendable body: asleep before awake, small and old first. */
  private recycle(): boolean {
    let best = -1, bestScore = -Infinity;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * STRIDE;
      if (this.state[i] === FREE || this.b[o + EXPENDABLE] === 0) continue;
      const score = (this.state[i] === ASLEEP ? 1000 : 0) + Math.min(60, this.b[o + AGE]!) - this.b[o + RADIUS]! * 200;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return false;
    this.release(best); this.stats.recycled++;
    return true;
  }

  release(id: number): void {
    if (this.state[id] === FREE) return;
    const o = id * STRIDE, wasLarge = this.b[o + RADIUS]! >= PAIR_RADIUS;
    this.state[id] = FREE; this.supports[id] = null; this.free[this.freeCount++] = id; this.dirty[this.shapeOf[id]!] = 1;
    if (wasLarge) this.wakeNear(this.b[o]!, this.b[o + 1]!, this.b[o + 2]!, this.b[o + RADIUS]! + 0.5);
  }
  /** Drops all loose debris. Bodies that belong to a structure stay, because their owner still holds the id. */
  clearExpendable(): void {
    for (let i = 0; i < this.capacity; i++) if (this.b[i * STRIDE + EXPENDABLE] !== 0) this.release(i);
    this.eventCount = 0;
  }
  /** A body that left the world or went non-finite. Owned ids must stay valid, so those are parked where they last were. */
  private lose(i: number, o: number): void {
    this.stats.lost++;
    if (this.b[o + EXPENDABLE] !== 0) { this.release(i); return; }
    const b = this.b;
    for (let k = 0; k < 7; k++) b[o + k] = b[o + X0 + k]!;
    b.fill(0, o + V, o + V + 6); b.fill(0, o + PV, o + PV + 6);
    this.updateRotation(o); this.updatePoints(i); this.state[i] = ASLEEP;
  }

  setVelocity(id: number, linear: Vector3, angular: Vector3): void {
    const b = this.b, o = id * STRIDE;
    b[o + V] = linear.x; b[o + V + 1] = linear.y; b[o + V + 2] = linear.z;
    b[o + W] = angular.x; b[o + W + 1] = angular.y; b[o + W + 2] = angular.z;
    this.wake(id);
  }
  setMaterial(id: number, friction: number, restitution: number, rolling: number): void {
    const b = this.b, o = id * STRIDE;
    b[o + FRICTION] = friction; b[o + RESTITUTION] = restitution; b[o + ROLLING] = rolling;
  }
  /** Seconds after falling asleep until the piece shrinks away. Such bodies may also be recycled when the pool is full. */
  setExpendable(id: number, restSeconds: number): void { const o = id * STRIDE; this.b[o + LIFE] = restSeconds; this.b[o + EXPENDABLE] = 1; }
  setBreakSpeed(id: number, speed: number): void { this.b[id * STRIDE + BREAK_SPEED] = speed; }
  /** Ignore colliders (not terrain) for a moment, for pieces born inside the part they fall off. */
  setGhost(id: number, seconds: number): void { this.b[id * STRIDE + GHOST] = seconds; }

  /** Ignore other bodies for a moment, so packed masonry can come apart instead of locking. */
  setSolitary(id: number, seconds: number): void { this.b[id * STRIDE + SOLITARY] = seconds; }

  setHidden(id: number, hidden: boolean): void { this.hidden[id] = +hidden; this.dirty[this.shapeOf[id]!] = 2; this.rendered[id] = 0; }
  /** Pose without scale as of the last writeMatrices, interpolated for the rendered frame. */
  renderMatrix(id: number, out: Matrix4): Matrix4 {
    const m = this.lastMatrix, k = id * 16, e = out.elements;
    for (let c = 0; c < 3; c++) { const x = m[k + c * 4]!, y = m[k + c * 4 + 1]!, z = m[k + c * 4 + 2]!, l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1); e[c * 4] = x * l; e[c * 4 + 1] = y * l; e[c * 4 + 2] = z * l; e[c * 4 + 3] = 0; }
    e[12] = m[k + 12]!; e[13] = m[k + 13]!; e[14] = m[k + 14]!; e[15] = 1; return out;
  }

  /** Hold a body in place; it takes no part in the simulation until release or makeDynamic. */
  makeKinematic(id: number): void {
    this.state[id] = KINEMATIC;
    this.b.fill(0, id * STRIDE + V, id * STRIDE + V + 6);
  }
  /** Move a kinematic body for this fixed step. */
  setPose(id: number, position: Vector3, rotation: Quaternion): void {
    const b = this.b, o = id * STRIDE;
    b[o] = position.x; b[o + 1] = position.y; b[o + 2] = position.z;
    b[o + Q] = rotation.x; b[o + Q + 1] = rotation.y; b[o + Q + 2] = rotation.z; b[o + Q + 3] = rotation.w;
    this.dirty[this.shapeOf[id]!] = 1;
  }
  makeDynamic(id: number, linear: Vector3, angular: Vector3): void {
    this.state[id] = AWAKE;
    this.updateRotation(id * STRIDE); this.updatePoints(id);
    this.setVelocity(id, linear, angular);
  }

  // ---------------------------------------------------------------- queries

  mass(id: number): number { return this.b[id * STRIDE + MASS]!; }
  radius(id: number): number { return this.b[id * STRIDE + RADIUS]!; }
  age(id: number): number { return this.b[id * STRIDE + AGE]!; }
  isAsleep(id: number): boolean { return this.state[id] === ASLEEP; }
  getPosition(id: number, out: Vector3): Vector3 { const o = id * STRIDE; return out.set(this.b[o]!, this.b[o + 1]!, this.b[o + 2]!); }
  getQuaternion(id: number, out: Quaternion): Quaternion { const b = this.b, o = id * STRIDE + Q; return out.set(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!); }
  getVelocity(id: number, out: Vector3): Vector3 { const b = this.b, o = id * STRIDE + V; return out.set(b[o]!, b[o + 1]!, b[o + 2]!); }
  getAngularVelocity(id: number, out: Vector3): Vector3 { const b = this.b, o = id * STRIDE + W; return out.set(b[o]!, b[o + 1]!, b[o + 2]!); }
  getSize(id: number, out: Vector3): Vector3 { const b = this.b, o = id * STRIDE + HALF; return out.set(b[o]! * 2, b[o + 1]! * 2, b[o + 2]! * 2); }
  /** Rigid transform without scale, for collider frames. */
  getMatrix(id: number, out: Matrix4): Matrix4 {
    const b = this.b, o = id * STRIDE, r = o + R;
    return out.set(
      b[r]!, b[r + 1]!, b[r + 2]!, b[o]!, b[r + 3]!, b[r + 4]!, b[r + 5]!, b[o + 1]!,
      b[r + 6]!, b[r + 7]!, b[r + 8]!, b[o + 2]!, 0, 0, 0, 1);
  }
  /** Lowest corner, world y. */
  lowestPoint(id: number): number {
    this.updateRotation(id * STRIDE); this.updatePoints(id);
    let low = Infinity;
    const count = this.shapes[this.shapeOf[id]!]!.points.length, base = id * MAX_POINTS * 3;
    for (let p = 0; p < count; p += 3) low = Math.min(low, this.worldPoints[base + p + 1]!);
    return low;
  }
  /** Kinetic plus potential energy (y = 0) in joules. */
  energy(id: number): number { const o = id * STRIDE; this.kinetic(o); return this.b[o + KINETIC]! + this.b[o + MASS]! * GRAVITY * this.b[o + 1]!; }

  /** Fastest awake body heavier than minimumMass whose bounding sphere comes within `radius`. The result is reused. */
  dangerous(position: Vector3, radius: number, minimumMass = 30, minimumSpeed = 2.5): Danger | null {
    const b = this.b; let best = -1, bestSpeed = minimumSpeed * minimumSpeed;
    for (let i = 0; i < this.capacity; i++) {
      if (this.state[i] !== AWAKE) continue;
      const o = i * STRIDE;
      if (b[o + MASS]! < minimumMass) continue;
      const reach = radius + b[o + RADIUS]!, dx = b[o]! - position.x, dy = b[o + 1]! - position.y, dz = b[o + 2]! - position.z;
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
      const speed = b[o + V]! ** 2 + b[o + V + 1]! ** 2 + b[o + V + 2]! ** 2;
      if (speed > bestSpeed && this.distanceTo(i, position) <= radius) { bestSpeed = speed; best = i; }
    }
    if (best < 0) return null;
    const out = this.danger, o = best * STRIDE;
    this.getPosition(best, out.position); this.getVelocity(best, out.velocity);
    out.speed = Math.sqrt(bestSpeed); out.mass = b[o + MASS]!; out.radius = b[o + RADIUS]!;
    return out;
  }
  /** Distance from a point to the body's oriented box. */
  private distanceTo(id: number, p: Vector3): number {
    const b = this.b, o = id * STRIDE, r = o + R, x = p.x - b[o]!, y = p.y - b[o + 1]!, z = p.z - b[o + 2]!;
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const gap = Math.abs(x * b[r + k]! + y * b[r + 3 + k]! + z * b[r + 6 + k]!) - b[o + HALF + k]!;
      if (gap > 0) sum += gap * gap;
    }
    return Math.sqrt(sum);
  }

  // ---------------------------------------------------------------- disturbance

  wake(id: number): void {
    if (this.state[id] === ASLEEP) this.state[id] = AWAKE;
    const o = id * STRIDE; this.b[o + QUIET] = 0; this.b[o + CONTACT_TIME] = 0;
    this.b[o + PLANE_AGE] = 0; this.b[o + CLEAR] = 0;
  }
  wakeNear(x: number, y: number, z: number, radius: number): void {
    const b = this.b;
    for (let i = 0; i < this.capacity; i++) {
      if (this.state[i] !== ASLEEP) continue;
      const o = i * STRIDE, reach = radius + b[o + RADIUS]!;
      if ((b[o]! - x) ** 2 + (b[o + 1]! - y) ** 2 + (b[o + 2]! - z) ** 2 < reach * reach) this.wake(i);
    }
  }
  /** Impulse in N s at a world point. */
  applyImpulse(id: number, point: Vector3, impulse: Vector3): void {
    if (this.state[id] !== AWAKE && this.state[id] !== ASLEEP) return;
    const b = this.b, o = id * STRIDE;
    this.updateRotation(o); this.wake(id);
    const m = b[o + INV_M]!, rx = point.x - b[o]!, ry = point.y - b[o + 1]!, rz = point.z - b[o + 2]!;
    b[o + V]! += impulse.x * m; b[o + V + 1]! += impulse.y * m; b[o + V + 2]! += impulse.z * m;
    const tx = ry * impulse.z - rz * impulse.y, ty = rz * impulse.x - rx * impulse.z, tz = rx * impulse.y - ry * impulse.x, i = o + WI;
    b[o + W]! += b[i]! * tx + b[i + 1]! * ty + b[i + 2]! * tz;
    b[o + W + 1]! += b[i + 1]! * tx + b[i + 3]! * ty + b[i + 4]! * tz;
    b[o + W + 2]! += b[i + 2]! * tx + b[i + 4]! * ty + b[i + 5]! * tz;
  }
  /** Radial shove. `speed` is the change for a light body at the centre; heavier than `referenceMass` moves less. */
  blast(centre: Vector3, radius: number, speed: number, lift = 0.5, referenceMass = 40): void {
    const b = this.b;
    for (let i = 0; i < this.capacity; i++) {
      if (this.state[i] !== AWAKE && this.state[i] !== ASLEEP) continue;
      const o = i * STRIDE, dx = b[o]! - centre.x, dy = b[o + 1]! - centre.y, dz = b[o + 2]! - centre.z, distance = Math.hypot(dx, dy, dz);
      if (distance > radius) continue;
      const change = speed * (1 - distance / radius) * Math.min(1, Math.cbrt(referenceMass / b[o + MASS]!));
      if (change < 0.2) continue;
      const flat = change / Math.max(0.3, Math.hypot(dx, dz));
      this.wake(i);
      b[o + V]! += dx * flat; b[o + V + 1]! += change * lift; b[o + V + 2]! += dz * flat;
    }
  }

  // ---------------------------------------------------------------- step

  /** Advance one fixed step (1/120 s). */
  step(dt: number): void {
    const b = this.b, state = this.state, stats = this.stats;
    this.tick++; this.dt = dt; this.largeCount = 0; this.breakingCount = 0;
    stats.awake = 0; stats.asleep = 0; stats.contacts = 0; stats.pairs = 0;
    let awakeLarge = 0;
    for (let i = 0; i < this.capacity; i++) {
      const s = state[i]!;
      if (s === FREE) continue;
      const o = i * STRIDE;
      if (s === KINEMATIC) { this.savePrevious(o); b[o + PHASE] = 2; continue; }
      const isLarge = b[o + RADIUS]! >= PAIR_RADIUS;
      if (s === ASLEEP) {
        this.rest(i, o);
        if (state[i] === FREE) continue;
        if (state[i] === ASLEEP) { stats.asleep++; if (isLarge) this.large[this.largeCount++] = i; continue; }
      }
      stats.awake++;
      if (isLarge) {
        b[o + STEP] = dt; b[o + PHASE] = 2; this.large[this.largeCount++] = i; awakeLarge++;
        continue;
      }
      if (b[o + FULL_RATE] === 0) {
        if (((this.tick ^ i) & 1) !== 0) { b[o + PHASE] = 2; continue; }
        b[o + STEP] = dt * 2; b[o + PHASE] = 1;
      } else { b[o + STEP] = dt; b[o + PHASE] = 2; }
      this.contactCount = 0;
      this.predict(i, o);
      this.worldContacts(i, o);
      if (this.contactCount > 0) { this.solve(0, this.contactCount, this.contactCount > 1 ? 5 : 2); stats.contacts += this.contactCount; }
      this.harvest(0, this.contactCount);
      this.integrate(i, o);
    }
    if (awakeLarge > 0) {
      this.contactCount = 0;
      const list = this.large, count = this.largeCount;
      for (let k = 0; k < count; k++) { const i = list[k]!; if (state[i] === AWAKE) this.predict(i, i * STRIDE); }
      const swapKeys = this.oldPairKeys, swapValues = this.oldPairValues;
      this.oldPairKeys = this.pairKeys; this.oldPairValues = this.pairValues; this.pairKeys = swapKeys; this.pairValues = swapValues;
      this.pairKeys.fill(0); this.pairStored = 0;
      this.pairContacts();
      const pairEnd = this.contactCount;
      for (let k = 0; k < count; k++) {
        const i = list[k]!;
        // A body woken by a neighbour this step joins the solver on the next one.
        if (state[i] === AWAKE && b[i * STRIDE + STEP]! > 0) this.worldContacts(i, i * STRIDE);
      }
      if (this.contactCount > 0) this.solve(0, this.contactCount, pairEnd > 0 ? 12 : 6);
      stats.contacts += this.contactCount;
      this.harvest(0, this.contactCount);
      for (let k = 0; k < count; k++) { const i = list[k]!; if (state[i] === AWAKE && b[i * STRIDE + STEP]! > 0) this.integrate(i, i * STRIDE); }
      for (let k = 0; k < count; k++) b[list[k]! * STRIDE + STEP] = 0;
    }
    const breaking = this.breakingCount;
    for (let k = 0; k < breaking; k++) {
      const i = this.breaking[k]!;
      if (state[i] !== FREE) this.onBreak?.(i, b[i * STRIDE + IMPACT]!);
    }
  }

  private savePrevious(o: number): void { const b = this.b; for (let k = 0; k < 7; k++) b[o + X0 + k] = b[o + k]!; }

  private rest(i: number, o: number): void {
    const b = this.b, dt = this.dt, support = this.supports[i];
    if (support) {
      support.velocityAt(this.getPosition(i, probe), velocityOut);
      if (velocityOut.lengthSq() > 0.0025) { this.wake(i); return; }
    }
    b[o + AGE]! += dt; b[o + PHASE] = 2;
    if (b[o + LIFE] !== Infinity) {
      b[o + LIFE]! -= dt;
      if (b[o + LIFE]! < 0) {
        b[o + FADE] = 1 + b[o + LIFE]! / 1.5; this.dirty[this.shapeOf[i]!] = 1;
        if (b[o + FADE]! <= 0.02) this.release(i);
      }
    }
  }

  private updateRotation(o: number): void {
    const b = this.b, x = b[o + Q]!, y = b[o + Q + 1]!, z = b[o + Q + 2]!, w = b[o + Q + 3]!;
    const r0 = 1 - 2 * (y * y + z * z), r1 = 2 * (x * y - w * z), r2 = 2 * (x * z + w * y);
    const r3 = 2 * (x * y + w * z), r4 = 1 - 2 * (x * x + z * z), r5 = 2 * (y * z - w * x);
    const r6 = 2 * (x * z - w * y), r7 = 2 * (y * z + w * x), r8 = 1 - 2 * (x * x + y * y);
    const r = o + R; b[r] = r0; b[r + 1] = r1; b[r + 2] = r2; b[r + 3] = r3; b[r + 4] = r4; b[r + 5] = r5; b[r + 6] = r6; b[r + 7] = r7; b[r + 8] = r8;
    const a = b[o + INV_I]!, c = b[o + INV_I + 1]!, d = b[o + INV_I + 2]!, i = o + WI;
    b[i] = r0 * r0 * a + r1 * r1 * c + r2 * r2 * d; b[i + 1] = r0 * r3 * a + r1 * r4 * c + r2 * r5 * d; b[i + 2] = r0 * r6 * a + r1 * r7 * c + r2 * r8 * d;
    b[i + 3] = r3 * r3 * a + r4 * r4 * c + r5 * r5 * d; b[i + 4] = r3 * r6 * a + r4 * r7 * c + r5 * r8 * d; b[i + 5] = r6 * r6 * a + r7 * r7 * c + r8 * r8 * d;
  }

  private updatePoints(i: number): void {
    const b = this.b, o = i * STRIDE, r = o + R, points = this.shapes[this.shapeOf[i]!]!.points, out = this.worldPoints;
    const sx = b[o + SCALE]!, sy = b[o + SCALE + 1]!, sz = b[o + SCALE + 2]!, px = b[o]!, py = b[o + 1]!, pz = b[o + 2]!;
    for (let p = 0, w = i * MAX_POINTS * 3; p < points.length; p += 3, w += 3) {
      const x = points[p]! * sx, y = points[p + 1]! * sy, z = points[p + 2]! * sz;
      out[w] = px + b[r]! * x + b[r + 1]! * y + b[r + 2]! * z;
      out[w + 1] = py + b[r + 3]! * x + b[r + 4]! * y + b[r + 5]! * z;
      out[w + 2] = pz + b[r + 6]! * x + b[r + 7]! * y + b[r + 8]! * z;
    }
  }

  private kinetic(o: number): void {
    const b = this.b, r = o + R, wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!;
    const lx = b[r]! * wx + b[r + 3]! * wy + b[r + 6]! * wz, ly = b[r + 1]! * wx + b[r + 4]! * wy + b[r + 7]! * wz, lz = b[r + 2]! * wx + b[r + 5]! * wy + b[r + 8]! * wz;
    b[o + KINETIC] = 0.5 * b[o + MASS]! * (b[o + V]! ** 2 + b[o + V + 1]! ** 2 + b[o + V + 2]! ** 2)
      + 0.5 * (lx * lx / b[o + INV_I]! + ly * ly / b[o + INV_I + 1]! + lz * lz / b[o + INV_I + 2]!);
  }

  /** Gravity, water and gyroscopic torque; then the pose-dependent caches. */
  private predict(i: number, o: number): void {
    const b = this.b, h = b[o + STEP]!, radius = b[o + RADIUS]!;
    this.savePrevious(o);
    b[o + AGE]! += h; b[o + LOAD] = 0; b[o + IMPACT] = 0;
    if (b[o + GHOST]! > 0) b[o + GHOST]! -= h;
    if (b[o + SOLITARY]! > 0) b[o + SOLITARY]! -= h;
    if (b[o + COOLDOWN]! > 0) b[o + COOLDOWN]! -= h;
    let gravity = GRAVITY;
    const water = this.world.waterHeight(b[o]!, b[o + 2]!), depth = water - (b[o + 1]! - radius);
    if (depth > 0) {
      const under = Math.min(1, depth / (2 * radius));
      const speed = Math.sqrt(b[o + V]! * b[o + V]! + b[o + V + 1]! * b[o + V + 1]! + b[o + V + 2]! * b[o + V + 2]!);
      if (b[o + WET] === 0) {
        b[o + WET] = 1;
        if (b[o + V + 1]! < -1.2) this.emit('splash', b[o]!, water, b[o + 2]!, speed, b[o + MASS]!, radius);
      }
      gravity *= 1 - under * Math.min(1, 1000 / b[o + DENSITY]!);
      // Quadratic drag, written implicitly so it can only slow the body: k = rho Cd A / 2m.
      const k = (1000 * 1.0 * Math.PI * radius * radius * 0.5 * under) / b[o + MASS]!;
      const slow = 1 / (1 + (k * speed + 0.6 * under) * h);
      b[o + V]! *= slow; b[o + V + 1]! *= slow; b[o + V + 2]! *= slow;
      const spin = 1 / (1 + (k * radius * Math.sqrt(b[o + W]! * b[o + W]! + b[o + W + 1]! * b[o + W + 1]! + b[o + W + 2]! * b[o + W + 2]!) + 1.5 * under) * h);
      b[o + W]! *= spin; b[o + W + 1]! *= spin; b[o + W + 2]! *= spin;
    } else b[o + WET] = 0;
    b[o + V + 1]! -= gravity * h;
    this.updateRotation(o);

    // Euler's equations in the body frame, then rescaled so rotational energy is exactly kept.
    let wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!;
    if (wx * wx + wy * wy + wz * wz > 0.25) {
      const r = o + R, ia = 1 / b[o + INV_I]!, ib = 1 / b[o + INV_I + 1]!, ic = 1 / b[o + INV_I + 2]!;
      const x = b[r]! * wx + b[r + 3]! * wy + b[r + 6]! * wz, y = b[r + 1]! * wx + b[r + 4]! * wy + b[r + 7]! * wz, z = b[r + 2]! * wx + b[r + 5]! * wy + b[r + 8]! * wz;
      let nx = x + (h * (ib - ic) * y * z) / ia, ny = y + (h * (ic - ia) * z * x) / ib, nz = z + (h * (ia - ib) * x * y) / ic;
      const keep = Math.sqrt((ia * x * x + ib * y * y + ic * z * z) / (ia * nx * nx + ib * ny * ny + ic * nz * nz));
      nx *= keep; ny *= keep; nz *= keep;
      wx = b[r]! * nx + b[r + 1]! * ny + b[r + 2]! * nz; wy = b[r + 3]! * nx + b[r + 4]! * ny + b[r + 5]! * nz; wz = b[r + 6]! * nx + b[r + 7]! * ny + b[r + 8]! * nz;
      b[o + W] = wx; b[o + W + 1] = wy; b[o + W + 2] = wz;
    }
    this.updatePoints(i);
    this.kinetic(o); b[o + ENERGY] = b[o + KINETIC]!;
  }

  // ---------------------------------------------------------------- world contacts

  /** Refresh the few nearby surface planes. They stay valid for several steps because pieces are small. */
  private findPlanes(i: number, o: number): void {
    const b = this.b, h = b[o + STEP]!, speed = Math.sqrt(b[o + V]! * b[o + V]! + b[o + V + 1]! * b[o + V + 1]! + b[o + V + 2]! * b[o + V + 2]!), radius = b[o + RADIUS]!, planes = this.planes, counts = this.planeCount;
    const base = i * PLANES_PER_BODY * PLANE, travel = speed * h, isLarge = radius >= PAIR_RADIUS;
    probe.set(b[o]!, b[o + 1]!, b[o + 2]!);

    // Sweep: a ray that finds nothing over four steps of travel stays clear for four steps.
    if (counts[i * 2 + 1]! > 0) counts[i * 2 + 1]!--;
    if (b[o + CLEAR]! > 0) b[o + CLEAR]!--;
    else if (travel > b[o + THIN]! * 0.5 && counts[i * 2 + 1] === 0) {
      direction.set(b[o + V]! / speed, b[o + V + 1]! / speed, b[o + V + 2]! / speed);
      const length = travel * 4.3 + radius;
      if (this.world.raycast(probe, direction, length, this.rayHit) && !(isLarge && isOwn(this.rayHit.frame)) && !this.isGround(this.rayHit)) {
        this.storePlane(base + SWEEP_SLOT * PLANE, this.rayHit); counts[i * 2 + 1] = 6;
      } else b[o + CLEAR] = 3; // skips three steps, then casts again
    }

    if (--b[o + PLANE_AGE]! > 0) return;
    const margin = Math.min(radius, travel * 4) + 0.06, contacts = this.world.sphereContacts(probe, radius, margin);
    // Terrain is handled point by point; as one infinite plane it would hold large pieces up over a crest.
    const ground = (probe.y - this.world.terrainHeight(probe.x, probe.z)) * this.world.terrainNormal(probe.x, probe.z, normalOut).y - radius;
    let count = 0, moving = false;
    this.supports[i] = null;
    for (let k = 0; k < contacts.count && count < SWEEP_SLOT; k++) {
      const hit = contacts.hits[k]!;
      if ((isLarge && isOwn(hit.frame)) || (hit.frame === null && Math.abs(hit.distance - ground) < 1e-6)) continue;
      if (hit.frame) { this.supports[i] = hit.frame; moving = true; }
      this.storePlane(base + count * PLANE, hit); count++;
    }
    counts[i * 2] = count;
    // Planes on moving frames go stale at once.
    b[o + PLANE_AGE] = moving ? 1 : radius < SMALL_RADIUS ? 4 : 3;
  }
  private isGround(hit: SurfaceHit): boolean {
    return hit.frame === null && Math.abs(hit.point.y - this.world.terrainHeight(hit.point.x, hit.point.z)) < 0.02;
  }
  private storePlane(at: number, hit: SurfaceHit): void {
    const p = this.planes, n = hit.normal, q = hit.point;
    p[at] = n.x; p[at + 1] = n.y; p[at + 2] = n.z; p[at + 3] = n.x * q.x + n.y * q.y + n.z * q.z;
    if (hit.frame) hit.frame.velocityAt(q, velocityOut); else velocityOut.set(0, 0, 0);
    p[at + 4] = velocityOut.x; p[at + 5] = velocityOut.y; p[at + 6] = velocityOut.z; p[at + 7] = hit.frame ? 1 : 0;
  }

  private worldContacts(i: number, o: number): void {
    const b = this.b, h = b[o + STEP]!, radius = b[o + RADIUS]!, world = this.world, start = this.contactCount;
    const vx = b[o + V]!, vy = b[o + V + 1]!, vz = b[o + V + 2]!, wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!;
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz), pointCount = this.shapes[this.shapeOf[i]!]!.points.length / 3;
    let planeCount = 0, sweep = 0;
    if (b[o + GHOST]! <= 0) {
      this.findPlanes(i, o);
      planeCount = this.planeCount[i * 2]!; sweep = this.planeCount[i * 2 + 1]!;
    }
    let ground = world.terrainHeight(b[o]!, b[o + 2]!);
    const nearGround = b[o + 1]! - ground < 2 * radius + 0.1 + speed * h * 2;
    if (nearGround) {
      world.terrainNormal(b[o]!, b[o + 2]!, normalOut);
      // Terrain is a height field: a centre below it can always be lifted straight back.
      const sunk = ground + b[o + THIN]! * 0.5 - b[o + 1]!;
      if (sunk > radius) {
        b[o + 1]! += sunk; b[o + X0 + 1]! += sunk;
        const vn = vx * normalOut.x + vy * normalOut.y + vz * normalOut.z;
        if (vn < 0) { b[o + V]! -= vn * normalOut.x; b[o + V + 1]! -= vn * normalOut.y; b[o + V + 2]! -= vn * normalOut.z; }
        this.updatePoints(i); ground = world.terrainHeight(b[o]!, b[o + 2]!);
      }
    } else if (planeCount === 0 && sweep === 0) return;
    const scratch = this.scratch, nx = normalOut.x, ny = normalOut.y, nz = normalOut.z, px = b[o]!, pz = b[o + 2]!, coarse = radius < SMALL_RADIUS;
    scratch[GN] = nx; scratch[GN + 1] = ny; scratch[GN + 2] = nz;
    const planes = this.planes, base = i * PLANES_PER_BODY * PLANE, points = this.worldPoints;
    for (let p = 0, w = i * MAX_POINTS * 3; p < pointCount; p++, w += 3) {
      const x = points[w]!, y = points[w + 1]!, z = points[w + 2]!, rx = x - px, ry = y - b[o + 1]!, rz = z - pz;
      // Predicted gap decides; the best plane and a second, differently facing one are kept.
      let best = -1, bestGap = Infinity, bestNext = 0.01, second = -1, secondGap = 0, secondNext = 0.01;
      const ux = vx + wy * rz - wz * ry, uy = vy + wz * rx - wx * rz, uz = vz + wx * ry - wy * rx;
      if (nearGround) {
        const height = coarse ? ground - (nx * rx + nz * rz) / ny : world.terrainHeight(x, z);
        const gap = (y - height) * ny, next = gap + (ux * nx + uy * ny + uz * nz) * h;
        if (next < bestNext) { best = PLANES_PER_BODY; bestGap = gap; bestNext = next; }
      }
      for (let k = 0; k < PLANES_PER_BODY; k++) {
        if (k === SWEEP_SLOT ? sweep === 0 : k >= planeCount) continue;
        const q = base + k * PLANE, ax = planes[q]!, ay = planes[q + 1]!, az = planes[q + 2]!;
        const gap = x * ax + y * ay + z * az - planes[q + 3]!;
        const next = gap + ((ux - planes[q + 4]!) * ax + (uy - planes[q + 5]!) * ay + (uz - planes[q + 6]!) * az) * h;
        if (next < bestNext) { second = best; secondGap = bestGap; secondNext = bestNext; best = k; bestGap = gap; bestNext = next; }
        else if (next < secondNext) { second = k; secondGap = gap; secondNext = next; }
      }
      if (best < 0) continue;
      scratch[GAP_A] = bestGap; scratch[GAP_B] = secondGap;
      this.addWorldContact(i, p, 0, best);
      if (second >= 0) {
        const c = this.c, last = (this.contactCount - 1) * CONTACT_STRIDE + N;
        const q = base + second * PLANE, ground2 = second === PLANES_PER_BODY;
        const facing = c[last]! * (ground2 ? nx : planes[q]!) + c[last + 1]! * (ground2 ? ny : planes[q + 1]!) + c[last + 2]! * (ground2 ? nz : planes[q + 2]!);
        if (facing < 0.9) this.addWorldContact(i, p, 1, second);
      }
    }
    // Warm starts for points that lost contact must not come back later.
    this.warm.fill(0, i * SLOTS * 3, (i + 1) * SLOTS * 3);
    if (this.contactCount === start) this.b[o + CONTACT_TIME] = Math.max(0, this.b[o + CONTACT_TIME]! - h * 0.5);
  }

  /** The gap is in scratch[GAP_A + slot]. */
  private addWorldContact(i: number, point: number, slot: number, plane: number): void {
    if (this.contactCount >= MAX_CONTACTS) return;
    const key = i * SLOTS + point * 2 + slot, b = this.b, c = this.c, o = i * STRIDE, k = this.contactCount * CONTACT_STRIDE, w = (i * MAX_POINTS + point) * 3;
    const points = this.worldPoints, warm = this.warm, scratch = this.scratch;
    for (let a = 0; a < 3; a++) { c[k + RA + a] = points[w + a]! - b[o + a]!; c[k + RB + a] = 0; c[k + LN + a] = warm[key * 3 + a]!; }
    if (plane === PLANES_PER_BODY) for (let a = 0; a < 3; a++) { c[k + N + a] = scratch[GN + a]!; c[k + SN + a] = 0; c[k + CAP] = 0; }
    else { const p = this.planes, q = (i * PLANES_PER_BODY + plane) * PLANE; for (let a = 0; a < 3; a++) { c[k + N + a] = p[q + a]!; c[k + SN + a] = p[q + 4 + a]!; } c[k + CAP] = p[q + 7]!; }
    c[k + GAP] = scratch[GAP_A + slot]!; c[k + MU] = b[o + FRICTION]!; c[k + REST] = b[o + RESTITUTION]!;
    this.addContact(i, -1, key);
  }

  /**
   * Finishes the record at the end of the list. The caller has filled in RA, RB, N, the surface velocity (in SN..S2), the
   * gap in metres, friction, restitution, the warm-start impulses, and CAP = 1 when the surface belongs to a moving frame.
   */
  private addContact(a: number, partner: number, key: number): void {
    const index = this.contactCount++, c = this.c, k = index * CONTACT_STRIDE, b = this.b, o = a * STRIDE, h = b[o + STEP]!;
    this.contactA[index] = a; this.contactB[index] = partner; this.contactKey[index] = key;
    const nx = c[k + N]!, ny = c[k + N + 1]!, nz = c[k + N + 2]!, rax = c[k + RA]!, ray = c[k + RA + 1]!, raz = c[k + RA + 2]!, rbx = c[k + RB]!, rby = c[k + RB + 1]!, rbz = c[k + RB + 2]!;
    const sx = c[k + SN]!, sy = c[k + SN + 1]!, sz = c[k + SN + 2]!, gap = c[k + GAP]!;
    // The basis depends only on the normal, so friction impulses can be warm-started.
    let tx: number, ty: number, tz: number;
    if (Math.abs(nx) > 0.7) { const l = 1 / Math.sqrt(nx * nx + nz * nz); tx = nz * l; ty = 0; tz = -nx * l; }
    else { const l = 1 / Math.sqrt(ny * ny + nz * nz); tx = 0; ty = nz * l; tz = -ny * l; }
    c[k + T1] = tx; c[k + T1 + 1] = ty; c[k + T1 + 2] = tz;
    c[k + T2] = ny * tz - nz * ty; c[k + T2 + 1] = nz * tx - nx * tz; c[k + T2 + 2] = nx * ty - ny * tx;
    const other = partner >= 0 && this.state[partner] === AWAKE ? partner * STRIDE : -1;
    for (let row = 0; row < 3; row++) {
      const d = k + N + row * 3, dx = c[d]!, dy = c[d + 1]!, dz = c[d + 2]!;
      let inverse = b[o + INV_M]!;
      let cx = ray * dz - raz * dy, cy = raz * dx - rax * dz, cz = rax * dy - ray * dx, w = o + WI;
      let ix = b[w]! * cx + b[w + 1]! * cy + b[w + 2]! * cz, iy = b[w + 1]! * cx + b[w + 3]! * cy + b[w + 4]! * cz, iz = b[w + 2]! * cx + b[w + 4]! * cy + b[w + 5]! * cz;
      inverse += cx * ix + cy * iy + cz * iz;
      const surface = dx * sx + dy * sy + dz * sz;
      let speed = dx * b[o + V]! + dy * b[o + V + 1]! + dz * b[o + V + 2]! + cx * b[o + W]! + cy * b[o + W + 1]! + cz * b[o + W + 2]! - surface;
      let e = k + CA + row * 3; c[e] = cx; c[e + 1] = cy; c[e + 2] = cz;
      e = k + IA + row * 3; c[e] = ix; c[e + 1] = iy; c[e + 2] = iz;
      if (partner >= 0) {
        cx = rby * dz - rbz * dy; cy = rbz * dx - rbx * dz; cz = rbx * dy - rby * dx;
        e = k + CB + row * 3; c[e] = cx; c[e + 1] = cy; c[e + 2] = cz;
        ix = 0; iy = 0; iz = 0;
        if (other >= 0) {
          w = other + WI;
          ix = b[w]! * cx + b[w + 1]! * cy + b[w + 2]! * cz; iy = b[w + 1]! * cx + b[w + 3]! * cy + b[w + 4]! * cz; iz = b[w + 2]! * cx + b[w + 4]! * cy + b[w + 5]! * cz;
          inverse += b[other + INV_M]! + cx * ix + cy * iy + cz * iz;
          speed -= dx * b[other + V]! + dy * b[other + V + 1]! + dz * b[other + V + 2]! + cx * b[other + W]! + cy * b[other + W + 1]! + cz * b[other + W + 2]!;
        }
        e = k + IB + row * 3; c[e] = ix; c[e + 1] = iy; c[e + 2] = iz;
      }
      c[k + MN + row] = 1 / inverse;
      c[k + SN + row] = surface;
      if (row === 0) c[k + VN0] = speed;
    }
    c[k + LP] = 0;
    c[k + CAP] = c[k + CAP] === 0 ? Infinity : b[o + MASS]! * (GRAVITY * h * FRAME_LOAD + Math.max(0, -c[k + VN0]!) * 1.5);
    c[k + GAP] = gap > 0 ? gap / h : 0;
    c[k + PUSH] = gap < -SLOP ? Math.min(partner >= 0 ? MAX_PAIR_PUSH_SPEED : MAX_PUSH_SPEED, (0.2 * (-gap - SLOP)) / h) : 0;
  }

  /** Applies the stored impulses of all three rows. */
  private warmStart(k: number, o: number, p: number): void {
    const b = this.b, c = this.c;
    for (let row = 0; row < 3; row++) {
      const impulse = c[k + LN + row]!;
      if (impulse === 0) continue;
      const d = k + N + row * 3, e = k + IA + row * 3, m = impulse * b[o + INV_M]!;
      for (let a = 0; a < 3; a++) { b[o + V + a]! += c[d + a]! * m; b[o + W + a]! += c[e + a]! * impulse; }
      if (p < 0) continue;
      const f = k + IB + row * 3, n = impulse * b[p + INV_M]!;
      for (let a = 0; a < 3; a++) { b[p + V + a]! -= c[d + a]! * n; b[p + W + a]! -= c[f + a]! * impulse; }
    }
  }

  /** One Gauss-Seidel visit: normal, then both friction rows with a round cone. `rebound` runs the restitution pass. */
  private relax(k: number, o: number, p: number, rebound: boolean): void {
    const b = this.b, c = this.c, m = b[o + INV_M]!;
    let vx = b[o + V]!, vy = b[o + V + 1]!, vz = b[o + V + 2]!, wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!;
    let ux = 0, uy = 0, uz = 0, qx = 0, qy = 0, qz = 0, n = 0;
    if (p >= 0) { ux = b[p + V]!; uy = b[p + V + 1]!; uz = b[p + V + 2]!; qx = b[p + W]!; qy = b[p + W + 1]!; qz = b[p + W + 2]!; n = b[p + INV_M]!; }
    let limit = 0, one = 0, two = 0;
    // Normal first: friction then sees this iteration's load.
    for (let row = 0; row < 3; row++) {
      const at = row * 3, dx = c[k + N + at]!, dy = c[k + N + at + 1]!, dz = c[k + N + at + 2]!;
      let speed = dx * (vx - ux) + dy * (vy - uy) + dz * (vz - uz) + c[k + CA + at]! * wx + c[k + CA + at + 1]! * wy + c[k + CA + at + 2]! * wz - c[k + SN + row]!;
      if (p >= 0) speed -= c[k + CB + at]! * qx + c[k + CB + at + 1]! * qy + c[k + CB + at + 2]! * qz;
      const old = c[k + LN + row]!;
      let next = 0;
      if (row === 0) {
        next = Math.min(c[k + CAP]!, Math.max(0, old - c[k + MN]! * (speed + (rebound ? c[k + REST]! * c[k + VN0]! : c[k + GAP]!))));
        limit = c[k + MU]! * next;
      } else if (row === 1) { one = next = Math.max(-limit, Math.min(limit, old - c[k + M1]! * speed)); }
      else {
        two = Math.sqrt(Math.max(0, limit * limit - one * one));
        next = Math.max(-two, Math.min(two, old - c[k + M2]! * speed));
      }
      const impulse = next - old;
      if (impulse !== 0) {
        c[k + LN + row] = next;
        const im = impulse * m, jm = impulse * n;
        vx += dx * im; vy += dy * im; vz += dz * im;
        wx += c[k + IA + at]! * impulse; wy += c[k + IA + at + 1]! * impulse; wz += c[k + IA + at + 2]! * impulse;
        if (p >= 0) {
          ux -= dx * jm; uy -= dy * jm; uz -= dz * jm;
          qx -= c[k + IB + at]! * impulse; qy -= c[k + IB + at + 1]! * impulse; qz -= c[k + IB + at + 2]! * impulse;
        }
      }
      if (rebound) break;
    }
    b[o + V] = vx; b[o + V + 1] = vy; b[o + V + 2] = vz; b[o + W] = wx; b[o + W + 1] = wy; b[o + W + 2] = wz;
    if (p >= 0) { b[p + V] = ux; b[p + V + 1] = uy; b[p + V + 2] = uz; b[p + W] = qx; b[p + W + 1] = qy; b[p + W + 2] = qz; }
  }

  private solve(start: number, end: number, iterations: number): void {
    const c = this.c, b = this.b;
    let overlapping = false;
    for (let index = start; index < end; index++) {
      const k = index * CONTACT_STRIDE;
      if (c[k + PUSH]! > 0) overlapping = true;
      this.warmStart(k, this.contactA[index]! * STRIDE, this.movable(index));
    }
    for (let iteration = 0; iteration < iterations; iteration++) for (let index = start; index < end; index++)
      this.relax(index * CONTACT_STRIDE, this.contactA[index]! * STRIDE, this.movable(index), false);
    // Restitution. A few passes, because the corners of one piece share the rebound.
    let bounces = 0;
    for (let index = start; index < end; index++) if (c[index * CONTACT_STRIDE + VN0]! < -RESTITUTION_SPEED && c[index * CONTACT_STRIDE + LN]! > 0) bounces++;
    for (let pass = bounces > 1 ? 4 : bounces; pass > 0; pass--) for (let index = start; index < end; index++) {
      const k = index * CONTACT_STRIDE;
      if (c[k + VN0]! > -RESTITUTION_SPEED || c[k + LN] === 0) continue;
      this.relax(k, this.contactA[index]! * STRIDE, this.movable(index), true);
    }
    if (!overlapping) return;
    // Split impulse: overlap is removed through a pseudo velocity that moves the pose and is then forgotten.
    for (let iteration = 0; iteration < 4; iteration++) for (let index = start; index < end; index++) {
      const k = index * CONTACT_STRIDE;
      if (c[k + PUSH] === 0) continue;
      const o = this.contactA[index]! * STRIDE, p = this.movable(index), nx = c[k + N]!, ny = c[k + N + 1]!, nz = c[k + N + 2]!;
      let speed = nx * b[o + PV]! + ny * b[o + PV + 1]! + nz * b[o + PV + 2]! + c[k + CA]! * b[o + PW]! + c[k + CA + 1]! * b[o + PW + 1]! + c[k + CA + 2]! * b[o + PW + 2]!;
      if (p >= 0) speed -= nx * b[p + PV]! + ny * b[p + PV + 1]! + nz * b[p + PV + 2]! + c[k + CB]! * b[p + PW]! + c[k + CB + 1]! * b[p + PW + 1]! + c[k + CB + 2]! * b[p + PW + 2]!;
      const load = Math.max(0, c[k + LP]! - c[k + MN]! * (speed - c[k + PUSH]!)), change = load - c[k + LP]!, m = change * b[o + INV_M]!;
      c[k + LP] = load;
      b[o + PV]! += nx * m; b[o + PV + 1]! += ny * m; b[o + PV + 2]! += nz * m;
      b[o + PW]! += c[k + IA]! * change; b[o + PW + 1]! += c[k + IA + 1]! * change; b[o + PW + 2]! += c[k + IA + 2]! * change;
      if (p >= 0) {
        const n = change * b[p + INV_M]!;
        b[p + PV]! -= nx * n; b[p + PV + 1]! -= ny * n; b[p + PV + 2]! -= nz * n;
        b[p + PW]! -= c[k + IB]! * change; b[p + PW + 1]! -= c[k + IB + 1]! * change; b[p + PW + 2]! -= c[k + IB + 2]! * change;
      }
    }
  }
  private movable(index: number): number {
    const p = this.contactB[index]!;
    return p >= 0 && this.state[p] === AWAKE ? p * STRIDE : -1;
  }

  /** Store impulses for the next step and collect load and impact per body. */
  private harvest(start: number, end: number): void {
    const c = this.c, b = this.b;
    for (let index = start; index < end; index++) {
      const k = index * CONTACT_STRIDE, load = c[k + LN]!;
      if (load === 0) continue;
      const o = this.contactA[index]! * STRIDE, key = this.contactKey[index]!, partner = this.contactB[index]!;
      const impact = -c[k + VN0]!;
      b[o + LOAD]! += load; if (impact > b[o + IMPACT]!) b[o + IMPACT] = impact;
      if (partner < 0) { const w = key * 3; this.warm[w] = load; this.warm[w + 1] = c[k + L1]!; this.warm[w + 2] = c[k + L2]!; }
      else {
        const p = partner * STRIDE; b[p + LOAD]! += load; if (impact > b[p + IMPACT]!) b[p + IMPACT] = impact;
        if (this.pairStored < PAIR_TABLE / 2) {
          let slot = hash(key) & (PAIR_TABLE - 1);
          while (this.pairKeys[slot] !== 0) slot = (slot + 1) & (PAIR_TABLE - 1);
          this.pairKeys[slot] = key; this.pairStored++;
          this.pairValues[slot * 3] = load; this.pairValues[slot * 3 + 1] = c[k + L1]!; this.pairValues[slot * 3 + 2] = c[k + L2]!;
        }
      }
    }
  }

  private integrate(i: number, o: number): void {
    const b = this.b, h = b[o + STEP]!, load = b[o + LOAD]!, radius = b[o + RADIUS]!;
    if (load > 0) {
      b[o + CONTACT_TIME]! += h;
      // Rolling friction as a bounded loss of angular momentum. It grows slowly, so nothing creeps forever.
      const weary = 1 + b[o + CONTACT_TIME]! * 0.6, wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!, r = o + R;
      const lx = (b[r]! * wx + b[r + 3]! * wy + b[r + 6]! * wz) / b[o + INV_I]!, ly = (b[r + 1]! * wx + b[r + 4]! * wy + b[r + 7]! * wz) / b[o + INV_I + 1]!, lz = (b[r + 2]! * wx + b[r + 5]! * wy + b[r + 8]! * wz) / b[o + INV_I + 2]!;
      const momentum = Math.sqrt(lx * lx + ly * ly + lz * lz);
      if (momentum > 0) { const keep = Math.max(0, 1 - (b[o + ROLLING]! * weary * radius * load) / momentum); b[o + W] = wx * keep; b[o + W + 1] = wy * keep; b[o + W + 2] = wz * keep; }
      const tired = b[o + CONTACT_TIME]! - 4;
      if (tired > 0) { const slow = 1 / (1 + tired * 1.2 * h); for (let k = 0; k < 6; k++) b[o + V + k]! *= slow; }
      // Resting on still ground cannot add energy; this removes the last solver error.
      if (radius < PAIR_RADIUS && this.supports[i] === null && this.planeCount[i * 2 + 1] === 0) {
        this.kinetic(o); const now = b[o + KINETIC]!, before = b[o + ENERGY]!;
        if (now > before && now > 0) { const s = Math.sqrt(before / now); for (let k = 0; k < 6; k++) b[o + V + k]! *= s; }
      }
      const impact = b[o + IMPACT]!;
      // A hard hit changes the course: earlier sweeps say nothing about the new one.
      if (impact > 1) { b[o + CLEAR] = 0; b[o + PLANE_AGE] = 0; this.planeCount[i * 2 + 1] = 0; }
      if (impact > 1.5 && b[o + COOLDOWN]! <= 0) {
        b[o + COOLDOWN] = 0.2; this.emit('impact', b[o]!, b[o + 1]!, b[o + 2]!, impact, b[o + MASS]!, radius);
      }
      if (b[o + BREAK_SPEED]! > 0 && impact > b[o + BREAK_SPEED]!) { b[o + BREAK_SPEED] = 0; this.breaking[this.breakingCount++] = i; }
    }
    let vx = b[o + V]!, vy = b[o + V + 1]!, vz = b[o + V + 2]!, wx = b[o + W]!, wy = b[o + W + 1]!, wz = b[o + W + 2]!;
    const speed2 = vx * vx + vy * vy + vz * vz, spin2 = wx * wx + wy * wy + wz * wz;
    if (!(speed2 + spin2 < 1e9)) { this.lose(i, o); return; }
    if (speed2 > 8100) { const s = 90 / Math.sqrt(speed2); b[o + V] = vx *= s; b[o + V + 1] = vy *= s; b[o + V + 2] = vz *= s; }
    if (spin2 > 1600) { const s = 40 / Math.sqrt(spin2); b[o + W] = wx *= s; b[o + W + 1] = wy *= s; b[o + W + 2] = wz *= s; }
    b[o]! += (vx + b[o + PV]!) * h; b[o + 2]! += (vz + b[o + PV + 2]!) * h;
    // Free flight follows the exact parabola.
    b[o + 1]! += (vy + b[o + PV + 1]!) * h + (load === 0 && b[o + WET] === 0 ? 0.5 * GRAVITY * h * h : 0);
    this.turn(o);
    for (let k = 0; k < 6; k++) b[o + PV + k] = 0;
    if (b[o + 1]! < LOWEST) { this.lose(i, o); return; }
    this.updateRotation(o); // collider frames and rendering read the pose after the step

    const motion = speed2 + spin2 * radius * radius * 0.5, weariness = b[o + CONTACT_TIME]!;
    const calm = load > 0 && motion < 0.005 * (1 + Math.max(0, weariness - 3) * 8);
    b[o + QUIET] = calm ? b[o + QUIET]! + h : 0;
    if (b[o + QUIET]! > 0.4) {
      this.state[i] = ASLEEP;
      for (let k = 0; k < 6; k++) b[o + V + k] = 0;
      this.savePrevious(o); this.updatePoints(i);
    }
    this.dirty[this.shapeOf[i]!] = 1;
  }

  private turn(o: number): void {
    const b = this.b, h = b[o + STEP]!, wx = b[o + W]! + b[o + PW]!, wy = b[o + W + 1]! + b[o + PW + 1]!, wz = b[o + W + 2]! + b[o + PW + 2]!;
    const speed = Math.sqrt(wx * wx + wy * wy + wz * wz);
    if (speed < 1e-9) return;
    const half = speed * h * 0.5, s = Math.sin(half) / speed, c = Math.cos(half), dx = wx * s, dy = wy * s, dz = wz * s;
    const x = b[o + Q]!, y = b[o + Q + 1]!, z = b[o + Q + 2]!, w = b[o + Q + 3]!;
    const nx = c * x + dx * w + dy * z - dz * y, ny = c * y - dx * z + dy * w + dz * x, nz = c * z + dx * y - dy * x + dz * w, nw = c * w - dx * x - dy * y - dz * z;
    const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    b[o + Q] = nx * l; b[o + Q + 1] = ny * l; b[o + Q + 2] = nz * l; b[o + Q + 3] = nw * l;
  }

  // ---------------------------------------------------------------- pairs

  private pairContacts(): void {
    const b = this.b, list = this.large, count = this.largeCount, min = this.cellMin, max = this.cellMax, head = this.gridHead;
    head.fill(-1);
    let entries = 0;
    for (let k = 0; k < count; k++) {
      const i = list[k]!, o = i * STRIDE, r = o + R, margin = 0.05;
      for (let axis = 0; axis < 3; axis++) {
        const reach = Math.abs(b[r + axis * 3]!) * b[o + HALF]! + Math.abs(b[r + axis * 3 + 1]!) * b[o + HALF + 1]! + Math.abs(b[r + axis * 3 + 2]!) * b[o + HALF + 2]! + margin;
        const travel = b[o + V + axis]! * b[o + STEP]!;
        min[i * 3 + axis] = Math.floor((b[o + axis]! - reach + Math.min(0, travel)) / GRID_CELL);
        max[i * 3 + axis] = Math.floor((b[o + axis]! + reach + Math.max(0, travel)) / GRID_CELL);
      }
      for (let x = min[i * 3]!; x <= max[i * 3]!; x++) for (let y = min[i * 3 + 1]!; y <= max[i * 3 + 1]!; y++) for (let z = min[i * 3 + 2]!; z <= max[i * 3 + 2]!; z++) {
        const key = cellKey(x, y, z), bucket = hash(key) & (GRID_BUCKETS - 1);
        for (let e = head[bucket]!; e >= 0; e = this.gridNext[e]!) {
          if (this.gridKey[e] !== key) continue;
          const j = this.gridBody[e]!;
          // Two bodies can share several cells; only the lowest shared one reports the pair.
          if (x !== Math.max(min[i * 3]!, min[j * 3]!) || y !== Math.max(min[i * 3 + 1]!, min[j * 3 + 1]!) || z !== Math.max(min[i * 3 + 2]!, min[j * 3 + 2]!)) continue;
          if (this.state[i] === AWAKE || this.state[j] === AWAKE) this.collide(Math.min(i, j), Math.max(i, j));
        }
        if (entries < GRID_ENTRIES) { this.gridKey[entries] = key; this.gridBody[entries] = i; this.gridNext[entries] = head[bucket]!; head[bucket] = entries++; }
      }
    }
  }

  /** Largest separation of `other`'s points over `owner`'s faces, into scratch[BEST]; that face's normal into scratch[AXIS]. */
  private searchFaces(owner: number, other: number): void {
    const b = this.b, scratch = this.scratch, o = owner * STRIDE, r = o + R, faces = this.facePlanes, points = this.worldPoints;
    const faceCount = this.shapes[this.shapeOf[owner]!]!.planes.length / 4, pointCount = this.shapes[this.shapeOf[other]!]!.points.length / 3, base = other * MAX_POINTS * 3;
    let best = -Infinity;
    for (let f = 0, q = owner * MAX_PLANES * 4; f < faceCount; f++, q += 4) {
      const lx = faces[q]!, ly = faces[q + 1]!, lz = faces[q + 2]!;
      const nx = b[r]! * lx + b[r + 1]! * ly + b[r + 2]! * lz, ny = b[r + 3]! * lx + b[r + 4]! * ly + b[r + 5]! * lz, nz = b[r + 6]! * lx + b[r + 7]! * ly + b[r + 8]! * lz;
      const d = faces[q + 3]! + nx * b[o]! + ny * b[o + 1]! + nz * b[o + 2]!;
      let low = Infinity;
      for (let p = 0, w = base; p < pointCount; p++, w += 3) { const s = nx * points[w]! + ny * points[w + 1]! + nz * points[w + 2]! - d; if (s < low) low = s; }
      if (low > best) { best = low; scratch[AXIS] = nx; scratch[AXIS + 1] = ny; scratch[AXIS + 2] = nz; }
    }
    scratch[BEST] = best;
  }

  private collide(a: number, j: number): void {
    const b = this.b, o = a * STRIDE, p = j * STRIDE;
    if (b[o + SOLITARY]! > 0 || b[p + SOLITARY]! > 0) return;
    const dx = b[o]! - b[p]!, dy = b[o + 1]! - b[p + 1]!, dz = b[o + 2]! - b[p + 2]!, reach = b[o + RADIUS]! + b[p + RADIUS]!;
    const scratch = this.scratch, h = Math.max(b[o + STEP]!, b[p + STEP]!);
    const closing = Math.sqrt((b[o + V]! - b[p + V]!) * (b[o + V]! - b[p + V]!) + (b[o + V + 1]! - b[p + V + 1]!) * (b[o + V + 1]! - b[p + V + 1]!) + (b[o + V + 2]! - b[p + V + 2]!) * (b[o + V + 2]! - b[p + V + 2]!)) * h + 0.02;
    if (dx * dx + dy * dy + dz * dz > (reach + closing) ** 2) return;
    this.searchFaces(j, a);
    const overB = scratch[BEST]!;
    if (overB > closing) return;
    let nx = scratch[AXIS]!, ny = scratch[AXIS + 1]!, nz = scratch[AXIS + 2]!;
    this.searchFaces(a, j);
    const overA = scratch[BEST]!;
    if (overA > closing) return;
    let separation = overB;
    if (overA > overB + 0.002) { nx = -scratch[AXIS]!; ny = -scratch[AXIS + 1]!; nz = -scratch[AXIS + 2]!; separation = overA; }
    // Anything still moving wakes what it touches.
    if (this.state[a] === ASLEEP) { if (this.isMoving(p)) this.wake(a); }
    else if (this.state[j] === ASLEEP && this.isMoving(o)) this.wake(j);
    this.stats.pairs++;
    const before = this.contactCount;
    scratch[PAIR_N] = nx; scratch[PAIR_N + 1] = ny; scratch[PAIR_N + 2] = nz; scratch[CLOSING] = closing;
    this.collectPoints(a, j, 1);
    this.collectPoints(j, a, -1);
    if (this.contactCount > before) return;
    // Crossed beams: no corner lies inside the other face, so use the middle of the two facing sides.
    this.farSide(a, -1);
    const ax = scratch[MID]!, ay = scratch[MID + 1]!, az = scratch[MID + 2]!;
    this.farSide(j, 1);
    scratch[POINT] = (ax + scratch[MID]!) / 2; scratch[POINT + 1] = (ay + scratch[MID + 1]!) / 2; scratch[POINT + 2] = (az + scratch[MID + 2]!) / 2; scratch[PAIR_GAP] = separation;
    this.pairContact(a, j, 28);
  }
  private isMoving(o: number): boolean {
    const b = this.b;
    return Math.sqrt(b[o + V]! * b[o + V]! + b[o + V + 1]! * b[o + V + 1]! + b[o + V + 2]! * b[o + V + 2]!) + Math.sqrt(b[o + W]! * b[o + W]! + b[o + W + 1]! * b[o + W + 1]! + b[o + W + 2]! * b[o + W + 2]!) * b[o + RADIUS]! > WAKE_SPEED;
  }

  /** Mean of the points that lie furthest along sign * PAIR_N, into scratch[MID]. */
  private farSide(i: number, sign: number): void {
    const scratch = this.scratch, nx = scratch[PAIR_N]! * sign, ny = scratch[PAIR_N + 1]! * sign, nz = scratch[PAIR_N + 2]! * sign;
    const points = this.worldPoints, base = i * MAX_POINTS * 3, count = this.shapes[this.shapeOf[i]!]!.points.length;
    let high = -Infinity, x = 0, y = 0, z = 0, n = 0;
    for (let w = base; w < base + count; w += 3) high = Math.max(high, nx * points[w]! + ny * points[w + 1]! + nz * points[w + 2]!);
    for (let w = base; w < base + count; w += 3) if (nx * points[w]! + ny * points[w + 1]! + nz * points[w + 2]! > high - 0.06) { x += points[w]!; y += points[w + 1]!; z += points[w + 2]!; n++; }
    scratch[MID] = x / n; scratch[MID + 1] = y / n; scratch[MID + 2] = z / n;
  }

  /** Corners of `from` that touch the side of `onto` facing sign * PAIR_N. */
  private collectPoints(from: number, onto: number, sign: number): void {
    const scratch = this.scratch, nx = scratch[PAIR_N]! * sign, ny = scratch[PAIR_N + 1]! * sign, nz = scratch[PAIR_N + 2]! * sign, margin = scratch[CLOSING]!;
    const b = this.b, o = onto * STRIDE, r = o + R, faces = this.facePlanes, points = this.worldPoints;
    const faceCount = this.shapes[this.shapeOf[onto]!]!.planes.length / 4, pointCount = this.shapes[this.shapeOf[from]!]!.points.length / 3;
    // Direction in the owner's space once, instead of every face in world space for every point.
    const lnx = b[r]! * nx + b[r + 3]! * ny + b[r + 6]! * nz, lny = b[r + 1]! * nx + b[r + 4]! * ny + b[r + 7]! * nz, lnz = b[r + 2]! * nx + b[r + 5]! * ny + b[r + 8]! * nz;
    for (let k = 0, w = from * MAX_POINTS * 3; k < pointCount; k++, w += 3) {
      const wx = points[w]! - b[o]!, wy = points[w + 1]! - b[o + 1]!, wz = points[w + 2]! - b[o + 2]!;
      const x = b[r]! * wx + b[r + 3]! * wy + b[r + 6]! * wz, y = b[r + 1]! * wx + b[r + 4]! * wy + b[r + 7]! * wz, z = b[r + 2]! * wx + b[r + 5]! * wy + b[r + 8]! * wz;
      let gap = -Infinity, inside = true;
      for (let f = 0, q = onto * MAX_PLANES * 4; f < faceCount; f++, q += 4) {
        const s = faces[q]! * x + faces[q + 1]! * y + faces[q + 2]! * z - faces[q + 3]!;
        if (faces[q]! * lnx + faces[q + 1]! * lny + faces[q + 2]! * lnz > 0.7) { if (s > gap) gap = s; } else if (s > 0.03) { inside = false; break; }
      }
      if (!inside || gap > margin || gap === -Infinity || gap < -1.5) continue;
      scratch[POINT] = points[w]!; scratch[POINT + 1] = points[w + 1]!; scratch[POINT + 2] = points[w + 2]!; scratch[PAIR_GAP] = gap;
      if (sign < 0) this.pairContact(onto, from, k + MAX_POINTS); else this.pairContact(from, onto, k);
    }
  }

  /** Contact at scratch[POINT] with normal PAIR_N (from j to a) and gap PAIR_GAP. */
  private pairContact(a: number, j: number, feature: number): void {
    if (this.contactCount >= MAX_CONTACTS) return;
    const key = ((Math.min(a, j) * 1024 + Math.max(a, j)) * 32 + feature) + 1, scratch = this.scratch, b = this.b, c = this.c, k = this.contactCount * CONTACT_STRIDE;
    let sign = 1;
    // The solver treats a non-awake partner as immovable, so an awake body must come first.
    if (this.state[a] !== AWAKE || b[a * STRIDE + STEP] === 0) { const t = a; a = j; j = t; sign = -1; }
    const o = a * STRIDE, p = j * STRIDE;
    let slot = hash(key) & (PAIR_TABLE - 1), at = -1;
    while (this.oldPairKeys[slot] !== 0) { if (this.oldPairKeys[slot] === key) { at = slot * 3; break; } slot = (slot + 1) & (PAIR_TABLE - 1); }
    for (let e = 0; e < 3; e++) {
      c[k + RA + e] = scratch[POINT + e]! - b[o + e]!; c[k + RB + e] = scratch[POINT + e]! - b[p + e]!; c[k + N + e] = scratch[PAIR_N + e]! * sign;
      c[k + SN + e] = 0; c[k + LN + e] = at < 0 ? 0 : this.oldPairValues[at + e]!;
    }
    c[k + CAP] = 0; c[k + GAP] = scratch[PAIR_GAP]!; c[k + MU] = Math.sqrt(b[o + FRICTION]! * b[p + FRICTION]!); c[k + REST] = Math.min(b[o + RESTITUTION]!, b[p + RESTITUTION]!);
    this.addContact(a, j, key);
  }

  // ---------------------------------------------------------------- events and rendering

  private emit(kind: DebrisEventKind, x: number, y: number, z: number, speed: number, mass: number, radius: number): void {
    // When full, a quieter event gives way to a louder one.
    let event: DebrisEvent;
    if (this.eventCount < EVENT_CAPACITY) event = this.events[this.eventCount++]!;
    else {
      event = this.events[0]!;
      for (const e of this.events) if (e.speed * e.mass < event.speed * event.mass) event = e;
      if (event.speed * event.mass > speed * mass) return;
    }
    event.kind = kind; event.position.set(x, y, z); event.speed = speed; event.mass = mass; event.radius = radius;
  }
  clearEvents(): void { this.eventCount = 0; }

  /** Fill the batches for one rendered frame. alpha is the fraction of the current fixed step, 0..1. */
  writeMatrices(alpha: number): readonly PieceBatch[] {
    const b = this.b, batches = this.batches, last = this.lastMatrix;
    for (let s = 0; s < batches.length; s++) { const batch = batches[s]!; batch.count = 0; batch.changed = this.dirty[s] !== 0; }
    for (let i = 0; i < this.capacity; i++) {
      if (this.state[i] === FREE) continue;
      const o = i * STRIDE, batch = batches[this.shapeOf[i]!]!;
      if (!batch.changed) { batch.count++; continue; }
      // A 1/60 s body covers two fixed steps: PHASE 1 during the first, 2 during the second.
      const single = b[o + FULL_RATE] !== 0 || b[o + RADIUS]! >= PAIR_RADIUS || this.state[i] !== AWAKE;
      const t = single ? alpha : (b[o + PHASE]! - 1 + alpha) / 2, u = 1 - t;
      const px = b[o + X0]! * u + b[o]! * t, py = b[o + X0 + 1]! * u + b[o + 1]! * t, pz = b[o + X0 + 2]! * u + b[o + 2]! * t;
      const q = o + Q, q0 = o + Q0, v = b[q]! * b[q0]! + b[q + 1]! * b[q0 + 1]! + b[q + 2]! * b[q0 + 2]! + b[q + 3]! * b[q0 + 3]! < 0 ? -t : t;
      let x = b[q0]! * u + b[q]! * v, y = b[q0 + 1]! * u + b[q + 1]! * v, z = b[q0 + 2]! * u + b[q + 2]! * v, w = b[q0 + 3]! * u + b[q + 3]! * v;
      const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w); x *= l; y *= l; z *= l; w *= l;
      const fade = b[o + FADE]!, sx = b[o + SCALE]! * fade, sy = b[o + SCALE + 1]! * fade, sz = b[o + SCALE + 2]! * fade;
      const at = batch.count++ * 16, m = batch.matrices, before = batch.previousMatrices, k = i * 16;
      m[at] = (1 - 2 * (y * y + z * z)) * sx; m[at + 1] = 2 * (x * y + w * z) * sx; m[at + 2] = 2 * (x * z - w * y) * sx; m[at + 3] = 0;
      m[at + 4] = 2 * (x * y - w * z) * sy; m[at + 5] = (1 - 2 * (x * x + z * z)) * sy; m[at + 6] = 2 * (y * z + w * x) * sy; m[at + 7] = 0;
      m[at + 8] = 2 * (x * z + w * y) * sz; m[at + 9] = 2 * (y * z - w * x) * sz; m[at + 10] = (1 - 2 * (x * x + y * y)) * sz; m[at + 11] = 0;
      m[at + 12] = px; m[at + 13] = py - (1 - fade) * b[o + THIN]!; m[at + 14] = pz; m[at + 15] = 1;
      let moved = false;
      if (this.rendered[i] === 0) { this.rendered[i] = 1; for (let e = 0; e < 16; e++) before[at + e] = last[k + e] = m[at + e]!; moved = true; }
      else for (let e = 0; e < 16; e++) { const old = last[k + e]!; before[at + e] = old; if (old !== m[at + e]) { moved = true; last[k + e] = m[at + e]!; } }
      if (this.hidden[i] !== 0) for (let e = 0; e < 12; e++) m[at + e] = before[at + e] = 0;
      if (moved) this.dirty[this.shapeOf[i]!] = 2;
    }
    // One extra pass after the last motion lets previousMatrices catch up with matrices.
    for (let s = 0; s < batches.length; s++) this.dirty[s] = this.dirty[s] === 2 ? 1 : 0;
    return batches;
  }
}

/** Large bodies meet each other through pair contacts, so they skip colliders that follow a body. */
const isOwn = (frame: MovingFrame | null): boolean => frame instanceof DebrisFrame && frame.bodyId >= 0;
/** 28 bits, so it stays a small integer in V8. */
const cellKey = (x: number, y: number, z: number): number => ((x & 1023) << 18) | ((y & 255) << 10) | (z & 1023);
function hash(key: number): number { let h = Math.imul(key, 0x9e3779b1); h ^= h >>> 15; return h & 0x3fffffff; }
