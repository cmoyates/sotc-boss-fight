import { Vector3 } from 'three';
import type { EventBus, PhysicsWorld } from '../../contracts';
import { windAt, windState, WIND_DIRECTION } from '../../core/wind';
import { Random } from './random';

type Ground = Pick<PhysicsWorld, 'terrainHeight' | 'terrainMaterial' | 'waterHeight'>;

export const INSECTS = 40, DRAGONFLIES = 7, FISH = 24, HARES = 2;
export const InsectKind = { grasshopper: 0, moth: 1 } as const;
export const HareState = { graze: 0, watch: 1, run: 2, hide: 3 } as const;
/** Columns of `harePose`, HARE_POSE_SIZE floats per animal. Angles in radians, lengths in metres. */
export const HarePose = {
  /** 0..1 through one bound: 0 = hind feet push off, then long flight, fore feet land, gathered flight, hind feet land. */
  gaitPhase: 0,
  /** -1 = back arched, legs gathered under; +1 = stretched out. */
  spineFlex: 1,
  /** Height of the body above its standing height from the bound itself. */
  lift: 2,
  /** Nose-up pitch of the trunk, without the slope of the ground. */
  bodyPitch: 3,
  /** Swing of the leg pairs from vertical, + = forward. Planted feet do not slide at the actual running speed. */
  foreLeg: 4, hindLeg: 5,
  /** 1 while that pair is on the ground. */
  foreContact: 6, hindContact: 7,
  /** 0 = on all fours, 1 = sitting up tall. */
  upright: 8,
  /** 0..1 pressed flat into the grass. */
  crouch: 9,
  /** 0 = ears flat on the back, 1 = up. */
  ears: 10,
  headYaw: 11, headPitch: 12,
  /** Ground slope along the body, + = uphill. */
  slope: 13,
  /** Metres per bound at the moment. */
  stride: 14,
} as const;
export const HARE_POSE_SIZE = 16;

const GRAVITY = 9.81;
/** Leg length used for the swing angles. */
export const HARE_LEG = 0.3;
const HARE_TOP_SPEED = 13;
const clamp = (v: number, low: number, high: number) => (v < low ? low : v > high ? high : v);
const smooth = (low: number, high: number, v: number) => { const t = clamp((v - low) / (high - low), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const H = HareState, P = HarePose;

export interface CritterOptions {
  seed?: number;
  /** Search box for dragonfly and fish places: centre x, z and half sizes. */
  lake?: [number, number, number, number];
  /** Where the hares live: min x, max x, min z, max z. */
  meadow?: [number, number, number, number];
}

/** The small life of the valley. Deliberately sparse: each animal should feel like a find. */
export class Critters {
  // ---- insects out of the grass: pooled, `insectActive` 0 = not drawn
  readonly insectPosition = new Float32Array(INSECTS * 3);
  readonly insectPrevious = new Float32Array(INSECTS * 3);
  readonly insectVelocity = new Float32Array(INSECTS * 3);
  readonly insectActive = new Uint8Array(INSECTS);
  readonly insectKind = new Uint8Array(INSECTS);
  /** Wing beat, radians; stands still while a grasshopper sits. */
  readonly insectWing = new Float32Array(INSECTS);
  /** 0..1 fades out at the end of life. */
  readonly insectScale = new Float32Array(INSECTS);
  // ---- dragonflies
  readonly dragonflyPosition = new Float32Array(DRAGONFLIES * 3);
  readonly dragonflyPrevious = new Float32Array(DRAGONFLIES * 3);
  readonly dragonflyYaw = new Float32Array(DRAGONFLIES);
  /** Nose-down pitch while darting, bank in turns. */
  readonly dragonflyTilt = new Float32Array(DRAGONFLIES * 2);
  dragonflyCount = 0;
  // ---- fish: dark shapes, y is the depth of the body
  readonly fishPosition = new Float32Array(FISH * 3);
  readonly fishPrevious = new Float32Array(FISH * 3);
  readonly fishYaw = new Float32Array(FISH);
  readonly fishTail = new Float32Array(FISH);
  /** Bend of the body, + = left; large in the first moment of flight. */
  readonly fishBend = new Float32Array(FISH);
  readonly fishLength = new Float32Array(FISH);
  readonly fishSpeed = new Float64Array(FISH);
  fishCount = 0;
  // ---- hares: position is on the ground between the feet
  readonly harePosition = new Float32Array(HARES * 3);
  readonly harePrevious = new Float32Array(HARES * 3);
  readonly hareYaw = new Float32Array(HARES);
  readonly hareState = new Uint8Array(HARES);
  readonly hareSpeed = new Float64Array(HARES);
  readonly harePose = new Float32Array(HARES * HARE_POSE_SIZE);
  readonly harePreviousPose = new Float32Array(HARES * HARE_POSE_SIZE);
  /** 0 = visible, 1 = deep in cover (fade or skip drawing). */
  readonly hareHidden = new Float32Array(HARES);

  time = 0;
  private readonly random: Random;
  private readonly insectAge = new Float64Array(INSECTS);
  private readonly insectLife = new Float64Array(INSECTS);
  private readonly insectSeed = new Float64Array(INSECTS);
  private readonly insectState = new Float64Array(INSECTS * 3);
  private readonly insectSpeed = new Float64Array(INSECTS * 3);
  private walked = 0;
  private nextBurst = 1.5;
  private readonly lastPlayer = { x: 0, z: 0, known: false };

  private readonly dragonflyHome = new Float64Array(DRAGONFLIES * 2);
  private readonly dragonflyFrom = new Float64Array(DRAGONFLIES * 3);
  private readonly dragonflyTo = new Float64Array(DRAGONFLIES * 3);
  private readonly dragonflyStart = new Float64Array(DRAGONFLIES);
  private readonly dragonflyFlight = new Float64Array(DRAGONFLIES);
  private readonly dragonflyHover = new Float64Array(DRAGONFLIES);

  private readonly fishState = new Float64Array(FISH * 2);
  private readonly fishTurn = new Float64Array(FISH);
  private readonly fishFleeAt = new Float64Array(FISH).fill(Infinity);
  private readonly fishFlee = new Float64Array(FISH * 2);
  private readonly fishPanic = new Float64Array(FISH);
  private readonly shoal = new Float64Array(FISH * 2);

  private readonly hare = new Float64Array(HARES * 2);
  private readonly hareGoal = new Float64Array(HARES * 2);
  private readonly hareTimer = new Float64Array(HARES);
  private readonly hareHeading = new Float64Array(HARES);
  private readonly hareGait = new Float64Array(HARES);
  private readonly hareRunTime = new Float64Array(HARES);
  private readonly hareReact = new Float64Array(HARES).fill(Infinity);
  private readonly hareCover = new Uint8Array(HARES);
  private readonly hareZig = new Float64Array(HARES);
  private readonly meadow: [number, number, number, number];
  private silenced = false;

  constructor(private readonly ground: Ground, options: CritterOptions = {}) {
    const random = (this.random = new Random(options.seed ?? 23));
    const [cx, cz, hx, hz] = options.lake ?? [-25, -15, 125, 90];
    this.meadow = options.meadow ?? [-70, 80, 85, 185];
    const depthAt = (x: number, z: number) => ground.waterHeight(x, z) - ground.terrainHeight(x, z);
    for (let attempt = 0; attempt < 4000 && this.dragonflyCount < DRAGONFLIES; attempt++) {
      const x = cx + random.range(-hx, hx), z = cz + random.range(-hz, hz), depth = depthAt(x, z);
      if (!(depth > 0.05 && depth < 0.4)) continue;
      const i = this.dragonflyCount++, o = i * 3;
      this.dragonflyHome[i * 2] = x; this.dragonflyHome[i * 2 + 1] = z;
      this.dragonflyTo[o] = this.dragonflyFrom[o] = x; this.dragonflyTo[o + 2] = this.dragonflyFrom[o + 2] = z;
      this.dragonflyTo[o + 1] = this.dragonflyFrom[o + 1] = ground.waterHeight(x, z) + random.range(0.4, 1.1);
      this.dragonflyHover[i] = random.range(0.2, 2);
    }
    // Three shoals of different size in water a wading player can see into.
    for (let attempt = 0; attempt < 6000 && this.fishCount < FISH; attempt++) {
      const x = cx + random.range(-hx, hx), z = cz + random.range(-hz, hz), depth = depthAt(x, z);
      if (!(depth > 0.3 && depth < 0.65)) continue;
      const size = Math.min(FISH - this.fishCount, random.integer(5, 11));
      for (let k = 0; k < size; k++) {
        const i = this.fishCount, a = random.range(0, Math.PI * 2), r = random.range(0.1, 1.3), fx = x + Math.cos(a) * r, fz = z + Math.sin(a) * r;
        if (!(depthAt(fx, fz) > 0.22)) continue;
        this.fishCount++;
        this.fishState[i * 2] = fx; this.fishState[i * 2 + 1] = fz; this.shoal[i * 2] = x; this.shoal[i * 2 + 1] = z;
        this.fishYaw[i] = random.range(-Math.PI, Math.PI); this.fishLength[i] = random.range(0.12, 0.3); this.fishTurn[i] = random.range(0, 100);
      }
    }
    const x = random.range(this.meadow[0] * 0.5, this.meadow[1] * 0.5), z = (this.meadow[2] + this.meadow[3]) / 2;
    for (let i = 0; i < HARES; i++) {
      this.hare[i * 2] = x + i * 3.1; this.hare[i * 2 + 1] = z + i * 1.7;
      this.hareHeading[i] = random.range(-3, 3); this.hareTimer[i] = random.range(3, 9); this.harePose[i * HARE_POSE_SIZE + P.ears] = 0.8;
    }
    this.update(1 / 120, null);
    this.time = 0;
    this.insectPrevious.set(this.insectPosition); this.dragonflyPrevious.set(this.dragonflyPosition); this.fishPrevious.set(this.fishPosition);
    this.harePrevious.set(this.harePosition); this.harePreviousPose.set(this.harePose);
  }

  bind(bus: EventBus): () => void {
    const off = [
      bus.on('creature/footstep', (e) => this.heavyStep(e.position, e.impact)),
      bus.on('creature/handImpact', (e) => this.heavyStep(e.position, e.impact)),
      bus.on('player/splash', (e) => this.ripple(e.position, 0.5 + e.strength)),
      bus.on('player/footstep', (e) => { if (e.material === 'water') this.ripple(e.position, 0.25 + 0.06 * e.speed); }),
      bus.on('player/land', (e) => { if (e.material === 'grass') this.burst(e.position.x, e.position.z, 0, 0, this.random.integer(1, 3)); }),
      bus.on('game/stage', (e) => { if (e.stage === 'silence') this.silence(); }),
    ];
    return () => { for (const f of off) f(); };
  }

  /** When the wind stops the insects do too, and the hares stay in cover. The fish remain. */
  silence(): void {
    this.silenced = true;
    for (let i = 0; i < HARES; i++) this.hareReact[i] = Math.min(this.hareReact[i], this.time + this.random.range(0.5, 3));
  }

  update(dt: number, player: Vector3 | null): void {
    this.time += dt;
    this.insectPrevious.set(this.insectPosition); this.dragonflyPrevious.set(this.dragonflyPosition); this.fishPrevious.set(this.fishPosition);
    this.harePrevious.set(this.harePosition); this.harePreviousPose.set(this.harePose);
    this.updateInsects(dt, player);
    this.updateDragonflies(player);
    this.updateFish(dt, player);
    for (let i = 0; i < HARES; i++) this.updateHare(i, dt, player);
  }

  // ------------------------------------------------------------------ insects

  private updateInsects(dt: number, player: Vector3 | null): void {
    const ground = this.ground, random = this.random;
    if (player && !this.silenced) {
      const last = this.lastPlayer, dx = player.x - last.x, dz = player.z - last.z, moved = Math.hypot(dx, dz);
      const onGround = player.y - ground.terrainHeight(player.x, player.z) < 0.6;
      if (last.known && moved < 1 && onGround) {
        // Counted in metres of grass, so standing still is quiet. Running flushes more than creeping.
        if (moved > 1e-5 && ground.terrainMaterial(player.x, player.z) === 'grass') this.walked += moved * smooth(0.5, 5, moved / dt);
        if (this.walked > this.nextBurst) {
          this.walked = 0; this.nextBurst = random.range(1.6, 7.5);
          this.burst(player.x, player.z, dx / moved, dz / moved, random.chance(0.25) ? random.integer(2, 4) : 1);
        }
      }
      last.x = player.x; last.z = player.z; last.known = true;
    }
    for (let i = 0; i < INSECTS; i++) {
      if (!this.insectActive[i]) continue;
      const o = i * 3, p = this.insectState, v = this.insectSpeed, age = (this.insectAge[i] += dt);
      const wind = windAt(p[o], p[o + 2]) * 9 * 0.35; // sheltered among the stalks
      const floor = ground.terrainHeight(p[o], p[o + 2]) + 0.06;
      if (this.insectKind[i] === InsectKind.grasshopper) {
        const flying = p[o + 1] > floor || v[o + 1] > 0;
        if (flying) {
          // Ballistic, wings only soften the fall.
          v[o] += (WIND_DIRECTION.x * wind - v[o]) * 0.5 * dt; v[o + 2] += (WIND_DIRECTION.z * wind - v[o + 2]) * 0.5 * dt;
          v[o + 1] -= (GRAVITY + (v[o + 1] < 0 ? 1.6 * v[o + 1] : 0)) * dt;
          this.insectWing[i] = (this.insectWing[i] + dt * 230) % (Math.PI * 2);
          p[o] += v[o] * dt; p[o + 1] += v[o + 1] * dt; p[o + 2] += v[o + 2] * dt;
          const land = ground.terrainHeight(p[o], p[o + 2]) + 0.06;
          if (p[o + 1] <= land && v[o + 1] < 0) { p[o + 1] = land; v[o] = v[o + 1] = v[o + 2] = 0; this.insectLife[i] = age + 0.8; }
        }
      } else {
        // Moths: slow, bumpy, blown about, back into the grass after a few seconds.
        const s = this.insectSeed[i], away = Math.exp(-age * 0.9), rise = age < this.insectLife[i] * 0.45 ? 1 : -1;
        const tx = Math.cos(s + 1.9 * Math.sin(age * 2.3 + s)) * (0.7 + 1.2 * away) + WIND_DIRECTION.x * wind * 0.7;
        const tz = Math.sin(s + 1.9 * Math.sin(age * 2.3 + s)) * (0.7 + 1.2 * away) + WIND_DIRECTION.z * wind * 0.7;
        const ty = rise * 0.42 + 0.75 * Math.sin(age * 9.1 + s * 3) + 0.3 * Math.sin(age * 15.7 + s);
        v[o] += (tx - v[o]) * 5 * dt; v[o + 1] += (ty - v[o + 1]) * 7 * dt; v[o + 2] += (tz - v[o + 2]) * 5 * dt;
        p[o] += v[o] * dt; p[o + 1] = Math.max(p[o + 1] + v[o + 1] * dt, ground.terrainHeight(p[o], p[o + 2]) + 0.08); p[o + 2] += v[o + 2] * dt;
        this.insectWing[i] = (this.insectWing[i] + dt * 75) % (Math.PI * 2);
        if (this.silenced) this.insectLife[i] = Math.min(this.insectLife[i], age + 1);
      }
      this.insectScale[i] = clamp((this.insectLife[i] - age) * 3, 0, 1);
      if (age >= this.insectLife[i]) this.insectActive[i] = 0;
      for (let k = 0; k < 3; k++) { this.insectPosition[o + k] = p[o + k]; this.insectVelocity[o + k] = v[o + k]; }
    }
  }

  /** `count` insects leave the grass just ahead of someone moving in direction (dx, dz). */
  burst(x: number, z: number, dx: number, dz: number, count: number): void {
    const random = this.random, ground = this.ground;
    for (let i = 0; i < INSECTS && count > 0; i++) {
      if (this.insectActive[i]) continue;
      const a = random.range(-1.3, 1.3), base = dx || dz ? Math.atan2(dz, dx) : random.range(-Math.PI, Math.PI), r = random.range(0.6, 1.7), o = i * 3;
      const px = x + Math.cos(base + a) * r, pz = z + Math.sin(base + a) * r;
      count--;
      if (ground.terrainMaterial(px, pz) !== 'grass') continue;
      const moth = random.chance(0.3), away = base + a * 1.15 + random.range(-0.35, 0.35), speed = random.range(1.5, 2.9);
      this.insectActive[i] = 1; this.insectKind[i] = moth ? InsectKind.moth : InsectKind.grasshopper;
      this.insectAge[i] = 0; this.insectLife[i] = moth ? random.range(2.5, 5.5) : 4; this.insectSeed[i] = away; this.insectScale[i] = 1;
      this.insectState[o] = px; this.insectState[o + 1] = ground.terrainHeight(px, pz) + 0.25; this.insectState[o + 2] = pz;
      this.insectSpeed[o] = Math.cos(away) * (moth ? 1.2 : speed); this.insectSpeed[o + 1] = moth ? 1.3 : random.range(2.4, 3.9); this.insectSpeed[o + 2] = Math.sin(away) * (moth ? 1.2 : speed);
      for (let k = 0; k < 3; k++) this.insectPosition[o + k] = this.insectPrevious[o + k] = this.insectState[o + k];
    }
  }

  // ------------------------------------------------------------------ dragonflies

  /** Hang still, dart, hang still: minimum-jerk flights between points of a small territory. */
  private updateDragonflies(player: Vector3 | null): void {
    const random = this.random, from = this.dragonflyFrom, to = this.dragonflyTo;
    for (let i = 0; i < this.dragonflyCount; i++) {
      const o = i * 3, t = (this.time - this.dragonflyStart[i]) / Math.max(1e-3, this.dragonflyFlight[i]);
      const threatened = player !== null && t > 1 && Math.hypot(player.x - to[o], player.z - to[o + 2]) < 2.2;
      if (this.time > this.dragonflyStart[i] + this.dragonflyFlight[i] + this.dragonflyHover[i] || (threatened && !this.silenced)) {
        from[o] = to[o]; from[o + 1] = to[o + 1]; from[o + 2] = to[o + 2];
        for (let attempt = 0; attempt < 6; attempt++) {
          const a = random.range(0, Math.PI * 2), r = 4.5 * Math.sqrt(random.next());
          const x = this.dragonflyHome[i * 2] + Math.cos(a) * r, z = this.dragonflyHome[i * 2 + 1] + Math.sin(a) * r, water = this.ground.waterHeight(x, z);
          if (water === -Infinity || (player && Math.hypot(player.x - x, player.z - z) < 2.5)) continue;
          // After the silence they settle on the reeds and do not start again.
          to[o] = x; to[o + 1] = Math.max(water, this.ground.terrainHeight(x, z)) + (this.silenced ? 0.12 : random.range(0.35, 1.3)); to[o + 2] = z;
          break;
        }
        const d = Math.hypot(to[o] - from[o], to[o + 1] - from[o + 1], to[o + 2] - from[o + 2]);
        this.dragonflyStart[i] = this.time; this.dragonflyFlight[i] = 0.18 + d / (this.silenced ? 1.2 : random.range(2.2, 4.2));
        this.dragonflyHover[i] = this.silenced ? Infinity : random.chance(0.35) ? random.range(0.15, 0.5) : random.range(0.8, 3.5);
      }
      const flight = Math.max(1e-3, this.dragonflyFlight[i]), s = clamp((this.time - this.dragonflyStart[i]) / flight, 0, 1), e = s * s * s * (10 + s * (6 * s - 15));
      const rate = 30 * s * s * (1 - s) * (1 - s) / flight; // de/dt
      const calm = this.silenced && s >= 1 ? 0 : 1, w = this.time, q = i * 2.4;
      const x = from[o] + (to[o] - from[o]) * e, z = from[o + 2] + (to[o + 2] - from[o + 2]) * e;
      this.dragonflyPosition[o] = x + calm * 0.018 * Math.sin(w * 7.1 + q);
      this.dragonflyPosition[o + 1] = from[o + 1] + (to[o + 1] - from[o + 1]) * e + calm * 0.014 * Math.sin(w * 9.7 + q * 2);
      this.dragonflyPosition[o + 2] = z + calm * 0.018 * Math.sin(w * 6.3 + q * 3);
      const vx = (to[o] - from[o]) * rate, vz = (to[o + 2] - from[o + 2]) * rate, speed = Math.hypot(vx, vz);
      // Hovering they face the wind; darting they face where they go.
      const target = speed > 0.5 ? Math.atan2(vx, vz) : windState.strength > 0.02 ? Math.atan2(-WIND_DIRECTION.x, -WIND_DIRECTION.z) + 0.5 * Math.sin(q) : this.dragonflyYaw[i];
      const turn = wrap(target - this.dragonflyYaw[i]);
      const step = clamp(turn * 0.12, -0.14, 0.14);
      this.dragonflyYaw[i] = wrap(this.dragonflyYaw[i] + step);
      this.dragonflyTilt[i * 2] += (clamp(speed * 0.07, 0, 0.45) - this.dragonflyTilt[i * 2]) * 0.1;
      this.dragonflyTilt[i * 2 + 1] += (clamp(step * 6, -0.6, 0.6) - this.dragonflyTilt[i * 2 + 1]) * 0.1;
    }
  }

  // ------------------------------------------------------------------ fish

  /** A disturbance on the water. The news travels at 5 m/s; strength 1 frightens fish within about 7 m. */
  ripple(position: Vector3, strength: number): void {
    const reach = 7 * strength;
    if (this.ground.waterHeight(position.x, position.z) === -Infinity) return;
    for (let i = 0; i < this.fishCount; i++) {
      const dx = this.fishState[i * 2] - position.x, dz = this.fishState[i * 2 + 1] - position.z, d = Math.hypot(dx, dz);
      if (d > reach) continue;
      const at = this.time + d / 5 + 0.02 + 0.08 * this.random.next();
      if (at < this.fishFleeAt[i]) { this.fishFleeAt[i] = at; this.fishFlee[i * 2] = position.x; this.fishFlee[i * 2 + 1] = position.z; }
    }
  }

  private updateFish(dt: number, player: Vector3 | null): void {
    const ground = this.ground, random = this.random, state = this.fishState;
    for (let i = 0; i < this.fishCount; i++) {
      const o = i * 3, q = i * 2, x = state[q], z = state[q + 1];
      if (player && Math.hypot(player.x - x, player.z - z) < 1.6 && player.y < ground.waterHeight(x, z) + 0.5 && this.fishPanic[i] < 0.3 && this.fishFleeAt[i] === Infinity) {
        this.fishFleeAt[i] = this.time + 0.05; this.fishFlee[q] = player.x; this.fishFlee[q + 1] = player.z;
      }
      let yaw = this.fishYaw[i], turn = 0, wanted = 0.12 + 0.1 * Math.sin(this.time * 0.4 + this.fishTurn[i]);
      if (this.time >= this.fishFleeAt[i]) {
        // C-start: one violent bend away from the source, then a sprint.
        this.fishFleeAt[i] = Infinity; this.fishPanic[i] = 1;
        const away = Math.atan2(x - this.fishFlee[q], z - this.fishFlee[q + 1]) + random.range(-0.5, 0.5);
        this.fishFlee[q] = away; this.fishBend[i] = Math.sign(wrap(away - yaw)) || 1;
      }
      const panic = this.fishPanic[i];
      this.fishPanic[i] *= Math.exp(-dt / 0.7);
      if (panic > 0.12) { turn = clamp(wrap(this.fishFlee[q] - yaw) * 14, -16, 16); wanted = 2.6 * panic; }
      else {
        // Loose shoal: stay near the others and the home spot, face roughly the same way, drift.
        let cx = 0, cz = 0, sx = 0, sz = 0, hx = 0, hz = 0, n = 0;
        for (let j = 0; j < this.fishCount; j++) {
          if (j === i || this.shoal[j * 2] !== this.shoal[q]) continue;
          const dx = state[j * 2] - x, dz = state[j * 2 + 1] - z, d = Math.hypot(dx, dz) + 1e-6;
          cx += dx; cz += dz; hx += Math.sin(this.fishYaw[j]); hz += Math.cos(this.fishYaw[j]); n++;
          if (d < 0.35) { sx -= (dx / d) * (0.35 - d); sz -= (dz / d) * (0.35 - d); }
        }
        const w = n ? 1 / n : 0, home = 0.12;
        const tx = cx * w * 0.35 + sx * 8 + hx * w * 0.5 + (this.shoal[q] - x) * home + 0.4 * Math.sin(this.time * 0.23 + this.fishTurn[i]);
        const tz = cz * w * 0.35 + sz * 8 + hz * w * 0.5 + (this.shoal[q + 1] - z) * home + 0.4 * Math.cos(this.time * 0.19 + this.fishTurn[i]);
        turn = clamp(wrap(Math.atan2(tx, tz) - yaw) * 1.4, -1.6, 1.6);
        if (Math.hypot(x - this.shoal[q], z - this.shoal[q + 1]) > 4) wanted += 0.2;
      }
      yaw = wrap(yaw + turn * dt);
      const speed = (this.fishSpeed[i] += (wanted - this.fishSpeed[i]) * Math.min(1, dt * (wanted > this.fishSpeed[i] ? 14 : 2.2)));
      let nx = x + Math.sin(yaw) * speed * dt, nz = z + Math.cos(yaw) * speed * dt;
      const depth = ground.waterHeight(nx, nz) - ground.terrainHeight(nx, nz), here = ground.waterHeight(x, z) - ground.terrainHeight(x, z);
      if (!(depth > 0.2) && depth < here) {
        // Too shallow: slide along the shore toward deeper water instead of beaching.
        nx = x; nz = z;
        const gx = ground.terrainHeight(x - 0.5, z) - ground.terrainHeight(x + 0.5, z), gz = ground.terrainHeight(x, z - 0.5) - ground.terrainHeight(x, z + 0.5);
        const deeper = Math.atan2(gx, gz);
        yaw = wrap(yaw + clamp(wrap(deeper - yaw), -10 * dt, 10 * dt)); this.fishFlee[q] = deeper;
      }
      state[q] = nx; state[q + 1] = nz; this.fishYaw[i] = yaw;
      this.fishTail[i] = (this.fishTail[i] + dt * (5 + speed * 26)) % (Math.PI * 2);
      this.fishBend[i] += (clamp(turn * 0.06, -0.8, 0.8) - this.fishBend[i]) * Math.min(1, dt * 12);
      const water = ground.waterHeight(nx, nz), bed = ground.terrainHeight(nx, nz);
      this.fishPosition[o] = nx; this.fishPosition[o + 1] = bed + (water - bed) * 0.45; this.fishPosition[o + 2] = nz;
    }
  }

  // ------------------------------------------------------------------ hares

  private heavyStep(position: Vector3, impact: number): void {
    this.ripple(position, 2.2 * impact);
    for (let i = 0; i < HARES; i++) {
      const d = Math.hypot(this.hare[i * 2] - position.x, this.hare[i * 2 + 1] - position.z);
      if (d > 45 * Math.min(1.3, 0.4 + 0.6 * impact)) continue;
      // Felt through the ground. Very near: bolt for cover first. Otherwise press flat where it is.
      if (d < 16) this.bolt(i, position.x, position.z, true);
      else if (this.hareState[i] !== H.run) { this.hareState[i] = H.hide; this.hareTimer[i] = this.random.range(6, 13); }
      else this.hareCover[i] = 1;
    }
  }

  /** Pick somewhere to run: away from the threat, inside the meadow, dry, not steep, away from the edge. */
  private bolt(i: number, fromX: number, fromZ: number, cover: boolean): void {
    const random = this.random, x = this.hare[i * 2], z = this.hare[i * 2 + 1], [minX, maxX, minZ, maxZ] = this.meadow;
    let best = -Infinity;
    for (let attempt = 0; attempt < 12; attempt++) {
      const a = Math.atan2(z - fromZ, x - fromX) + random.range(-1, 1) * (0.3 + attempt * 0.2), r = random.range(28, 55);
      const gx = x + Math.cos(a) * r, gz = z + Math.sin(a) * r;
      let score = Math.hypot(gx - fromX, gz - fromZ) - Math.abs(wrap(a - Math.atan2(z - fromZ, x - fromX))) * 9;
      score -= 4 * (Math.max(0, minX - gx) + Math.max(0, gx - maxX) + Math.max(0, minZ - gz) + Math.max(0, gz - maxZ));
      if (this.ground.waterHeight(gx, gz) > this.ground.terrainHeight(gx, gz)) score -= 200;
      const rise = Math.abs(this.ground.terrainHeight(gx, gz) - this.ground.terrainHeight(x, z)) / r;
      if (rise > 0.35) score -= 100;
      if (this.ground.terrainMaterial(gx, gz) !== 'grass') score -= 25;
      if (score > best) { best = score; this.hareGoal[i * 2] = gx; this.hareGoal[i * 2 + 1] = gz; }
    }
    if (this.hareState[i] !== H.run) { this.hareRunTime[i] = 0; this.hareGait[i] = 0; }
    this.hareState[i] = H.run; this.hareCover[i] = cover ? 1 : 0;
    this.hareZig[i] = random.sign();
  }

  private updateHare(i: number, dt: number, player: Vector3 | null): void {
    const random = this.random, ground = this.ground, h = i * 2, pose = this.harePose, b = i * HARE_POSE_SIZE;
    let x = this.hare[h], z = this.hare[h + 1];
    const other = (1 - i) * 2;
    const distance = player ? Math.hypot(player.x - x, player.z - z) : Infinity;
    this.hareTimer[i] -= dt;
    let speedTarget = 0, upright = 0, crouch = 0, ears = 0.8, headYaw = 0, headPitch = 0;
    const toPlayer = player ? wrap(Math.atan2(player.x - x, player.z - z) - this.hareHeading[i]) : 0;

    if (this.time >= this.hareReact[i] && this.silenced) { if (this.hareState[i] !== H.run) this.hareState[i] = H.hide; this.hareTimer[i] = Infinity; }
    if (distance < 13 && this.hareState[i] !== H.run && !(this.hareState[i] === H.hide && distance > 5)) this.bolt(i, player!.x, player!.z, false);

    switch (this.hareState[i]) {
      case H.graze:
        headPitch = -0.7 + 0.12 * Math.sin(this.time * 9 + i * 2) * smooth(-0.2, 0.3, Math.sin(this.time * 0.9 + i)); ears = 0.65;
        if (distance < 48) { this.hareState[i] = H.watch; this.hareTimer[i] = random.range(4, 10); }
        else if (this.hareTimer[i] < 0) {
          this.hareTimer[i] = random.range(5, 14);
          if (random.chance(0.35)) this.hareState[i] = H.watch;
          else { // one or two lazy hops, never far from the other
            const a = Math.hypot(this.hare[other] - x, this.hare[other + 1] - z) > 7 ? Math.atan2(this.hare[other] - x, this.hare[other + 1] - z) : random.range(-3.1, 3.1);
            this.hareGoal[h] = x + Math.sin(a) * 1.3; this.hareGoal[h + 1] = z + Math.cos(a) * 1.3; this.hareRunTime[i] = -random.range(0.5, 1.1);
          }
        }
        // Negative run time = a slow lope to a nearby tuft.
        if (this.hareRunTime[i] < 0) { this.hareRunTime[i] = Math.min(0, this.hareRunTime[i] + dt); speedTarget = 1.3; headPitch = -0.1; }
        break;
      case H.watch:
        upright = 1; ears = 1;
        headYaw = player && distance < 70 ? clamp(toPlayer, -1.3, 1.3) : 0.6 * Math.sin(this.time * 0.5 + i * 2);
        // Turn the body too if the watcher is behind.
        if (distance < 70 && Math.abs(toPlayer) > 1.1) this.hareHeading[i] = wrap(this.hareHeading[i] + clamp(toPlayer, -1, 1) * 1.5 * dt);
        if (this.hareTimer[i] < 0 && distance > 48) { this.hareState[i] = H.graze; this.hareTimer[i] = random.range(5, 12); }
        break;
      case H.run: {
        this.hareRunTime[i] += dt;
        const left = Math.hypot(this.hareGoal[h] - x, this.hareGoal[h + 1] - z);
        speedTarget = Math.min(HARE_TOP_SPEED, 2 + Math.sqrt(2 * 7 * Math.max(0, left - 1)));
        ears = 0.25;
        if (left < 1.6 || this.hareRunTime[i] > 9) {
          this.hareRunTime[i] = 0;
          if (this.hareCover[i]) { this.hareState[i] = H.hide; this.hareTimer[i] = random.range(7, 14); }
          else { this.hareState[i] = H.watch; this.hareTimer[i] = random.range(5, 10); }
        } else if (distance < 11 && this.hareRunTime[i] > 1.2) { this.bolt(i, player!.x, player!.z, this.hareCover[i] === 1); this.hareRunTime[i] = 0.3; }
        break;
      }
      default: // hide
        crouch = 1; ears = 0;
        if (this.hareTimer[i] < 0) { this.hareState[i] = H.watch; this.hareTimer[i] = random.range(3, 7); }
    }

    // Steering: a hare cannot turn harder than its feet hold; at speed it jinks from side to side.
    const speed = this.hareSpeed[i];
    this.hareSpeed[i] = Math.max(0, speed + clamp(speedTarget - speed, -13 * dt, 9.5 * dt));
    if (this.hareSpeed[i] > 0.05 && speedTarget > 0) {
      let want = Math.atan2(this.hareGoal[h] - x, this.hareGoal[h + 1] - z);
      if (this.hareState[i] === H.run && speed > 6) want += this.hareZig[i] * 0.55 * Math.sign(Math.sin(this.hareRunTime[i] * 3.6)) * smooth(9, 18, Math.hypot(this.hareGoal[h] - x, this.hareGoal[h + 1] - z));
      const limit = Math.min(7, 11 / Math.max(speed, 0.8)) * dt;
      this.hareHeading[i] = wrap(this.hareHeading[i] + clamp(wrap(want - this.hareHeading[i]) * 0.2, -limit, limit));
    }
    const sine = Math.sin(this.hareHeading[i]), cosine = Math.cos(this.hareHeading[i]);
    const nx = x + sine * this.hareSpeed[i] * dt, nz = z + cosine * this.hareSpeed[i] * dt;
    if (ground.waterHeight(nx, nz) > ground.terrainHeight(nx, nz) + 0.02) { this.hareSpeed[i] *= 0.9; this.hareGoal[h] = x - sine * 20; this.hareGoal[h + 1] = z - cosine * 20; this.hareHeading[i] = wrap(this.hareHeading[i] + 4 * dt); }
    else { x = this.hare[h] = nx; z = this.hare[h + 1] = nz; }

    this.gait(i, dt);
    const slope = Math.atan((ground.terrainHeight(x + sine * 0.3, z + cosine * 0.3) - ground.terrainHeight(x - sine * 0.3, z - cosine * 0.3)) / 0.6);
    const ease = (column: number, target: number, seconds: number) => { pose[b + column] += (target - pose[b + column]) * Math.min(1, dt / seconds); };
    ease(P.slope, slope, 0.06); ease(P.upright, this.hareSpeed[i] > 0.4 ? 0 : upright, 0.16); ease(P.crouch, this.hareSpeed[i] > 1.5 ? 0 : crouch, 0.12);
    ease(P.ears, ears, 0.1); ease(P.headYaw, headYaw, 0.09); ease(P.headPitch, headPitch, 0.12);
    this.hareHidden[i] += ((this.hareState[i] === H.hide ? 1 : 0) - this.hareHidden[i]) * Math.min(1, dt / 0.5);
    this.hareYaw[i] = this.hareHeading[i];
    this.harePosition[i * 3] = x; this.harePosition[i * 3 + 1] = ground.terrainHeight(x, z); this.harePosition[i * 3 + 2] = z;
  }

  /**
   * Bounding gallop. Stride grows with speed faster than frequency does (hares: about 3.3 bounds/s flat out).
   * One bound: hind stance, stretched flight, fore stance, gathered flight. Heights in the air are true ballistic arcs
   * for the time spent there, and a planted leg swings exactly as fast as the ground passes beneath.
   */
  private gait(i: number, dt: number): void {
    const pose = this.harePose, b = i * HARE_POSE_SIZE, speed = this.hareSpeed[i];
    const blend = smooth(0.15, 1.2, speed);
    const frequency = 1.9 + 1.5 * smooth(0, HARE_TOP_SPEED, speed);
    if (speed > 0.15) this.hareGait[i] = (this.hareGait[i] + frequency * dt) % 1;
    else if (this.hareGait[i] !== 0) { this.hareGait[i] += dt * 3; if (this.hareGait[i] >= 1) this.hareGait[i] = 0; }
    const phase = this.hareGait[i], stride = speed / frequency;
    // Stance is short at speed: a leg can only sweep about 0.42 m.
    const stance = clamp(0.42 / Math.max(stride, 0.01), 0.1, 0.32);
    const long = (1 - 2 * stance) * 0.58, takeoff = stance, foreDown = stance + long, foreUp = foreDown + stance;
    const hind = phase < takeoff, fore = phase >= foreDown && phase < foreUp;
    let lift = 0;
    if (phase >= takeoff && phase < foreDown) { const T = long / frequency, t = (phase - takeoff) / frequency; lift = 0.5 * GRAVITY * t * (T - t); }
    else if (phase >= foreUp) { const T = (1 - foreUp) / frequency, t = (phase - foreUp) / frequency; lift = 0.5 * GRAVITY * t * (T - t); }
    else { const s = hind ? phase / stance : (phase - foreDown) / stance; lift = -0.035 * Math.sin(Math.PI * s); } // legs give a little
    // Planted: the foot moves backward under the body at ground speed. In the air: swing forward, eased.
    const sweep = stance * stride * 0.5;
    const swing = (s: number) => -sweep + 2 * sweep * (s - Math.sin(2 * Math.PI * s) / (2 * Math.PI));
    const hindFoot = hind ? sweep - (phase / stance) * 2 * sweep : swing((phase - stance) / (1 - stance));
    const foreAt = (phase - foreDown + 1) % 1, foreFoot = fore ? sweep - (foreAt / stance) * 2 * sweep : swing((foreAt - stance) / (1 - stance));
    // Stretched in the middle of the long flight, gathered in the middle of the short one.
    const middle = takeoff + long / 2;
    pose[b + P.gaitPhase] = phase; pose[b + P.spineFlex] = Math.cos((phase - middle) * Math.PI * 2) * blend;
    pose[b + P.lift] = lift * blend; pose[b + P.bodyPitch] = 0.2 * Math.sin((middle - phase) * Math.PI * 2 + 0.25) * blend;
    pose[b + P.foreLeg] = Math.atan2(foreFoot, HARE_LEG) * blend; pose[b + P.hindLeg] = Math.atan2(hindFoot, HARE_LEG) * blend;
    pose[b + P.foreContact] = speed < 0.15 || fore ? 1 : 0; pose[b + P.hindContact] = speed < 0.15 || hind ? 1 : 0;
    pose[b + P.stride] = stride;
  }
}
