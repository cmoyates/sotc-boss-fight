/**
 * Hands and feet on the rock. One planner serves every mode that holds on: climbing, hanging, ledges, vaults and drawing.
 *
 * A hold is the full transform of a bone (the hand, or the toes) in the space of the rock it is on, so a planted limb cannot
 * move against the rock by construction. Everything else gives way to that: the body is held back by its limbs, the heel rolls
 * over the ball of the foot, and a limb that would no longer reach takes a new hold before it has to stretch.
 *
 * Order each rendered frame: transforms of the holds -> body moved inside the reach of all planted limbs -> who lets go next ->
 * new holds searched on the real surface -> two-bone IK to the exact transforms.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld, SurfaceMaterial } from '../contracts';
import { makeHit } from '../physics/world';
import { approach, clamp, flatten, lerp, orient, saturate, smoothstep } from './math';
import { LimbMemory } from './continuity';
import { BALL_OFFSET, BONE_INDEX, FOREARM, SHIN, THIGH, UPPER_ARM, solveTwoBone, type Pose, type Rig } from './skeleton';

const B = BONE_INDEX;
export type LimbIndex = 0 | 1 | 2 | 3;
export const HAND_L = 0, HAND_R = 1, FOOT_L = 2, FOOT_R = 3;
const CHAINS = [
  { root: B.upperArmL, middle: B.forearmL, end: B.handL, fingers: B.fingersL, tips: B.fingerTipsL },
  { root: B.upperArmR, middle: B.forearmR, end: B.handR, fingers: B.fingersR, tips: B.fingerTipsR },
  { root: B.thighL, middle: B.shinL, end: B.footL, fingers: B.toeL, tips: B.toeL },
  { root: B.thighR, middle: B.shinR, end: B.footR, fingers: B.toeR, tips: B.toeR },
] as const;
/** The bone a hold fixes: the hand itself, but the toes of a foot, because the heel is free to rise. */
const HELD_BONE = [B.handL, B.handR, B.toeL, B.toeR] as const;

const ARM = UPPER_ARM + FOREARM, LEG = THIGH + SHIN;
/** How far the body may be held back by one hand alone. */
const LAST_HAND = 0.6;
/** A new hold nearer than this to the old one is no step, only a shuffle that looks like slipping. */
const SHORTEST_STEP = 0.1;
/** Metres per second by which the limbs may move the body on their own. */
const BODY_GIVE = 2.2;
/** Seconds an arm or a leg needs for each metre: nobody's hand is a bullet. */
const QUICKEST = 0.24;
/** On flat stone the hand is cupped: heel of the palm and fingertips touch, the knuckles stand off. */
const CUPPED = 0.24;
/** Room a knee keeps from the rock: its own thickness and a little. */
const KNEE_ROOM = 0.085;
/** The shoulder follows the hand by this much before the arm is straight. */
const SHOULDER_GIVE = 0.06;
/** Where a limb begins to hold the body back, and where it does so completely. */
const ARM_SOFT = ARM * 0.92, ARM_LIMIT = ARM * 0.985 + SHOULDER_GIVE, LEG_SOFT = LEG * 0.93, LEG_LIMIT = LEG * 0.985;
/** A hand without a hold for this long feels around: up and outwards for each way it is stretched towards the rock. */
const GROPE_AFTER = 0.2, GROPES = [[0.4, 0.2], [0.9, 0.3], [0, 0.4], [1.6, 0.1], [0.5, 0.9], [-0.5, 0.3], [1.2, 0.9], [0.4, -0.4], [2.6, 0.4], [-0.3, 1.1], [1.6, -0.4], [-1.1, 0.6]] as const;
/** How far a hip opens: 0 forward, 1 straight out to the side, a little past it at most. */
const KNEE_STEP = 0.5, KNEE_WAYS = [0, 0.5, 1, 1.5];
/** Closer than this a knee or an elbow cannot fold. */
const ARM_FOLDED = 0.17, LEG_FOLDED = 0.31;
/** From the wrist to the middle of the palm's skin, along the fingers and out of the palm; from the toe joint to its sole. */
const PALM_ALONG = 0.065, PALM_THICK = 0.021, SOLE_THICK = 0.019, TOE_MIDDLE = 0.025;
const FINGER = 0.045, FINGER_ROOT = 0.088, FINGER_THICK = 0.011;
/** Fingertips and toes may press into the rock by this much. */
const PRESS = 0.008;

export const enum Hold { Free, Moving, Planted }

/** What the mode wants of one limb. All in rendered space. */
export class Wish {
  /** False: the limb is to let go and follow the pose. */
  active = false;
  /** False: what is held stays held, but nothing new is reached for. */
  seek = true;
  /** Where it should be right now, and how far ahead of that it lands while the body is travelling. */
  readonly home = new Vector3(); readonly lead = new Vector3();
  /** Out of the rock, and the way fingers or toes should point. */
  readonly normal = new Vector3(0, 0, 1); readonly ahead = new Vector3(0, 1, 0);
  /** Outwards from the body for this limb, so that left stays left of right. */
  readonly outward = new Vector3(1, 0, 0);
  /** Elbow or knee direction. */
  readonly pole = new Vector3(0, 0, 1);
  /** Fixes the hold under a lip: the palm on the face, the fingers over the edge. NaN when there is no edge. */
  edge = NaN;
}

export class HeldLimb {
  state = Hold.Free;
  /** The hold: transform of the held bone in the space of `frame`, and the palm or sole point on the surface. */
  frame: MovingFrame | null = null; material: SurfaceMaterial = 'stone';
  readonly position = new Vector3(); readonly rotation = new Quaternion(); readonly normal = new Vector3();
  readonly point = new Vector3();
  curl = 0; tipCurl = 0;
  /** Where the last movement began, in the space of the rock it left. */
  fromFrame: MovingFrame | null = null; readonly fromPosition = new Vector3(); readonly fromRotation = new Quaternion(); readonly fromNormal = new Vector3();
  fromCurl = 0; fromTipCurl = 0;
  progress = 1; duration = 0.2; wait = 0; held = 0; checked = 0;
  /** Drawn transform of the held bone this frame. */
  readonly worldPosition = new Vector3(); readonly worldRotation = new Quaternion(); readonly worldNormal = new Vector3(0, 1, 0);
  /** 0 = follows the pose, 1 = follows the hold. */
  weight = 0; heel = 0.5; retargets = 0;
  /** Seconds it has been looking for a hold in vain. */
  idle = 0;
  /** Seconds for which no way of turning the knee has kept it out of the rock. */
  buried = 0;
  /** 0 = the knee points forward and out, 1 = straight out to the side, because the rock is in the way. */
  aside = 0;
  /** Smoothed rock-clearance offset applied while moving between holds. */
  readonly lift = new Vector3();
}

const v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3();
const homeS = new Vector3(), normalS = new Vector3(), aheadS = new Vector3(), outwardS = new Vector3(), rootS = new Vector3(), otherS = new Vector3(), acrossS = new Vector3(), leadS = new Vector3(), hereS = new Vector3(), currentS = new Vector3();
const point = new Vector3(), surface = new Vector3(), forward = new Vector3(), wrist = new Vector3(), correction = new Vector3(), side = new Vector3();
const xAxis = new Vector3(), yAxis = new Vector3(), zAxis = new Vector3(), AXIS_X = new Vector3(1, 0, 0), AXIS_Z = new Vector3(0, 0, 1);
const q0 = new Quaternion(), q1 = new Quaternion(), q2 = new Quaternion(), handS = new Quaternion();
const basis = new Matrix4(), toSimulation = new Matrix4(), inverse = new Matrix4();
const hit = makeHit(), probe = makeHit();
const SAMPLES: readonly (readonly [number, number])[] = [[0.045, 0.03], [0.045, -0.03], [-0.035, 0.03], [-0.035, -0.03]];

/** Places tried for a hold relative to the ideal one: along the limb's way (up), and outwards. */
const HAND_SEARCH = [[0, 0], [-0.08, 0], [0.07, 0], [0, 0.08], [0, -0.07], [-0.16, 0], [-0.09, 0.09], [0.07, 0.08], [-0.25, 0], [-0.18, 0.12], [0.02, 0.18], [-0.18, -0.08], [-0.34, 0.04]] as const;
const FOOT_SEARCH = [[0, 0], [0.09, 0], [-0.08, 0], [0, 0.08], [0, -0.06], [0.18, 0], [0.1, 0.09], [-0.08, 0.09], [0.27, 0.03], [-0.16, 0], [0.18, -0.06], [0.2, 0.14], [0.36, 0], [0, 0.18]] as const;
/** Farther out, for when nothing near will do. */
const WIDE = 1.75;

interface Candidate { score: number; /** The rock falls away under the fingers. */ edge: boolean; readonly point: Vector3; readonly normal: Vector3; frame: MovingFrame | null; material: SurfaceMaterial }

export class HoldPlanner {
  readonly limbs = [new HeldLimb(), new HeldLimb(), new HeldLimb(), new HeldLimb()] as const;
  readonly wishes = [new Wish(), new Wish(), new Wish(), new Wish()] as const;
  /** How the limbs were drawn last, by this planner or by anything else. */
  readonly drawn = CHAINS.map((chain, i) => new LimbMemory({ root: chain.root, middle: chain.middle, end: chain.end, held: HELD_BONE[i]! }));
  /** How far the drawn body stands away from the simulated one because its limbs hold it there. */
  readonly lag = new Vector3();
  /** Metres by which the hips are too close to the rock for the knees to fit in between. */
  crowded = 0; private crowding = 0;
  /** 0..1: the limbs cannot keep up, so the body has to wait. */
  strain = 0;
  /** Gravity's opposite as the climber feels it; footholds that face it are better. */
  readonly up = new Vector3(0, 1, 0);
  private readonly candidates: Candidate[] = Array.from({ length: 14 }, () => ({ score: 0, edge: false, point: new Vector3(), normal: new Vector3(), frame: null, material: 'stone' as SurfaceMaterial }));
  /** What is left of an offset that is dying away: the body will drift by about this much on its own. */
  readonly drift = new Vector3();
  private readonly velocity = new Vector3(); private elapsed = 0; private support: MovingFrame | null = null;

  constructor(readonly rig: Rig, readonly world: PhysicsWorld, readonly matrixOf: (frame: MovingFrame) => Matrix4, readonly minimumGrip: number) {}

  /** Lets go of everything at once, without any motion of its own: another part of the animator takes the limbs over. */
  drop(): void { for (const limb of this.limbs) { limb.state = Hold.Free; limb.weight = 0; limb.progress = 1; limb.wait = 0; limb.idle = 0; limb.buried = 0; limb.aside = 0; limb.frame = null; limb.fromFrame = null; limb.lift.set(0, 0, 0); } this.lag.set(0, 0, 0); this.strain = 0; this.crowded = 0; this.crowding = 0; this.support = null; }
  get holding(): boolean { return this.limbs.some((limb) => limb.state !== Hold.Free || limb.weight > 0); }

  /**
   * `velocity`: of the body over the rock. `support`: the frame the body rides on. `lagLimit`: how far the limbs may hold the body
   * back; `beat`: limbs whose turn it is; `sudden`: a leap or a catch, where both hands may fly at once.
   */
  update(dt: number, velocity: Vector3, support: MovingFrame | null, lagLimit: number, beat: number, sudden: boolean): void {
    this.velocity.copy(velocity); this.elapsed = dt; this.support = support; this.crowded = this.crowding; this.crowding = 0;
    toSimulation.identity(); if (support) toSimulation.copy(inverse.copy(this.matrixOf(support)).invert()).premultiply(support.matrix);
    for (const limb of this.limbs) { limb.wait = Math.max(0, limb.wait - dt); limb.held += dt; if (limb.state !== Hold.Free) this.locate(limb); }
    this.holdBack(dt, lagLimit);
    this.decide(dt, beat, sudden);
    for (let i = 0; i < 4; i++) this.advance(i as LimbIndex, dt);
  }

  // ---------------------------------------------------------------- where the holds are now

  private locate(limb: HeldLimb): void {
    if (limb.state !== Hold.Planted) return;
    limb.worldPosition.copy(limb.position); limb.worldRotation.copy(limb.rotation); limb.worldNormal.copy(limb.normal);
    if (limb.frame) this.toWorld(limb.frame, limb.worldPosition, limb.worldRotation, limb.worldNormal);
  }
  private toWorld(frame: MovingFrame, position: Vector3, rotation: Quaternion, normal: Vector3): void {
    const matrix = this.matrixOf(frame); position.applyMatrix4(matrix); normal.transformDirection(matrix); rotation.premultiply(q0.setFromRotationMatrix(matrix));
  }

  /** The joint above the hold that the limb's length is measured to: the wrist, or the ankle for the present lift of the heel. */
  private endOf(i: LimbIndex, limb: HeldLimb, out: Vector3): Vector3 {
    if (i < 2) return out.copy(limb.worldPosition);
    return this.ankle(limb.worldPosition, limb.worldRotation, limb.heel, out);
  }
  private ankle(toe: Vector3, rotation: Quaternion, heel: number, out: Vector3): Vector3 {
    return out.copy(BALL_OFFSET).applyQuaternion(q1.copy(rotation).multiply(q0.setFromAxisAngle(AXIS_X, heel))).negate().add(toe);
  }

  // ---------------------------------------------------------------- the body inside the reach of its limbs

  /** Planted limbs are the constraint, the body is what moves. The heel gives first, then the body. */
  private holdBack(dt: number, limit: number): void {
    const rig = this.rig, lag = this.lag;
    const before = v4.copy(lag); lag.multiplyScalar(Math.exp(-7 * dt));
    for (const i of [2, 3] as const) if (this.limbs[i].state === Hold.Planted) this.rollHeel(this.limbs[i], v0.copy(rig.position[CHAINS[i].root]!).add(before), dt);
    for (let round = 0; round < 8; round++) {
      let moved = 0;
      for (let i = 0; i < 4; i++) {
        const limb = this.limbs[i]!; if (limb.state !== Hold.Planted) continue;
        this.endOf(i as LimbIndex, limb, v0).sub(v1.copy(rig.position[CHAINS[i]!.root]!).add(lag));
        const distance = v0.length(), soft = i < 2 ? ARM_SOFT : LEG_SOFT, hard = i < 2 ? ARM_LIMIT : LEG_LIMIT, folded = i < 2 ? ARM_FOLDED : LEG_FOLDED;
        let change = 0;
        // Gently at first, so the body is slowed and not stopped.
        if (distance > soft) change = distance - (soft + (hard - soft) * (1 - Math.exp(-(distance - soft) / (hard - soft))));
        else if (distance < folded) change = distance - folded;
        if (Math.abs(change) < 1e-4) continue;
        lag.addScaledVector(v0, (change / Math.max(distance, 1e-3)) * 0.8); moved = Math.max(moved, Math.abs(change));
      }
      if (moved < 1e-3) break;
    }
    // The last hand on the rock holds, whatever the body wants: one arm's give more before it is torn off.
    let size = lag.length(); const left = this.limbs[0].state === Hold.Planted, right = this.limbs[1].state === Hold.Planted;
    // Where the way back would tear off both hands in one frame, one lets go and the other is the last.
    if (limit > 0.2 && left && right && size > limit) { const give = limit / size, first = this.overreach(0, this.limbs[0], give), second = this.overreach(1, this.limbs[1], give); if (Math.min(first, second) > 0.006) { this.letGo(this.limbs[first > second ? 0 : 1]); limit = Math.max(limit, LAST_HAND); } }
    else if (limit > 0.2 && left !== right) limit = Math.max(limit, LAST_HAND);
    if (size > limit) { lag.multiplyScalar(limit / size); size = limit; }
    // A hold that is swapped for another must not yank the body: it gives way as fast as it moves, and a little more.
    v0.copy(lag).sub(before); const change = v0.length(), most = (this.velocity.length() + BODY_GIVE) * dt; if (change > most) { lag.copy(before).addScaledVector(v0, most / change); size = lag.length(); }
    this.strain = smoothstep(0.35, 1, size / Math.max(limit, 1e-3));
    rig.translate(lag);
  }

  /** The foot stands on its toes; how high the heel is depends on where the leg comes from. */
  private rollHeel(limb: HeldLimb, hip: Vector3, dt: number): void {
    let best = Infinity, wanted = limb.heel;
    for (let k = 0; k <= 8; k++) {
      const heel = 0.05 + k * 0.125; this.ankle(limb.worldPosition, limb.worldRotation, heel, v1);
      v2.set(0, 0, 1).applyQuaternion(q1); v3.copy(hip).sub(v1); const distance = v3.length(); v3.divideScalar(Math.max(distance, 1e-3));
      // An easy ankle has the shin leaning a little over the toes.
      const bend = v3.dot(v2) - 0.12, cost = bend * bend + 0.12 * (heel - 0.5) ** 2 + 40 * Math.max(0, distance - LEG_SOFT) ** 2 + 40 * Math.max(0, LEG_FOLDED + 0.05 - distance) ** 2;
      if (cost < best) { best = cost; wanted = heel; }
    }
    limb.heel = lerp(limb.heel, wanted, approach(9, dt));
  }

  // ---------------------------------------------------------------- who moves next

  /** How much too far away a hold is, were the body to stand `carried` times its lag farther along. */
  private overreach(i: LimbIndex, limb: HeldLimb, carried = 0): number {
    return this.endOf(i, limb, v0).addScaledVector(this.lag, -carried).distanceTo(this.rig.position[CHAINS[i].root]!) - (i < 2 ? ARM * 0.996 + SHOULDER_GIVE + 0.004 : LEG * 0.997);
  }

  private decide(dt: number, beat: number, sudden: boolean): void {
    const { limbs, wishes, rig } = this, speed = this.velocity.length();
    for (const pair of PAIRS) {
      const hands = pair === PAIRS[0];
      let chosen = -1, most = 1;
      for (const i of pair) {
        const limb = limbs[i], wish = wishes[i], other = limbs[pair[0] === i ? pair[1] : pair[0]]!;
        // A hand that is shaken loose, or wants a rest, waits until the other one has arrived.
        const awaited = hands && !sudden && limb.state === Hold.Planted && other.state === Hold.Moving && wishes[pair[0] === i ? pair[1] : pair[0]]!.active;
        if (!wish.active && !awaited) { if (limb.state !== Hold.Free) this.letGo(limb); continue; }
        if (limb.state === Hold.Moving) continue;
        if (limb.state === Hold.Free) {
          limb.idle = wish.seek ? limb.idle + dt : 0; if (limb.wait > 0 || !wish.seek) continue;
          // A limb in the air has first call, but the hands do not both fly unless something threw them off.
          if (!sudden && other.state === Hold.Moving) continue;
          if (sudden) { this.start(i, 0.11 + 0.05 * (i & 1) + (hands ? 0 : 0.07)); continue; }
          if (most < 50) { most = 50; chosen = i; }
          continue;
        }
        // --- planted
        const root = rig.position[CHAINS[i].root]!, end = this.endOf(i, limb, v0), distance = end.distanceTo(root), length = hands ? ARM + SHOULDER_GIVE : LEG;
        if (this.overreach(i, limb) > 0.006 || this.gone(limb, dt)) { // cannot be held any longer: never drag it
          this.letGo(limb); if (other.state !== Hold.Moving && wish.seek) { most = 100; chosen = i; } continue;
        }
        if (!hands && limb.buried > 0.12 && limb.held > 0.12) { limb.buried = 0; this.letGo(limb); limb.wait = 0.3; continue; } // a foothold that takes the knee through the rock is none
        if (!wish.seek) continue;
        v1.copy(wish.home).sub(limb.worldPosition); v1.addScaledVector(wish.normal, -v1.dot(wish.normal));
        const away = v1.length(), behind = speed > 0.06 ? v1.dot(this.velocity) / speed : 0;
        const later = v2.copy(root).addScaledVector(this.velocity, 0.14).distanceTo(end) / length;
        let need = 0;
        if (later > 0.955 && later > distance / length) { need = 4 + (later - 0.955) * 20; }
        else if (speed > 0.06) need = behind / (beat & (1 << i) ? (hands ? 0.12 : 0.1) : hands ? 0.36 : 0.27);
        if ((away - 0.02) / (hands ? 0.46 : 0.4) > Math.max(1, need)) { need = (away - 0.02) / (hands ? 0.46 : 0.4); }
        if (limb.worldNormal.dot(wish.normal) < 0.3) need = Math.max(need, 1.5); // the palm turns from the face to the top of an edge
        if (distance < (hands ? ARM_FOLDED : LEG_FOLDED) * 1.12) { need = Math.max(need, 2); }
        if (limb.held < 0.12 && need < 4 || limb.wait > 0) continue; // a hold is used before it is given up
        if (need > most) { most = need; chosen = i; }
      }
      if (chosen < 0) continue;
      const i = chosen as LimbIndex, other = limbs[pair[0] === i ? pair[1] : pair[0]]!, across = limbs[hands ? 2 : 0].state === Hold.Moving || limbs[hands ? 3 : 1].state === Hold.Moving;
      const limb = limbs[i];
      if (limb.state === Hold.Planted) {
        if (other.state !== Hold.Planted && wishes[pair[0] === i ? pair[1] : pair[0]]!.active) continue; // one hand, one foot at a time
        if (hands && other.state !== Hold.Planted) continue; // the only hand on the rock stays there
        if (across && speed < 0.55 && most < 2) continue; // unhurried: three points on the rock
      }
      const quick = clamp(0.245 / Math.max(speed, 0.5), 0.13, 0.34) * (hands ? 1 : 0.95);
      this.start(i, limb.state === Hold.Free ? Math.min(quick, 0.2) : most > 4 ? Math.min(quick, 0.17) : quick);
    }
  }

  /** The rock a hold was on can break away. */
  private gone(limb: HeldLimb, dt: number): boolean {
    limb.checked += dt; if (limb.checked < 0.2) return false; limb.checked = 0;
    v1.copy(limb.point); if (limb.frame) v1.applyMatrix4(limb.frame.matrix);
    return !this.world.closestSurface(v1, 0.06, probe);
  }

  private letGo(limb: HeldLimb): void {
    // A moving limb was in mid-air with the body, not planted on its target frame.
    if (limb.state === Hold.Moving) limb.frame = this.support;
    limb.lift.set(0, 0, 0);
    this.remember(limb); limb.state = Hold.Free; limb.progress = 0; limb.duration = clamp(QUICKEST * limb.worldPosition.distanceTo(this.rig.position[HELD_BONE[this.limbs.indexOf(limb)]!]!), 0.2, 0.36); limb.retargets = 0; limb.wait = 0;
  }
  /** Movement begins where the limb is drawn now, and that place travels with the rock it leaves. */
  private remember(limb: HeldLimb): void {
    limb.fromFrame = limb.frame; limb.fromPosition.copy(limb.worldPosition); limb.fromRotation.copy(limb.worldRotation); limb.fromNormal.copy(limb.worldNormal); limb.fromCurl = limb.curl; limb.fromTipCurl = limb.tipCurl;
    if (limb.fromFrame) { inverse.copy(this.matrixOf(limb.fromFrame)).invert(); limb.fromPosition.applyMatrix4(inverse); limb.fromNormal.transformDirection(inverse); limb.fromRotation.premultiply(q0.setFromRotationMatrix(inverse)); }
  }

  private start(i: LimbIndex, duration: number): boolean {
    const limb = this.limbs[i], wasFree = limb.state === Hold.Free;
    if (wasFree) { // taken from where the limb was actually drawn, even if it was still blending back to the pose
      const bone = HELD_BONE[i], drawn = this.drawn[i]!; limb.worldNormal.copy(this.wishes[i].normal);
      if (drawn.known) { limb.worldPosition.copy(drawn.held).add(this.rig.position[B.hips]!); limb.worldRotation.copy(drawn.heldRotation); }
      else { limb.worldPosition.copy(this.rig.position[bone]!); limb.worldRotation.copy(this.rig.rotation[bone]!); }
    }
    const frameBefore = limb.frame; let found = this.search(i, duration, 1); if (!found) found = this.search(i, duration, WIDE) || this.search(i, duration, 1.3, true);
    if (!found && wasFree && i < 2 && limb.idle > GROPE_AFTER) found = this.grope(i as 0 | 1, duration);
    if (!found) { limb.wait = wasFree ? 0.09 : 0.14; return false; }
    limb.idle = 0; limb.lift.set(0, 0, 0);
    // `search` has already written the new hold; a free limb starts moving in the body's frame, a planted one in the old rock's.
    const frameAfter = limb.frame; limb.frame = wasFree ? this.support : frameBefore; this.remember(limb); limb.frame = frameAfter;
    // A short way takes a short time: a hand that covers five centimetres in a quarter of a second seems to slide.
    v0.copy(limb.position); if (frameAfter) v0.applyMatrix4(this.matrixOf(frameAfter));
    limb.state = Hold.Moving; limb.progress = 0; const way = v0.distanceTo(limb.worldPosition); limb.duration = Math.max(Math.min(duration, 0.09 + 0.42 * way), QUICKEST * way); limb.retargets = 0; limb.weight = 1;
    return true;
  }

  // ---------------------------------------------------------------- finding a hold

  /** Everything here is in simulated space, where the colliders are. Writes the hold into the limb. */
  private search(i: LimbIndex, seconds: number, spread: number, close = false): boolean {
    const wish = this.wishes[i], limb = this.limbs[i], isHand = i < 2, sibling = this.limbs[(i ^ 1) as LimbIndex], list = isHand ? HAND_SEARCH : FOOT_SEARCH;
    const settled = 1 - Math.exp(-7 * seconds);
    homeS.copy(wish.home).addScaledVector(this.velocity, seconds * 0.85).addScaledVector(this.drift, settled).applyMatrix4(toSimulation); normalS.copy(wish.normal).transformDirection(toSimulation); aheadS.copy(wish.ahead).transformDirection(toSimulation);
    outwardS.copy(wish.outward).transformDirection(toSimulation); leadS.copy(wish.lead); const lead = leadS.length(); if (lead > 1e-4) leadS.transformDirection(toSimulation).multiplyScalar(lead);
    // The body will have moved on by the time the limb arrives, less what its limbs hold back.
    rootS.copy(this.rig.position[CHAINS[i].root]!).addScaledVector(this.velocity, seconds * 0.85).addScaledVector(this.drift, settled).applyMatrix4(toSimulation);
    acrossS.copy(this.up).transformDirection(toSimulation); flatten(acrossS, normalS); if (acrossS.lengthSq() < 0.05) acrossS.copy(aheadS); flatten(acrossS, normalS).normalize();
    if (close) { // the last resort: whatever lies straight ahead of the shoulder or below the hip
      homeS.copy(rootS).addScaledVector(acrossS, isHand ? 0.12 : -0.5).addScaledVector(normalS, -0.24).addScaledVector(outwardS, 0.08); leadS.set(0, 0, 0);
    }
    const siblingHolds = sibling.state !== Hold.Free; if (siblingHolds) { otherS.copy(sibling.point); if (sibling.frame) otherS.applyMatrix4(sibling.frame.matrix); }
    const longest = isHand ? ARM * 0.95 + 0.02 : LEG * 0.93, shortest = isHand ? 0.24 : 0.36;
    const standing = limb.state === Hold.Planted; if (standing) { hereS.copy(limb.point); if (limb.frame) hereS.applyMatrix4(limb.frame.matrix); }
    let count = 0, edge = wish.edge;
    if (!Number.isNaN(edge)) { // the lip is where this hand is, not where the body hangs
      v1.copy(homeS).add(leadS).addScaledVector(normalS, -0.09); v1.y = edge + 0.32; v2.set(0, -1, 0);
      if (this.world.raycast(v1, v2, 0.6, hit) && hit.normal.y > 0.45) edge = hit.point.y;
    }
    for (const [along, out] of list) {
      // Ideal first; then less far ahead, higher, lower, wider.
      v0.copy(homeS).add(leadS).addScaledVector(acrossS, along * spread).addScaledVector(outwardS, out * spread);
      if (!Number.isNaN(edge)) v0.y = edge - 0.07 - Math.abs(along) * 0.3 * spread;
      const origin = v1.copy(v0).addScaledVector(normalS, 0.38), direction = v2.copy(normalS).negate();
      if (!this.world.raycast(origin, direction, 0.95, hit)) { // over an edge, or round a corner: whatever is nearest
        if (!this.world.closestSurface(v0, 0.5, hit)) { continue; }
        if (hit.distance < 0) continue;
      }
      if (hit.grip <= this.minimumGrip || hit.normal.dot(normalS) < -0.2) { continue; }
      if (hit.frame !== this.support) {
        if (hit.frame) hit.frame.velocityAt(hit.point, v3); else v3.set(0, 0, 0);
        if (this.support) this.support.velocityAt(hit.point, v4); else v4.set(0, 0, 0);
        if (v3.distanceTo(v4) > 4.5) continue;
      }
      if (standing && hit.point.distanceTo(hereS) < SHORTEST_STEP) continue;
      // The joint, not the palm, has to be in reach.
      v3.copy(hit.point).addScaledVector(hit.normal, isHand ? PALM_THICK : 0.1);
      this.pointing(aheadS, normalS, hit.normal, forward); v3.addScaledVector(forward, isHand ? -PALM_ALONG : -0.09);
      const distance = v3.distanceTo(rootS); if (distance > longest) { continue; } if (distance < shortest) { continue; }
      let score = v0.distanceTo(hit.point) * 0.35 + (Math.abs(along) + Math.abs(out)) * spread * 0.9;
      score -= (isHand ? 0.1 : 0.24) * clamp(hit.normal.dot(this.up), -0.4, 0.9); // edges and steps to stand on
      score += 0.16 * (1 - hit.normal.dot(normalS)) + Math.max(0, distance - longest * 0.93) * 1.5;
      if (siblingHolds) {
        v4.copy(hit.point).sub(otherS); const apart = v4.length(), outside = v4.dot(outwardS);
        if (apart < 0.13) { continue; }
        score += Math.max(0, 0.2 - apart) * 2 + Math.max(0, 0.12 - outside) * 1.6; // no crossed limbs, no shared hold
      }
      const candidate = this.candidates[count++]!; candidate.point.copy(hit.point); candidate.normal.copy(hit.normal); candidate.frame = hit.frame; candidate.material = hit.material;
      candidate.edge = false;
      if (isHand && Number.isNaN(edge)) { // an edge or a crack for the fingers is worth reaching a little farther for
        v1.copy(candidate.point).addScaledVector(forward, 0.1).addScaledVector(candidate.normal, 0.05);
        candidate.edge = !this.world.raycast(v1, v2.copy(candidate.normal).negate(), 0.085, probe); if (candidate.edge) score -= 0.13;
      }
      candidate.score = score;
    }
    for (let tries = 0; tries < Math.min(count, 5); tries++) {
      let best = tries; for (let k = tries + 1; k < count; k++) if (this.candidates[k]!.score < this.candidates[best]!.score) best = k;
      const candidate = this.candidates[best]!; this.candidates[best] = this.candidates[tries]!; this.candidates[tries] = candidate;
      if (this.seat(limb, isHand, i, candidate)) return true;
    }
    return false;
  }

  /** A hand that has found nothing where hands belong feels around: rays from the shoulder, and rougher stone will do. */
  private grope(i: 0 | 1, seconds: number): boolean {
    this.search(i, seconds, 1); // leaves shoulder, wall and directions for this landing behind
    const limb = this.limbs[i], sibling = this.limbs[i ^ 1]!, longest = ARM * 0.95, beside = sibling.state !== Hold.Free; let count = 0;
    if (beside) { otherS.copy(sibling.point); if (sibling.frame) otherS.applyMatrix4(sibling.frame.matrix); }
    for (const [up, out] of GROPES) {
      v2.copy(normalS).negate().addScaledVector(acrossS, up).addScaledVector(outwardS, out).normalize();
      if (!this.world.raycast(rootS, v2, longest, hit) || hit.normal.dot(v2) > -0.15) continue;
      const smooth = hit.grip <= this.minimumGrip; if (smooth && sibling.state !== Hold.Planted) continue; // polished bronze holds nobody, but a palm can lean on it while the other hand holds
      if (hit.frame !== this.support) {
        if (hit.frame) hit.frame.velocityAt(hit.point, v3); else v3.set(0, 0, 0);
        if (this.support) this.support.velocityAt(hit.point, v4); else v4.set(0, 0, 0);
        if (v3.distanceTo(v4) > 4.5) continue;
      }
      v3.copy(hit.point).addScaledVector(hit.normal, PALM_THICK); this.pointing(aheadS, normalS, hit.normal, forward); v3.addScaledVector(forward, -PALM_ALONG);
      const distance = v3.distanceTo(rootS), apart = beside ? hit.point.distanceTo(otherS) : 1; if (distance > longest || distance < 0.2 || apart < 0.13) continue;
      const candidate = this.candidates[count++]!; candidate.point.copy(hit.point); candidate.normal.copy(hit.normal); candidate.frame = hit.frame; candidate.material = hit.material; candidate.edge = false;
      candidate.score = hit.point.distanceTo(homeS) + (hit.normal.dot(normalS) < 0 ? 0.2 : 0) + (smooth ? 1 : 0);
    }
    for (let tries = 0; tries < count; tries++) {
      let best = tries; for (let k = tries + 1; k < count; k++) if (this.candidates[k]!.score < this.candidates[best]!.score) best = k;
      const candidate = this.candidates[best]!; this.candidates[best] = this.candidates[tries]!; this.candidates[tries] = candidate;
      if (this.seat(limb, true, i, candidate, 0.02)) return true;
    }
    return false;
  }

  /** Fingers and toes point along the wall, and into it where the rock lies flat enough to stand on. */
  private pointing(ahead: Vector3, wall: Vector3, normal: Vector3, out: Vector3): Vector3 {
    out.copy(ahead).addScaledVector(wall, -0.55); flatten(out, normal); if (out.lengthSq() < 1e-3) { out.copy(wall).negate(); flatten(out, normal); }
    return out.normalize();
  }

  /** Lays the palm or the toes on the real surface around a candidate. Refuses places too uneven for that. */
  private seat(limb: HeldLimb, isHand: boolean, i: LimbIndex, candidate: Candidate, roughest = 0.013): boolean {
    point.copy(candidate.point); surface.copy(candidate.normal);
    if (isHand) { v0.copy(rootS).sub(point); flatten(v0, surface); if (v0.lengthSq() > 0.02) v0.normalize().multiplyScalar(-0.45); v0.add(aheadS); this.pointing(v0, normalS, surface, forward); }
    else this.pointing(aheadS, normalS, surface, forward);
    let uneven = 0, lift = 0;
    for (let round = 0; round < 2; round++) {
      side.crossVectors(surface, forward); correction.set(0, 0, 0); let highest = -1, total = 0; const heights = HEIGHTS;
      for (let k = 0; k < 4; k++) {
        const [a, b] = SAMPLES[k]!, along = isHand ? a : k < 2 ? 0.05 : -0.015;
        v1.copy(point).addScaledVector(forward, along).addScaledVector(side, b).addScaledVector(surface, 0.09); v2.copy(surface).negate();
        if (!this.world.raycast(v1, v2, 0.17, probe) || probe.frame !== candidate.frame) { return false; } // half of it would hang in the air or bridge a moving joint
        const height = 0.09 - probe.distance; heights[k] = height; total += height; highest = Math.max(highest, height);
      }
      const along = isHand ? 0.08 : 0.065, slope = (heights[0]! + heights[1]! - heights[2]! - heights[3]!) / 2 / along, tilt = (heights[0]! + heights[2]! - heights[1]! - heights[3]!) / 2 / 0.06;
      uneven = Math.abs(heights[0]! + heights[3]! - heights[1]! - heights[2]!) / 4; lift = total / 4;
      if (round === 0) { surface.addScaledVector(forward, -slope * 0.9).addScaledVector(side, -tilt * 0.9).normalize(); flatten(forward, surface).normalize(); }
      else lift = Math.max(lift, highest - PRESS);
    }
    if (uneven > roughest || surface.dot(candidate.normal) < 0.5) { return false; }
    // The palm's middle touches; bumps under the rest press in by no more than soft skin allows.
    v1.copy(point).addScaledVector(surface, 0.09); if (this.world.raycast(v1, v2.copy(surface).negate(), 0.17, probe)) lift = clamp(lift, 0.09 - probe.distance - 0.006, 0.09 - probe.distance + 0.012);
    point.addScaledVector(surface, lift);
    if (isHand) {
      xAxis.copy(surface).multiplyScalar(i ? -1 : 1); yAxis.copy(forward).negate(); zAxis.crossVectors(xAxis, yAxis); handS.setFromRotationMatrix(basis.makeBasis(xAxis, yAxis, zAxis));
      wrist.copy(point).addScaledVector(forward, -PALM_ALONG).addScaledVector(surface, PALM_THICK);
      if (!candidate.edge) { // turn about the heel of the hand, so the knuckles rise and the fingers have to bend
        q0.setFromAxisAngle(zAxis, (i ? -1 : 1) * CUPPED); v0.copy(point).addScaledVector(forward, -PALM_ALONG * 0.6); wrist.sub(v0).applyQuaternion(q0).add(v0); handS.premultiply(q0);
      }
      // Reject curved/uneven seats where the actual palm skin still floats off or sinks into the rock after cupping.
      v0.set(i ? PALM_THICK : -PALM_THICK, -0.045, 0).applyQuaternion(handS).add(wrist);
      if (!this.world.closestSurface(v0, 0.05, probe) || probe.frame !== candidate.frame || Math.abs(probe.distance) > 0.014) return false;
      this.curlFingers(limb, i ? 1 : -1, candidate.edge);
    } else {
      orient(surface, forward, handS); wrist.copy(point).addScaledVector(surface, SOLE_THICK).addScaledVector(forward, -TOE_MIDDLE + 0.015);
      v0.set(0, -SOLE_THICK, 0).applyQuaternion(handS).add(wrist);
      if (!this.world.closestSurface(v0, 0.05, probe) || probe.frame !== candidate.frame || Math.abs(probe.distance) > 0.014) return false;
    }
    limb.frame = candidate.frame; limb.material = candidate.material; limb.position.copy(wrist); limb.rotation.copy(handS); limb.normal.copy(surface); limb.point.copy(point);
    if (limb.frame) { const { inverse: local } = limb.frame; limb.position.applyMatrix4(local); limb.point.applyMatrix4(local); limb.normal.transformDirection(local); limb.rotation.premultiply(q0.setFromRotationMatrix(local)); }
    return true;
  }

  /** Bends the fingers until they meet the rock, joint by joint: flat on a face, hooked over an edge, tight in a crack. */
  private curlFingers(limb: HeldLimb, palm: number, edge: boolean): void {
    v3.set(0, -FINGER_ROOT, 0.004).applyQuaternion(handS).add(wrist);
    limb.curl = this.bend(v3, 0, palm, edge ? 0.3 : 0, -1.45, edge ? -0.8 : -0.5); if (!edge) limb.curl *= 0.62; q2.copy(handS).multiply(q0.setFromAxisAngle(AXIS_Z, -palm * limb.curl));
    v3.addScaledVector(v0.set(0, -1, 0).applyQuaternion(q2), FINGER);
    limb.tipCurl = this.bend(v3, limb.curl, palm, 0.05, -1.3, edge ? -0.75 : -0.5);
  }
  /** Angle, on top of `already`, at which the next finger bone from `joint` rests on the surface. */
  private bend(joint: Vector3, already: number, palm: number, open: number, closed: number, relaxed: number): number {
    let last = open, gap = 0;
    for (let k = 0; k <= 7; k++) {
      const angle = lerp(open, closed, k / 7); q2.copy(handS).multiply(q0.setFromAxisAngle(AXIS_Z, -palm * (already + angle)));
      v1.set(palm * FINGER_THICK, -FINGER * 0.9, 0).applyQuaternion(q2).add(joint);
      const now = this.world.closestSurface(v1, 0.12, probe) ? probe.distance : 0.12;
      if (now < 0.003) return k === 0 ? open : lerp(last, angle, saturate(gap / Math.max(gap - now, 1e-4)));
      last = angle; gap = now;
    }
    return relaxed; // nothing there: a hook
  }

  // ---------------------------------------------------------------- moving through the air, and the limb itself

  private advance(i: LimbIndex, dt: number): void {
    const limb = this.limbs[i], rig = this.rig, bone = HELD_BONE[i], isHand = i < 2;
    if (limb.state === Hold.Moving) {
      limb.progress = Math.min(1, limb.progress + dt / limb.duration);
      this.keepLandingInReach(i, limb);
      const t = limb.progress;
      v0.copy(limb.fromPosition); q2.copy(limb.fromRotation); v1.copy(limb.fromNormal); if (limb.fromFrame) this.toWorld(limb.fromFrame, v0, q2, v1);
      v2.copy(limb.position); handS.copy(limb.rotation); v3.copy(limb.normal); if (limb.frame) this.toWorld(limb.frame, v2, handS, v3);
      // Peel off, travel, come down: hardly any sideways motion near the rock at either end.
      const travel = smoothstep(0.08, 0.93, t), height = Math.sin(Math.PI * saturate(t)) ** 0.8 * clamp(0.035 + 0.14 * v0.distanceTo(v2), 0.04, isHand ? 0.11 : 0.085);
      limb.worldNormal.copy(v1).lerp(v3, travel).normalize();
      limb.worldPosition.lerpVectors(v0, v2, travel).addScaledVector(limb.worldNormal, height);
      limb.worldRotation.copy(q2).slerp(handS, smoothstep(0.1, 0.9, t));
      const clearFade = smoothstep(0.08, 0.2, t) * (1 - smoothstep(0.75, 0.92, t));
      this.clearRock(i, limb, clearFade > 0 ? (height * 0.7 + 0.02) * clearFade : 0, t, dt);
      if (t >= 1) { limb.state = Hold.Planted; limb.held = 0; limb.checked = 0; limb.lift.set(0, 0, 0); this.locate(limb); }
    } else if (limb.state === Hold.Free) {
      if (limb.progress < 1 && limb.weight > 0) { // back into the pose
        limb.progress = Math.min(1, limb.progress + dt / limb.duration); const t = limb.progress, e = smoothstep(0.05, 1, t);
        v0.copy(limb.fromPosition); q2.copy(limb.fromRotation); v1.copy(limb.fromNormal); if (limb.fromFrame) this.toWorld(limb.fromFrame, v0, q2, v1);
        limb.worldPosition.lerpVectors(v0, rig.position[bone]!, e).addScaledVector(v1, 0.05 * Math.sin(Math.PI * t)); limb.worldRotation.copy(q2).slerp(rig.rotation[bone]!, e); limb.worldNormal.copy(v1);
        limb.weight = 1 - e; if (t >= 1) limb.weight = 0;
      } else limb.weight = 0;
    }
    if (limb.state !== Hold.Free) limb.weight = 1;
  }

  /** The body went another way: the landing moves while there is still time. */
  private keepLandingInReach(i: LimbIndex, limb: HeldLimb): void {
    if (limb.progress > 0.99 || limb.retargets > 2) { if (limb.progress < 1) return; }
    const left = (1 - limb.progress) * limb.duration, root = v4.copy(this.rig.position[CHAINS[i].root]!).addScaledVector(this.velocity, left * 0.8).addScaledVector(this.drift, 1 - Math.exp(-7 * left));
    v0.copy(limb.position); handS.copy(limb.rotation); v1.copy(limb.normal); if (limb.frame) this.toWorld(limb.frame, v0, handS, v1);
    if (i >= 2) { this.ankle(v0, handS, limb.heel, v2); v0.copy(v2); }
    const distance = v0.distanceTo(root), limit = i < 2 ? ARM * 0.985 + SHOULDER_GIVE * 0.8 : LEG * 0.98;
    if (distance <= limit) return;
    const keptFrame = limb.frame, fromCurl = limb.fromCurl, fromTipCurl = limb.fromTipCurl, current = currentS.copy(limb.worldPosition), progress = limb.progress;
    if (limb.retargets < 3 && this.search(i, Math.max(left, 0.09), 1)) {
      const next = limb.frame; limb.worldPosition.copy(current); limb.frame = next; this.remember(limb); limb.fromCurl = fromCurl; limb.fromTipCurl = fromTipCurl;
      limb.retargets++; limb.progress = 0; limb.duration = Math.max(left, 0.1, QUICKEST * v0.copy(limb.position).applyMatrix4(next ? this.matrixOf(next) : basis.identity()).distanceTo(current));
    } else if (progress >= 0.99) { limb.frame = keptFrame; limb.progress = 0.99; this.letGo(limb); limb.wait = 0.05; }
  }

  /** Rock bulging between two holds is passed over smoothly, without shoving a foot back into the hip. */
  private clearRock(i: LimbIndex, limb: HeldLimb, clearance: number, t: number, dt: number): void {
    v1.set(0, 0, 0);
    if (clearance > 0) {
      v0.copy(limb.worldPosition).applyMatrix4(toSimulation);
      if (this.world.closestSurface(v0, clearance, probe)) {
        const push = clamp(clearance - probe.distance, 0, clearance + 0.04);
        v1.copy(probe.normal).transformDirection(inverse.copy(toSimulation).invert()).multiplyScalar(push);
        const root = this.rig.position[CHAINS[i].root]!, folded = i < 2 ? ARM_FOLDED : LEG_FOLDED;
        if (v2.copy(limb.worldPosition).add(v1).distanceTo(root) < folded) {
          v3.copy(limb.worldPosition).sub(root); const len = v3.length();
          if (len > 1e-4) { v3.divideScalar(len); const inward = v1.dot(v3); if (inward < 0) v1.addScaledVector(v3, -inward); }
        }
      }
    }
    const step = 3 * dt; v1.sub(limb.lift); const way = v1.length();
    if (way > step) v1.multiplyScalar(step / way);
    limb.lift.add(v1).multiplyScalar(1 - smoothstep(0.85, 1, t));
    limb.worldPosition.add(limb.lift);
  }

  /**
   * Knees point where a hip lets them: forward and out as seen from the pelvis, never behind it. Close to the rock there is no room
   * in front, so the hip opens and the knee goes out to the side, only as far as it must.
   */
  private aimKnee(limb: HeldLimb, hip: Vector3, ankle: Vector3, sign: number, pole: Vector3): void {
    const pelvis = this.rig.rotation[B.hips]!, leg = v1.copy(ankle).sub(hip), length = Math.min(leg.length(), LEG * 0.99); leg.normalize();
    const along = (THIGH * THIGH - SHIN * SHIN + length * length) / (2 * length), out = Math.sqrt(Math.max(0, THIGH * THIGH - along * along));
    let wanted = 0, most = -1, before = 0;
    for (const side of KNEE_WAYS) {
      this.kneePole(pelvis, sign, side, pole); v2.copy(pole).addScaledVector(leg, -pole.dot(leg)).normalize().multiplyScalar(out).addScaledVector(leg, along).add(hip);
      v3.copy(v2).lerp(ankle, 0.4).applyMatrix4(toSimulation); v2.applyMatrix4(toSimulation);
      let room = this.world.closestSurface(v2, 0.3, probe) ? probe.distance : 0.3;
      if (room > 0 && this.world.closestSurface(v3, 0.05, probe)) room = Math.min(room, probe.distance + KNEE_ROOM * 0.5); // the shin is thinner, but not nothing
      if (room >= KNEE_ROOM) { wanted = side === 0 ? 0 : lerp(side - KNEE_STEP, side, saturate((KNEE_ROOM - before) / (room - before))); most = Math.max(most, room); break; }
      if (room > most) { most = room; wanted = side; } before = room;
    }
    this.crowding = Math.max(this.crowding, KNEE_ROOM - most); limb.buried = most < -KNEE_ROOM * 0.4 ? limb.buried + this.elapsed : 0;
    limb.aside = lerp(limb.aside, wanted, approach(14, this.elapsed)); this.kneePole(pelvis, sign, limb.aside, pole);
  }
  private kneePole(pelvis: Quaternion, sign: number, aside: number, pole: Vector3): void { pole.set(sign * lerp(0.5, 1, Math.min(aside, 1)), lerp(0.3, 0.45, aside), lerp(0.85, 0.06, aside)).applyQuaternion(pelvis); }

  /** A limb that goes back into the pose takes the pose's elbow or knee with it, and none of them flips over. */
  private bendTowards(i: LimbIndex, limb: HeldLimb, target: Vector3, pole: Vector3): void {
    const { root, middle } = CHAINS[i], drawn = this.drawn[i]!;
    if (limb.weight < 1) { v1.copy(target).sub(this.rig.position[root]!).normalize(); v2.copy(this.rig.position[middle]!).sub(this.rig.position[root]!); flatten(v2, v1); if (v2.lengthSq() > 1e-4) { flatten(pole, v1); pole.normalize().lerp(v2.normalize(), 1 - limb.weight); } }
    drawn.steer(this.rig, target, pole, this.elapsed);
  }

  /** Two-bone IK to the exact transform of the hold. Call after free limbs have been posed. */
  solve(i: LimbIndex, pose: Pose): void {
    const limb = this.limbs[i], rig = this.rig, chain = CHAINS[i], { pole } = this.wishes[i]; if (limb.weight <= 0) { limb.aside = 0; return; }
    if (i < 2) {
      const shoulder = rig.position[chain.root]!, target = limb.worldPosition, distance = target.distanceTo(shoulder), missing = distance - ARM * 0.93;
      if (missing > 0) shoulder.addScaledVector(v0.copy(target).sub(shoulder).divideScalar(distance), Math.min(SHOULDER_GIVE + 0.004, missing * 0.75 + Math.max(0, missing * 0.25 - ARM * 0.0165)));
      this.bendTowards(i, limb, target, pole);
      solveTwoBone(rig, chain.root, chain.middle, chain.end, UPPER_ARM, FOREARM, target, pole, true, 0.99);
      if (limb.state === Hold.Planted) rig.position[chain.end]!.copy(target);
      rig.rotation[chain.end]!.copy(limb.worldRotation);
      const sign = i ? -1 : 1, open = limb.state === Hold.Moving ? Math.sin(Math.PI * limb.progress) * 0.5 : 0, mix = limb.state === Hold.Moving ? smoothstep(0.55, 1, limb.progress) : 1;
      const curl = limb.state === Hold.Free ? lerp(pose[chain.fingers * 3 + 2]! * sign, limb.fromCurl, limb.weight) : lerp(limb.fromCurl, limb.curl, mix) + open * 0.3;
      const tip = limb.state === Hold.Free ? lerp(pose[chain.tips * 3 + 2]! * sign, limb.fromTipCurl, limb.weight) : lerp(limb.fromTipCurl, limb.tipCurl, mix) + open * 0.2;
      pose[chain.fingers * 3 + 2] = curl * sign; pose[chain.tips * 3 + 2] = tip * sign; pose[chain.fingers * 3] = 0; pose[chain.tips * 3] = 0;
      rig.solveBelow(pose, chain.end);
      return;
    }
    const heel = limb.heel; this.ankle(limb.worldPosition, limb.worldRotation, heel, v0); q2.copy(q1); this.aimKnee(limb, rig.position[chain.root]!, v0, i === FOOT_L ? 1 : -1, pole);
    this.bendTowards(i, limb, v0, pole); solveTwoBone(rig, chain.root, chain.middle, chain.end, THIGH, SHIN, v0, pole, false, 0.99);
    if (limb.state === Hold.Planted) rig.position[chain.end]!.copy(v0);
    rig.rotation[chain.end]!.copy(q2); rig.position[chain.fingers]!.copy(BALL_OFFSET).applyQuaternion(q2).add(rig.position[chain.end]!); rig.rotation[chain.fingers]!.copy(limb.worldRotation);
  }
}
const PAIRS = [[0, 1], [2, 3]] as const;
const HEIGHTS = new Float32Array(4);
