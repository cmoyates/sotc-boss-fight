import { Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld } from '../../contracts';
import { gustAt, windAt, windState, WIND_DIRECTION } from '../../core/wind';
import { Random } from '../wildlife/random';

export const StrandType = { ribbon: 0, rope: 1, moss: 2 } as const;
export type StrandKind = keyof typeof StrandType;

export interface StrandSpec {
  kind: StrandKind;
  /** null = static prop: `point` and `normal` are then world space. */
  frame: MovingFrame | null;
  point: Vector3;
  normal: Vector3;
  length: number;
  /** Ribbon width, rope diameter, or moss tuft width in metres. */
  width: number;
  nodes?: number;
  /** The body part it hangs on, in the same space as `point`. */
  capsule?: { a: Vector3; b: Vector3; radius: number };
  climbable?: boolean;
}

export interface StrandHit {
  strand: number;
  /** 0 at the root .. 1 at the tip. */
  t: number;
  point: Vector3;
  velocity: Vector3;
}

export const MAX_NODES = 12;
const GRAVITY = 9.81;
/** m/s for windAt() = 1, and for a gust of amplitude 1. */
const WIND_SPEED = 9;
/** Update period in fixed steps, and the distance up to which it applies: 120, 60, 30, 15 Hz. */
const PERIODS = [1, 2, 4, 8];
const RANGES = [25, 60, 130];
const SOLVER_PASSES = 10;
/** Stop iterating once every segment is within this fraction of its length. */
const LENGTH_TOLERANCE = 0.004;
/** Largest turn of a segment per solve, radians. Violent motion raises the update rate whatever the distance. */
const MAX_TURN = 0.38;
const SLEEP_SPEED = 0.02;
const SLEEP_DELAY = 0.5;

interface Material {
  /** kg per metre of strand, as a function of width. */
  density(width: number): number;
  /** Quadratic drag per metre of path across and along the strand: acceleration = k |u| u. */
  across(width: number): number; along: number;
  flutter: number; bending: number; damping: number;
}
const MATERIAL: Record<StrandKind, Material> = {
  /** Old felted wool rather than silk: it leans in the wind and only streams in a storm. */
  ribbon: { density: (w) => 0.85 * w, across: () => 0.26, along: 0.014, flutter: 0.6, bending: 45, damping: 0.45 },
  rope: { density: (w) => 470 * w * w, across: (w) => 0.0017 / w, along: 0.002, flutter: 0, bending: 30, damping: 0.4 },
  moss: { density: (w) => 0.8 * w, across: () => 0.045, along: 0.01, flutter: 0.15, bending: 60, damping: 1.6 },
};

/**
 * Hanging cloth, roots and moss as chains of point masses.
 *
 * Every chain is simulated in world axes relative to its own root, so attachment is exact and precision does not depend
 * on where in the valley it hangs. Lengths are enforced by solving the whole chain at once (tridiagonal system) instead
 * of many Gauss-Seidel sweeps: a 12-node rope is inextensible after two passes even when violently shaken.
 *
 * Far strands are updated less often and rendered with an interpolation that trails by less than one period, while the
 * root always follows its body part at full rate.
 */
export class Strands {
  readonly count: number;
  // ---- output: RGBA32F texture layout, width = MAX_NODES, height = count; w = 0 at the root .. 1 at the tip.
  // Strands with fewer nodes repeat their tip, so one instanced ribbon mesh of MAX_NODES rows fits all.
  readonly positions: Float32Array;
  readonly previousPositions: Float32Array;
  // ---- per-strand static data
  readonly width: Float32Array;
  readonly length: Float32Array;
  readonly type: Uint8Array;
  readonly seed: Float32Array;
  readonly nodeCount: Uint8Array;
  readonly climbable: Uint8Array;
  /** Index into `frames`; -1 = static. */
  readonly attachFrameId: Int16Array;
  readonly localPoint: Float32Array;
  readonly localNormal: Float32Array;
  readonly frames: MovingFrame[] = [];
  /** 0..3 = 120, 60, 30, 15 Hz. */
  readonly level: Uint8Array;
  readonly asleep: Uint8Array;
  /** Chains solved in the last step, for profiling. */
  solved = 0;

  private readonly current: Float64Array; // relative to root, latest simulated state
  private readonly before: Float64Array; // the one before that
  private readonly velocity: Float64Array; // world
  private readonly force: Float64Array; // newtons, cleared when consumed
  private readonly pulledUntil: Float64Array;
  private readonly root: Float64Array;
  private readonly rootAtSolve: Float64Array;
  private readonly restSegment: Float64Array;
  private readonly invMass: Float64Array;
  private readonly across: Float64Array;
  private readonly materials: Material[] = [];
  private readonly phase: Uint8Array;
  private readonly age: Uint8Array;
  private readonly quiet: Float64Array;
  /** Fastest rotation of any segment at the last solve, rad/s. */
  private readonly spin: Float64Array;
  private readonly capsuleLocal: Float64Array;
  private readonly capsuleRadius: Float64Array;
  /** 1 once the output no longer changes (asleep and both output buffers equal). */
  private readonly published: Uint8Array;
  private time = 0;
  private readonly hit: StrandHit = { strand: -1, t: 0, point: new Vector3(), velocity: new Vector3() };
  private readonly gust = { x: 0, z: 0 };
  // chain solver scratch
  private readonly nx = new Float64Array(MAX_NODES); private readonly ny = new Float64Array(MAX_NODES); private readonly nz = new Float64Array(MAX_NODES);
  private readonly upper = new Float64Array(MAX_NODES); private readonly lambda = new Float64Array(MAX_NODES);
  private readonly start = new Float64Array(MAX_NODES * 3);
  private readonly capsule = new Float64Array(6);

  constructor(specs: StrandSpec[], options: { seed?: number; terrain?: Pick<PhysicsWorld, 'terrainHeight'> } = {}) {
    const n = (this.count = specs.length), random = new Random(options.seed ?? 11);
    this.terrain = options.terrain ?? null;
    this.positions = new Float32Array(n * MAX_NODES * 4); this.previousPositions = new Float32Array(n * MAX_NODES * 4);
    this.width = new Float32Array(n); this.length = new Float32Array(n); this.type = new Uint8Array(n); this.seed = new Float32Array(n);
    this.nodeCount = new Uint8Array(n); this.climbable = new Uint8Array(n); this.attachFrameId = new Int16Array(n).fill(-1);
    this.localPoint = new Float32Array(n * 3); this.localNormal = new Float32Array(n * 3);
    this.level = new Uint8Array(n); this.asleep = new Uint8Array(n);
    const f = (size: number) => new Float64Array(size);
    this.current = f(n * MAX_NODES * 3); this.before = f(n * MAX_NODES * 3); this.velocity = f(n * MAX_NODES * 3); this.force = f(n * MAX_NODES * 3);
    this.pulledUntil = f(n).fill(-1); this.root = f(n * 3); this.rootAtSolve = f(n * 3); this.restSegment = f(n); this.invMass = f(n); this.across = f(n);
    this.phase = new Uint8Array(n); this.age = new Uint8Array(n); this.quiet = f(n); this.spin = f(n);
    this.capsuleLocal = f(n * 6); this.capsuleRadius = f(n); this.published = new Uint8Array(n);

    specs.forEach((spec, s) => {
      const nodes = Math.max(6, Math.min(MAX_NODES, spec.nodes ?? Math.round(5 + spec.length * (spec.kind === 'moss' ? 1.5 : 1))));
      const material = MATERIAL[spec.kind];
      this.materials.push(material);
      this.nodeCount[s] = nodes; this.length[s] = spec.length; this.width[s] = spec.width; this.type[s] = StrandType[spec.kind];
      this.seed[s] = random.next(); this.climbable[s] = (spec.climbable ?? (spec.kind === 'rope' && spec.width >= 0.05)) ? 1 : 0;
      this.restSegment[s] = spec.length / (nodes - 1);
      this.invMass[s] = 1 / (material.density(spec.width) * this.restSegment[s]);
      this.across[s] = material.across(spec.width);
      spec.point.toArray(this.localPoint, s * 3); spec.normal.toArray(this.localNormal, s * 3);
      if (spec.frame) {
        let id = this.frames.indexOf(spec.frame);
        if (id < 0) id = this.frames.push(spec.frame) - 1;
        this.attachFrameId[s] = id;
      }
      if (spec.capsule) {
        spec.capsule.a.toArray(this.capsuleLocal, s * 6); spec.capsule.b.toArray(this.capsuleLocal, s * 6 + 3);
        // The sculpted surface and the coarse capsule differ: never push away what is attached inside it.
        const axis = spec.capsule.b.clone().sub(spec.capsule.a), t = Math.min(1, Math.max(0, spec.point.clone().sub(spec.capsule.a).dot(axis) / Math.max(1e-9, axis.lengthSq())));
        this.capsuleRadius[s] = Math.min(spec.capsule.radius, spec.capsule.a.clone().addScaledVector(axis, t).distanceTo(spec.point));
      }
      this.phase[s] = s % 8;
      this.locateRoot(s);
      this.rootAtSolve.set(this.root.subarray(s * 3, s * 3 + 3), s * 3);
      this.placeHanging(s);
    });
    this.previousPositions.set(this.positions);
  }
  private readonly terrain: Pick<PhysicsWorld, 'terrainHeight'> | null;

  /** Straight down, draped outside its body part. */
  private placeHanging(s: number): void {
    const o = s * MAX_NODES * 3, n = this.nodeCount[s];
    for (let i = 1; i < n; i++) this.current[o + i * 3 + 1] = -i * this.restSegment[s];
    this.loadCapsule(s);
    for (let pass = 0; pass < 30; pass++) { this.collide(s, 0); this.solveChain(s); }
    this.before.set(this.current.subarray(o, o + MAX_NODES * 3), o);
    this.publish(s, 1);
  }

  /** One fixed step. `focus` is the camera (or player) position that decides the level of detail. */
  update(dt: number, focus: Vector3): void {
    this.time += dt;
    this.solved = 0;
    const calm = Math.abs(windState.strength) < 1e-4 && Math.abs(windState.gustAmplitude) < 1e-4;
    const { root, rootAtSolve, positions, previousPositions } = this;
    for (let s = 0; s < this.count; s++) {
      const r = s * 3;
      if (this.attachFrameId[s] >= 0) this.locateRoot(s);
      if (this.asleep[s]) {
        const moved = Math.abs(root[r] - rootAtSolve[r]) + Math.abs(root[r + 1] - rootAtSolve[r + 1]) + Math.abs(root[r + 2] - rootAtSolve[r + 2]);
        if (calm && moved < 1e-3) {
          if (!this.published[s]) {
            const o = s * MAX_NODES * 4;
            for (let k = o; k < o + MAX_NODES * 4; k++) previousPositions[k] = positions[k];
            this.published[s] = 1;
          }
          continue;
        }
        this.wake(s);
      }
      const o = s * MAX_NODES * 4;
      for (let k = o; k < o + MAX_NODES * 4; k++) previousPositions[k] = positions[k];

      // Between solves the drawn shape slides from the previous state to the latest one.
      const period = PERIODS[this.level[s]];
      if (++this.age[s] >= period) {
        const next = this.chooseLevel(s, focus);
        // Phases are staggered so that far strands do not all solve in the same step.
        this.level[s] = next;
        this.solve(s, dt * PERIODS[next], calm);
        this.age[s] = 0;
        this.solved++;
      }
      this.publish(s, (this.age[s] + 1) / PERIODS[this.level[s]]);
    }
  }

  private chooseLevel(s: number, focus: Vector3): number {
    if (this.time < this.pulledUntil[s]) return 0;
    const r = s * 3, d = Math.hypot(this.root[r] - focus.x, this.root[r + 1] - focus.y, this.root[r + 2] - focus.z), now = this.level[s];
    let level = 0;
    while (level < 3 && d > RANGES[level] * (now <= level ? 1.08 : 1)) level++; // hysteresis
    while (level > 0 && this.spin[s] * PERIODS[level] > MAX_TURN * 120) level--;
    // On first use, and whenever rates drop, spread the work: only drop when it is this strand's turn.
    if (level > now && ((Math.round(this.time * 120) + this.phase[s]) & 7) !== 0) return now;
    return level;
  }

  private wake(s: number): void {
    this.asleep[s] = 0; this.published[s] = 0; this.quiet[s] = 0; this.age[s] = PERIODS[this.level[s]];
  }

  private locateRoot(s: number): void {
    const r = s * 3, q = this.localPoint, id = this.attachFrameId[s];
    if (id < 0) { this.root[r] = q[r]; this.root[r + 1] = q[r + 1]; this.root[r + 2] = q[r + 2]; return; }
    const m = this.frames[id].matrix.elements, x = q[r], y = q[r + 1], z = q[r + 2];
    this.root[r] = m[0] * x + m[4] * y + m[8] * z + m[12];
    this.root[r + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    this.root[r + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }

  /** Capsule end points relative to the root. */
  private loadCapsule(s: number): void {
    if (this.capsuleRadius[s] <= 0) return;
    const c = this.capsule, q = this.capsuleLocal, r = s * 3, id = this.attachFrameId[s], m = id < 0 ? null : this.frames[id].matrix.elements;
    for (let k = 0; k < 6; k += 3) {
      const x = q[s * 6 + k], y = q[s * 6 + k + 1], z = q[s * 6 + k + 2];
      c[k] = (m ? m[0] * x + m[4] * y + m[8] * z + m[12] : x) - this.root[r];
      c[k + 1] = (m ? m[1] * x + m[5] * y + m[9] * z + m[13] : y) - this.root[r + 1];
      c[k + 2] = (m ? m[2] * x + m[6] * y + m[10] * z + m[14] : z) - this.root[r + 2];
    }
  }

  private solve(s: number, h: number, calm: boolean): void {
    const o = s * MAX_NODES * 3, r = s * 3, n = this.nodeCount[s], p = this.current, v = this.velocity, start = this.start, force = this.force;
    const material = this.materials[s], across = this.across[s], alongDrag = material.along, inverseMass = this.invMass[s];
    this.before.set(p.subarray(o, o + n * 3), o);

    // The root has moved since the last solve: keep nodes where they are in the world.
    const mx = this.root[r] - this.rootAtSolve[r], my = this.root[r + 1] - this.rootAtSolve[r + 1], mz = this.root[r + 2] - this.rootAtSolve[r + 2];
    this.rootAtSolve[r] = this.root[r]; this.rootAtSolve[r + 1] = this.root[r + 1]; this.rootAtSolve[r + 2] = this.root[r + 2];

    let windX = 0, windZ = 0;
    if (!calm) {
      const mid = o + (n >> 1) * 3, x = this.root[r] + p[mid], z = this.root[r + 2] + p[mid + 2];
      const speed = windAt(x, z) * WIND_SPEED;
      gustAt(x, z, this.gust);
      windX = WIND_DIRECTION.x * speed + this.gust.x * WIND_SPEED; windZ = WIND_DIRECTION.z * speed + this.gust.z * WIND_SPEED;
    }
    const windSpeed = Math.sqrt(windX * windX + windZ * windZ);
    const seed = this.seed[s] * 40, flutter = material.flutter * windSpeed * windSpeed * across, rate = 3.5 + windSpeed * 0.9;
    const bending = Math.min(material.bending, 0.45 / (h * h)), damping = Math.exp(-material.damping * h);
    const pulled = this.time < this.pulledUntil[s];

    for (let i = 1; i < n; i++) {
      const k = o + i * 3;
      p[k] -= mx; p[k + 1] -= my; p[k + 2] -= mz;
    }
    for (let i = 0; i < n * 3; i++) start[i] = p[o + i];

    for (let i = 1; i < n; i++) {
      const k = o + i * 3, j = i * 3;
      // Tangent from the neighbours; drag acts mostly across it.
      const e = i < n - 1 ? j + 3 : j;
      let tx = start[e] - start[j - 3], ty = start[e + 1] - start[j - 2], tz = start[e + 2] - start[j - 1];
      const tl = 1 / (Math.sqrt(tx * tx + ty * ty + tz * tz) + 1e-9); tx *= tl; ty *= tl; tz *= tl;
      let ax = 0, ay = -GRAVITY, az = 0;
      if (flutter > 0) {
        // A wave running down the cloth, pushing sideways to both the wind and the strand.
        const wave = Math.sin(this.time * rate - i * this.restSegment[s] * 2.1 + seed) + 0.5 * Math.sin(this.time * rate * 1.73 - i * this.restSegment[s] * 3.7 + seed * 1.9);
        const sx = ty * windZ, sy = tz * windX - tx * windZ, sz = -ty * windX, sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        const a = sl > 1e-6 ? (wave * flutter * 0.3 * i) / ((n - 1) * sl) : 0;
        ax += sx * a; ay += sy * a; az += sz * a;
      }
      if (i < n - 1) {
        ax += ((start[j - 3] + start[j + 3]) * 0.5 - start[j]) * bending;
        ay += ((start[j - 2] + start[j + 4]) * 0.5 - start[j + 1]) * bending;
        az += ((start[j - 1] + start[j + 5]) * 0.5 - start[j + 2]) * bending;
      }
      if (pulled) { ax += force[k] * inverseMass; ay += force[k + 1] * inverseMass; az += force[k + 2] * inverseMass; }
      let vx = (v[k] + ax * h) * damping, vy = (v[k + 1] + ay * h) * damping, vz = (v[k + 2] + az * h) * damping;
      // Drag is implicit in speed, so even a sheet of silk in a storm stays stable at 15 Hz.
      let ux = windX - vx, uy = -vy, uz = windZ - vz;
      const speed = Math.sqrt(ux * ux + uy * uy + uz * uz), t = ux * tx + uy * ty + uz * tz;
      ux -= tx * t; uy -= ty * t; uz -= tz * t;
      const c = across * speed * h, ca = c / (1 + c), d = alongDrag * speed * h, da = (d / (1 + d)) * t;
      vx += ux * ca + tx * da; vy += uy * ca + ty * da; vz += uz * ca + tz * da;
      p[k] += vx * h; p[k + 1] += vy * h; p[k + 2] += vz * h;
    }

    this.loadCapsule(s);
    this.solveChain(s);
    if (this.collide(s, 0.35)) { this.solveChain(s); this.collide(s, 0); }
    for (let pass = 1; pass < SOLVER_PASSES && this.solveChain(s) > LENGTH_TOLERANCE; pass++);
    const floor = this.terrain ? this.terrain.terrainHeight(this.root[r], this.root[r + 2]) - this.root[r + 1] + 0.03 : -Infinity;

    let fastest = 0;
    const inverse = 1 / h;
    for (let i = 1; i < n; i++) {
      const k = o + i * 3, j = i * 3;
      if (p[k + 1] < floor) p[k + 1] = floor;
      const vx = (v[k] = (p[k] - start[j]) * inverse), vy = (v[k + 1] = (p[k + 1] - start[j + 1]) * inverse), vz = (v[k + 2] = (p[k + 2] - start[j + 2]) * inverse);
      fastest = Math.max(fastest, vx * vx + vy * vy + vz * vz);
      force[k] = force[k + 1] = force[k + 2] = 0;
    }
    v[o] = mx * inverse; v[o + 1] = my * inverse; v[o + 2] = mz * inverse;
    let spin = 0;
    for (let i = 1; i < n; i++) {
      const k = o + i * 3, x = v[k] - v[k - 3], y = v[k + 1] - v[k - 2], z = v[k + 2] - v[k - 1];
      spin = Math.max(spin, x * x + y * y + z * z);
    }
    this.spin[s] = Math.sqrt(spin) / this.restSegment[s];

    if (calm && fastest < SLEEP_SPEED * SLEEP_SPEED && Math.abs(mx) + Math.abs(my) + Math.abs(mz) < 1e-3 * h * 120) {
      this.quiet[s] += h;
      if (this.quiet[s] > SLEEP_DELAY) { this.asleep[s] = 1; this.before.set(p.subarray(o, o + n * 3), o); v.fill(0, o, o + n * 3); }
    } else this.quiet[s] = 0;
  }

  /**
   * One Newton step on all segment lengths together. Equal masses, fixed root. The system is tridiagonal and
   * diagonally dominant, so elimination without pivoting is safe. Returns the largest relative error it found.
   */
  private solveChain(s: number): number {
    const o = s * MAX_NODES * 3, m = this.nodeCount[s] - 1, p = this.current, rest = this.restSegment[s];
    const { nx, ny, nz, upper, lambda } = this;
    let worst = 0;
    for (let i = 0; i < m; i++) {
      const k = o + i * 3, x = p[k + 3] - p[k], y = p[k + 4] - p[k + 1], z = p[k + 5] - p[k + 2];
      const l = Math.sqrt(x * x + y * y + z * z) + 1e-12, inverse = 1 / l;
      worst = Math.max(worst, Math.abs(l - rest));
      nx[i] = x * inverse; ny[i] = y * inverse; nz[i] = z * inverse;
      const off = i > 0 ? -(nx[i] * nx[i - 1] + ny[i] * ny[i - 1] + nz[i] * nz[i - 1]) : 0;
      const pivot = 1 / ((i === 0 ? 1 : 2) + 1e-6 - (i > 0 ? off * upper[i - 1] : 0));
      upper[i] = i < m - 1 ? pivot : 0; // completed below, once the next direction is known
      lambda[i] = (l - rest - (i > 0 ? off * lambda[i - 1] : 0)) * pivot;
      if (i < m - 1) {
        const q = k + 3, x2 = p[q + 3] - p[q], y2 = p[q + 4] - p[q + 1], z2 = p[q + 5] - p[q + 2], l2 = 1 / (Math.sqrt(x2 * x2 + y2 * y2 + z2 * z2) + 1e-12);
        upper[i] = -(nx[i] * x2 + ny[i] * y2 + nz[i] * z2) * l2 * pivot;
      }
    }
    for (let i = m - 2; i >= 0; i--) lambda[i] -= upper[i] * lambda[i + 1];
    for (let i = 0; i < m; i++) {
      const k = o + (i + 1) * 3, a = lambda[i], b = i < m - 1 ? lambda[i + 1] : 0;
      p[k] += -nx[i] * a + (b !== 0 ? nx[i + 1] * b : 0);
      p[k + 1] += -ny[i] * a + (b !== 0 ? ny[i + 1] * b : 0);
      p[k + 2] += -nz[i] * a + (b !== 0 ? nz[i + 1] * b : 0);
    }
    return worst / rest;
  }

  /** Push nodes out of the strand's own body part. `friction` 0..1 also takes away sliding. */
  private collide(s: number, friction: number): boolean {
    const radius = this.capsuleRadius[s];
    if (radius <= 0) return false;
    const o = s * MAX_NODES * 3, n = this.nodeCount[s], p = this.current, c = this.capsule, start = this.start;
    const ex = c[3] - c[0], ey = c[4] - c[1], ez = c[5] - c[2], inverse = 1 / Math.max(1e-9, ex * ex + ey * ey + ez * ez);
    const limit = radius + 0.02;
    let touched = false;
    for (let i = 1; i < n; i++) {
      const k = o + i * 3, dx = p[k] - c[0], dy = p[k + 1] - c[1], dz = p[k + 2] - c[2];
      const t = Math.min(1, Math.max(0, (dx * ex + dy * ey + dz * ez) * inverse));
      const x = dx - ex * t, y = dy - ey * t, z = dz - ez * t, d2 = x * x + y * y + z * z;
      if (d2 >= limit * limit) continue;
      const d = Math.sqrt(d2) + 1e-9, push = (limit - d) / d;
      p[k] += x * push; p[k + 1] += y * push; p[k + 2] += z * push;
      if (friction > 0) {
        const j = i * 3, ux = x / d, uy = y / d, uz = z / d;
        const sx = p[k] - start[j], sy = p[k + 1] - start[j + 1], sz = p[k + 2] - start[j + 2], along = sx * ux + sy * uy + sz * uz;
        p[k] -= (sx - ux * along) * friction; p[k + 1] -= (sy - uy * along) * friction; p[k + 2] -= (sz - uz * along) * friction;
      }
      touched = true;
    }
    return touched;
  }

  private publish(s: number, alpha: number): void {
    const n = this.nodeCount[s], from = s * MAX_NODES * 3, to = s * MAX_NODES * 4, r = s * 3, a = this.before, b = this.current, out = this.positions;
    const x = this.root[r], y = this.root[r + 1], z = this.root[r + 2], scale = 1 / (n - 1);
    if (alpha >= 1) {
      for (let i = 0; i < n; i++) {
        const k = from + i * 3, q = to + i * 4;
        out[q] = x + b[k]; out[q + 1] = y + b[k + 1]; out[q + 2] = z + b[k + 2]; out[q + 3] = i * scale;
      }
    } else {
      // Blend directions, not points: a blend of points would shorten every segment that is turning.
      const rest = this.restSegment[s];
      let px = x, py = y, pz = z;
      out[to] = x; out[to + 1] = y; out[to + 2] = z; out[to + 3] = 0;
      for (let i = 1; i < n; i++) {
        const k = from + i * 3, q = to + i * 4;
        const ax = a[k] - a[k - 3], ay = a[k + 1] - a[k - 2], az = a[k + 2] - a[k - 1];
        const dx = ax + (b[k] - b[k - 3] - ax) * alpha, dy = ay + (b[k + 1] - b[k - 2] - ay) * alpha, dz = az + (b[k + 2] - b[k - 1] - az) * alpha;
        const stretch = rest / (Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
        px += dx * stretch; py += dy * stretch; pz += dz * stretch;
        out[q] = px; out[q + 1] = py; out[q + 2] = pz; out[q + 3] = i * scale;
      }
    }
    const tip = to + (n - 1) * 4;
    for (let q = tip + 4; q < to + MAX_NODES * 4; q += 4) { out[q] = out[tip]; out[q + 1] = out[tip + 1]; out[q + 2] = out[tip + 2]; out[q + 3] = 1; }
  }

  // ------------------------------------------------------------------ climbing

  /** Nearest point on any climbable strand. The result object is reused by the next call. */
  closestOnStrand(point: Vector3, maxDistance: number): StrandHit | null {
    const p = this.positions, hit = this.hit;
    let best = maxDistance * maxDistance, found = -1, segment = 0, fraction = 0;
    for (let s = 0; s < this.count; s++) {
      if (!this.climbable[s]) continue;
      const r = s * 3, reach = this.length[s] * 1.05 + maxDistance;
      const rx = this.root[r] - point.x, ry = this.root[r + 1] - point.y, rz = this.root[r + 2] - point.z;
      if (rx * rx + ry * ry + rz * rz > reach * reach) continue;
      for (let i = 0; i < this.nodeCount[s] - 1; i++) {
        const k = (s * MAX_NODES + i) * 4, ex = p[k + 4] - p[k], ey = p[k + 5] - p[k + 1], ez = p[k + 6] - p[k + 2];
        const dx = point.x - p[k], dy = point.y - p[k + 1], dz = point.z - p[k + 2];
        const t = Math.min(1, Math.max(0, (dx * ex + dy * ey + dz * ez) / (ex * ex + ey * ey + ez * ez + 1e-12)));
        const x = dx - ex * t, y = dy - ey * t, z = dz - ez * t, d = x * x + y * y + z * z;
        if (d < best) { best = d; found = s; segment = i; fraction = t; }
      }
    }
    if (found < 0) return null;
    return this.pointOnStrand(found, (segment + fraction) / (this.nodeCount[found] - 1), hit);
  }

  /** Where a held spot is now: call every step while hanging. */
  pointOnStrand(strand: number, t: number, out: StrandHit = this.hit): StrandHit {
    const last = this.nodeCount[strand] - 1, at = Math.min(1, Math.max(0, t)) * last, i = Math.min(last - 1, Math.floor(at)), f = at - i;
    const k = (strand * MAX_NODES + i) * 4, q = (strand * MAX_NODES + i) * 3, p = this.positions, v = this.velocity;
    out.strand = strand; out.t = at / last;
    out.point.set(p[k] + (p[k + 4] - p[k]) * f, p[k + 1] + (p[k + 5] - p[k + 1]) * f, p[k + 2] + (p[k + 6] - p[k + 2]) * f);
    out.velocity.set(v[q] + (v[q + 3] - v[q]) * f, v[q + 1] + (v[q + 4] - v[q + 1]) * f, v[q + 2] + (v[q + 5] - v[q + 2]) * f);
    return out;
  }

  /** Apply a force in newtons for the next step (call every step while holding). Keeps the strand at full rate. */
  pull(strand: number, t: number, force: Vector3): void {
    const last = this.nodeCount[strand] - 1, at = Math.min(1, Math.max(0, t)) * last, i = Math.min(last - 1, Math.floor(at)), f = at - i;
    const q = (strand * MAX_NODES + i) * 3, a = this.force;
    a[q] += force.x * (1 - f); a[q + 1] += force.y * (1 - f); a[q + 2] += force.z * (1 - f);
    a[q + 3] += force.x * f; a[q + 4] += force.y * f; a[q + 5] += force.z * f;
    this.pulledUntil[strand] = this.time + 0.3;
    if (this.asleep[strand]) this.wake(strand);
  }

  /** Largest relative error of any segment in the simulated state, for tests. */
  lengthError(strand: number): number {
    const o = strand * MAX_NODES * 3, p = this.current;
    let worst = 0;
    for (let i = 0; i < this.nodeCount[strand] - 1; i++) {
      const k = o + i * 3;
      worst = Math.max(worst, Math.abs(Math.hypot(p[k + 3] - p[k], p[k + 4] - p[k + 1], p[k + 5] - p[k + 2]) / this.restSegment[strand] - 1));
    }
    return worst;
  }
}
