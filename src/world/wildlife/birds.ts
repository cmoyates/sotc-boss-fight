import { Vector3 } from 'three';
import type { EventBus, MovingFrame, PhysicsWorld } from '../../contracts';
import { gustAt, windAt, windState, WIND_DIRECTION } from '../../core/wind';
import type { CapsuleSet } from './capsules';
import { Random } from './random';
import type { Roost } from './roosts';

export const BirdMode = {
  perched: 0, launch: 1, flee: 2, flock: 3, approach: 4, land: 5,
  /** After the silence: up, once round, away. */
  rise: 6, circle: 7, leave: 8, gone: 9,
} as const;
export const BirdActivity = { idle: 0, look: 1, preen: 2, hop: 3, alert: 4 } as const;

export interface BirdOptions {
  count?: number;
  seed?: number;
  /** Fraction already on the wing at the start. */
  airborne?: number;
  /** Mean seconds between calm, unprovoked flights of one bird. */
  sortieInterval?: number;
}

/** Body origin above the perch: legs plus half a body. */
export const PERCH_HEIGHT = 0.17;
const GRAVITY = 9.81;
/** Full wind speed in m/s for windAt() = 1. */
export const WIND_SPEED = 9;
const STALL_SPEED = 5.4;
const PARASITIC_DRAG = 0.0029, INDUCED_DRAG = 0.44;
const MAX_THRUST = 6.5;
const NEIGHBOURS = 7;
const SOCIAL_STRIDE = 8;
const SEPARATION = 3.4;
const HARD_SEPARATION = 1.05;
const MAX_FLOCKS = 5;
const NEVER = 1e9;
const CLIFF_X = -152, CLIFF_Z = 15;
const M = BirdMode, A = BirdActivity;

const clamp = (v: number, low: number, high: number) => (v < low ? low : v > high ? high : v);
const smooth = (low: number, high: number, v: number) => { const t = clamp((v - low) / (high - low), 0, 1); return t * t * (3 - 2 * t); };

/**
 * About 140 white, long-winged birds.
 *
 * In the air each bird is a point mass with lift along its banked body axis, drag, and thrust that exists only while
 * it flaps. Behaviour asks for an acceleration; the flight model decides what the wings can give. Gliding, banking,
 * flap bouts and soaring in rising air are consequences, not animations.
 *
 * Body space: +Z forward, +Y up, +X left. All arrays are flat and never reallocated.
 */
export class Birds {
  readonly count: number;
  // ---- output for the renderer
  readonly position: Float32Array;
  readonly previousPosition: Float32Array;
  readonly orientation: Float32Array;
  readonly previousOrientation: Float32Array;
  /** Radians, 0..2pi; 0 = top of the stroke. */
  readonly flapPhase: Float32Array;
  /** 0 = wings held still, 1 = full power. */
  readonly flapAmount: Float32Array;
  /** 0 perched and folded .. 1 fully spread. */
  readonly wingFold: Float32Array;
  /** Head yaw and pitch relative to the body, radians. */
  readonly headPose: Float32Array;
  /** 0 tucked .. 1 legs down. */
  readonly legs: Float32Array;
  readonly mode: Uint8Array;
  readonly activity: Uint8Array;
  /** Birds that still exist; gone birds have mode `gone` and must not be drawn. */
  alive: number;
  airborne = 0;
  time = 0;
  silenced = false;

  // ---- simulation state, public for tests and debugging
  readonly velocity: Float64Array;
  readonly bank: Float64Array;
  readonly roostOf: Int16Array;
  readonly launchedAt: Float64Array;
  readonly landedAt: Float64Array;
  flockCount = 3;
  readonly flockOf: Uint8Array;

  private readonly random: Random;
  private readonly p: Float64Array;
  private readonly bankRate: Float64Array;
  private readonly thrust: Float64Array;
  private readonly thrustDebt: Float64Array;
  private readonly bout: Uint8Array;
  /** 1 while too slow to fly on the wing alone: beating hard until there is airspeed. */
  private readonly powered: Uint8Array;
  private readonly modeTime: Float64Array;
  private readonly alarmAt: Float64Array;
  private readonly alarmStrength: Float64Array;
  private readonly threat: Float64Array;
  private readonly returnAt: Float64Array;
  private readonly sortieAt: Float64Array;
  private readonly calm: Uint8Array;
  private readonly panic: Float64Array;
  private readonly fleeTime: Float64Array;
  private readonly heading: Float64Array;
  private readonly roostVelocity: Float64Array;
  private readonly shake: Float64Array;
  private readonly settled: Uint8Array;
  private readonly offset: Float64Array;
  private readonly hopFrom: Float64Array;
  private readonly hopTo: Float64Array;
  private readonly activityUntil: Float64Array;
  private readonly activityStart: Float64Array;
  private readonly headTarget: Float64Array;
  private readonly social: Float64Array;
  private readonly avoid: Float64Array;
  private readonly circled: Float64Array;
  private readonly trait: Float64Array;
  private readonly approachSide: Float64Array;
  private readonly flying: Int16Array;
  private readonly push: Float64Array;

  private readonly roostCount: number;
  private readonly roostFrame: (MovingFrame | null)[] = [];
  private readonly roostPoint: Float64Array;
  private readonly roostNormal: Float64Array;
  private readonly occupant: Int16Array;
  private readonly disturbedUntil: Float64Array;
  /** Perches that no longer exist. */
  private readonly lost: Uint8Array;

  private readonly flockDirection = new Float64Array(MAX_FLOCKS);
  private readonly flockRadius = new Float64Array(MAX_FLOCKS);
  private readonly flockHeight = new Float64Array(MAX_FLOCKS);
  private readonly flockPhase = new Float64Array(MAX_FLOCKS);
  private readonly flockSum = new Float64Array(MAX_FLOCKS * 4);
  private readonly flockMean = new Float64Array(MAX_FLOCKS * 4);
  /** Each flock follows an invisible leader that wheels, drifts, and waits for stragglers. */
  private readonly guide = new Float64Array(MAX_FLOCKS * 3);
  private readonly guideVelocity = new Float64Array(MAX_FLOCKS * 3);
  /** One flock may leave the creature to use the lift along the west cliff. */
  private cliffFlock = -1;
  private cliffUntil = 0;
  private lastRegroup = -NEVER;
  private readonly risePoint = { x: 0, z: 0 };

  private tick = 0;
  private recentLaunches = 0;
  private scatterQuietUntil = 0;
  private bus: EventBus | null = null;
  private readonly scatterEvent = { position: new Vector3() };

  // ---- scratch
  private readonly worldPoint = new Vector3();
  private readonly frameVelocity = new Vector3();
  private readonly gust = { x: 0, z: 0 };
  private rx = 0; private ry = 0; private rz = 0;
  private nx = 0; private ny = 1; private nz = 0;
  private wx = 0; private wy = 0; private wz = 0;
  private qx = 0; private qy = 0; private qz = 0; private qw = 1;
  private readonly nearIndex = new Int16Array(NEIGHBOURS);
  private readonly nearDistance = new Float64Array(NEIGHBOURS);

  constructor(
    private readonly terrain: Pick<PhysicsWorld, 'terrainHeight' | 'waterHeight'>,
    private readonly capsules: CapsuleSet,
    roosts: Roost[],
    options: BirdOptions = {},
  ) {
    const n = (this.count = options.count ?? 140);
    const random = (this.random = new Random(options.seed ?? 7));
    this.sortieInterval = options.sortieInterval ?? 220;
    this.position = new Float32Array(n * 3); this.previousPosition = new Float32Array(n * 3);
    this.orientation = new Float32Array(n * 4); this.previousOrientation = new Float32Array(n * 4);
    this.flapPhase = new Float32Array(n); this.flapAmount = new Float32Array(n); this.wingFold = new Float32Array(n);
    this.headPose = new Float32Array(n * 2); this.legs = new Float32Array(n);
    this.mode = new Uint8Array(n); this.activity = new Uint8Array(n); this.alive = n;
    const f = (width = 1) => new Float64Array(n * width);
    this.p = f(3); this.velocity = f(3); this.bank = f(); this.bankRate = f(); this.thrust = f(); this.thrustDebt = f();
    this.bout = new Uint8Array(n); this.powered = new Uint8Array(n); this.modeTime = f(); this.alarmAt = f().fill(NEVER); this.alarmStrength = f();
    this.threat = f(3); this.returnAt = f(); this.sortieAt = f(); this.calm = new Uint8Array(n); this.panic = f();
    this.fleeTime = f(); this.heading = f(3); this.roostVelocity = f(3); this.shake = f(); this.settled = new Uint8Array(n);
    this.offset = f(3); this.hopFrom = f(2); this.hopTo = f(2); this.activityUntil = f(); this.activityStart = f();
    this.headTarget = f(2); this.social = f(3); this.avoid = f(3); this.circled = f(); this.trait = f();
    this.approachSide = f(2); this.flying = new Int16Array(n); this.push = f(3);
    this.roostOf = new Int16Array(n).fill(-1); this.flockOf = new Uint8Array(n);
    this.launchedAt = f().fill(-NEVER); this.landedAt = f().fill(-NEVER);

    const m = (this.roostCount = roosts.length);
    this.roostPoint = new Float64Array(m * 3); this.roostNormal = new Float64Array(m * 3);
    this.occupant = new Int16Array(m).fill(-1); this.disturbedUntil = new Float64Array(m); this.lost = new Uint8Array(m);
    roosts.forEach((roost, r) => {
      this.roostFrame.push(roost.frame);
      roost.point.toArray(this.roostPoint, r * 3); roost.normal.toArray(this.roostNormal, r * 3);
    });

    capsules.update();
    this.shuffleFlocks();
    const order = Array.from({ length: m }, (_, i) => i);
    for (let i = m - 1; i > 0; i--) { const j = random.integer(0, i), t = order[i]; order[i] = order[j]; order[j] = t; }
    const aloft = Math.max(n - m, Math.round(n * (options.airborne ?? 0.12)));
    for (let i = 0; i < n; i++) {
      this.trait[i] = random.next();
      this.flapPhase[i] = random.range(0, Math.PI * 2);
      this.orientation[i * 4 + 3] = 1;
      this.sortieAt[i] = this.nextSortie();
      const angle = random.range(0, Math.PI * 2);
      this.heading[i * 3] = Math.sin(angle); this.heading[i * 3 + 2] = Math.cos(angle);
      if (i < n - aloft) {
        this.occupy(i, order[i]);
        this.mode[i] = M.perched;
        this.activityUntil[i] = random.range(0, 5);
      } else {
        const k = i - (n - aloft), flock = k % 3, a = flock * 2.1 + k * 0.035, r = 50 + flock * 10 + (k % 5) * 2.4;
        const o = i * 3, turn = this.flockDirection[flock];
        this.p[o] = capsules.centreX + Math.cos(a) * r; this.p[o + 2] = capsules.centreZ + Math.sin(a) * r;
        this.p[o + 1] = Math.max(this.flockHeight[flock], this.ground(this.p[o], this.p[o + 2]) + 15) + (k % 4) * 1.7;
        this.velocity[o] = -Math.sin(a) * 11 * turn; this.velocity[o + 2] = Math.cos(a) * 11 * turn;
        this.heading[o] = this.velocity[o] / 11; this.heading[o + 2] = this.velocity[o + 2] / 11;
        this.mode[i] = M.flock; this.flockOf[i] = flock; this.wingFold[i] = 1;
        this.returnAt[i] = random.range(15, 80);
      }
    }
    this.update(1 / 120, null);
    this.time = 0;
    this.previousPosition.set(this.position); this.previousOrientation.set(this.orientation);
  }
  private readonly sortieInterval: number;

  /** Subscribe to the events birds care about. Returns a function that unsubscribes. */
  bind(bus: EventBus): () => void {
    this.bus = bus;
    const off = [
      bus.on('creature/footstep', (e) => this.scatter(e.position, 0.16 * e.impact)),
      bus.on('creature/handImpact', (e) => this.scatter(e.position, 0.22 * e.impact)),
      // The bell murmurs with every stride. Birds that live beside it only rise for a real toll.
      bus.on('creature/toll', (e) => { if (e.strength > 0.3) this.scatter(e.position, 0.9 * e.strength); }),
      bus.on('creature/plateBreak', (e) => this.scatter(e.position, 0.5 + 0.03 * e.size)),
      bus.on('creature/collapse', (e) => this.scatter(e.position, 1.2)),
      bus.on('world/structureBreak', (e) => this.scatter(e.position, 0.6 + 0.03 * e.size)),
      bus.on('world/bellStruck', (e) => this.scatter(e.position, 0.9)),
      bus.on('game/stage', (e) => { if (e.stage === 'silence') this.silence(); }),
    ];
    return () => { for (const f of off) f(); this.bus = null; };
  }

  /**
   * Frighten everything near a point. strength 1 = a toll (reaches about 95 m), 0.15 = a footstep (about 14 m).
   * The front travels at 34 m/s plus a personal reaction time; birds that leave alarm their neighbours.
   */
  scatter(position: Vector3, strength = 1): void {
    if (this.silenced || strength <= 0) return;
    const reach = 95 * strength;
    for (let i = 0; i < this.count; i++) {
      const o = i * 3, d = Math.hypot(this.p[o] - position.x, this.p[o + 1] - position.y, this.p[o + 2] - position.z);
      if (d > reach) continue;
      if (this.mode[i] === M.perched) this.alarm(i, d / 34 + this.reaction(), position.x, position.y, position.z, Math.min(1, 1.25 - 0.6 * d / reach));
      else if (this.mode[i] < M.rise) {
        this.panic[i] = Math.max(this.panic[i], 1 - (0.7 * d) / reach);
        this.setThreat(i, position.x, position.y, position.z);
        if (this.mode[i] >= M.approach) this.abortLanding(i, this.random.range(8, 25));
      }
    }
    if (strength > 0.4 && this.time - this.lastRegroup > 25) this.shuffleFlocks();
  }

  /** The stone under a perch has gone: whoever sits there leaves at once and nobody comes back to it. Index as given to the constructor. */
  loseRoost(roost: number): void {
    if (this.lost[roost]) return;
    this.lost[roost] = 1;
    const i = this.occupant[roost];
    if (i >= 0 && this.mode[i] === M.perched && !this.silenced) this.alarm(i, 0, this.p[i * 3], this.p[i * 3 + 1] - 3, this.p[i * 3 + 2], 1);
  }

  /** The end: rise, circle once very high, leave to the south. Irreversible. */
  silence(): void {
    if (this.silenced) return;
    this.silenced = true;
    this.risePoint.x = this.capsules.centreX; this.risePoint.z = this.capsules.centreZ;
    for (let i = 0; i < this.count; i++) {
      if (this.mode[i] === M.perched) { this.alarmAt[i] = this.time + 1 + 13 * this.random.next() ** 1.4; this.calm[i] = 1; this.setThreat(i, this.p[i * 3], this.p[i * 3 + 1] - 10, this.p[i * 3 + 2]); }
      else if (this.mode[i] !== M.gone) { this.releaseRoost(i); this.enter(i, M.rise); }
    }
  }

  /** Rising air, m/s: a ring of lift around the warm moving body, and a band along the west cliff. */
  updraft(x: number, y: number, z: number): number {
    const c = this.capsules, r = Math.hypot(x - c.centreX, z - c.centreZ);
    const body = c.reach > 0 ? 2.5 * Math.exp(-(((r - 40) / 20) ** 2)) * smooth(125, 70, y) * smooth(5, 25, y) : 0;
    const cliff = 3.1 * Math.exp(-(((x - CLIFF_X) / 15) ** 2)) * smooth(130, 85, y) * smooth(150, 100, Math.abs(z - CLIFF_Z));
    return Math.max(body, cliff) * windState.strength;
  }

  /** One fixed step. Call after creature frames have advanced. */
  update(dt: number, player: Vector3 | null): void {
    this.previousPosition.set(this.position); this.previousOrientation.set(this.orientation);
    this.time += dt; this.tick++;
    this.capsules.update();
    this.recentLaunches *= Math.exp(-dt / 0.8);
    this.updateFlocks(dt);

    let flyingCount = 0;
    for (let i = 0; i < this.count; i++) {
      const mode = this.mode[i];
      if (mode !== M.perched && mode !== M.gone) this.flying[flyingCount++] = i;
    }
    this.airborne = flyingCount;
    this.separate(flyingCount);

    for (let i = 0; i < this.count; i++) {
      const mode = this.mode[i];
      if (mode === M.gone) continue;
      this.modeTime[i] += dt;
      if (mode === M.perched) this.updatePerched(i, dt, player);
      else this.updateFlying(i, dt, player, flyingCount);
      const o = i * 3;
      this.position[o] = this.p[o]; this.position[o + 1] = this.p[o + 1]; this.position[o + 2] = this.p[o + 2];
    }
  }

  // ------------------------------------------------------------------ perched

  private updatePerched(i: number, dt: number, player: Vector3 | null): void {
    const o = i * 3, roost = this.roostOf[i], frame = this.roostFrame[roost];
    this.roostTransform(roost, this.offset[o], this.offset[o + 1], this.offset[o + 2]);
    this.p[o] = this.rx; this.p[o + 1] = this.ry; this.p[o + 2] = this.rz;

    // Shaken off by acceleration, low-passed so that a single jittery step does not count.
    // The Tenor's ordinary walk reaches 15 m/s2 at the shoulders and its birds are used to that; its shake reaches 20 to 40.
    let vx = 0, vy = 0, vz = 0;
    if (frame) {
      frame.velocityAt(this.worldPoint.set(this.rx, this.ry, this.rz), this.frameVelocity);
      vx = this.frameVelocity.x; vy = this.frameVelocity.y; vz = this.frameVelocity.z;
      if (this.settled[i]) {
        const a = Math.hypot(vx - this.roostVelocity[o], vy - this.roostVelocity[o + 1], vz - this.roostVelocity[o + 2]) / dt;
        this.shake[i] += (a - this.shake[i]) * Math.min(1, dt / 0.16);
        if (this.shake[i] > 17 + 3 * this.trait[i]) this.alarm(i, 0.05 + 0.4 * this.reaction(), this.rx, this.ry - 3, this.rz, 1);
      }
      this.settled[i] = 1;
    }
    this.velocity[o] = this.roostVelocity[o] = vx; this.velocity[o + 1] = this.roostVelocity[o + 1] = vy; this.velocity[o + 2] = this.roostVelocity[o + 2] = vz;

    if (player && !this.silenced) {
      const dx = player.x - this.rx, dy = player.y + 0.9 - this.ry, dz = player.z - this.rz;
      if (dx * dx + dy * dy + dz * dz < 36) this.alarm(i, 0.4 * this.reaction(), player.x, player.y, player.z, 1);
    }
    if (this.time > this.sortieAt[i] && this.alarmAt[i] === NEVER && !this.silenced) {
      this.calm[i] = 1;
      this.alarmAt[i] = this.time; this.alarmStrength[i] = 0;
      this.setThreat(i, this.rx, this.ry - 10, this.rz);
    }
    if (this.time >= this.alarmAt[i]) { this.launch(i); return; }

    // Landing offset melts away; hops move the rest position a little.
    const alarmed = this.alarmAt[i] < NEVER && !this.calm[i];
    if (alarmed) this.activity[i] = A.alert;
    this.updateActivity(i, dt);
    this.roostTransform(roost, this.offset[o], this.offset[o + 1], this.offset[o + 2]);
    this.p[o] = this.rx; this.p[o + 1] = this.ry; this.p[o + 2] = this.rz;

    // Stand upright-ish on a tilted surface. The heading is stored in frame space so that the bird turns with the body.
    let hx = this.heading[o], hy = this.heading[o + 1], hz = this.heading[o + 2];
    if (frame) {
      const m = frame.matrix.elements, x = hx, y = hy, z = hz;
      hx = m[0] * x + m[4] * y + m[8] * z; hy = m[1] * x + m[5] * y + m[9] * z; hz = m[2] * x + m[6] * y + m[10] * z;
    }
    this.basis(hx, hy, hz, this.nx * 0.4, this.ny * 0.4 + 0.6, this.nz * 0.4);
    this.turnTo(i, dt, 9);

    const unfold = alarmed ? 0.25 : 0;
    this.wingFold[i] += (unfold - this.wingFold[i]) * Math.min(1, dt / (alarmed ? 0.1 : 0.28));
    if (this.wingFold[i] < 1e-3 && !alarmed) this.wingFold[i] = 0;
    this.flapAmount[i] *= Math.exp(-dt / 0.1);
    this.legs[i] = 1;
    this.headPose[i * 2] += (this.headTarget[i * 2] - this.headPose[i * 2]) * Math.min(1, dt / 0.07);
    let pitch = this.headTarget[i * 2 + 1];
    if (this.activity[i] === A.preen) pitch += 0.13 * Math.sin((this.time - this.activityStart[i]) * 21);
    this.headPose[i * 2 + 1] += (pitch - this.headPose[i * 2 + 1]) * Math.min(1, dt / 0.05);
  }

  private updateActivity(i: number, dt: number): void {
    const o = i * 3, random = this.random, t = this.time - this.activityStart[i];
    if (this.activity[i] === A.hop) {
      const roost = this.roostOf[i] * 3, s = clamp(t / 0.3, 0, 1);
      const nx = this.roostNormal[roost], ny = this.roostNormal[roost + 1], nz = this.roostNormal[roost + 2];
      const u = this.hopFrom[i * 2] + (this.hopTo[i * 2] - this.hopFrom[i * 2]) * s;
      const v = this.hopFrom[i * 2 + 1] + (this.hopTo[i * 2 + 1] - this.hopFrom[i * 2 + 1]) * s;
      // Tangent axes from the normal: t1 = normalize(cross(n, z')), t2 = cross(n, t1).
      const l = Math.hypot(ny, nx) || 1, ax = ny / l, ay = -nx / l;
      const bx = -nz * ay, by = nz * ax, bz = nx * ay - ny * ax;
      const lift = 0.36 * s * (1 - s);
      this.offset[o] = ax * u + bx * v + nx * lift; this.offset[o + 1] = ay * u + by * v + ny * lift; this.offset[o + 2] = bz * v + nz * lift;
      if (s < 1) return;
      this.activity[i] = A.idle; this.activityUntil[i] = this.time + random.range(0.4, 3);
    } else if (this.modeTime[i] < 0.8 && this.landedAt[i] > 0) {
      const k = Math.exp(-dt / 0.07);
      this.offset[o] *= k; this.offset[o + 1] *= k; this.offset[o + 2] *= k;
      this.hopTo[i * 2] = this.hopTo[i * 2 + 1] = 0;
      return;
    }
    if (this.activity[i] === A.alert) { this.headTarget[i * 2 + 1] = 0.25; return; }
    if (this.time < this.activityUntil[i]) {
      // Heads move in quick saccades, not smoothly.
      if (this.activity[i] === A.look && random.chance(dt * 1.6)) { this.headTarget[i * 2] = random.range(-1.5, 1.5); this.headTarget[i * 2 + 1] = random.range(-0.3, 0.3); }
      if (this.activity[i] === A.preen && random.chance(dt * 0.9)) { this.headTarget[i * 2] = random.sign() * random.range(1.7, 2.6); this.headTarget[i * 2 + 1] = -random.range(0.3, 0.8); }
      return;
    }
    const roll = random.next();
    this.activityStart[i] = this.time;
    if (roll < 0.5) { this.activity[i] = A.look; this.activityUntil[i] = this.time + random.range(2, 7); }
    else if (roll < 0.76) { this.activity[i] = A.preen; this.activityUntil[i] = this.time + random.range(3, 9); }
    else if (roll < 0.88) {
      this.activity[i] = A.hop;
      this.hopFrom[i * 2] = this.hopTo[i * 2]; this.hopFrom[i * 2 + 1] = this.hopTo[i * 2 + 1];
      this.hopTo[i * 2] = random.range(-0.22, 0.22); this.hopTo[i * 2 + 1] = random.range(-0.22, 0.22);
      this.headTarget[i * 2] = 0; this.headTarget[i * 2 + 1] = 0;
      const turn = random.range(-0.9, 0.9), x = this.heading[o], z = this.heading[o + 2], c = Math.cos(turn), s = Math.sin(turn);
      this.heading[o] = x * c + z * s; this.heading[o + 2] = z * c - x * s;
    } else { this.activity[i] = A.idle; this.headTarget[i * 2] = random.range(-0.4, 0.4); this.headTarget[i * 2 + 1] = 0; this.activityUntil[i] = this.time + random.range(1, 5); }
  }

  private alarm(i: number, delay: number, x: number, y: number, z: number, strength: number): void {
    const at = this.time + delay;
    if (at >= this.alarmAt[i] && !this.calm[i]) return;
    this.alarmAt[i] = Math.min(at, this.alarmAt[i]); this.alarmStrength[i] = strength; this.calm[i] = 0;
    this.setThreat(i, x, y, z);
  }
  /** Seconds between noticing and leaving: mostly quick, with a slow tail. */
  private reaction(): number { const r = this.random.next(); return 0.07 + 0.2 * r + 0.55 * r ** 6; }
  private setThreat(i: number, x: number, y: number, z: number): void {
    this.threat[i * 3] = x; this.threat[i * 3 + 1] = y; this.threat[i * 3 + 2] = z;
  }
  private nextSortie(): number { return this.time - Math.log(1 - 0.98 * this.random.next()) * this.sortieInterval + 4; }

  private launch(i: number): void {
    const o = i * 3, random = this.random, roost = this.roostOf[i];
    this.velocity[o] += this.nx * 1.6; this.velocity[o + 1] += this.ny * 1.4 + 1.6; this.velocity[o + 2] += this.nz * 1.6;
    // The local heading becomes a world heading.
    const frame = this.roostFrame[roost];
    if (frame) {
      const m = frame.matrix.elements, x = this.heading[o], y = this.heading[o + 1], z = this.heading[o + 2];
      this.heading[o] = m[0] * x + m[4] * y + m[8] * z; this.heading[o + 1] = 0; this.heading[o + 2] = m[2] * x + m[6] * y + m[10] * z;
    }
    const calm = this.calm[i] === 1;
    this.returnAt[i] = this.time + (calm ? random.range(14, 38) : random.range(48, 87));
    if (!calm) {
      this.disturbedUntil[roost] = this.time + 12;
      const strength = this.alarmStrength[i] * 0.88;
      for (let j = 0; j < this.count; j++) {
        if (j === i || this.mode[j] !== M.perched || this.alarmAt[j] < NEVER) continue;
        const q = j * 3, d = Math.hypot(this.p[q] - this.p[o], this.p[q + 1] - this.p[o + 1], this.p[q + 2] - this.p[o + 2]);
        if (d < 7 && random.chance(strength * (1 - d / 14))) this.alarm(j, 0.06 + d / 34 + this.reaction(), this.threat[o], this.threat[o + 1], this.threat[o + 2], strength);
      }
    }
    this.alarmAt[i] = NEVER; this.launchedAt[i] = this.time; this.panic[i] = calm ? 0 : 1;
    this.fleeTime[i] = calm ? random.range(0.6, 1.2) : random.range(2.2, 4.2);
    this.bank[i] = this.bankRate[i] = 0; this.settled[i] = 0; this.shake[i] = 0;
    this.enter(i, M.launch);
    this.recentLaunches += calm ? 0 : 1;
    if (this.recentLaunches > 4.5 && this.time > this.scatterQuietUntil && this.bus) {
      this.scatterQuietUntil = this.time + 8;
      this.scatterEvent.position.set(this.p[o], this.p[o + 1], this.p[o + 2]);
      this.bus.emit('world/birdsScatter', this.scatterEvent);
    }
  }

  // ------------------------------------------------------------------ flight

  private updateFlying(i: number, dt: number, player: Vector3 | null, flyingCount: number): void {
    const o = i * 3, p = this.p, v = this.velocity, c = this.capsules, random = this.random;
    const px = p[o], py = p[o + 1], pz = p[o + 2];
    this.sampleAir(px, py, pz);
    const wx = this.wx, wy = this.wy, wz = this.wz;
    if ((this.tick + i) % SOCIAL_STRIDE === 0) { this.senseNeighbours(i, flyingCount); this.senseObstacles(i); }
    this.panic[i] *= Math.exp(-dt / 1.6);

    // What the bird wants: a ground velocity (tx, ty, tz) and how firmly.
    let tx = 0, ty = 0, tz = 0, gain = 1.3, hover = false, soaring = false, socialWeight = 1, flare = 0;
    const mode = this.mode[i], flock = this.flockOf[i], trait = this.trait[i];
    let speed = 10.4 + 1.6 * trait;

    if (mode === M.launch || mode === M.flee) {
      let ax = px - this.threat[o], az = pz - this.threat[o + 2];
      if (Math.hypot(ax, az) < 2) { ax = px - c.centreX; az = pz - c.centreZ; }
      const l = Math.hypot(ax, az) || 1, wobble = (trait - 0.5) * 1.5, cs = Math.cos(wobble), sn = Math.sin(wobble);
      const dx = (ax * cs + az * sn) / l, dz = (az * cs - ax * sn) / l;
      const rush = this.calm[i] ? 0.75 : 1;
      if (mode === M.launch) {
        hover = true; gain = 3.2; socialWeight = 0.3;
        const t = smooth(0, 0.7, this.modeTime[i]);
        tx = dx * (3 + 7 * t) * rush; tz = dz * (3 + 7 * t) * rush; ty = 4.2 - 1.4 * t;
        if (this.modeTime[i] > 0.75) this.enter(i, this.silenced ? M.rise : M.flee);
      } else {
        speed = this.calm[i] ? 11 : 14; gain = 1.8; socialWeight = 0.5;
        tx = dx * speed; tz = dz * speed; ty = this.calm[i] ? 1.6 : 2.6;
        if (this.modeTime[i] > this.fleeTime[i]) this.joinFlock(i);
      }
    } else if (mode === M.flock) {
      this.steerAround(i, flock, speed);
      tx = this.qx; ty = this.qy; tz = this.qz; soaring = this.qw > 0;
      const far = Math.hypot(px - c.centreX, pz - c.centreZ);
      if (this.time > this.returnAt[i] - far / 9 - 9 && (this.tick + i) % 30 === 0) this.beginApproach(i);
    } else if (mode === M.approach || mode === M.land) {
      const roost = this.roostOf[i], frame = this.roostFrame[roost];
      this.roostTransform(roost, 0, 0, 0);
      let fx = 0, fy = 0, fz = 0;
      if (frame) {
        frame.velocityAt(this.worldPoint.set(this.rx, this.ry, this.rz), this.frameVelocity);
        fx = this.frameVelocity.x; fy = this.frameVelocity.y; fz = this.frameVelocity.z;
        const last = o, a = Math.hypot(fx - this.roostVelocity[last], fy - this.roostVelocity[last + 1], fz - this.roostVelocity[last + 2]) / dt;
        if (this.settled[i]) this.shake[i] += (a - this.shake[i]) * Math.min(1, dt / 0.12);
        this.settled[i] = 1;
        this.roostVelocity[last] = fx; this.roostVelocity[last + 1] = fy; this.roostVelocity[last + 2] = fz;
      }
      const dangerous = this.shake[i] > 17 || this.lost[roost] === 1 || (player !== null && Math.hypot(player.x - this.rx, player.y - this.ry, player.z - this.rz) < 10);
      if (dangerous) { this.disturbedUntil[roost] = this.time + 10; this.abortLanding(i, random.range(5, 12)); tx = v[o]; ty = 2; tz = v[o + 2]; }
      else if (mode === M.approach) {
        // Come in from downwind and from the open side, a little high.
        const sx = this.rx + this.approachSide[i * 2] * 9, sz = this.rz + this.approachSide[i * 2 + 1] * 9, sy = this.ry + 3.4;
        const dx = sx - px, dz = sz - pz, flat = Math.hypot(dx, dz) || 1;
        const dy = sy + Math.min(14, Math.max(0, flat - 6) * 0.32) - py;
        speed = clamp(7 + flat * 0.12, 7, 12.5);
        tx = (dx / flat) * speed + fx; tz = (dz / flat) * speed + fz; ty = clamp(dy * 0.5, -3.4, 2.6) + fy;
        gain = 1.7; socialWeight = 0.25;
        const direct = Math.hypot(this.rx - px, this.ry - py, this.rz - pz);
        if ((flat < 4.5 && Math.abs(sy - py) < 5) || direct < 8) { if (this.approachClear(i, roost)) this.enter(i, M.land); }
        if (this.modeTime[i] > 32) this.abortLanding(i, random.range(4, 9));
      } else {
        const dx = this.rx - px, dy = this.ry - py, dz = this.rz - pz, d = Math.hypot(dx, dy, dz) || 1e-6;
        const closing = Math.min(8, 0.45 + Math.sqrt(2 * 3.6 * d) * 0.9);
        // Keep height until close, then settle: a real landing is flown just above the perch.
        const above = Math.min(0.9, Math.max(0, Math.hypot(dx, dz) - 0.5) * 0.25);
        tx = (dx / d) * closing + fx; ty = ((dy + above) / d) * closing + fy; tz = (dz / d) * closing + fz;
        gain = 5.5; hover = true; socialWeight = 0; flare = smooth(7, 1.2, d);
        const relative = Math.hypot(v[o] - fx, v[o + 1] - fy, v[o + 2] - fz);
        if (d < 0.1 || (d < 0.4 && relative < 1.6)) { this.touchDown(i, roost); return; }
        // The body moves: if something swings into the way, go round again.
        const blocked = d > 2 && (this.tick + i) % 12 === 0 && !this.approachClear(i, roost);
        if (blocked || this.modeTime[i] > 7) this.abortLanding(i, random.range(4, 9));
      }
    } else {
      // The last flight.
      const dx = px - this.risePoint.x, dz = pz - this.risePoint.z, r = Math.hypot(dx, dz) || 1;
      const top = 178 + 26 * trait;
      if (mode === M.leave) {
        tx = (trait - 0.5) * 1.1 + Math.sin(this.time * 0.17 + trait * 6) * 0.5; tz = 12.5; ty = clamp((top - py) * 0.1, -1, 1) + 0.12;
        if (pz > this.risePoint.z + 1500) { this.mode[i] = M.gone; this.alive--; this.flapAmount[i] = 0; return; }
      } else {
        const radius = 52 + 20 * trait, pull = clamp((radius - r) * 0.05, -0.8, 0.8), l = Math.hypot(1, pull);
        speed = 11.5;
        tx = ((-dz / r + (dx / r) * pull) / l) * speed; tz = ((dx / r + (dz / r) * pull) / l) * speed;
        ty = mode === M.rise ? 3.1 : clamp((top - py) * 0.3, -1, 1.5);
        if (mode === M.rise && py > top - 4) this.enter(i, M.circle);
        if (mode === M.circle) {
          this.circled[i] += ((dx * v[o + 2] - dz * v[o]) / (r * r)) * dt;
          if (this.circled[i] > Math.PI * 2) this.enter(i, M.leave);
        }
      }
      socialWeight = 0.7;
    }

    const panic = this.panic[i];
    if (panic > 0.05 && mode === M.flock) {
      const dx = px - this.threat[o], dy = py - this.threat[o + 1], dz = pz - this.threat[o + 2], d = Math.hypot(dx, dy, dz) || 1;
      tx += (dx / d) * 9 * panic; ty += 2.5 * panic; tz += (dz / d) * 9 * panic; gain += 0.6 * panic; soaring = false;
    }

    const airspeed = Math.hypot(v[o] - wx, v[o + 1] - wy, v[o + 2] - wz), level = Math.hypot(v[o] - wx, v[o + 2] - wz);
    this.powered[i] = level < (this.powered[i] ? 7.4 : 5.2) || v[o + 1] < (this.powered[i] ? -4 : -7) ? 1 : 0;
    // Keep the requested AIR speed inside what the wings can do; flying upwind is slow over the ground.
    if (!hover) {
      const ax = tx - wx, az = tz - wz, l = Math.hypot(ax, az) || 1, s = clamp(l, 7.6, 15.5) / l;
      tx = ax * s + wx; tz = az * s + wz;
    }
    let ax = (tx - v[o]) * gain + this.social[o] * socialWeight, ay = (ty - v[o + 1]) * gain + this.social[o + 1] * socialWeight, az = (tz - v[o + 2]) * gain + this.social[o + 2] * socialWeight;
    ax += this.avoid[o] + this.push[o]; ay += this.avoid[o + 1] + this.push[o + 1]; az += this.avoid[o + 2] + this.push[o + 2];
    if (soaring && ay > -2) ay = Math.min(ay, (Math.max(wy - 0.7, -0.75) - v[o + 1]) * gain); // take what the air gives
    const wanted = Math.hypot(ax, ay, az), limit = hover ? 17 : this.powered[i] ? 9 + Math.max(0, -v[o + 1]) : 15;
    if (wanted > limit) { const s = limit / wanted; ax *= s; ay *= s; az *= s; }

    if (hover || this.powered[i]) this.hoverStep(i, dt, ax, ay, az, flare); else this.glideStep(i, dt, ax, ay, az, wx, wy, wz, soaring);
    p[o] += v[o] * dt; p[o + 1] += v[o + 1] * dt; p[o + 2] += v[o + 2] * dt;
    this.constrain(i, dt);

    // Wings, legs, head.
    const spread = hover ? 1 : clamp(1.12 - 0.028 * Math.max(0, airspeed - 9), 0.72, 1);
    this.wingFold[i] += (spread - this.wingFold[i]) * Math.min(1, dt / 0.09);
    const legs = mode === M.land ? flare : mode === M.launch ? 1 - smooth(0.1, 0.7, this.modeTime[i]) : 0;
    this.legs[i] += (legs - this.legs[i]) * Math.min(1, dt / 0.12);
    const hz = 2.7 + 1.5 * this.flapAmount[i];
    if (this.flapAmount[i] > 0.03) this.flapPhase[i] = (this.flapPhase[i] + hz * dt * Math.PI * 2) % (Math.PI * 2);
    this.headPose[i * 2] += (clamp(this.bankRate[i] * 0.12 + this.bank[i] * 0.25, -0.5, 0.5) - this.headPose[i * 2]) * Math.min(1, dt / 0.2);
    this.headPose[i * 2 + 1] += (-0.5 * flare - this.headPose[i * 2 + 1]) * Math.min(1, dt / 0.15);
  }

  /** Aerodynamic flight: lift along the banked body, drag, and thrust only from flapping. */
  private glideStep(i: number, dt: number, ax: number, ay: number, az: number, wx: number, wy: number, wz: number, soaring: boolean): void {
    const o = i * 3, v = this.velocity;
    const ux = v[o] - wx, uy = v[o + 1] - wy, uz = v[o + 2] - wz, airspeed = Math.max(0.5, Math.hypot(ux, uy, uz));
    const fx = ux / airspeed, fy = uy / airspeed, fz = uz / airspeed;
    // Level-up and side axes around the direction of flight.
    let lx = -fx * fy, ly = 1 - fy * fy, lz = -fz * fy;
    const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
    const sx = ly * fz - lz * fy, sy = lz * fx - lx * fz, sz = lx * fy - ly * fx; // left
    const needY = ay + GRAVITY;
    const along = ax * fx + needY * fy + az * fz;
    const vertical = ax * lx + needY * ly + az * lz;
    // Height comes first: only the lift left over after staying up may be spent on turning (else: spiral dive).
    const maxLift = GRAVITY * Math.min(3, (airspeed / STALL_SPEED) ** 2);
    const spare = Math.sqrt(Math.max(0, maxLift * maxLift - vertical * vertical));
    const side = clamp(ax * sx + needY * sy + az * sz, -spare, spare);

    const bankTarget = clamp(Math.atan2(side, Math.max(vertical, 2.5)), -1.13, 1.13);
    const rate = clamp((bankTarget - this.bank[i]) * 5, -3.4, 3.4);
    this.bankRate[i] += (rate - this.bankRate[i]) * Math.min(1, dt / 0.09);
    this.bank[i] += this.bankRate[i] * dt;
    const cb = Math.cos(this.bank[i]), sb = Math.sin(this.bank[i]);
    const bx = lx * cb + sx * sb, by = ly * cb + sy * sb, bz = lz * cb + sz * sb;
    const lift = clamp(vertical * cb + side * sb, 0, maxLift);
    const drag = PARASITIC_DRAG * airspeed * airspeed + (INDUCED_DRAG * lift * lift) / (airspeed * airspeed);

    // Pay for climbing and drag in bouts of flapping, glide in between.
    const need = along + drag;
    this.thrustDebt[i] = clamp(this.thrustDebt[i] + (need - this.thrust[i]) * dt, -0.4, 2.5);
    if (this.bout[i]) { if (this.thrustDebt[i] < -0.25 || (soaring && need < 0.2)) this.bout[i] = 0; }
    else if (this.thrustDebt[i] > (soaring ? 1.6 : 0.55 + 0.5 * this.trait[i]) || need > 3) this.bout[i] = 1;
    const thrustTarget = this.bout[i] ? clamp(need * 1.25 + 0.9, 1.6, MAX_THRUST) : 0;
    this.thrust[i] += (thrustTarget - this.thrust[i]) * Math.min(1, dt / 0.13);
    const effort = clamp(this.thrust[i] / 4.6, 0, 1);
    this.flapAmount[i] = effort < 0.02 ? 0 : 0.2 * smooth(0.02, 0.2, effort) + 0.8 * effort;
    const brake = clamp(-need - 0.6, 0, 3.5);

    const forward = this.thrust[i] - drag - brake;
    v[o] += (fx * forward + bx * lift) * dt;
    v[o + 1] += (fy * forward + by * lift - GRAVITY) * dt;
    v[o + 2] += (fz * forward + bz * lift) * dt;

    // Nose sits above the flight path by the angle of attack.
    const attack = 0.03 + 0.24 * clamp(lift / maxLift, 0, 1) + 0.08 * brake;
    const ca = Math.cos(attack), sa = Math.sin(attack);
    this.basis(fx * ca + bx * sa, fy * ca + by * sa, fz * ca + bz * sa, bx * ca - fx * sa, by * ca - fy * sa, bz * ca - fz * sa);
    this.turnTo(i, dt, 14);
    const flat = Math.hypot(fx, fz);
    if (flat > 0.1) { this.heading[o] = fx / flat; this.heading[o + 1] = 0; this.heading[o + 2] = fz / flat; }
  }

  /** Launch and landing: powered lift can point anywhere for a second or two. */
  private hoverStep(i: number, dt: number, ax: number, ay: number, az: number, flare: number): void {
    const o = i * 3, v = this.velocity;
    v[o] += ax * dt; v[o + 1] += ay * dt; v[o + 2] += az * dt;
    const effort = this.mode[i] !== M.land ? 1 : clamp(0.12 + 0.95 * smooth(0.35, 0.95, flare) + ay * 0.08, 0, 1);
    this.flapAmount[i] += (effort - this.flapAmount[i]) * Math.min(1, dt / 0.08);
    this.thrust[i] = this.flapAmount[i] * 3; this.thrustDebt[i] = 0; this.bout[i] = 0;
    // Face along the motion relative to the air or the perch, turning at a finite rate.
    const rx = v[o] - this.roostVelocity[o] * flare, rz = v[o + 2] - this.roostVelocity[o + 2] * flare, r = Math.hypot(rx, rz);
    if (r > 0.8) {
      const k = Math.min(1, dt * 7);
      let hx = this.heading[o] + (rx / r - this.heading[o]) * k, hz = this.heading[o + 2] + (rz / r - this.heading[o + 2]) * k;
      const cross = this.heading[o] * rz - this.heading[o + 2] * rx;
      if (Math.hypot(hx, hz) < 0.3) { hx += -this.heading[o + 2] * Math.sign(cross || 1) * 0.4; hz += this.heading[o] * Math.sign(cross || 1) * 0.4; }
      const l = Math.hypot(hx, hz) || 1; this.heading[o] = hx / l; this.heading[o + 1] = 0; this.heading[o + 2] = hz / l;
    }
    const hx = this.heading[o], hz = this.heading[o + 2];
    const side = ax * hz - az * hx;
    const bank = clamp(Math.atan2(side, GRAVITY + Math.max(0, ay)), -0.8, 0.8);
    this.bankRate[i] = clamp((bank - this.bank[i]) * 7, -4, 4); this.bank[i] += this.bankRate[i] * dt;
    const pitch = this.mode[i] === M.launch ? 0.55 * (1 - smooth(0.2, 0.75, this.modeTime[i])) + 0.2 : this.mode[i] === M.land ? 0.12 + 0.85 * flare : 0.3;
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cb = Math.cos(this.bank[i]), sb = Math.sin(this.bank[i]);
    // up = tilted back by the pitch, then rolled about forward; left = (hz, 0, -hx)
    this.basis(hx * cp, sp, hz * cp, -hx * sp * cb + hz * sb, cp * cb, -hz * sp * cb - hx * sb);
    this.turnTo(i, dt, 11);
  }

  /** Last resort: never inside the ground, the creature, or another bird. Steering should make this rare. */
  private constrain(i: number, dt: number): void {
    const o = i * 3, p = this.p, v = this.velocity, c = this.capsules, mode = this.mode[i];
    const near = mode === M.land || mode === M.launch;
    const roost = this.roostOf[i];
    for (let pass = 0; pass < 2; pass++) {
      let touched = false;
      for (let k = 0; k < c.count; k++) {
        const margin = 0.6;
        if (!c.near(k, p[o], p[o + 1], p[o + 2], margin)) continue;
        let allowed = c.radius[k] + margin;
        if (near && roost >= 0) {
          // A perch may lie inside the coarse capsule: never forbid the perch itself.
          this.roostTransform(roost, 0, 0, 0);
          allowed = Math.min(allowed, c.closest(k, this.rx, this.ry, this.rz) - 0.02);
        }
        const d = c.closest(k, p[o], p[o + 1], p[o + 2]);
        if (d >= allowed) continue;
        const nx = c.normalX, ny = c.normalY, nz = c.normalZ;
        let bx = 0, by = 0, bz = 0;
        const frame = c.frames[k];
        if (frame) { frame.velocityAt(this.worldPoint.set(p[o], p[o + 1], p[o + 2]), this.frameVelocity); bx = this.frameVelocity.x; by = this.frameVelocity.y; bz = this.frameVelocity.z; }
        // Move out no faster than a bird could fly (plus the speed of the stone): the margin absorbs the rest.
        const depth = Math.min(allowed - d, (9 + Math.max(0, bx * nx + by * ny + bz * nz)) * dt);
        p[o] += nx * depth; p[o + 1] += ny * depth; p[o + 2] += nz * depth;
        const inward = (v[o] - bx) * nx + (v[o + 1] - by) * ny + (v[o + 2] - bz) * nz;
        if (inward < 0) { v[o] -= inward * nx; v[o + 1] -= inward * ny; v[o + 2] -= inward * nz; }
        touched = true;
      }
      if (!touched) break;
    }
    const floor = this.ground(p[o], p[o + 2]) + (near ? 0.12 : 0.7);
    if (p[o + 1] < floor) { p[o + 1] = floor; if (v[o + 1] < 0) v[o + 1] = 0; }
  }

  // ------------------------------------------------------------------ senses

  private sampleAir(x: number, y: number, z: number): void {
    const height = 0.55 + 0.45 * smooth(2, 30, y);
    const scale = windAt(x, z) * WIND_SPEED * height;
    gustAt(x, z, this.gust);
    this.wx = WIND_DIRECTION.x * scale + this.gust.x * WIND_SPEED * 0.6;
    this.wz = WIND_DIRECTION.z * scale + this.gust.z * WIND_SPEED * 0.6;
    this.wy = this.updraft(x, y, z);
  }

  /** Alignment and cohesion with the 7 nearest flock mates, whatever their distance (topological, as in starlings). */
  private senseNeighbours(i: number, flyingCount: number): void {
    const o = i * 3, p = this.p, v = this.velocity, near = this.nearIndex, distance = this.nearDistance;
    let found = 0;
    const group = this.mode[i] >= M.rise, flock = this.flockOf[i];
    for (let k = 0; k < flyingCount; k++) {
      const j = this.flying[k];
      if (j === i || (group ? this.mode[j] < M.rise : this.mode[j] !== M.flock || this.flockOf[j] !== flock)) continue;
      const q = j * 3, dx = p[q] - p[o], dy = p[q + 1] - p[o + 1], dz = p[q + 2] - p[o + 2], d = dx * dx + dy * dy + dz * dz;
      if (d > 3600) continue;
      let slot = found < NEIGHBOURS ? found++ : NEIGHBOURS;
      if (slot === NEIGHBOURS) { if (d >= distance[NEIGHBOURS - 1]) continue; slot = NEIGHBOURS - 1; }
      while (slot > 0 && distance[slot - 1] > d) { distance[slot] = distance[slot - 1]; near[slot] = near[slot - 1]; slot--; }
      distance[slot] = d; near[slot] = j;
    }
    let cx = 0, cy = 0, cz = 0, ax = 0, ay = 0, az = 0;
    for (let k = 0; k < found; k++) {
      const q = near[k] * 3;
      cx += p[q] - p[o]; cy += p[q + 1] - p[o + 1]; cz += p[q + 2] - p[o + 2];
      ax += v[q] - v[o]; ay += v[q + 1] - v[o + 1]; az += v[q + 2] - v[o + 2];
    }
    if (found > 0) {
      const s = 1 / found, reach = Math.hypot(cx, cy, cz) * s, pull = reach > 1e-6 ? (0.16 * Math.min(reach, 14)) / reach : 0;
      this.social[o] = cx * s * pull + ax * s * 0.55;
      this.social[o + 1] = cy * s * pull * 0.8 + ay * s * 0.3;
      this.social[o + 2] = cz * s * pull + az * s * 0.55;
    } else this.social[o] = this.social[o + 1] = this.social[o + 2] = 0;
  }

  /** Look ahead along the flight path for ground and stone. */
  private senseObstacles(i: number): void {
    const o = i * 3, p = this.p, v = this.velocity, c = this.capsules, mode = this.mode[i];
    let ax = 0, ay = 0, az = 0;
    if (mode !== M.land) {
      for (let step = 1; step <= 3; step++) {
        const t = step * 0.55, x = p[o] + v[o] * t, z = p[o + 2] + v[o + 2] * t, y = p[o + 1] + v[o + 1] * t;
        const clearance = mode === M.launch ? 1.5 : 7, height = this.ground(x, z), deficit = height + clearance - y;
        if (deficit <= 0) continue;
        const urgency = Math.min(deficit, 14) / t;
        ay += urgency * 0.55;
        // Turn away from rising ground (cliff faces), not only over it.
        const gx = this.ground(x - 3, z) - this.ground(x + 3, z), gz = this.ground(x, z - 3) - this.ground(x, z + 3);
        const g = Math.hypot(gx, gz);
        if (g > 1.5) { const s = (Math.min(g, 10) / g) * urgency * 0.1; ax += gx * s; az += gz * s; }
      }
      const range = mode === M.approach ? 5 : mode === M.launch ? 1.6 : 7;
      for (let k = 0; k < c.count; k++) {
        if (!c.near(k, p[o], p[o + 1], p[o + 2], 24)) continue;
        for (let step = 0; step < 3; step++) {
          const t = step * 0.6, d = c.closest(k, p[o] + v[o] * t, p[o + 1] + v[o + 1] * t, p[o + 2] + v[o + 2] * t) - c.radius[k];
          if (d > range) continue;
          const s = ((mode === M.approach ? 12 : 9) * (1 - Math.max(d, 0) / range)) / (1 + step * 0.4);
          ax += c.normalX * s; ay += c.normalY * s * 0.6 + s * 0.15; az += c.normalZ * s;
        }
      }
    }
    const l = Math.hypot(ax, ay, az), s = l > 14 ? 14 / l : 1;
    this.avoid[o] = ax * s; this.avoid[o + 1] = ay * s; this.avoid[o + 2] = az * s;
  }

  /** All flying pairs, every step: a soft push that grows with closing speed, and a hard minimum distance. */
  private separate(n: number): void {
    const p = this.p, v = this.velocity, push = this.push, flying = this.flying;
    for (let a = 0; a < n; a++) { const o = flying[a] * 3; push[o] = push[o + 1] = push[o + 2] = 0; }
    for (let a = 0; a < n; a++) {
      const i = flying[a], o = i * 3, x = p[o], y = p[o + 1], z = p[o + 2];
      for (let b = a + 1; b < n; b++) {
        const q = flying[b] * 3, dx = x - p[q], dy = y - p[q + 1], dz = z - p[q + 2];
        if (dx > 14 || dx < -14 || dz > 14 || dz < -14 || dy > 14 || dy < -14) continue;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6, nx = dx / d, ny = dy / d, nz = dz / d;
        const closing = -((v[o] - v[q]) * nx + (v[o + 1] - v[q + 1]) * ny + (v[o + 2] - v[q + 2]) * nz);
        let s = 0;
        if (d < SEPARATION) s += 13 * (1 - d / SEPARATION);
        if (closing > 0) {
          // Only a pair that will really meet: distance at the closest moment.
          const vx = v[o] - v[q], vy = v[o + 1] - v[q + 1], vz = v[o + 2] - v[q + 2], miss = Math.sqrt(Math.max(0, d * d * (1 - (closing * closing) / (vx * vx + vy * vy + vz * vz + 1e-9))));
          const until = (d - HARD_SEPARATION) / closing; if (until < 0.9 && miss < 3) s += closing * (0.9 - Math.max(until, 0)) * 3.2;
        }
        if (s === 0) continue;
        s = Math.min(s, 16);
        push[o] += nx * s; push[o + 1] += ny * s; push[o + 2] += nz * s;
        push[q] -= nx * s; push[q + 1] -= ny * s; push[q + 2] -= nz * s;
        if (d < HARD_SEPARATION) {
          const h = Math.min(0.05, (HARD_SEPARATION - d) * 0.5);
          p[o] += nx * h; p[o + 1] += ny * h; p[o + 2] += nz * h; p[q] -= nx * h; p[q + 1] -= ny * h; p[q + 2] -= nz * h;
        }
      }
    }
  }

  // ------------------------------------------------------------------ flocks

  private shuffleFlocks(): void {
    const random = this.random;
    this.lastRegroup = this.time;
    this.flockCount = random.integer(3, 5);
    for (let f = 0; f < MAX_FLOCKS; f++) {
      this.flockDirection[f] = f === 0 ? 1 : random.sign();
      // Bands overlap little, so opposite flocks cross without meeting head-on.
      this.flockRadius[f] = 40 + ((f * 2) % 5) * 8 + random.range(-2, 2);
      this.flockHeight[f] = 50 + f * 10.5 + random.range(-2, 2);
      this.flockPhase[f] = random.range(0, Math.PI * 2);
    }
    for (let i = 0; i < this.count; i++) if (this.flockOf[i] >= this.flockCount) this.flockOf[i] = i % this.flockCount;
    this.cliffFlock = random.chance(0.6) ? this.flockCount - 1 : -1;
    this.cliffUntil = this.time + 32;
  }

  private updateFlocks(dt: number): void {
    const sum = this.flockSum, mean = this.flockMean;
    sum.fill(0);
    for (let i = 0; i < this.count; i++) {
      if (this.mode[i] !== M.flock) continue;
      const f = this.flockOf[i] * 4, o = i * 3;
      sum[f] += this.p[o]; sum[f + 1] += this.p[o + 1]; sum[f + 2] += this.p[o + 2]; sum[f + 3]++;
    }
    for (let f = 0; f < MAX_FLOCKS * 4; f += 4) {
      const n = sum[f + 3];
      mean[f + 3] = n;
      if (n > 0) { mean[f] = sum[f] / n; mean[f + 1] = sum[f + 1] / n; mean[f + 2] = sum[f + 2] / n; }
    }
    if (this.time > this.cliffUntil) this.cliffFlock = -1;
    for (let f = 0; f < MAX_FLOCKS; f++) this.moveGuide(f, dt);
  }

  private moveGuide(f: number, dt: number): void {
    const g = this.guide, u = this.guideVelocity, o = f * 3, m = f * 4, mean = this.flockMean, t = this.time, phase = this.flockPhase[f];
    const cliff = f === this.cliffFlock, wander = cliff ? 5 : 15;
    const cx = (cliff ? CLIFF_X + 6 : this.capsules.centreX) + wander * Math.sin(t * 0.071 + phase * 3.1);
    const cz = (cliff ? CLIFF_Z : this.capsules.centreZ) + wander * Math.sin(t * 0.083 + phase * 5.3);
    const radius = (cliff ? 24 : this.flockRadius[f]) + 9 * Math.sin(t * 0.13 + phase) + 4 * Math.sin(t * 0.37 + phase * 2);
    const height = (cliff ? 88 : this.flockHeight[f]) + 9 * Math.sin(t * 0.11 + phase * 1.7) + 4 * Math.sin(t * 0.29 + phase);
    if (t < 1 / 60) { g[o] = cx + Math.cos(phase) * radius; g[o + 1] = height; g[o + 2] = cz + Math.sin(phase) * radius; }
    const dx = g[o] - cx, dz = g[o + 2] - cz, r = Math.hypot(dx, dz) || 1, turn = this.flockDirection[f];
    const inward = clamp((r - radius) * 0.05, -0.9, 1.8), l = Math.hypot(1, inward);
    const lag = mean[m + 3] > 0 ? Math.hypot(mean[m] - g[o], mean[m + 2] - g[o + 2]) : 0;
    const speed = 11 * (1 - 0.75 * smooth(12, 45, lag));
    const k = Math.min(1, dt * 1.5);
    u[o] += (((-dz / r) * turn - (dx / r) * inward) * speed / l - u[o]) * k;
    u[o + 1] += (clamp((height - g[o + 1]) * 0.2, -2, 2) - u[o + 1]) * k;
    u[o + 2] += (((dx / r) * turn - (dz / r) * inward) * speed / l - u[o + 2]) * k;
    g[o] += u[o] * dt; g[o + 1] += u[o + 1] * dt; g[o + 2] += u[o + 2] * dt;
  }

  private joinFlock(i: number): void {
    // Nearest flock that is not overfull; empty flocks attract those who have nobody close.
    const o = i * 3, mean = this.flockMean, total = Math.max(1, this.airborne);
    let best = 0, bestScore = Infinity;
    for (let f = 0; f < this.flockCount; f++) {
      const n = mean[f * 4 + 3];
      const d = n > 0 ? Math.hypot(this.p[o] - mean[f * 4], this.p[o + 1] - mean[f * 4 + 1], this.p[o + 2] - mean[f * 4 + 2]) : 45;
      const score = d + Math.max(0, n - (1.4 * total) / this.flockCount) * 6 + this.random.range(0, 8);
      if (score < bestScore) { bestScore = score; best = f; }
    }
    this.flockOf[i] = best;
    this.enter(i, M.flock);
  }

  /** Follow the flock's leader from a personal, slowly changing place. Result in qx,qy,qz; qw > 0 when soaring. */
  private steerAround(i: number, f: number, speed: number): void {
    const o = i * 3, g = f * 3, px = this.p[o], py = this.p[o + 1], pz = this.p[o + 2], t = this.time, trait = this.trait[i];
    const own = trait * 97, spread = 5 + 1.6 * Math.sqrt(this.flockMean[f * 4 + 3]);
    const height = this.guide[g + 1] + spread * 0.45 * Math.sin(t * 0.19 + own * 2.3);
    let dx = this.guide[g] + spread * Math.sin(t * 0.16 + own) - px, dz = this.guide[g + 2] + spread * Math.cos(t * 0.21 + own * 1.7) - pz;
    const d = Math.hypot(dx, dz) || 1, pull = Math.min(d * 0.16, 9) / d;
    dx *= pull; dz *= pull;
    let x = this.guideVelocity[g] + dx, z = this.guideVelocity[g + 2] + dz;
    // Never take the short cut through the creature: slide round it.
    const ex = px - this.capsules.centreX, ez = pz - this.capsules.centreZ, r = Math.hypot(ex, ez) || 1;
    if (r < 32) {
      const inward = -(x * ex + z * ez) / r, turn = this.flockDirection[f], k = smooth(32, 20, r);
      if (inward > 0) { x += (ex / r) * inward * k; z += (ez / r) * inward * k; }
      x += ((ex / r) * 5 - (ez / r) * turn * 6) * k; z += ((ez / r) * 5 + (ex / r) * turn * 6) * k;
    }
    // Only the direction matters much; speed varies a little to close gaps.
    const l = Math.hypot(x, z) || 1, wanted = clamp(l, speed - 2.5, speed + 2.5) / l;
    this.qx = x * wanted; this.qz = z * wanted; this.qy = clamp((height - py) * 0.25, -2.4, 2.5);
    this.qw = this.wy > 0.6 && py > height - 8 && py < height + 10 ? 1 : 0;
  }

  // ------------------------------------------------------------------ coming home

  private beginApproach(i: number): void {
    const random = this.random;
    // Prefer the old place, then a handful of random free ones.
    for (let attempt = 0; attempt < 8; attempt++) {
      const roost = attempt === 0 && this.roostOf[i] >= 0 ? this.roostOf[i] : random.integer(0, this.roostCount - 1);
      if (roost < 0 || this.occupant[roost] >= 0 || this.disturbedUntil[roost] > this.time || this.lost[roost]) continue;
      this.roostOf[i] = roost; this.occupant[roost] = i;
      this.roostTransform(roost, 0, 0, 0);
      const x = WIND_DIRECTION.x * 0.5 * windState.strength + this.nx * 1.8 + random.range(-0.3, 0.3);
      const z = WIND_DIRECTION.z * 0.5 * windState.strength + this.nz * 1.8 + random.range(-0.3, 0.3);
      const l = Math.hypot(x, z) || 1;
      this.approachSide[i * 2] = x / l; this.approachSide[i * 2 + 1] = z / l;
      this.settled[i] = 0; this.shake[i] = 0;
      this.enter(i, M.approach);
      return;
    }
    this.returnAt[i] = this.time + random.range(4, 9) + this.distanceHome(i) / 9;
  }
  private distanceHome(i: number): number {
    return Math.hypot(this.p[i * 3] - this.capsules.centreX, this.p[i * 3 + 2] - this.capsules.centreZ);
  }
  /** Is the straight line to the perch free of stone (apart from the stone it sits on)? */
  private approachClear(i: number, roost: number): boolean {
    const o = i * 3, c = this.capsules;
    this.roostTransform(roost, 0, 0, 0);
    const rx = this.rx, ry = this.ry, rz = this.rz;
    for (let k = 0; k < c.count; k++) {
      const own = c.closest(k, rx, ry, rz) < c.radius[k] + 0.8;
      if (own) continue;
      for (let s = 0; s <= 5; s++) {
        const t = s / 6;
        if (c.closest(k, this.p[o] + (rx - this.p[o]) * t, this.p[o + 1] + (ry - this.p[o + 1]) * t, this.p[o + 2] + (rz - this.p[o + 2]) * t) < c.radius[k] + 0.7) return false;
      }
    }
    return true;
  }
  private releaseRoost(i: number): void {
    const roost = this.roostOf[i];
    if (roost >= 0 && this.occupant[roost] === i) this.occupant[roost] = -1;
  }
  private abortLanding(i: number, wait: number): void {
    this.releaseRoost(i);
    this.returnAt[i] = this.time + wait + this.distanceHome(i) / 9 + 5;
    this.joinFlock(i);
  }
  private occupy(i: number, roost: number): void { this.roostOf[i] = roost; this.occupant[roost] = i; }

  private touchDown(i: number, roost: number): void {
    const o = i * 3, frame = this.roostFrame[roost];
    let dx = this.p[o] - this.rx, dy = this.p[o + 1] - this.ry, dz = this.p[o + 2] - this.rz;
    let hx = this.heading[o], hy = 0, hz = this.heading[o + 2];
    if (frame) { // into frame space with the transposed rotation
      const m = frame.matrix.elements;
      let x = dx, y = dy, z = dz;
      dx = m[0] * x + m[1] * y + m[2] * z; dy = m[4] * x + m[5] * y + m[6] * z; dz = m[8] * x + m[9] * y + m[10] * z;
      x = hx; y = hy; z = hz;
      hx = m[0] * x + m[1] * y + m[2] * z; hy = m[4] * x + m[5] * y + m[6] * z; hz = m[8] * x + m[9] * y + m[10] * z;
    }
    this.offset[o] = dx; this.offset[o + 1] = dy; this.offset[o + 2] = dz;
    this.heading[o] = hx; this.heading[o + 1] = hy; this.heading[o + 2] = hz;
    this.landedAt[i] = this.time; this.sortieAt[i] = this.nextSortie();
    this.alarmAt[i] = NEVER; this.calm[i] = 0; this.settled[i] = 0; this.shake[i] = 0; this.bank[i] = 0; this.panic[i] = 0;
    this.activity[i] = A.idle; this.activityUntil[i] = this.time + this.random.range(1, 4);
    this.enter(i, M.perched);
    this.updatePerched(i, 1 / 120, null);
    this.position[o] = this.p[o]; this.position[o + 1] = this.p[o + 1]; this.position[o + 2] = this.p[o + 2];
  }

  private enter(i: number, mode: number): void {
    if (mode !== M.perched && this.mode[i] === M.perched) this.releaseRoost(i);
    this.mode[i] = mode; this.modeTime[i] = 0;
  }

  // ------------------------------------------------------------------ geometry

  private ground(x: number, z: number): number { return Math.max(this.terrain.terrainHeight(x, z), this.terrain.waterHeight(x, z)); }

  /** World position of the bird body on a roost, plus a frame-space offset, and the world normal. */
  private roostTransform(roost: number, ox: number, oy: number, oz: number): void {
    const o = roost * 3, n = this.roostNormal, q = this.roostPoint, frame = this.roostFrame[roost];
    const x = q[o] + n[o] * PERCH_HEIGHT + ox, y = q[o + 1] + n[o + 1] * PERCH_HEIGHT + oy, z = q[o + 2] + n[o + 2] * PERCH_HEIGHT + oz;
    if (!frame) { this.rx = x; this.ry = y; this.rz = z; this.nx = n[o]; this.ny = n[o + 1]; this.nz = n[o + 2]; return; }
    const m = frame.matrix.elements;
    this.rx = m[0] * x + m[4] * y + m[8] * z + m[12]; this.ry = m[1] * x + m[5] * y + m[9] * z + m[13]; this.rz = m[2] * x + m[6] * y + m[10] * z + m[14];
    this.nx = m[0] * n[o] + m[4] * n[o + 1] + m[8] * n[o + 2];
    this.ny = m[1] * n[o] + m[5] * n[o + 1] + m[9] * n[o + 2];
    this.nz = m[2] * n[o] + m[6] * n[o + 1] + m[10] * n[o + 2];
  }

  /** Quaternion from forward (+Z, exact) and up (+Y, orthogonalised) into qx..qw. */
  private basis(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void {
    let l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
    let lx = uy * fz - uz * fy, ly = uz * fx - ux * fz, lz = ux * fy - uy * fx;
    l = Math.hypot(lx, ly, lz);
    if (l < 1e-6) { lx = 1; ly = 0; lz = 0; l = 1; }
    lx /= l; ly /= l; lz /= l;
    ux = fy * lz - fz * ly; uy = fz * lx - fx * lz; uz = fx * ly - fy * lx;
    const trace = lx + uy + fz;
    let s: number;
    if (trace > 0) { s = 0.5 / Math.sqrt(trace + 1); this.qw = 0.25 / s; this.qx = (uz - fy) * s; this.qy = (fx - lz) * s; this.qz = (ly - ux) * s; }
    else if (lx > uy && lx > fz) { s = 2 * Math.sqrt(1 + lx - uy - fz); this.qw = (uz - fy) / s; this.qx = 0.25 * s; this.qy = (ux + ly) / s; this.qz = (fx + lz) / s; }
    else if (uy > fz) { s = 2 * Math.sqrt(1 + uy - lx - fz); this.qw = (fx - lz) / s; this.qx = (ux + ly) / s; this.qy = 0.25 * s; this.qz = (fy + uz) / s; }
    else { s = 2 * Math.sqrt(1 + fz - lx - uy); this.qw = (ly - ux) / s; this.qx = (fx + lz) / s; this.qy = (fy + uz) / s; this.qz = 0.25 * s; }
  }
  /** Ease the stored orientation toward qx..qw so that no change of mode can snap the body. */
  private turnTo(i: number, dt: number, rate: number): void {
    const q = this.orientation, o = i * 4, k = 1 - Math.exp(-rate * dt);
    const sign = q[o] * this.qx + q[o + 1] * this.qy + q[o + 2] * this.qz + q[o + 3] * this.qw < 0 ? -1 : 1;
    const x = q[o] + (this.qx * sign - q[o]) * k, y = q[o + 1] + (this.qy * sign - q[o + 1]) * k;
    const z = q[o + 2] + (this.qz * sign - q[o + 2]) * k, w = q[o + 3] + (this.qw * sign - q[o + 3]) * k;
    const l = Math.hypot(x, y, z, w) || 1;
    q[o] = x / l; q[o + 1] = y / l; q[o + 2] = z / l; q[o + 3] = w / l;
  }
}
