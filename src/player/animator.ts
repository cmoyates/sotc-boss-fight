/**
 * Procedural animation. Reads the simulated body, never writes to it. Order each rendered frame:
 * body transform -> gait clock -> keyed pose -> inertialised transition -> follow-through -> forward kinematics ->
 * contacts -> pelvis drop -> two-bone IK. See docs/ANIMATION.md.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CreatureView, EventBus, MovingFrame, PhysicsWorld, PlayerMode, SurfaceHit, SurfaceMaterial } from '../contracts';
import { makeHit } from '../physics/world';
import { CENTRE, type PlayerController } from './controller';
import { DEGREES, Spring, SpringVector, WORLD_UP, approach, clamp, drift, flatten, interpolateRigid, lerp, orient, saturate, smoothstep, wrapAngle } from './math';
import { RotationCarry } from './continuity';
import { Hold, HoldPlanner, type LimbIndex, type Wish } from './holds';
import * as P from './poses';
import {
  BALL_OFFSET, BONE_INDEX, DESCENDANTS, FOREARM, HEEL_OFFSET, POSE_SIZE, ROOT_OFFSET, Rig, SHIN, THIGH, UPPER_ARM, createPose, limitPose, solveTwoBone,
  type BoneName, type Pose,
} from './skeleton';

const B = BONE_INDEX;
const SIDES = ['L', 'R'] as const;
type Side = 0 | 1;
const LEG_REACH = THIGH + SHIN, ARM_REACH = UPPER_ARM + FOREARM;
/** Height of the ball joint above the sole. */
const SOLE = 0.018;
const LEG = SIDES.map((s) => ({ thigh: B[`thigh${s}`], shin: B[`shin${s}`], foot: B[`foot${s}`], toe: B[`toe${s}`] }));
const ARM = SIDES.map((s) => ({ clavicle: B[`clavicle${s}`], upper: B[`upperArm${s}`], fore: B[`forearm${s}`], hand: B[`hand${s}`], fingers: B[`fingers${s}`], tips: B[`fingerTips${s}`] }));

/** Fastest swing of the hook about its ring, radians per second. */
const SHAFT_TURN = 4.5;
/** Where left and right hand hold the shaft. */
const KEY_HANDS = [-0.36, -0.12] as const;
const a0 = new Vector3(), a1 = new Vector3(), a2 = new Vector3(), a3 = new Vector3(), a4 = new Vector3(), a5 = new Vector3(), a6 = new Vector3(), lateralScratch = new Vector3(), toesScratch = new Vector3();
const q0 = new Quaternion(), q1 = new Quaternion(), q2b = new Quaternion();
/** Fastest turn of the whole body while it holds on, radians per second. */
const TURN_RATE = 7;
/** Seconds after a change of mode within which the simulated body may still snap to where the new mode wants it. */
const CHANGING = 0.12;
/** Middle of the head above the pelvis, and the space it needs around it. */
const ROOM_NEEDED = [[0.66, 0.17], [0.3, 0.15], [0, 0.12]] as const, MOST_ROOM_MADE = 0.45;
const toSimulation = new Matrix4(), toRender = new Matrix4(), fromSimulation = new Matrix4();
/** How fast a limb is moved out of the rock, in m/s. Key: from the ring to the lower end; and from the middle of the head to the middle of the shaft. */
const PUSH_OUT_SPEED = 4, KEY_REACH = 1.15, HOOD_ROOM = 0.18;
const hit = makeHit();
const DOWN = new Vector3(0, -1, 0);

// ------------------------------------------------------------------ gait as a function of speed

/** 0 walking .. 1 running. People change gait near 2.3 m/s. */
const running = (speed: number) => smoothstep(1.9, 2.8, speed);
/** Steps per second, from human gait data. Past a sprint the cadence saturates, so extra speed becomes longer flight. */
export const cadence = (speed: number) => {
  const walk = 1.2 + 0.75 * (Math.min(speed, 3) / 1.6) ** 0.8;
  const run = speed < 5 ? 2.55 + 0.53 * (speed / 5) ** 1.5 : 3.08 + 1.24 * saturate((speed - 5) / 4.2) ** 1.1 + 0.5 * saturate((speed - 9.2) / 12);
  return lerp(walk, run, running(speed));
};
/** How far the body travels over one planted foot while running: from just ahead of the hips to a long push behind. */
const runTravel = (speed: number) => lerp(0.96, 0.85, saturate((speed - 5) / 4.2)), runAhead = (speed: number) => lerp(0.43, 0.34, saturate((speed - 5) / 4.2));
/** The body falls under real gravity between steps, whatever the jump uses: that is what makes a jog bouncy and a sprint flat. */
const REAL_GRAVITY = 9.81;
/** Fraction of the cycle a foot is on the ground. */
export const dutyFactor = (speed: number) => {
  const stride = Math.max(0.1, (2 * speed) / cadence(speed));
  return lerp(lerp(0.66, 0.61, saturate(speed / 1.8)), Math.min(0.42, runTravel(speed) / stride), running(speed));
};
/** Distance from the hips to the ball of the foot at contact. */
const reachAhead = (speed: number) => lerp(0.51 * dutyFactor(speed) * ((2 * speed) / cadence(speed)) + 0.03, runAhead(speed), running(speed));
/** People stand on nearly straight legs. */
const STANDING_LIFT = 0.004;

/** A point held on some surface, stored in that surface's own space. */
class Contact {
  readonly local = new Vector3(); readonly localNormal = new Vector3(0, 1, 0);
  readonly world = new Vector3(); readonly normal = new Vector3(0, 1, 0);
  frame: MovingFrame | null = null; material: SurfaceMaterial = 'stone';
}
class Limb {
  planted = false;
  readonly contact = new Contact();
  /** Final target this frame: ball joint of the foot, or the contact point under the palm. */
  readonly target = new Vector3();
  readonly normal = new Vector3(0, 1, 0);
  /** World direction the toes (or fingers) point along the surface. */
  readonly forward = new Vector3(0, 0, 1);
  readonly forwardLocal = new Vector3(0, 0, 1);
  /** Residual from the last change of plan; decays quickly so nothing ever pops. */
  readonly error = new Vector3();
  readonly from = new Vector3(); readonly fromNormal = new Vector3(0, 1, 0);
  readonly landing = new Contact();
  progress = 1; duration = 0.3; stepping = false; weight = 0;
  /** Held on the surface but skidding along it under braking. */
  sliding = false;
  /** Has found its place on the wall in this scramble. */
  braced = false;
  pitch = 0; toeBend = 0; released = false; swingStart = 0; seen = false;
}

export class PlayerAnimator {
  readonly rig = new Rig();
  readonly pose: Pose = createPose();
  readonly feet = [new Limb(), new Limb()] as const;
  readonly hands = [new Limb(), new Limb()] as const;
  readonly bodyRotation = new Quaternion();
  /** Interpolated feet position including stair smoothing. */
  readonly renderPosition = new Vector3();
  readonly renderUp = new Vector3(0, 1, 0); readonly renderFacing = new Vector3(0, 0, 1);
  readonly headPosition = new Vector3();
  creature: CreatureView | null = null;
  focus = false;
  phase = 0; stride = 1; duty = 0.6; striding = false; speed = 0;
  /** Key transform: 0 on the back, 1 in the hands. */
  keyInHands = 0;
  readonly keyPosition = new Vector3(); readonly keyRotation = new Quaternion();
  readonly acceleration = new Vector3();

  private readonly target: Pose = createPose(); private readonly layer: Pose = createPose(); private readonly layer2: Pose = createPose();
  private readonly offset: Pose = createPose(); private readonly offsetVelocity: Pose = createPose();
  private readonly lastPose: Pose = createPose(); private readonly lastVelocity: Pose = createPose();
  private readonly trail: Pose = createPose(); private readonly trailVelocity: Pose = createPose();
  private frameTime = 0;
  private readonly rotationCarry = new RotationCarry(); private readonly rotationLast = new Quaternion(); private rotationFrame: MovingFrame | null = null;
  private lastMode: PlayerMode = 'air'; private lastAirKind = ''; private transitionRate = 4;
  private readonly lean = new SpringVector(); private readonly lastVelocityWorld = new Vector3();
  private readonly squash = new Spring(); private readonly pelvisDrop = new Spring(); private readonly pelvisHeight = new Spring(CENTRE);
  private readonly lookYaw = new Spring(); private readonly lookPitch = new Spring(); private readonly flinch = new Spring();
  private readonly reachLean = new Spring(); private readonly legSwing = new SpringVector(); private readonly hangArch = new SpringVector(); private readonly bank = new Spring();
  private readonly crouchSpring = new Spring(); private readonly weightShift = new Spring(); private readonly torsoYaw = new Spring();
  private readonly hitFrom = new Vector3(); private hitFelt = 0; private slack = 0; private impactAhead = 0;
  private crouchBlend = 0; private runBlend = 0; private exertion = 0; private awe = 0; private idleTime = 0; private balance = 0; private skidBlend = 0;
  private landings = 0; private grabs = 0; private jumps = 0; private hits = 0; private airLead = 1; private leadBlend = 1; private time = 0; private started = false;
  /** Standing and looking far to the side: the whole body steps round after the head. */
  private bodyTurn = 0;
  private brace = 0; private glanceYaw = 0; private glancePitch = 0; private nextGlance = 2; private bodyYawRate = 0; private lastYaw = 0; private getup = 0;
  private readonly matrices: { frame: MovingFrame; matrix: Matrix4 }[] = []; private matrixCount = 0; private alpha = 1;
  private readonly centre = new Vector3(); private readonly velocity = new Vector3();

  /** Owns every hand and foot that is on the rock. */
  readonly planner: HoldPlanner;

  constructor(readonly body: PlayerController, readonly world: PhysicsWorld, readonly events: EventBus) {
    this.planner = new HoldPlanner(this.rig, world, (frame) => this.matrixOf(frame), body.params.minimumGrip);
    const shock = (position: Vector3, strength: number, range: number) => {
      const distance = position.distanceTo(this.renderPosition), felt = strength * saturate(1 - distance / range);
      if (felt > 0.03) { this.flinch.velocity += felt * 13; if (this.body.mode === 'ground') this.squash.velocity += felt * 2.4; this.nextGlance = 0.4; }
    };
    events.on('creature/footstep', (e) => shock(e.position, e.impact, 26));
    events.on('creature/handImpact', (e) => shock(e.position, e.impact * 1.1, 30));
    events.on('world/structureBreak', (e) => shock(e.position, e.size * 0.2, 35));
  }

  // ================================================================ frame

  update(alpha: number, dt: number): void {
    dt = Math.max(0, dt); // time never runs backwards: one such frame would leave a pose of NaN for good
    const c = this.body;
    this.alpha = alpha; this.time += dt; this.matrixCount = 0;
    const fade = Math.exp(-13 * dt); c.smoothing.multiplyScalar(fade); c.previousSmoothing.multiplyScalar(fade);
    this.renderPosition.lerpVectors(c.previousPosition, c.position, alpha).addScaledVector(c.previousSmoothing, 1 - alpha).addScaledVector(c.smoothing, alpha);
    this.renderUp.lerpVectors(c.previousUp, c.up, alpha).normalize();
    this.renderFacing.lerpVectors(c.previousFacing, c.facing, alpha); flatten(this.renderFacing, this.renderUp).normalize();
    this.velocity.copy(c.relativeVelocity);
    if (this.bodyTurn !== 0) this.renderFacing.applyAxisAngle(this.renderUp, this.bodyTurn);
    if (!this.started) { this.snap(); }

    this.frameTime = dt; const changed = c.mode !== this.lastMode || (c.mode === 'air' && c.airKind !== this.lastAirKind);
    this.measure(dt);
    this.reactToEvents();
    if (changed) this.enterMode(c.mode);

    this.composePose(dt);
    limitPose(this.target);
    if (changed) this.beginTransition();
    this.finishPose(dt);

    this.placeBody(dt, changed);
    this.rig.solve(this.pose, this.centre, this.bodyRotation);
    this.solveContacts(dt);
    this.placeKey(dt);
    this.headPosition.set(0, 0.1, 0.02).applyQuaternion(this.rig.rotation[B.head]!).add(this.rig.position[B.head]!);
    this.lastMode = c.mode; this.lastAirKind = c.airKind;
  }

  private snap(): void {
    this.started = true; this.pose.set(P.IDLE); this.lastPose.set(P.IDLE); this.trail.set(P.IDLE);
    this.lastVelocityWorld.copy(this.velocity); this.lastMode = this.body.mode; this.lastAirKind = this.body.airKind;
    this.landings = this.body.landings; this.grabs = this.body.grabs; this.jumps = this.body.jumps; this.hits = this.body.hits;
    this.lastYaw = Math.atan2(this.renderFacing.x, this.renderFacing.z);
    orient(this.renderUp, this.renderFacing, this.bodyRotation); this.rotationCarry.reset(); for (const drawn of this.planner.drawn) drawn.forget();
    for (const limb of [...this.feet, ...this.hands]) { limb.planted = false; limb.seen = false; limb.error.set(0, 0, 0); limb.stepping = false; limb.weight = 0; }
    this.planner.drop(); this.rootKnown = false; this.rootOffset.set(0, 0, 0); this.rootCarry.reset(this.rootOffset); this.headShift.reset(this.rootOffset); for (const { end, joint } of this.pushedOut) { end.set(0, 0, 0); joint.set(0, 0, 0); }
    for (const spring of [this.lookYaw, this.lookPitch, this.flinch, this.reachLean, this.bank, this.torsoYaw]) spring.reset(0);
    for (const spring of [this.lean, this.legSwing, this.hangArch, this.sway]) spring.reset(this.rootOffset); this.acceleration.set(0, 0, 0);
    this.freed.fill(0); this.resting = 0; this.tuck = 0; this.bodyTurn = 0; this.hitFelt = 0; this.slack = 0; this.impactAhead = 0; this.crouchBlend = 0; this.runBlend = 0; this.idleTime = 0; this.balance = 0; this.skidBlend = 0; this.brace = 0; this.getup = 0; this.bodyYawRate = 0; this.onKey = 0; this.keyInHands = 0;
    this.squash.reset(0); this.crouchSpring.reset(this.body.crouch); this.weightShift.reset(0); this.pelvisDrop.reset(0); this.pelvisHeight.reset(CENTRE); this.offset.fill(0); this.offsetVelocity.fill(0); this.trailVelocity.fill(0);
  }
  /** Forget all history, for teleports. */
  reset(): void { this.started = false; }

  private measure(dt: number): void {
    const c = this.body;
    if (dt > 1e-5) {
      a0.copy(this.velocity).sub(this.lastVelocityWorld).divideScalar(dt);
      if (a0.length() > 70) a0.setLength(70);
      this.acceleration.lerp(a0, approach(16, dt));
      const yaw = Math.atan2(this.renderFacing.x, this.renderFacing.z);
      this.bodyYawRate = lerp(this.bodyYawRate, clamp(wrapAngle(yaw - this.lastYaw) / dt, -14, 14), approach(12, dt));
      this.lastYaw = yaw;
    }
    this.lastVelocityWorld.copy(this.velocity);
    this.speed = this.velocity.length();
    const working = c.mode === 'ground' ? smoothstep(5.5, 9, this.speed) : c.mode === 'climb' || c.mode === 'hang' ? 0.7 : c.mode === 'draw' ? 1 : 0;
    this.exertion = lerp(this.exertion, working, approach(working > this.exertion ? 0.25 : 0.12, dt));
    this.crouchBlend = saturate(this.crouchSpring.step(c.crouch, 2.6, 0.72, dt)); this.hitFelt = Math.max(0, this.hitFelt - dt * 1.6);
    this.balance = lerp(this.balance, c.unsteady, approach(7, dt));
    this.skidBlend = lerp(this.skidBlend, c.skid * smoothstep(1.2, 4, this.speed), approach(18, dt));
    this.flinch.step(0, 1.5, 0.75, dt);
    this.getup = Math.max(0, this.getup - dt / 0.55);
  }

  private reactToEvents(): void {
    const c = this.body;
    if (c.landings !== this.landings) {
      this.landings = c.landings;
      const running = smoothstep(2.5, 7, this.speed);
      if (!c.landedRolling && c.mode !== 'tumble') {
        // A landing is the crouch spring being hit; only what is too hard for the knees folds the whole body.
        this.crouchSpring.velocity += Math.min(9, c.landingImpact) * lerp(1.25, 0.5, running);
        this.squash.velocity += Math.min(13, Math.max(0, c.landingImpact - 3) * lerp(1.0, 0.62, running) + 0.4);
      }
    }
    if (c.jumps !== this.jumps) {
      this.jumps = c.jumps;
      // The foot that was pushing stays behind: the other knee leads.
      const [left, right] = this.feet;
      if (this.striding) this.airLead = left.planted && !right.planted ? 0 : right.planted && !left.planted ? 1 : this.phase % 1 < 0.5 ? 0 : 1;
      else this.airLead = this.airLead ? 0 : 1;
      this.squash.reset(Math.min(0, this.squash.value));
    }
    if (c.hits !== this.hits) { this.hits = c.hits; this.flinch.velocity += 9; this.hitFelt = 1; this.hitFrom.copy(c.lastHitDirection); }
  }

  private enterMode(mode: PlayerMode): void {
    const before = this.lastMode;
    this.transitionRate = mode === 'air' ? (this.body.airKind === 'fall' ? 2.4 : 5) : mode === 'vault' || mode === 'roll' ? 5 : mode === 'climb' || mode === 'hang' ? 3.6 : mode === 'ground' ? 3.4 : 3.4;
    if (mode === 'ground' && before === 'tumble') this.getup = 1;
    if (mode === 'vault' && this.body.vaultKind === 'step') this.airLead = this.airLead ? 0 : 1; // up a flight of steps the legs take turns
    const footed = (m: PlayerMode) => m === 'ground' || m === 'swim';
    if (!footed(mode)) { this.striding = false; for (const foot of this.feet) { foot.planted = false; foot.stepping = false; foot.released = false; foot.sliding = false; } }
    if (footed(mode) && !footed(before)) {
      // Touch down in stride: the leading foot takes the weight.
      if (this.speed > 1) { this.striding = true; this.phase = (this.airLead ? 0 : 0.5) + (before === 'air' ? 0 : 0.02); }
      for (const foot of this.feet) { foot.planted = false; foot.stepping = false; foot.swingStart = 0; }
    }
    if (mode === 'hang') this.hangArch.reset(a1.set(0, 0, 0));
    if (!HOLDING.has(mode)) for (const hand of this.hands) { hand.planted = false; hand.stepping = false; if (HOLDING.has(before)) hand.weight = 0; }
  }

  // ================================================================ pose

  private composePose(dt: number): void {
    const c = this.body, out = this.target;
    this.leadBlend = lerp(this.leadBlend, this.airLead, approach(14, dt));
    switch (c.mode) {
      case 'ground': case 'swim': this.poseGround(dt); break;
      case 'slide': out.set(P.SLIDE); this.slideDetail(); break;
      case 'roll': this.poseRoll(); break;
      case 'air': this.poseAir(); break;
      case 'climb': this.poseClimb(dt); break;
      case 'hang': this.poseHang(dt); break;
      case 'vault': this.poseVault(); break;
      case 'tumble': this.poseTumble(); break;
      case 'draw': this.poseDraw(); break;
      default: out.set(P.IDLE);
    }
    if (c.mode !== 'ground' && c.mode !== 'swim') { this.idleTime = 0; this.awe = lerp(this.awe, 0, approach(4, dt)); }
    this.breathe(); this.look(dt); this.react(); this.limitHead();
  }
  /** Neck and head together: 45 degrees up from the chest and 70 to the side. What is missing comes from the back and the feet. */
  private limitHead(): void {
    const out = this.target, neck = B.neck * 3, head = B.head * 3;
    const share = (axis: number, low: number, high: number) => {
      const total = out[neck + axis]! + out[head + axis]!, allowed = clamp(total, low, high);
      if (allowed !== total) { const change = (allowed - total) / 2; out[neck + axis]! += change; out[head + axis]! += change; }
    };
    share(0, -45 * DEGREES, 48 * DEGREES); share(1, -62 * DEGREES, 62 * DEGREES);
  }

  private add(bone: BoneName, flex: number, twist: number, side: number): void {
    const i = B[bone] * 3; this.target[i]! += flex * DEGREES; this.target[i + 1]! += twist * DEGREES; this.target[i + 2]! += side * DEGREES;
  }

  private poseGround(dt: number): void {
    const c = this.body, out = this.target, layer = this.layer;
    const moving = this.speed > 0.4 || (c.wish.lengthSq() > 0.02 && this.speed > 0.15);
    if (moving && !this.striding) this.startStride();
    if (!moving) this.striding = false;
    if (this.striding) {
      this.stride = (2 * this.speed) / cadence(this.speed); this.duty = dutyFactor(this.speed);
      this.phase += (this.speed * dt) / Math.max(0.35, this.stride);
      this.phase -= Math.floor(this.phase);
    }
    const pace = this.striding ? smoothstep(0.15, 1.3, this.speed) : 0;
    this.runBlend = lerp(this.runBlend, running(this.speed), approach(12, dt));
    const sprint = smoothstep(5.2, 9, this.speed), phase = this.canonicalPhase(this.phase);
    this.idleTime = pace > 0.1 ? 0 : this.idleTime + dt;

    out.set(P.IDLE); this.idleDetail();
    if (pace > 0) {
      P.sampleCycle(P.WALK, phase, layer, 1 - this.runBlend);
      if (this.runBlend > 0.001) {
        P.sampleCycle(P.RUN, phase, layer, this.runBlend * (1 - sprint), true);
        if (sprint > 0) P.sampleCycle(P.SPRINT, phase, layer, this.runBlend * sprint, true);
      }
      // Slow walks are smaller, not slower copies.
      P.blendPose(out, layer, this.runBlend > 0.5 ? 1 : pace);
    }
    if (this.crouchBlend > 0.01) {
      const layer2 = this.layer2; layer2.set(P.CROUCH);
      if (pace > 0) { P.sampleCycle(P.SNEAK, phase, layer); P.blendPose(layer2, layer, pace); }
      P.blendPose(out, layer2, this.crouchBlend * (1 - smoothstep(4, 7, this.speed) * 0.75));
    }
    this.brace = lerp(this.brace, c.bracing * (1 - smoothstep(0.6, 2, this.speed)), approach(10, dt));
    P.blendPose(out, P.BRACE_LOW, this.brace);

    // Landing and other compressions fold the body in the shape of a landing.
    const squash = saturate(this.squash.value / 0.42);
    if (squash > 0) { const keep = out[ROOT_OFFSET + 1]!; P.blendPose(out, P.LAND, squash * (1 - 0.65 * smoothstep(2.5, 7, this.speed))); out[ROOT_OFFSET + 1] = keep; }
    if (this.skidBlend > 0.01) {
      // Lead with whichever foot is nearer to striking.
      this.leadBlend = lerp(this.leadBlend, this.feet[0].planted ? 1 : 0, approach(9, dt));
      P.blendPose(out, P.sided(P.BRAKE, this.leadBlend, layer), this.skidBlend * 0.88);
    }
    if (this.getup > 0) P.blendPose(out, P.GETUP, smoothstep(0, 0.8, this.getup));

    // Reading the terrain: into the hill going up, back and low going down.
    const grade = this.speed > 0.5 ? clamp(this.velocity.y / this.speed, -0.8, 0.8) : 0;
    const uphill = Math.max(0, grade), downhill = Math.max(0, -grade), quick = smoothstep(8, 16, this.speed);
    this.add('spine1', 14 * uphill - 9 * downhill * (1 - quick), 0, 0); this.add('hips', 10 * uphill - 5 * downhill, 0, 0);
    this.add('head', -16 * uphill + 8 * downhill, 0, 0);
    if (downhill > 0.1 || quick > 0) {
      // Fast descents: arms ride wide like a skier's.
      const wide = saturate(downhill * 1.6) * smoothstep(5, 12, this.speed) * 0.7 + quick * 0.35;
      for (const s of [0, 1] as const) this.add(`upperArm${SIDES[s]}`, 10 * wide, 0, (s ? -1 : 1) * 46 * wide);
      out[ROOT_OFFSET + 1]! -= 0.07 * wide;
    }
    // Wading: high knees, arms out of the water.
    const wade = smoothstep(0.25, 0.9, c.waterDepth);
    if (wade > 0) for (const s of [0, 1] as const) { this.add(`upperArm${SIDES[s]}`, -8 * wade, 0, (s ? -1 : 1) * 34 * wade); this.add(`forearm${SIDES[s]}`, -30 * wade, 0, 0); }
    if (this.balance > 0.02) this.windmill(this.balance);
    // Hard turns throw both arms outward.
    const swing = saturate(Math.abs(this.bodyYawRate) * this.speed / 26) * (1 - this.skidBlend);
    if (swing > 0.02) { this.add('upperArmL', 0, 0, 16 * swing); this.add('upperArmR', 0, 0, -16 * swing); }
  }

  /** The poses are drawn for a stance of 3/8 of the cycle; squeeze or stretch time so the real stance fits them. */
  private canonicalPhase(phase: number): number {
    const half = phase < 0.5 ? 0 : 0.5, x = (phase - half) * 2, knee = clamp(this.duty * 2, 0.55, 0.95), drawn = lerp(0.95, 0.68, this.runBlend); // any shorter and the free leg would whip forward in two frames
    const warped = x < knee ? (x / knee) * drawn : drawn + ((x - knee) / (1 - knee)) * (1 - drawn);
    return half + warped * 0.5;
  }

  private idleDetail(): void {
    const t = this.time, sway = drift(t * 0.31, 1), shift = Math.sin(t * 0.37 + Math.sin(t * 0.13) * 2);
    // Weight moves from one leg to the other every few seconds.
    const side = smoothstep(-0.35, 0.35, shift);
    P.blendPose(this.target, P.sided(P.IDLE, side, this.layer), 1);
    this.target[ROOT_OFFSET]! += sway * 0.008;
    this.add('spine2', drift(t * 0.4, 3) * 1.6, drift(t * 0.27, 4) * 2.4, sway * 1.2);
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1;
      this.add(`upperArm${SIDES[s]}`, drift(t * 0.5, 7 + s) * 2.5, 0, sign * drift(t * 0.35, 9 + s) * 1.5);
      this.add(`fingers${SIDES[s]}`, 0, 0, -sign * (4 + 6 * drift(t * 0.7, 12 + s)));
    }
    // Something enormous nearby: the body forgets itself.
    if (this.awe > 0.01) P.blendPose(this.target, P.AWE, this.awe);
  }

  private windmill(amount: number): void {
    const t = this.time, strong = amount * amount;
    a0.copy(this.body.frameAcceleration).applyQuaternion(q0.copy(this.bodyRotation).invert());
    const tipSide = clamp(a0.x / 30, -1, 1), tipAhead = clamp(a0.z / 30, -1, 1);
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, beat = t * 8.5 + (s ? 2.2 : 0);
      this.add(`clavicle${SIDES[s]}`, 0, 0, sign * 14 * amount);
      this.add(`upperArm${SIDES[s]}`, -(14 * amount + 46 * strong * Math.sin(beat)) + 40 * strong * tipAhead, 0, sign * (52 * amount + 26 * strong * Math.cos(beat)) + 30 * tipSide * amount);
      this.add(`forearm${SIDES[s]}`, -(10 + 24 * Math.sin(beat - 0.9)) * amount, 0, 0);
      this.add(`fingers${SIDES[s]}`, 0, 0, sign * 26 * amount);
    }
    this.add('spine1', 9 * tipAhead * amount + 6 * amount, 0, 12 * tipSide * amount);
    this.add('spine3', -4 * tipAhead * amount, 6 * amount * Math.sin(t * 5.1), 8 * tipSide * amount);
    this.target[ROOT_OFFSET + 1]! -= 0.085 * amount;
  }

  private poseAir(): void {
    const c = this.body, out = this.target, layer = this.layer, layer2 = this.layer2;
    const rise = c.velocity.y / c.params.jumpVelocity, airborne = c.modeTime;
    if (c.airKind === 'scramble') {
      const kick = this.airLead ? 0 : 1;
      out.set(P.SCRAMBLE[kick]!); P.blendPose(out, P.LEDGE_HANG, 0.55 * smoothstep(0.4, -0.5, rise));
      return;
    }
    P.sided(P.FALL, this.leadBlend, out);
    if (rise > -1) {
      P.sided(P.APEX, this.leadBlend, layer);
      P.blendPose(out, layer, smoothstep(-0.95, -0.12, rise));
      P.sided(P.RISE, this.leadBlend, layer); P.blendPose(out, layer, smoothstep(0.12, 0.62, rise));
      if (c.airKind !== 'fall') { P.sided(P.LAUNCH, this.leadBlend, layer); P.blendPose(out, layer, 1 - smoothstep(0.05, 0.2, airborne)); }
    }
    // Long fast flights open into a glide.
    const flat = Math.hypot(this.velocity.x, this.velocity.z);
    P.sided(P.SOAR, this.leadBlend, layer);
    P.blendPose(out, layer, smoothstep(9, 15, flat) * smoothstep(0.1, 0.35, airborne) * smoothstep(-2.6, -1.2, rise) * 0.85);
    // Real drops: the arms start to grab at air.
    const panic = Math.max(smoothstep(-1.5, -2.6, rise), c.airKind === 'thrown' ? 0.85 : 0);
    if (panic > 0) {
      const beat = this.time * 1.75, i = Math.floor(beat) % 4, f = beat - Math.floor(beat);
      layer.set(P.FLAIL[i]!); layer2.set(P.FLAIL[(i + 1) % 4]!); P.blendPose(layer, layer2, f * f * (3 - 2 * f));
      P.blendPose(out, layer, panic * 0.92);
    }
    // See the ground coming and reach for it.
    const near = c.timeToLand < 0.6 ? smoothstep(0.34, 0.05, c.timeToLand) : 0;
    if (near > 0) {
      if (flat > 4) { P.sampleCycle(flat > 7 ? P.SPRINT : P.RUN, this.airLead ? 0.97 : 0.47, layer); P.blendPose(out, layer, near * 0.8); }
      else P.blendPose(out, P.sided(P.PRELAND, this.leadBlend, layer), near);
    }
    // Steering in the air tips the hips and shoulders.
    this.target[ROOT_OFFSET + 1] = 0;
  }

  private slideDetail(): void {
    const c = this.body, wobble = smoothstep(6, 18, this.speed);
    this.add('spine2', 2.5 * Math.sin(this.time * 17) * wobble, 0, 2 * Math.sin(this.time * 13) * wobble);
    a0.copy(c.wish); const steer = a0.x * this.renderFacing.z - a0.z * this.renderFacing.x; // + left
    this.bank.value = lerp(this.bank.value, steer, approach(5, this.frameTime));
    this.add('hips', 0, 0, -10 * this.bank.value); this.add('spine2', 0, 12 * this.bank.value, -14 * this.bank.value);
    this.add('upperArmL', -20 * this.bank.value, 0, 14 * wobble);
  }

  private poseRoll(): void {
    const t = this.body.rollProgress, out = this.target;
    out.set(P.DIVE); P.blendPose(out, P.TUCK, smoothstep(0.04, 0.24, t)); P.blendPose(out, P.LAND, smoothstep(0.66, 1, t) * 0.85);
    out[ROOT_OFFSET + 1] = 0; out[ROOT_OFFSET + 2] = 0;
  }
  private poseTumble(): void {
    const c = this.body, loose = smoothstep(0.3, 1.4, c.heightAboveGround), beat = this.time * 1.9, i = Math.floor(beat) % 4, f = beat - Math.floor(beat);
    const out = this.target; out.set(P.FLAIL[i]!); P.blendPose(out, P.FLAIL[(i + 1) % 4]!, f * f * (3 - 2 * f)); P.blendPose(out, P.TUCK, 0.68 * (1 - 0.7 * loose));
    if (c.lying > 0.01) P.blendPose(out, P.PRONE, c.lying);
    if (c.gettingUp > 0.01) P.blendPose(out, P.GETUP, smoothstep(0, 0.8, c.gettingUp));
    // Whatever is about to be hit gets the hands first.
    const speed = c.velocity.length(); let near = 0;
    if (speed > 2.5 && c.lying < 0.5) {
      a0.copy(c.velocity).divideScalar(speed); a1.copy(c.position).addScaledVector(WORLD_UP, 0.45);
      const range = Math.min(4, speed * 0.4 + 0.5);
      if (this.world.raycast(a1, a0, range, hit)) near = smoothstep(range, range * 0.35, hit.distance);
    }
    this.impactAhead = lerp(this.impactAhead, near, approach(14, this.lastDt));
    if (this.impactAhead > 0.02) {
      a0.copy(c.velocity).normalize().applyQuaternion(q0.copy(this.rig.rotation[B.spine3]!).invert());
      this.pointArms(a0, this.impactAhead * 0.9);
    }
    out[ROOT_OFFSET + 1] = 0;
  }
  /** Both arms towards a direction given in chest space, elbows a little bent, palms out. */
  private pointArms(direction: Vector3, amount: number): void {
    const out = this.target;
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, upper = ARM[s]!.upper * 3, fore = ARM[s]!.fore * 3, hand = ARM[s]!.hand * 3;
      const flex = Math.atan2(direction.z, -direction.y), abduct = clamp(Math.asin(clamp(direction.x * sign, -1, 1)) + 0.25, -0.3, 1.25);
      out[upper]! += (-clamp(flex, -0.8, 2.9) - out[upper]!) * amount; out[upper + 1]! *= 1 - amount; out[upper + 2]! += (abduct * sign - out[upper + 2]!) * amount;
      out[fore]! += (-0.45 - out[fore]!) * amount; out[hand + 2]! += (0.9 * sign - out[hand + 2]!) * amount;
    }
  }

  private poseVault(): void {
    const c = this.body, t = c.vaultProgress, out = this.target;
    if (c.hurdling) P.sampleSequence(this.leadBlend > 0.5 ? HURDLE_LEFT : HURDLE_RIGHT, t, out);
    else if (c.vaultKind === 'vault') { out.set(P.VAULT); P.blendPose(out, P.PRELAND, smoothstep(0.62, 1, t)); }
    else if (c.vaultKind === 'step') { P.sided(P.HOP_UP, this.leadBlend, out); P.sided(P.HOP_REACH, this.leadBlend, this.layer); P.blendPose(out, this.layer, smoothstep(0.2, 0.85, t)); }
    else if (c.vaultKind === 'lip') {
      out.set(P.CLIMB); P.blendPose(out, P.sided(P.CLIMB_REACH, 1, this.layer), smoothstep(0, 0.22, t) * (1 - smoothstep(0.72, 1, t)));
      P.blendPose(out, P.HANG, 0.35 * Math.sin(Math.PI * t));
    } else P.sampleSequence(MANTLE, t, out);
  }

  private poseClimb(dt: number): void {
    const out = this.target, reach = this.reachLean; this.updateRest(dt);
    const left = this.hands[0].stepping ? Math.sin(Math.PI * smoothstep(0, 1, this.hands[0].progress)) : 0, right = this.hands[1].stepping ? Math.sin(Math.PI * smoothstep(0, 1, this.hands[1].progress)) : 0;
    // Between reaches the body stays opened towards the higher hand.
    a0.copy(this.hands[0].target).sub(this.hands[1].target);
    const higher = this.hands[0].seen && this.hands[1].seen ? clamp(a0.dot(this.renderUp) / 0.4, -1, 1) : 0;
    reach.step(clamp(higher * 0.75 + (left - right) * 0.55, -1, 1), 2.6, 0.85, dt);
    out.set(P.CLIMB); P.sided(P.CLIMB_REACH, reach.value > 0 ? 1 : 0, this.layer); P.blendPose(out, this.layer, Math.abs(reach.value));
    const c = this.body, shake = c.handLoose;
    if (shake > 0) { this.add('spine2', 0, (c.looseHand === 'L' ? 26 : -26) * shake, 0); this.add('hips', 0, (c.looseHand === 'L' ? 12 : -12) * shake, 0); }
    if (this.resting > 0.01) { // sits back into the hips, chest off the wall and opened towards the arm that hangs
      const open = this.freed[0]! - this.freed[1]!;
      this.add('hips', 5 * this.resting, 9 * open, -4 * open); this.add('spine2', -5 * this.resting, 15 * open, -4 * open); this.add('spine3', -4 * this.resting, 11 * open, -5 * open);
      this.add('clavicleL', 0, 0, -9 * this.freed[0]!); this.add('clavicleR', 0, 0, 9 * this.freed[1]!);
    }
    // Cheek to the stone, elbows in, back rounded.
    if (this.tuck > 0.01) { this.add('head', 16 * this.tuck, 34 * this.tuck, 0); this.add('neck', 8 * this.tuck, 14 * this.tuck, 0); this.add('spine3', 9 * this.tuck, 0, 0); for (const s of SIDES) this.add(`thigh${s}`, -10 * this.tuck, 0, 0); }
    const flung = this.sway.value.dot(this.sideways(a1)) * (1 - c.braced); this.add('hips', 0, 0, flung * 120); this.add('spine2', 0, 0, flung * -70);
    this.legSwing.value.set(0, 0, 0); this.hangArch.reset(a1.set(0, 0, 0));
  }

  private poseHang(dt: number): void {
    const c = this.body, out = this.target;
    out.set(c.ledge ? P.LEDGE_HANG : P.HANG);
    // The lower link has its own swing; legs trail behind that again.
    q0.copy(this.bodyRotation).invert();
    a0.copy(c.legsVelocity).sub(c.chestVelocity).applyQuaternion(q0);
    this.legSwing.step(a1.set(clamp(a0.x * 9, -26, 26), 0, clamp(a0.z * 11, -46, 46)), 1.5, 0.35, dt);
    const swing = this.legSwing.value, t = this.time;
    const kick = c.ledge ? 0 : saturate(c.legsVelocity.length() * 0.12) * 8 + 3;
    for (const s of [0, 1] as const) {
      const beat = Math.sin(t * 2.3 + s * 2.4) * kick;
      this.add(`thigh${SIDES[s]}`, swing.z * (s ? 1 : 0.82) + beat, 0, swing.x * -0.8);
      this.add(`shin${SIDES[s]}`, Math.max(-6, swing.z * 0.8) + 6 + Math.abs(beat), 0, 0);
    }
    // Chest link versus leg link gives the arch of the spine (measured in the simulated body frame so rotation carry does not fold the back).
    orient(c.up, c.facing, q1).invert();
    c.anchorWorld(a2); a3.copy(a2).sub(c.chest).normalize().applyQuaternion(q1);
    const arch = this.hangArch.step(a3, 4.5, 0.9, dt);
    this.add('spine1', clamp(arch.z * 38, -30, 30), 0, clamp(-arch.x * 30, -20, 20)); this.add('spine3', clamp(arch.z * 26, -22, 22), 0, clamp(-arch.x * 20, -16, 16));
    if (c.handLoose > 0) this.add('spine2', 0, (c.looseHand === 'L' ? 34 : -34) * c.handLoose, 0);
  }
  /**
   * A rest on moss: one arm let go and shaken out, then the other, while the head looks for the way on. `resting` is how far the
   * body has settled into it, `freed` how far each hand has let go.
   */
  private updateRest(dt: number): void {
    const c = this.body, seconds = c.mode === 'climb' && c.handLoose < 0.05 ? c.mossTime : 0;
    if (seconds <= 0) this.restFirst = this.hands[0].target.y < this.hands[1].target.y ? 0 : 1; // the lower hand carries less
    this.resting = lerp(this.resting, seconds > REST_AFTER ? 1 : 0, approach(seconds > REST_AFTER ? 3 : 10, dt));
    const turn = (seconds - REST_AFTER) / REST_SWAP, within = turn - Math.floor(turn), side = (this.restFirst + Math.floor(turn)) % 2;
    this.restTime = within * REST_SWAP;
    for (const s of [0, 1] as const) {
      const free = seconds > REST_AFTER && s === side && within < 0.8; // both hands hold for a moment before they swap
      this.freed[s] = lerp(this.freed[s]!, free ? 1 : 0, approach(free ? 6 : 11, dt));
    }
  }
  private resting = 0; private restFirst = 0; private restTime = 0; private readonly freed = [0, 0];
  private tuck = 0; private readonly sway = new SpringVector();
  private anchor(out: Vector3): Vector3 {
    out.copy(this.body.anchorLocal); return this.body.frame ? out.applyMatrix4(this.matrixOf(this.body.frame)) : out;
  }

  private poseDraw(): void {
    const c = this.body, out = this.target;
    out.set(P.HEAVE_SET); P.blendPose(out, P.HEAVE_PULL, c.drawEffort);
    if (c.drawStanding) { // a wide, low stance on the floor, one foot ahead
      const crouch = lerp(0.62, 0.34, c.drawEffort); P.blendPose(out, P.CROUCH, crouch * 0.4);
      out[ROOT_OFFSET + 1] = lerp(-0.2, -0.16, c.drawEffort); out[ROOT_OFFSET + 2] = lerp(0.02, -0.07, c.drawEffort);
    }
    const tremble = c.drawEffort * c.drawEffort * 1.6;
    this.add('spine2', tremble * Math.sin(this.time * 41), 0, tremble * Math.sin(this.time * 37)); this.add('head', tremble * Math.sin(this.time * 47), 4 * c.drawEffort * Math.sin(this.time * 3), 0);
  }

  private breathe(): void {
    // On moss the breath comes back: slow at first only in rate, then in depth.
    const calm = smoothstep(REST_AFTER, 7, this.body.mode === 'climb' ? this.body.mossTime : 0), e = Math.max(this.exertion, this.body.strain * 0.85) * (1 - 0.75 * calm), rate = lerp(1.6, 5.2, e), depth = lerp(0.8, 3.4, e) * (1 - 0.6 * smoothstep(3, 7, this.speed));
    this.breathPhase += rate * this.lastDt;
    const breath = Math.sin(this.breathPhase) + 0.25 * Math.sin(this.breathPhase * 2 + 0.6);
    this.add('spine3', -depth * breath, 0, 0); this.add('head', depth * 0.7 * breath, 0, 0);
    this.add('clavicleL', 0, 0, depth * 1.1 * breath); this.add('clavicleR', 0, 0, -depth * 1.1 * breath);
  }
  private breathPhase = 0; private lastDt = 1 / 60;

  private look(dt: number): void {
    this.lastDt = dt;
    const c = this.body;
    let yaw = 0, pitch = 0, urgency = 2.2;
    q0.copy(this.bodyRotation).invert();
    const creature = this.creature; let wonder = 0;
    if (creature) {
      a0.copy(creature.headPosition).sub(this.headPosition); const distance = a0.length();
      a1.copy(a0).divideScalar(Math.max(distance, 1e-3));
      const elevation = Math.asin(clamp(a1.y, -1, 1)); a1.applyQuaternion(q0);
      const bearing = Math.atan2(a1.x, a1.z), inFront = smoothstep(2.4, 1.3, Math.abs(bearing));
      const attention = this.focus ? 1 : smoothstep(150, 60, distance) * inFront * (1 - 0.65 * smoothstep(2, 7, this.speed)) * (c.mode === 'ground' ? 1 : 0) * (1 - this.skidBlend);
      if (attention > 0.02) {
        yaw = clamp(bearing, -1.35, 1.35) * attention; pitch = -clamp(Math.atan2(a1.y, Math.hypot(a1.x, a1.z)), -0.7, 1.15) * attention;
        wonder = attention * smoothstep(0.35, 0.95, elevation) * smoothstep(0.8, 2.4, this.idleTime);
      }
    }
    this.awe = lerp(this.awe, wonder, approach(1.6, dt));
    if (this.idleTime > 0.5 && creature && yaw !== 0) this.bodyTurn = clamp(this.bodyTurn + Math.sign(yaw) * Math.max(0, Math.abs(yaw) - 1.05) * 4 * dt, -2.2, 2.2);
    else this.bodyTurn = Math.abs(this.bodyTurn) < 0.003 ? 0 : lerp(this.bodyTurn, 0, approach(this.idleTime > 0 ? 1.5 : 9, dt));
    // The torso only follows where the body is going, and later than the head.
    let torso = yaw * 0.3;
    if (this.speed > 2 && yaw !== 0 && c.wish.lengthSq() > 0.02) {
      a0.copy(c.wish).applyQuaternion(q0); const ahead = clamp(Math.atan2(a0.x, a0.z), -1.25, 1.25);
      torso = ahead * 0.3; yaw = lerp(yaw, ahead * 0.85, smoothstep(0.35, 1, Math.abs(ahead)));
    }
    if (yaw === 0 && pitch === 0) {
      if (this.resting > 0.3 && c.mode === 'climb') { // up over one shoulder, up over the other, and a look down between
        const turn = Math.floor(c.mossTime / 1.7), way = [0.75, 0.3, -0.7, -0.15, 0.95][turn % 5]!;
        yaw = way; pitch = turn % 5 === 3 ? 0.35 : -0.55; urgency = 1.5;
      } else if (c.mode === 'climb' || c.mode === 'hang') {
        a0.copy(c.climbVelocity); if (a0.lengthSq() > 0.04) { a0.normalize().applyQuaternion(q0); yaw = clamp(a0.x, -1, 1) * 0.75; pitch = -0.42 * a0.y - 0.12; } else pitch = -0.2;
      } else if (c.wish.lengthSq() > 0.02 && c.mode !== 'roll' && c.mode !== 'vault') {
        // The head arrives first in every turn.
        a0.copy(c.wish).applyQuaternion(q0); yaw = clamp(Math.atan2(a0.x, a0.z), -1.25, 1.25) * 0.85 + clamp(this.bodyYawRate * 0.05, -0.4, 0.4); urgency = 4.2;
      } else if (c.mode === 'ground') {
        this.nextGlance -= dt;
        if (this.nextGlance <= 0) {
          const roll = drift(this.time * 3.7, 21), hold = 0.5 + 0.5 * drift(this.time * 2.1, 22);
          const rests = Math.abs(roll) < 0.25; this.glanceYaw = rests ? 0 : roll * 0.95; this.glancePitch = rests ? 0 : drift(this.time * 2.9, 23) * 0.3 - 0.08;
          this.nextGlance = 1.1 + 2.8 * hold;
        }
        yaw = this.glanceYaw * smoothstep(0.6, 1.6, this.idleTime); pitch = this.glancePitch * smoothstep(0.6, 1.6, this.idleTime);
      }
      if (c.mode === 'air' && c.timeToLand < 0.8) pitch += 0.18;
      torso = yaw * 0.3;
    }
    const y = this.lookYaw.step(yaw, urgency, 0.9, dt) / DEGREES, p = this.lookPitch.step(pitch, urgency * 0.9, 0.95, dt) / DEGREES;
    const back = clamp(p * 0.2, -9, 9), up = p - back, turned = this.torsoYaw.step(torso, urgency * 0.55, 1, dt) / DEGREES, rest = y - turned;
    this.add('spine2', back * 0.4, turned * 0.4, 0); this.add('spine3', back * 0.6, turned * 0.6, 0); this.add('neck', up * 0.44, rest * 0.42, 0); this.add('head', up * 0.56, rest * 0.52, -y * 0.06);
  }

  private react(): void {
    const c = this.body, flinch = saturate(this.flinch.value);
    if (flinch > 0.01 && (c.mode === 'ground' || c.mode === 'air')) P.blendPose(this.target, P.FLINCH, flinch * (1 - 0.6 * smoothstep(3, 7, this.speed)));
    if (this.hitFelt > 0.01) {
      a0.copy(this.hitFrom).applyQuaternion(q0.copy(this.bodyRotation).invert()); const h = this.hitFelt * this.hitFelt;
      this.add('hips', 14 * a0.z * h, 0, -10 * a0.x * h); this.add('spine1', 16 * a0.z * h, 8 * a0.x * h, -14 * a0.x * h); this.add('spine3', 10 * a0.z * h, 6 * a0.x * h, -10 * a0.x * h);
      this.add('neck', -12 * a0.z * h, 0, 9 * a0.x * h);
    }
    if (c.strain > 0.02) {
      const tired = c.strain, holding = c.mode === 'climb' || c.mode === 'hang' || c.mode === 'vault';
      if (holding) { // hanging from the bones instead of the muscles: shoulders at the ears, head between the arms
        this.add('clavicleL', 0, 0, 13 * tired); this.add('clavicleR', 0, 0, -13 * tired); this.add('neck', 9 * tired, 0, 0); this.add('hips', -5 * tired, 0, 0);
      } else if (c.mode === 'ground') {
        this.add('spine1', 5 * tired, 0, 0); this.add('spine2', 7 * tired, 0, 0); this.add('clavicleL', 0, 0, -5 * tired); this.add('clavicleR', 0, 0, 5 * tired);
        this.target[ROOT_OFFSET + 1]! -= 0.02 * tired;
      }
      // Tired arms shake: fast, uneven, worse in the forearms.
      const s = c.strain * c.strain * 3.4, t = this.time;
      for (const k of [0, 1] as const) {
        this.add(`upperArm${SIDES[k]}`, s * 0.6 * Math.sin(t * 53 + k), 0, s * 0.5 * Math.sin(t * 47 + k * 2)); this.add(`forearm${SIDES[k]}`, s * Math.sin(t * 61 + k * 3), 0, 0);
        this.add(`clavicle${SIDES[k]}`, 0, 0, s * 0.7 * Math.sin(t * 43 + k));
      }
      this.add('spine2', s * 0.35 * Math.sin(t * 39), 0, 0); this.add('head', 9 * c.strain, 0, 0);
    }
  }

  // ---------------------------------------------------------------- transitions and softness

  private beginTransition(): void {
    for (let i = 0; i < POSE_SIZE; i++) {
      this.offset[i] = this.lastPose[i]! - this.target[i]!;
      this.offsetVelocity[i] = clamp(this.lastVelocity[i]!, -14, 14) * 0.6;
    }
  }
  private finishPose(dt: number): void {
    const omega = this.transitionRate * Math.PI * 2 * 0.62, decay = Math.exp(-omega * dt), out = this.pose;
    for (let i = 0; i < POSE_SIZE; i++) {
      // Critically damped decay of the difference to the new motion (inertialisation): no cross-fade, no foot-skate, no lag after.
      const x = this.offset[i]!, slope = this.offsetVelocity[i]! + x * omega;
      this.offset[i] = (x + slope * dt) * decay; this.offsetVelocity[i] = (this.offsetVelocity[i]! - slope * omega * dt) * decay;
      out[i] = this.target[i]! + this.offset[i]!;
    }
    this.followThrough(dt);
    if (dt > 1e-5) for (let i = 0; i < POSE_SIZE; i++) { this.lastVelocity[i] = (out[i]! - this.lastPose[i]!) / dt; }
    this.lastPose.set(out);
    limitPose(out);
  }
  /** Arms, chest and head trail and overshoot a little; the feed-forward term keeps rhythmic motion from being dulled. */
  private followThrough(dt: number): void {
    const out = this.pose, steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
    // Loose when falling or thrown round a turn, taut when the hands hold something.
    const mode = this.body.mode, holding = mode === 'climb' || mode === 'draw' || mode === 'vault' || (mode === 'hang' && this.body.handLoose < 0.5);
    const wantedSlack = holding ? -1 : mode === 'air' || mode === 'tumble' ? 0.8 : saturate(Math.abs(this.bodyYawRate) / 5 + this.skidBlend * 0.6);
    this.slack = lerp(this.slack, wantedSlack, approach(9, dt));
    const loose = Math.max(0, this.slack), taut = Math.max(0, -this.slack);
    for (const part of SOFT) {
      const bone = part.bone, arm = part.arm, frequency = part.frequency * (1 + taut * (arm ? 1.1 : 0.7) - loose * (arm ? 0.38 : 0.12));
      const damping = lerp(part.damping, 0.95, taut * 0.8), lead = part.lead * (1 - loose * (arm ? 0.7 : 0.3));
      const k1 = damping / (Math.PI * frequency), k2 = 1 / (2 * Math.PI * frequency) ** 2, k3 = (lead * damping) / (2 * Math.PI * frequency);
      for (let axis = 0; axis < 3; axis++) {
        const i = bone * 3 + axis, goal = out[i]!, speed = dt > 1e-5 ? clamp((goal - this.lastGoal[i]!) / dt, -25, 25) : 0;
        this.lastGoal[i] = goal;
        let y = this.trail[i]!, v = this.trailVelocity[i]!;
        for (let n = 0; n < steps; n++) { y += h * v; v += (h * (goal + k3 * speed - y - k1 * v)) / Math.max(k2, h * h * 0.6 + h * k1 * 0.5); }
        if (Math.abs(y - goal) > 1.6) y = goal + Math.sign(y - goal) * 1.6;
        this.trail[i] = y; this.trailVelocity[i] = v; out[i] = y;
      }
    }
  }
  private readonly lastGoal: Pose = createPose();

  // ================================================================ body transform

  private placeBody(dt: number, changed: boolean): void {
    const c = this.body, mode = c.mode, up = a0.copy(this.renderUp), facing = this.renderFacing;
    let rollAngle = 0;
    if (mode === 'slide' || mode === 'roll') up.lerp(c.groundNormal, 0.85).normalize();
    else if (mode === 'ground') up.lerp(c.groundNormal, 0.1 + 0.2 * smoothstep(9, 16, this.speed)).normalize();
    orient(up, facing, q0);
    if (mode === 'roll') {
      // Over the shoulder: the axis is skewed, and the spin slows as the body opens.
      const t = c.rollProgress; rollAngle = Math.PI * 2 * (0.12 * t + 0.88 * smoothstep(-0.08, 0.95, t));
      rollAngle -= Math.PI * 2 * (0.88 * smoothstep(-0.08, 0.95, 0)) * (1 - t);
      rollAngle -= 0.14 * Math.sin(Math.PI * Math.min(1, t / 0.16));
      a1.set(1, 0.16 * Math.sin(Math.PI * t), 0.3 * Math.sin(Math.PI * t)).normalize();
      q0.multiply(q1.setFromAxisAngle(a1, rollAngle));
    } else if (mode === 'tumble') q0.premultiply(q1.copy(c.tumbleRotation));
    // Another mode has other ideas about which way is up: the body turns there, it is not put there. On the rock that goes for every frame.
    if (this.rootKnown && (changed || HOLDING.has(mode) || c.modeTime < CHANGING)) {
      q2b.copy(this.rotationLast); if (this.rotationFrame) q2b.premultiply(q1.setFromRotationMatrix(this.matrixOf(this.rotationFrame)));
      if (changed && this.lastMode === 'climb') q2b.multiply(q1.setFromAxisAngle(AXIS_X, this.rockTilt.value));
      this.rotationCarry.apply(q0, q2b, changed ? 0 : (mode === 'roll' || mode === 'tumble' ? 30 : TURN_RATE) * dt, mode === 'air' || mode === 'vault' ? 2.4 : 2, dt);
    } else this.rotationCarry.apply(q0, null, 0, 2.2, dt);
    this.bodyRotation.copy(q0); this.keepRotation();

    // --- height of the pelvis above the feet
    const height = mode === 'roll' ? lerp(0.42, 0.7, smoothstep(0.75, 1, c.rollProgress)) : mode === 'tumble' ? lerp(lerp(0.42, 0.15, c.lying), CENTRE - 0.5, c.gettingUp) : CENTRE;
    this.pelvisHeight.step(height, mode === 'roll' ? 6 : 4, 0.95, dt);
    this.squash.step(0, 2.15, 0.68, dt); this.squash.value = clamp(this.squash.value, -0.05, 0.52);
    this.centre.copy(this.renderPosition).addScaledVector(up, this.pelvisHeight.value + (mode === 'ground' ? STANDING_LIFT : 0));
    if (mode === 'ground' || mode === 'swim') this.centre.addScaledVector(WORLD_UP, this.bounce() - this.squash.value * 0.92);

    const stepping = (mode === 'ground' && !this.striding) || mode === 'climb' ? (this.feet[0].stepping ? -1 : 0) + (this.feet[1].stepping ? 1 : 0) : 0;
    this.weightShift.step(stepping * 0.05, 2.6, 1, dt);
    if (Math.abs(this.weightShift.value) > 1e-4) this.centre.addScaledVector(this.sideways(a1), this.weightShift.value);
    if (mode === 'climb') this.centre.addScaledVector(up, -0.06 * c.strain).addScaledVector(facing, -0.05 * c.strain);
    // Shaken: who holds still is pressed flat; who reaches on is thrown about below the hands.
    this.tuck = lerp(this.tuck, mode === 'climb' || mode === 'draw' ? c.shaken * c.braced : 0, approach(9, dt));
    a1.set(0, 0, 0); if (mode === 'climb') { a1.copy(c.frameAcceleration).multiplyScalar(-0.011 * (1 - 0.7 * c.braced)); a1.addScaledVector(facing, -a1.dot(facing) * 0.6); if (a1.length() > 0.2) a1.setLength(0.2); }
    this.sway.step(a1, 2.4, 0.4, dt);
    if (mode === 'climb') this.centre.addScaledVector(facing, 0.07 * this.tuck).addScaledVector(up, -0.07 * this.tuck).add(this.sway.value);

    if (mode === 'climb') this.leanToRock(dt, changed);
    this.keepBodyClear(dt, mode === 'climb' || mode === 'hang' || mode === 'vault');
    this.keepRootContinuous(dt, changed);

    // --- lean: put the centre of mass where the next moment needs it
    a1.copy(this.acceleration); a1.y = 0;
    if (mode !== 'ground' && mode !== 'air' && mode !== 'slide') a1.set(0, 0, 0);
    if (mode === 'air') a1.multiplyScalar(0.25);
    if (c.frame && mode === 'ground') { a2.copy(c.frameAcceleration).setY(0); a1.addScaledVector(a2, 0.55 * (1 - c.bracing)); }
    this.lean.step(a1, 2.3, 0.78, dt);
    const lean = this.lean.value, size = lean.length();
    if (size > 0.05) {
      const forwards = lean.dot(this.renderFacing) / size, angle = Math.min(lerp(0.17, 0.4, saturate(forwards * 0.5 + 0.5)), Math.atan(size / c.params.gravity) * 0.55) * (1 - 0.5 * this.skidBlend), axis = a2.crossVectors(WORLD_UP, lean).normalize();
      q1.setFromAxisAngle(axis, angle);
      // Pivot at the feet, so hips move over the support and the feet stay put.
      a3.copy(this.centre).sub(this.renderPosition).applyQuaternion(q1); this.centre.copy(this.renderPosition).add(a3);
      this.bodyRotation.premultiply(q1);
    }
  }

  /**
   * The simulated climber is one point with one normal. A real one bends with the rock: chest and hips each keep their own distance
   * from it, so that arms and legs can reach where the surface curls away or bulges.
   */
  private leanToRock(dt: number, fresh: boolean): void {
    const facing = this.renderFacing, frame = this.body.frame; let chest = 0, hips = 0;
    toSimulation.identity(); if (frame) toSimulation.copy(this.matrixOf(frame)).invert().premultiply(frame.matrix);
    for (const above of [0.42, -0.04]) {
      a1.set(0, above, 0).applyQuaternion(this.bodyRotation).add(this.centre).applyMatrix4(toSimulation);
      let error = 0.35;
      if (this.world.closestSurface(a1, 1, hit)) error = (Math.abs(hit.distance) - (above > 0 ? 0.27 : 0.29)) * smoothstep(-0.2, 0.5, -a2.copy(hit.normal).dot(a3.copy(facing).transformDirection(toSimulation)));
      if (above > 0) chest = clamp(error, -0.22, 0.42); else hips = clamp(error, -0.22, 0.42);
    }
    if (fresh) { this.rockTilt.reset(0); this.rockShift.reset(0); }
    this.rockTilt.step(clamp((chest - hips) * 1.9, -0.55, 0.75), 1.3, 1, dt); this.rockShift.step(clamp(hips - this.planner.crowded * 1.2, -0.24, 0.3), 1.3, 1, dt);
    this.centre.addScaledVector(facing, this.rockShift.value); this.bodyRotation.multiply(q1.setFromAxisAngle(AXIS_X, this.rockTilt.value));
  }
  /** Under a roof or in a crack the body gives way until hood, chest and hips fit, as far as the arms allow. */
  private keepBodyClear(dt: number, holding: boolean): void {
    a4.set(0, 0, 0);
    if (holding) {
      const frame = this.body.frame; toSimulation.identity(); if (frame) toSimulation.copy(this.matrixOf(frame)).invert().premultiply(frame.matrix);
      for (let round = 0; round < 2; round++) for (const [above, room] of ROOM_NEEDED) {
        a1.set(0, above, 0.02).applyQuaternion(this.bodyRotation).add(this.centre).applyMatrix4(toSimulation).add(a4);
        if (this.world.closestSurface(a1, 0.6, hit) && hit.distance < room) a4.addScaledVector(hit.normal, room - hit.distance);
      }
      const push = a4.length(); if (push > 1e-5) a4.transformDirection(a7.copy(toSimulation).invert()).multiplyScalar(Math.min(MOST_ROOM_MADE, push));
    }
    this.centre.add(this.headShift.step(a4, 2.6, 1, dt));
  }
  private readonly headShift = new SpringVector();

  /**
   * Modes disagree about where the body is: hanging from a point, standing on one, or flat against a wall. Whatever the drawn body
   * would jump by in one frame is carried as an offset that dies away, so hands that hold on are never torn off by a change of mode.
   */
  private keepRootContinuous(dt: number, changed: boolean): void {
    const c = this.body, holding = HOLDING.has(c.mode), offset = this.rootOffset; offset.copy(this.rootCarry.step(a1.set(0, 0, 0), holding ? 1.8 : 2.5, 1, dt));
    const vaulting = c.mode === 'vault' && !changed; // it moves the body itself, which is counted below, once
    a1.copy(this.rootLast); if (this.rootFrame) a1.applyMatrix4(this.matrixOf(this.rootFrame)); if (!vaulting) a1.addScaledVector(this.rootFrame ? c.climbVelocity : c.velocity, dt);
    a3.copy(this.centre); if (c.frame) a3.applyMatrix4(a7.copy(this.matrixOf(c.frame)).invert());
    if (vaulting) { a4.copy(a3).sub(this.rawLast); if (c.frame) a4.transformDirection(this.matrixOf(c.frame)).multiplyScalar(a3.distanceTo(this.rawLast)); if (a4.length() < 20 * dt) a1.add(a4); }
    this.rawLast.copy(a3);
    a2.copy(this.centre).add(offset).sub(a1); // how far from where it should have got to
    const jump = a2.length(), allowed = (holding ? 2.5 : 5) * dt + 0.004;
    if (this.rootKnown && jump > allowed && jump < 2.5 && (changed || holding || c.modeTime < CHANGING)) offset.addScaledVector(a2, allowed / jump - 1);
    if (offset.length() > 1.2) offset.setLength(1.2);
    { const { x, y, z } = this.rootCarry; x.value = offset.x; y.value = offset.y; z.value = offset.z; }
    this.centre.add(offset);
    this.rootFrame = c.frame; this.rootLast.copy(this.centre); if (c.frame) this.rootLast.applyMatrix4(a7.copy(this.matrixOf(c.frame)).invert()); this.rootKnown = true;
  }
  /** What the next frame's rotation is compared with, in the space of the rock. The lean towards the rock is a spring of its own. */
  private keepRotation(): void {
    this.rotationFrame = this.body.frame; this.rotationLast.copy(this.bodyRotation);
    if (this.rotationFrame) this.rotationLast.premultiply(q1.setFromRotationMatrix(this.matrixOf(this.rotationFrame)).invert());
  }
  private readonly rootCarry = new SpringVector(); private readonly rawLast = new Vector3();
  private readonly rootOffset = new Vector3(); private readonly rootLast = new Vector3(); private rootFrame: MovingFrame | null = null; private rootKnown = false;
  private readonly rockTilt = new Spring(); private readonly rockShift = new Spring();

  /** Vertical travel of the pelvis. Flight is a true parabola under the player's gravity; stance meets it at equal speed. */
  bounce(): number {
    if (!this.striding || this.speed < 0.2) return 0;
    const steps = cadence(this.speed), u = (this.phase * 2) % 1, contact = this.duty * 2;
    // Walking vaults over a nearly straight leg: lowest just after the heel lands, highest over the standing foot.
    const size = smoothstep(0.3, 1.6, this.speed), walk = -0.003 - 0.009 * size - (0.003 + 0.009 * size) * Math.cos((u - 0.1) * Math.PI * 2);
    if (contact >= 1) return walk;
    const flightTime = (1 - contact) / steps, stanceTime = contact / steps, gravity = REAL_GRAVITY;
    const launch = (gravity * flightTime) / 2, depth = (launch * stanceTime) / Math.PI;
    let run: number;
    if (u < contact) run = -depth * Math.sin((Math.PI * u) / contact);
    else { const t = (u - contact) / steps; run = launch * t - 0.5 * gravity * t * t; }
    return lerp(walk, run * 1.35 - lerp(0.018, 0.034, saturate((this.speed - 5) / 4.2)), this.runBlend);
  }

  // ================================================================ contacts

  private matrixOf(frame: MovingFrame): Matrix4 {
    for (let i = 0; i < this.matrixCount; i++) if (this.matrices[i]!.frame === frame) return this.matrices[i]!.matrix;
    let entry = this.matrices[this.matrixCount]; if (!entry) this.matrices.push((entry = { frame, matrix: new Matrix4() }));
    entry.frame = frame; this.matrixCount++;
    return interpolateRigid(frame.previousMatrix, frame.matrix, this.alpha, entry.matrix);
  }
  private refresh(contact: Contact): void {
    contact.world.copy(contact.local); contact.normal.copy(contact.localNormal);
    if (contact.frame) { const m = this.matrixOf(contact.frame); contact.world.applyMatrix4(m); contact.normal.transformDirection(m); }
  }
  private store(contact: Contact, found: SurfaceHit): void {
    contact.frame = found.frame; contact.material = found.material; contact.local.copy(found.point); contact.localNormal.copy(found.normal);
    if (found.frame) { contact.local.applyMatrix4(found.frame.inverse); contact.localNormal.transformDirection(found.frame.inverse); }
    this.refresh(contact);
  }
  /** Rays are asked in render space but the colliders sit at the latest fixed step, so queries hop through the support frame. */
  private cast(origin: Vector3, direction: Vector3, distance: number): boolean {
    const frame = this.body.frame;
    if (!frame) return this.world.raycast(origin, direction, distance, hit);
    toRender.copy(this.matrixOf(frame)); toSimulation.copy(toRender).invert().premultiply(frame.matrix);
    return this.world.raycast(a5.copy(origin).applyMatrix4(toSimulation), a6.copy(direction).transformDirection(toSimulation), distance, hit);
  }
  private castDown(point: Vector3, above: number, below: number): boolean { return this.cast(a4.copy(point).addScaledVector(WORLD_UP, above), DOWN, above + below); }

  private solveContacts(dt: number): void {
    const mode = this.body.mode;
    const decay = Math.exp(-16 * dt);
    for (const limb of this.feet) limb.error.multiplyScalar(decay);
    for (const limb of this.hands) limb.error.multiplyScalar(decay);
    if (mode === 'ground' || mode === 'swim') { this.feetOnGround(dt); this.handsFree(dt); }
    else if (mode === 'climb') this.climbLimbs(dt);
    else if (mode === 'hang') this.hangLimbs(dt);
    else if (mode === 'vault') this.vaultLimbs(dt);
    else if (mode === 'draw') this.drawLimbs(dt);
    else { this.feetFree(dt, mode); this.handsFree(dt); }
    if (!HOLDING.has(mode)) this.body.heldBack = 0;
    this.carryLimbs(dt);
    if (mode === 'hang') { let standing = 0; for (const i of [2, 3] as const) if (this.planner.limbs[i].state !== Hold.Free) standing += 0.5; this.body.footing = lerp(this.body.footing, standing, approach(14, dt)); } else this.body.footing = 0;
  }

  /** A limb that has just been taken over by another way of moving it goes there from where it was drawn. */
  private carryLimbs(dt: number): void {
    const { rig, planner } = this, fresh = this.lastMode !== this.body.mode || this.lastAirKind !== this.body.airKind && this.body.mode === 'air';
    const { mode, airKind, frame } = this.body, near = HOLDING.has(mode) || (mode === 'air' && (airKind === 'scramble' || this.body.modeTime < 0.3));
    if (near) { toSimulation.identity(); if (frame) toSimulation.copy(this.matrixOf(frame)).invert().premultiply(frame.matrix); fromSimulation.copy(toSimulation).invert(); }
    for (let i = 0; i < 4; i++) {
      const drawn = planner.drawn[i]!, owned = planner.limbs[i]!.weight > 0;
      if (owned) drawn.carry.reset(a1.set(0, 0, 0));
      else {
        const { root, middle, end } = drawn.bones, offset = drawn.smooth(rig, fresh || drawn.owned ? 0 : this.body.modeTime < CHANGING ? 0.03 : 0.16, dt);
        if (offset.lengthSq() > 1e-6) {
          const joint = rig.position[end]!; a5.copy(joint); a6.copy(joint).add(offset); q2b.copy(rig.rotation[end]!); a4.copy(rig.position[middle]!).sub(rig.position[root]!);
          drawn.steer(rig, a6, a4, dt); solveTwoBone(rig, root, middle, end, i < 2 ? UPPER_ARM : THIGH, i < 2 ? FOREARM : SHIN, a6, a4, i < 2, 0.99);
          rig.rotation[end]!.copy(q2b); a5.sub(joint).negate(); for (const below of DESCENDANTS[end]!) rig.position[below]!.add(a5);
        }
      }
      drawn.owned = owned; drawn.remember(rig, dt);
      const holdingKey = mode === 'draw' && i < 2;
      if (planner.limbs[i]!.state === Hold.Free && near) {
        const limb = i < 2 ? this.hands[i]! : this.feet[i - 2]!;
        this.keepLimbOut(i, dt, holdingKey || (limb.braced && limb.weight > 0.95));
        drawn.rememberDrawn(rig);
      } else { this.pushedOut[i]!.end.set(0, 0, 0); this.pushedOut[i]!.joint.set(0, 0, 0); }
    }
  }
  private readonly pushedOut = [0, 1, 2, 3].map(() => ({ end: new Vector3(), joint: new Vector3() }));
  /** Whatever pose, momentum or carried offset asks for, a limb that holds nothing is not drawn inside the rock. */
  private keepLimbOut(i: number, dt: number, planted: boolean): void {
    const { rig, world } = this, { root, middle, end, held } = this.planner.drawn[i]!.bones, foot = i >= 2; a5.set(0, 0, 0); a4.set(0, 0, 0);
    if (!planted) for (const [bone, room] of [[held, 0.035], [end, foot ? 0.075 : 0.035]] as const) {
      a1.copy(rig.position[bone]!).applyMatrix4(toSimulation).add(a5); if (world.closestSurface(a1, 0.6, hit) && hit.distance < room) a5.addScaledVector(hit.normal, room - hit.distance);
    }
    a1.copy(rig.position[middle]!).applyMatrix4(toSimulation).addScaledVector(a5, 0.5); const joint = foot ? 0.075 : 0.05;
    if (world.closestSurface(a1, 0.5, hit) && hit.distance < joint) a4.copy(hit.normal).multiplyScalar(joint - hit.distance);
    a6.set(0, 0, 0).applyMatrix4(fromSimulation); a5.applyMatrix4(fromSimulation).sub(a6); a4.applyMatrix4(fromSimulation).sub(a6);
    // The nearest way out of a thin piece can change sides from one frame to the next: the limb takes its time over it.
    const pushed = this.pushedOut[i]!; for (const [now, wanted] of [[pushed.end, a5], [pushed.joint, a4]] as const) { wanted.sub(now); const way = wanted.length(), most = PUSH_OUT_SPEED * dt; if (way > most) wanted.multiplyScalar(most / way); now.add(wanted); }
    if (pushed.end.lengthSq() < 1e-8 && pushed.joint.lengthSq() < 1e-8) return;
    a6.copy(pushed.end); a4.copy(pushed.joint);
    a5.copy(rig.position[end]!); a6.add(a5); q2b.copy(rig.rotation[end]!);
    // A knee pressed head-on against a wall opens out to its side (never into rock on that side) rather than trying to bend backwards through the leg.
    const pushJoint = a4.length();
    a2.copy(rig.position[middle]!).sub(rig.position[root]!);
    const headOn = foot && pushJoint > 1e-4 ? -a4.dot(a2) / Math.max(a2.length(), 1e-4) : 0;
    const out = this.sideways(a1).multiplyScalar(i === 2 ? 1 : -1);
    const openSide = headOn > 0 && a4.dot(out) >= -0.25 * pushJoint ? headOn * 3.5 : 0;
    a4.multiplyScalar(2.5).add(a2);
    if (openSide > 0) a4.addScaledVector(out, openSide);
    this.planner.drawn[i]!.steer(rig, a6, a4, dt);
    solveTwoBone(rig, root, middle, end, foot ? THIGH : UPPER_ARM, foot ? SHIN : FOREARM, a6, a4, !foot, 0.99);
    rig.rotation[end]!.copy(q2b); a5.sub(rig.position[end]!).negate(); for (const below of DESCENDANTS[end]!) rig.position[below]!.add(a5);
  }

  // ---------------------------------------------------------------- feet

  private startStride(): void {
    this.striding = true; this.stride = 1; this.duty = 0.62;
    // The foot left behind goes first.
    a0.copy(this.body.wish.lengthSq() > 0.02 ? this.body.wish : this.velocity);
    const first: Side = this.feet[0].target.dot(a0) <= this.feet[1].target.dot(a0) ? 0 : 1;
    this.phase = first === 0 ? 0.63 : 0.13;
  }

  private feetOnGround(dt: number): void {
    const c = this.body, rig = this.rig, duty = this.duty, rate = this.striding ? this.speed / Math.max(0.35, this.stride) : 0;
    const right = a0.set(1, 0, 0).applyQuaternion(orient(WORLD_UP, this.renderFacing, q0)); // body's left, horizontal
    const lateral = lateralScratch.copy(right);
    let overreach = 0; const braking = this.skidBlend > 0.3 && this.speed > 0.8;
    for (const s of [0, 1] as const) {
      const foot = this.feet[s], leg = LEG[s]!, sign = s ? -1 : 1, fk = rig.position[leg.toe]!;
      const toeForward = a1.set(0, 0, 1).applyQuaternion(rig.rotation[leg.foot]!);
      const keyedPitch = Math.asin(clamp(toeForward.dot(c.groundNormal), -1, 1)); // + = toes up
      let wanted = keyedPitch, clearance = 0;
      if (foot.planted) this.refresh(foot.contact);
      if (foot.sliding && !braking) { foot.sliding = false; this.plantHere(foot); }

      if (braking) { wanted = this.skidFoot(foot, s, lateral, sign); }
      else if (this.striding) {
        const local = (this.phase + (s ? 0.5 : 0)) % 1, stance = local < duty;
        foot.stepping = false;
        if (foot.released && (!stance || local < 0.08)) foot.released = false; // from here it is an ordinary step that began early
        if (foot.planted && (!stance || this.stretched(s) > 0.16)) this.liftFoot(foot, fk, stance);
        if (!foot.planted && stance && !foot.released) { if (this.plantFoot(foot, s, local < duty * 0.55 ? 0 : (local / duty - 0.5) * duty, rate, lateral, sign)) this.footfall(foot, s); }
        if (foot.planted) {
          const t = saturate(local / duty);
          // Heel first, then flat, then up over the ball. A sprinter lands on the forefoot instead and the heel only kisses the ground.
          const strike = keyedPitch * (1 - smoothstep(0.02, 0.24, t)), push = -(lerp(0.3, 0.42, this.runBlend) * smoothstep(lerp(0.58, 0.42, this.runBlend), 0.86, t) + 0.55 * smoothstep(0.8, 1, t));
          wanted = strike + push;
          foot.target.copy(foot.contact.world); foot.normal.copy(foot.contact.normal);
        } else {
          // Taken from the foot's sideways axis: a trailing foot points past straight down, where its own forward would flip.
          foot.forward.set(1, 0, 0).applyQuaternion(rig.rotation[leg.foot]!).cross(WORLD_UP); flatten(foot.forward, WORLD_UP).normalize();
          // Keyed swing, bent at both ends: starts exactly where the foot left the ground, ends exactly where it will land.
          if (!foot.released && foot.swingStart > duty) foot.swingStart = duty;
          const begin = foot.swingStart, s01 = saturate((local - begin) / Math.max(0.05, (foot.released && local < begin ? 1 : 1 - begin)));
          foot.progress = s01;
          const remaining = rate > 0 ? (1 - local) / rate : 1;
          if (s01 < 0.88 && !foot.released) this.predictLanding(foot, remaining, rate, lateral, sign);
          this.refresh(foot.landing);
          a2.copy(fk).addScaledVector(foot.from, 1 - smoothstep(0, 0.62, s01));
          if (!foot.released) {
            // Keep the drawn arc and only shift it by how far the real landing differs from the drawn one; the last moment is exact.
            a3.copy(this.renderPosition).addScaledVector(this.velocity, remaining).addScaledVector(this.velocity, reachAhead(this.speed) / Math.max(this.speed, 0.3));
            a3.subVectors(foot.landing.world, a3); if (a3.lengthSq() > 0.36) a3.setLength(0.6);
            a2.addScaledVector(a3, smoothstep(0.2, 0.85, s01));
            a3.copy(foot.landing.world).addScaledVector(WORLD_UP, SOLE); a2.lerp(a3, smoothstep(lerp(0.5, 0.8, this.runBlend), 1, s01));
            clearance = Math.sin(Math.PI * saturate(s01 * 1.04)) * lerp(0.035, 0.06, this.runBlend);
            foot.normal.lerp(foot.landing.normal, approach(12, dt)).normalize();
          }
          foot.target.copy(a2);
          if (this.castDown(foot.target, 0.7, 0.35)) {
            this.toRenderSpace(hit.point); const floor = hit.point.y + SOLE + clearance; if (foot.target.y < floor) foot.target.y = floor;
          }
          wanted = keyedPitch;
        }
      } else this.standFoot(foot, s, lateral, sign, dt, fk);

      if (foot.planted) { foot.forward.copy(foot.forwardLocal); if (foot.contact.frame) foot.forward.transformDirection(this.matrixOf(foot.contact.frame)); if (!this.striding) wanted = 0; }
      foot.pitch = lerp(foot.pitch, wanted, approach(foot.sliding ? 16 : foot.planted ? 34 : 26, dt));
      a2.copy(foot.target).add(foot.error);
      // How far is this leg from reaching?
      this.ankleFor(foot, a2, foot.pitch, a3);
      if (foot.planted || foot.sliding) this.raiseHeel(foot, a2, rig.position[leg.thigh]!, a3);
// Straight down, by exactly as much as brings the ankle within reach.
      const hip = rig.position[leg.thigh]!, across = Math.hypot(a3.x - hip.x, a3.z - hip.z), reach = LEG_REACH * 0.995;
      if (foot.planted || foot.sliding) overreach = Math.max(overreach, hip.y - a3.y - Math.sqrt(Math.max(0.04, reach * reach - across * across)));
    }
    // Pelvis comes down until the lower foot can stand: slopes, steps, long strides.
    const drop = this.pelvisDrop.step(Math.min(overreach, 0.42), overreach > this.pelvisDrop.value ? 7 : 4.5, 1, dt);
    if (drop > 1e-4) rig.translate(a0.copy(WORLD_UP).multiplyScalar(-drop));
    for (const s of [0, 1] as const) {
      const foot = this.feet[s]; a2.copy(foot.target).add(foot.error);
      // Even on tiptoe it does not reach any more: the step is over. Dragging the toe along would show as sliding.
      if ((foot.planted || foot.sliding) && !this.raiseHeel(foot, a2, rig.position[LEG[s]!.thigh]!, a3) && foot.planted && this.striding && (this.phase + (s ? 0.5 : 0)) % 1 > duty * 0.6) this.liftFoot(foot, rig.position[LEG[s]!.toe]!, true);
      this.setLeg(s, a2, foot.pitch, 1);
      foot.seen = true;
    }
  }

  /** A trailing foot that no longer reaches rolls up over its ball, as far as it has to. False if even that is not enough. */
  private raiseHeel(foot: Limb, ball: Vector3, hip: Vector3, ankle: Vector3): boolean {
    if (this.ankleFor(foot, ball, foot.pitch, ankle).distanceTo(hip) <= LEG_REACH * 0.995) return true;
    if (a4.copy(ball).sub(hip).dot(foot.forward) > -0.02) return true;
    let low = foot.pitch, high = -1.25;
    if (this.ankleFor(foot, ball, high, ankle).distanceTo(hip) > LEG_REACH * 0.995) { foot.pitch = high; return false; }
    for (let i = 0; i < 7; i++) { const middle = (low + high) / 2; if (this.ankleFor(foot, ball, middle, ankle).distanceTo(hip) > LEG_REACH * 0.995) low = middle; else high = middle; }
    foot.pitch = high; this.ankleFor(foot, ball, high, ankle);
    return true;
  }

  /** Hard braking: one heel digs in ahead, the other foot drags on its ball, and both skid with the body. */
  private skidFoot(foot: Limb, s: Side, lateral: Vector3, sign: number): number {
    const leading = (this.leadBlend > 0.5) === (s === 0);
    if (!foot.sliding) { if (foot.seen) foot.error.add(foot.target); foot.planted = false; foot.stepping = false; foot.released = false; foot.progress = 0; }
    a2.copy(this.velocity).setY(0).normalize();
    a1.copy(this.renderPosition).addScaledVector(a2, leading ? 0.5 : -0.06).addScaledVector(lateral, sign * 0.11);
    if (this.castDown(a1, 0.7, 0.7)) { this.toRenderSpace(hit.point); foot.target.copy(hit.point).addScaledVector(hit.normal, SOLE); foot.normal.copy(hit.normal); } else foot.target.copy(a1);
    if (!foot.sliding) { if (foot.seen) foot.error.sub(foot.target); if (foot.error.length() > 0.7) foot.error.setLength(0.7); foot.sliding = true; }
    foot.forward.copy(this.renderFacing).applyAxisAngle(WORLD_UP, sign * (leading ? 0.1 : 0.45)); flatten(foot.forward, foot.normal).normalize();
    return leading ? 0.16 : -0.5;
  }
  /** Fixes a foot to the surface below where it is drawn now. */
  private plantHere(foot: Limb): void {
    a1.copy(foot.target).add(foot.error);
    if (!this.castDown(a1, 0.6, 0.6)) return;
    a2.copy(foot.forward); this.store(foot.landing, hit); this.adoptLanding(foot, toesScratch.copy(a2));
  }

  private toRenderSpace(point: Vector3): void { if (this.body.frame) point.applyMatrix4(a7.copy(toSimulation).invert()); }

  private stretched(s: Side): number {
    const foot = this.feet[s]; return foot.contact.world.distanceTo(this.rig.position[LEG[s]!.thigh]!) - (LEG_REACH + 0.12);
  }

  private liftFoot(foot: Limb, fk: Vector3, early: boolean): void {
    foot.planted = false; foot.released = early;
    foot.from.copy(foot.target).sub(fk); foot.swingStart = early ? (this.phase + (foot === this.feet[1] ? 0.5 : 0)) % 1 : this.duty;
    foot.fromNormal.copy(foot.normal);
  }

  /** Where the foot will be needed: under the body at mid-stance. */
  private predictLanding(foot: Limb, seconds: number, rate: number, lateral: Vector3, sign: number): void {
    const time = Math.min(seconds, 0.6), speed = this.speed;
    a2.copy(this.velocity);
    const turnBy = clamp(this.bodyYawRate * time * 0.5, -0.7, 0.7); a2.applyAxisAngle(WORLD_UP, turnBy);
    // Under acceleration the feet land further back; under braking, further ahead.
    a3.copy(this.acceleration).setY(0).multiplyScalar(0.5 * time * time);
    const ahead = rate > 0 ? reachAhead(speed) : 0;
    a1.copy(this.renderPosition).addScaledVector(a2, time).add(a3);
    if (speed > 0.05) a1.addScaledVector(a2, ahead / speed);
    a1.addScaledVector(lateral, sign * lerp(0.075, 0.035, smoothstep(1, 7, speed)));
    a1.addScaledVector(a3.copy(this.acceleration).setY(0), this.skidBlend > 0.2 ? -0.006 : 0);
    if (this.castDown(a1, 0.75 + Math.abs(this.velocity.y) * time, 1.2 + Math.abs(this.velocity.y) * time) && hit.normal.y > 0.35) this.store(foot.landing, hit);
    else { hit.point.copy(a1); hit.normal.copy(this.body.groundNormal); hit.frame = null; this.store(foot.landing, hit); }
  }

  private plantFoot(foot: Limb, s: Side, late: number, rate: number, lateral: Vector3, sign: number): boolean {
    const landed = foot.progress > 0.8 && foot.seen && !foot.stepping && this.lastMode === this.body.mode;
    if (!landed) {
      // Arriving from the air or from standing: take the ground under the foot where it is now.
      a1.copy(this.rig.position[LEG[s]!.toe]!);
      if (rate > 0 && foot.seen && this.lastMode === this.body.mode) { this.predictLanding(foot, late > 0 ? 0.02 : 0, rate, lateral, sign); }
      else if (this.castDown(a1, 0.8, 0.8)) this.store(foot.landing, hit); else return false;
    }
    foot.contact.frame = foot.landing.frame; foot.contact.material = foot.landing.material;
    foot.contact.local.copy(foot.landing.local); foot.contact.localNormal.copy(foot.landing.localNormal);
    // The joint rides one sole above the surface.
    this.refresh(foot.contact); a2.copy(foot.contact.world).addScaledVector(foot.contact.normal, SOLE);
    if (foot.contact.frame) a2.applyMatrix4(a7.copy(this.matrixOf(foot.contact.frame)).invert());
    foot.contact.local.copy(a2); this.refresh(foot.contact);
    if (foot.seen) { foot.error.add(foot.target).sub(foot.contact.world); if (foot.error.lengthSq() > 0.36) foot.error.setLength(0.6); } else foot.error.set(0, 0, 0);
    foot.planted = true; foot.released = false; foot.stepping = false; foot.progress = 0;
    foot.forward.set(0, 0, 1).applyQuaternion(this.rig.rotation[LEG[s]!.foot]!); flatten(foot.forward, foot.contact.normal).normalize();
    // Toes mostly follow travel, whatever the keyed splay.
    if (this.speed > 1) { a3.copy(this.velocity); flatten(a3, foot.contact.normal).normalize(); foot.forward.lerp(a3, approach(30, this.frameTime)).normalize(); }
    foot.forwardLocal.copy(foot.forward); if (foot.contact.frame) foot.forwardLocal.transformDirection(a7.copy(this.matrixOf(foot.contact.frame)).invert());
    return true;
  }
  private footfall(foot: Limb, s: Side): void {
    this.events.emit('player/footstep', { position: foot.contact.world, material: foot.contact.material, speed: this.speed, foot: SIDES[s]! });
    if (this.body.waterDepth > 0.03) this.events.emit('player/splash', { position: foot.contact.world, strength: saturate(0.08 + this.speed * 0.06), footstep: true });
  }

  /** Standing: feet stay where they are until the body has really moved or turned, then one takes a step. */
  private standFoot(foot: Limb, s: Side, lateral: Vector3, sign: number, dt: number, fk: Vector3): void {
    const other = this.feet[1 - s]!, wide = lerp(0.105, 0.17, Math.max(this.crouchBlend, this.balance)), stagger = s ? 0.035 : -0.02;
    const home = a1.copy(this.renderPosition).addScaledVector(lateral, sign * wide).addScaledVector(this.renderFacing, 0.055 + stagger + (this.brace > 0.3 ? (s ? -0.2 : 0.12) : 0));
    // Keep the lean's centre of mass over the feet.
    home.addScaledVector(this.lean.value, 0.006);
    const toes = a2.copy(this.renderFacing).applyAxisAngle(WORLD_UP, sign * 0.16);
    if (!foot.planted && !foot.stepping) {
      if (!foot.seen || this.lastMode !== this.body.mode) {
        // Just landed: plant below where the foot is.
        a3.copy(fk).lerp(home, 0.35);
        if (this.castDown(a3, 0.8, 0.8)) { this.store(foot.landing, hit); if (this.adoptLanding(foot, toes)) this.footfall(foot, s); return; }
        foot.target.copy(fk); return;
      }
      // Stopped in mid stride: the swinging foot comes straight down to its place.
      this.beginStep(foot, clamp(0.1 + foot.target.distanceTo(home) * 0.22, 0.12, 0.26));
    }
    if (foot.planted) {
      const away = a3.copy(foot.contact.world).sub(home).setY(0).length();
      foot.forward.copy(foot.forwardLocal); if (foot.contact.frame) foot.forward.transformDirection(this.matrixOf(foot.contact.frame));
      const turned = Math.acos(clamp(foot.forward.dot(toes), -1, 1));
      foot.target.copy(foot.contact.world); foot.normal.copy(foot.contact.normal);
      const patience = this.balance > 0.4 ? 0.11 : 0.15;
      if ((away > patience || turned > 0.62) && !other.stepping && (away > 0.32 || other.planted)) this.beginStep(foot, lerp(0.27, 0.19, this.balance));
      return;
    }
    foot.progress = Math.min(1, foot.progress + dt / foot.duration);
    if (this.castDown(home, 0.6, 0.8)) this.store(foot.landing, hit); else { hit.point.copy(home); hit.normal.copy(WORLD_UP); hit.frame = this.body.frame; this.store(foot.landing, hit); }
    const t = Math.max(0, foot.progress), e = smoothstep(0, 1, t); // below zero: only the hips are moving yet
    a3.copy(foot.landing.world).addScaledVector(foot.landing.normal, SOLE);
    foot.target.copy(foot.from).lerp(a3, e).addScaledVector(WORLD_UP, Math.sin(Math.PI * t) * 0.065);
    foot.normal.copy(foot.fromNormal).lerp(foot.landing.normal, e).normalize(); foot.forward.lerp(toes, approach(14, dt)).normalize();
    foot.pitch = lerp(foot.pitch, -0.35 * Math.sin(Math.PI * Math.min(1, t * 1.3)), approach(30, dt));
    if (t >= 1) { this.adoptLanding(foot, toes); this.footfall(foot, s); }
  }
  private beginStep(foot: Limb, duration: number): void {
    foot.stepping = true; foot.planted = false; foot.progress = duration > 0.24 ? -0.4 : 0; foot.duration = duration; foot.from.copy(foot.target); foot.fromNormal.copy(foot.normal);
  }
  private adoptLanding(foot: Limb, toes: Vector3): boolean {
    const before = a4.copy(foot.target).add(foot.error);
    foot.contact.frame = foot.landing.frame; foot.contact.material = foot.landing.material; foot.contact.localNormal.copy(foot.landing.localNormal); foot.contact.local.copy(foot.landing.local);
    this.refresh(foot.contact); a3.copy(foot.contact.world).addScaledVector(foot.contact.normal, SOLE);
    if (foot.contact.frame) a3.applyMatrix4(a7.copy(this.matrixOf(foot.contact.frame)).invert());
    foot.contact.local.copy(a3); this.refresh(foot.contact);
    foot.planted = true; foot.stepping = false; foot.target.copy(foot.contact.world); foot.normal.copy(foot.contact.normal);
    foot.error.copy(before).sub(foot.contact.world); if (!foot.seen || foot.error.lengthSq() > 0.4) foot.error.setLength(Math.min(foot.error.length(), foot.seen ? 0.6 : 0));
    foot.forward.copy(toes); flatten(foot.forward, foot.contact.normal).normalize(); foot.forwardLocal.copy(foot.forward);
    if (foot.contact.frame) foot.forwardLocal.transformDirection(a7.copy(this.matrixOf(foot.contact.frame)).invert());
    return true;
  }

  /** Ankle position for a ball position: toes-up rolls over the heel, toes-down over the ball. Leaves the foot rotation in q1. */
  private ankleFor(foot: Limb, ball: Vector3, pitch: number, out: Vector3): Vector3 {
    orient(foot.normal, foot.forward, q1);
    if (pitch > 0) {
      out.copy(BALL_OFFSET).sub(HEEL_OFFSET).applyQuaternion(q1); a4.copy(ball).sub(out); // heel point on the ground
      q1.multiply(q0.setFromAxisAngle(AXIS_X, -pitch)); return out.copy(HEEL_OFFSET).applyQuaternion(q1).negate().add(a4).addScaledVector(foot.normal, 0);
    }
    q1.multiply(q0.setFromAxisAngle(AXIS_X, -pitch));
    return out.copy(BALL_OFFSET).applyQuaternion(q1).negate().add(ball);
  }
  private setLeg(s: Side, ball: Vector3, pitch: number, weight: number): void {
    const rig = this.rig, foot = this.feet[s], leg = LEG[s]!;
    const ankle = this.ankleFor(foot, ball, pitch, a3); const footRotation = q2.copy(q1);
    if (weight < 1) { ankle.lerp(rig.position[leg.foot]!, 1 - weight); footRotation.slerp(rig.rotation[leg.foot]!, 1 - weight); }
    // Knee follows the keyed thigh, steadied by the direction of the toes.
    a4.set(0, 0, 1).applyQuaternion(rig.rotation[leg.thigh]!); a4.addScaledVector(foot.forward, 0.55 * weight);
    if (this.body.mode === 'ground') this.planner.drawn[2 + s]!.steer(rig, ankle, a4, this.frameTime); // a heel drawn up under the hip leaves the knee without a direction for a moment
    solveTwoBone(rig, leg.thigh, leg.shin, leg.foot, THIGH, SHIN, ankle, a4, false);
    rig.rotation[leg.foot]!.copy(footRotation);
    rig.position[leg.toe]!.copy(BALL_OFFSET).applyQuaternion(footRotation).add(rig.position[leg.foot]!);
    // Toes stay flat while the heel rises.
    const bend = foot.planted ? Math.min(0, pitch) : this.pose[leg.toe * 3]!;
    foot.toeBend = lerp(foot.toeBend, bend, approach(36, this.frameTime));
    rig.rotation[leg.toe]!.copy(footRotation).multiply(q0.setFromAxisAngle(AXIS_X, foot.toeBend));
  }

  /** Airborne, sliding, rolling: legs are posed, but never through the floor. */
  private feetFree(dt: number, mode: PlayerMode): void {
    const rig = this.rig;
    for (const s of [0, 1] as const) {
      const foot = this.feet[s], leg = LEG[s]!, fk = rig.position[leg.toe]!;
      foot.planted = false; foot.stepping = false;
      if (foot.seen && this.lastMode !== mode) { foot.error.add(foot.target).sub(fk); if (foot.error.length() > 0.5) foot.error.setLength(0.5); }
      a2.copy(fk).add(foot.error);
      let weight = 0;
      const nearGround = mode === 'slide' || mode === 'roll' || mode === 'tumble' || this.body.heightAboveGround < 0.9 || (mode === 'air' && this.body.airKind === 'scramble');
      if (mode === 'air' && this.body.airKind === 'scramble' && this.body.modeTime < 0.3) {
        // The kicking foot is really on the wall.
        const kicking = (this.airLead ? 0 : 1) === s ? 0 : 1; // the drawn-up leg plants
        if (kicking) {
          a1.copy(this.body.ledgeWall).multiplyScalar(-1); a0.copy(rig.position[B.hips]!).addScaledVector(WORLD_UP, -0.22 - this.body.modeTime * 1.6).addScaledVector(this.sideways(a4), s ? -0.1 : 0.1);
          if (!foot.braced && this.body.modeTime < 0.12 && this.cast(a0, a1, 0.9)) { this.toRenderSpace(hit.point); this.store(foot.contact, hit); foot.braced = true; }
          // One place on the wall: the body rises away from it until the leg is straight.
          if (foot.braced) {
            this.refresh(foot.contact); a2.copy(foot.contact.world).addScaledVector(foot.contact.normal, 0.03); foot.normal.copy(foot.contact.normal).addScaledVector(WORLD_UP, 0.35).normalize(); foot.forward.copy(WORLD_UP);
            weight = (1 - smoothstep(0.18, 0.3, this.body.modeTime)) * (1 - smoothstep(LEG_REACH * 0.93, LEG_REACH * 1.05, a2.distanceTo(rig.position[leg.thigh]!)));
          }
        }
      } else if (foot.braced = false, nearGround && this.castDown(a2, 0.6, 0.2)) {
        this.toRenderSpace(hit.point); const lift = hit.point.y + SOLE + 0.012 - a2.y;
        if (lift > 0) { a2.y += lift; }
      }
      foot.weight = lerp(foot.weight, weight, approach(22, dt));
      foot.target.copy(a2);
      if (foot.weight < 0.02) { // keep the keyed foot angle
        q1.copy(rig.rotation[leg.foot]!); foot.normal.set(0, 1, 0).applyQuaternion(q1); foot.forward.set(0, 0, 1).applyQuaternion(q1); foot.pitch = 0;
        this.setLeg(s, a2, 0, 1);
      } else { a1.copy(a2); this.setLeg(s, a1, 0, foot.weight); }
      foot.seen = true;
    }
  }
  private sideways(out: Vector3): Vector3 { return out.crossVectors(this.renderUp, this.renderFacing).normalize(); }

  // ---------------------------------------------------------------- hands

  /** `point` is under the palm; fingers point along `fingers`, the palm presses against `normal`. */
  private setArm(s: Side, point: Vector3, normal: Vector3, fingers: Vector3, pole: Vector3, weight: number, offsetAlong = 0.085, offsetOut = 0.03): void {
    const rig = this.rig, arm = ARM[s]!;
    if (weight <= 0.001) return;
    a3.copy(fingers); flatten(a3, normal); if (a3.lengthSq() < 1e-4) a3.copy(this.renderUp); a3.normalize();
    // hand axes: fingers = -Y; palm = -X on the left, +X on the right
    basisX.copy(normal).multiplyScalar(s ? -1 : 1); basisY.copy(a3).multiplyScalar(-1); basisZ.crossVectors(basisX, basisY);
    q2.setFromRotationMatrix(a7.makeBasis(basisX, basisY, basisZ));
    a4.copy(point).addScaledVector(a3, -offsetAlong).addScaledVector(normal, offsetOut);
    if (weight < 1) { a4.lerp(rig.position[arm.hand]!, 1 - weight); q2.slerp(rig.rotation[arm.hand]!, 1 - weight); }
    // The shoulder gives before the elbow locks.
    const shoulder = rig.position[arm.upper]!, missing = a4.distanceTo(shoulder) - ARM_REACH * 0.97;
    if (missing > 0) shoulder.addScaledVector(a2.copy(a4).sub(shoulder).normalize(), Math.min(missing, 0.075) * weight);
    this.planner.drawn[s]!.steer(rig, a4, a2.copy(pole), this.frameTime); solveTwoBone(rig, arm.upper, arm.fore, arm.hand, UPPER_ARM, FOREARM, a4, a2, true);
    // Share the wrist's twist with the forearm.
    rig.rotation[arm.hand]!.copy(q2);
    rig.solveBelow(this.pose, arm.hand);
  }

  private handsFree(dt: number): void {
    const mode = this.body.mode, rig = this.rig;
    if (this.planner.holding) { // hands that have just let go swing back into the pose
      this.planner.limbs[2].state = this.planner.limbs[3].state = Hold.Free; this.planner.limbs[2].weight = this.planner.limbs[3].weight = 0;
      this.beginWishes(); this.planner.update(dt, a6b.set(0, 0, 0), this.body.frame, 0.3, 0, false); this.planner.solve(0, this.pose); this.planner.solve(1, this.pose);
    }
    for (const s of [0, 1] as const) {
      const hand = this.hands[s]; let wanted = 0; hand.planted = false;
      const fk = rig.position[ARM[s]!.hand]!;
      const bracing = mode === 'ground' && s === 0 && this.brace > 0.25, trailing = mode === 'slide' && s === 1, scrambling = mode === 'air' && this.body.airKind === 'scramble';
      const pushing = mode === 'roll' && this.body.rollProgress < 0.22, rising = mode === 'ground' && s === 0 && this.getup > 0.45, slamming = mode === 'ground' && s === 0 && this.squash.value > 0.3 && this.speed < 2;
      if (bracing || trailing || pushing || rising || slamming) {
        if (bracing && hand.stepping) { this.refresh(hand.contact); if (hand.contact.world.distanceTo(rig.position[ARM[s]!.upper]!) > 0.72) hand.stepping = false; }
        if (!(bracing && hand.stepping) && this.castDown(fk, 0.7, 0.9)) { this.store(hand.contact, hit); hand.stepping = bracing; }
        if (hand.contact.world.distanceTo(rig.position[ARM[s]!.upper]!) < 0.78) wanted = bracing ? smoothstep(0.25, 0.6, this.brace) : slamming ? smoothstep(0.3, 0.42, this.squash.value) : 1;
        hand.target.copy(hand.contact.world); hand.normal.copy(hand.contact.normal); hand.forward.copy(this.renderFacing).multiplyScalar(trailing ? -1 : 1);
      } else {
        hand.stepping = false; if (!scrambling) hand.braced = false;
        if (scrambling) {
          a1.copy(this.body.ledgeWall).multiplyScalar(-1); a0.copy(fk).addScaledVector(a1, -0.4);
          // Slaps the wall once, pushes down past it and lets go.
          if (!hand.braced && this.cast(a0, a1, 0.9)) { this.store(hand.contact, hit); hand.braced = true; }
          if (hand.braced) {
            this.refresh(hand.contact); hand.target.copy(hand.contact.world); hand.normal.copy(hand.contact.normal); hand.forward.copy(WORLD_UP);
            if (hand.target.distanceTo(rig.position[ARM[s]!.upper]!) < ARM_REACH * 1.05 && hand.target.y > rig.position[B.hips]!.y) wanted = 1;
          }
        }
      }
      hand.weight = lerp(hand.weight, wanted, approach(wanted > hand.weight ? 20 : 11, dt));
      if (hand.weight > 0.01) {
        a1.copy(this.renderFacing).multiplyScalar(-0.7).addScaledVector(this.sideways(a0), s ? -0.6 : 0.6).addScaledVector(WORLD_UP, 0.2);
        this.setArm(s, hand.target, hand.normal, hand.forward, a1, hand.weight);
      } else hand.seen = false;
    }
  }

  // ---------------------------------------------------------------- holding on: every hand and foot on the rock belongs to the planner

  /** Starts a frame's wishes: directions shared by all limbs, and everything let go unless a mode asks for it. */
  private beginWishes(): void {
    for (const wish of this.planner.wishes) { wish.active = false; wish.seek = true; wish.edge = NaN; wish.lead.set(0, 0, 0); }
    this.planner.up.copy(WORLD_UP);
    across.copy(this.sideways(a0));
  }
  private loose(s: Side): boolean { return this.body.handLoose > 0.05 && (this.body.looseHand === 'L' ? 0 : 1) === s; }
  /** Limbs whose turn it is on the climbing wheel: a hand and the opposite foot. */
  private beat(): number { return Math.floor(this.body.climbPhase) % 2 === 0 ? 0b1001 : 0b0110; }

  /** Runs the planner on this frame's wishes, then puts arms and legs exactly where it says. */
  private hold(dt: number, velocity: Vector3, lagLimit: number, beat: number, sudden: boolean): void {
    const { planner, rig } = this;
    planner.drift.copy(this.rootOffset).negate();
    planner.update(dt, velocity, this.body.frame, lagLimit, beat, sudden);
    this.body.heldBack = planner.strain;
    for (const s of [0, 1] as const) {
      const held = planner.limbs[s];
      if (held.weight < 1) { if (this.body.mode === 'climb' && this.freed[s]! > 0.01) this.shakenArm(s); else if (this.loose(s)) this.danglingArm(s, dt); else { rig.solveBone(this.pose, ARM[s]!.upper); rig.solveBelow(this.pose, ARM[s]!.upper); } }
    }
    for (let i = 0; i < 4; i++) { planner.solve(i as LimbIndex, this.pose); this.mirror(i as LimbIndex); }
  }
  /** The rest of the animator, the sounds and the tests read hands and feet in one form. */
  private mirror(i: LimbIndex): void {
    const held = this.planner.limbs[i], limb = i < 2 ? this.hands[i as Side] : this.feet[(i - 2) as Side];
    limb.planted = held.state === Hold.Planted; limb.stepping = held.state === Hold.Moving; limb.progress = held.progress; limb.seen = true; limb.error.set(0, 0, 0);
    limb.contact.frame = held.frame; limb.contact.material = held.material; limb.contact.local.copy(held.point); limb.contact.localNormal.copy(held.normal); this.refresh(limb.contact);
    if (i < 2) { limb.weight = held.weight; limb.target.copy(this.rig.position[ARM[i as Side]!.hand]!); return; }
    const leg = LEG[i - 2]!; limb.weight = held.weight; limb.pitch = 0;
    limb.target.copy(this.rig.position[leg.toe]!); limb.normal.set(0, 1, 0).applyQuaternion(this.rig.rotation[leg.toe]!); limb.forward.set(0, 0, 1).applyQuaternion(this.rig.rotation[leg.toe]!);
  }

  private climbLimbs(dt: number): void {
    const c = this.body, rig = this.rig, normal = surface.copy(this.renderFacing).multiplyScalar(-1), up = this.renderUp, speed = c.climbVelocity.length();
    this.beginWishes();
    // Hands hang high at rest; on the move each hold is used from well above the shoulder to just below it.
    const moving = smoothstep(0.1, 0.6, speed), direction = travel.copy(c.climbVelocity); if (speed > 0.05) direction.multiplyScalar(smoothstep(0.05, 0.5, speed) / speed); else direction.set(0, 0, 0);
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, hand = this.planner.wishes[s], foot = this.planner.wishes[(2 + s) as LimbIndex];
      hand.active = !this.loose(s) && this.freed[s]! < 0.5;
      hand.home.copy(rig.position[ARM[s]!.upper]!).addScaledVector(up, lerp(0.32, 0.17, moving)).addScaledVector(across, sign * 0.035);
      hand.lead.copy(direction).multiplyScalar(0.29); hand.normal.copy(normal); hand.outward.copy(across).multiplyScalar(sign);
      hand.ahead.copy(up).addScaledVector(across, -sign * 0.16);
      hand.pole.copy(up).multiplyScalar(-0.75).addScaledVector(across, sign * 0.36).addScaledVector(normal, 0.72); // elbows hang down and back, not out
      foot.active = true;
      foot.home.copy(rig.position[LEG[s]!.thigh]!).addScaledVector(up, -0.56).addScaledVector(across, sign * 0.085);
      foot.lead.copy(direction).multiplyScalar(0.21); foot.normal.copy(normal); foot.outward.copy(across).multiplyScalar(sign);
      foot.ahead.copy(up).multiplyScalar(0.86).addScaledVector(across, sign * 0.32);
    }
    this.hold(dt, c.climbVelocity, 0.26, this.beat(), this.flung());
  }
  /** Caught out of the air: both hands go for the rock at once. */
  private flung(): boolean { const [left, right] = this.planner.limbs; return left.state !== Hold.Planted && right.state !== Hold.Planted && this.body.modeTime < 0.4 && this.body.handLoose < 0.05; }

  /** A hand that has lost its hold swings free before it is thrown back up. */
  private danglingArm(s: Side, _dt: number): void {
    const t = this.time * 6, i = ARM[s]!.upper * 3, sign = s ? -1 : 1, pose = this.pose;
    pose[i] = (30 + 34 * Math.sin(t)) * DEGREES; pose[i + 2] = sign * (58 + 18 * Math.cos(t * 0.8)) * DEGREES; pose[i + 3] = -(24 + 14 * Math.sin(t - 1)) * DEGREES;
    this.rig.solveBone(pose, ARM[s]!.upper); this.rig.solveBelow(pose, ARM[s]!.upper);
  }

  /** The arm that rests hangs from the shoulder and the hand is flicked until the blood is back in it. */
  private shakenArm(s: Side): void {
    const i = ARM[s]!, sign = s ? -1 : 1, pose = this.pose, t = this.restTime;
    const flick = smoothstep(0.35, 0.6, t) * (1 - smoothstep(1.3, 2.1, t)), beat = t * 34, sway = Math.sin(t * 2.1) * 3;
    pose[i.upper * 3] = (14 + sway + 5 * flick * Math.sin(beat - 1.2)) * DEGREES; pose[i.upper * 3 + 1] = 0; pose[i.upper * 3 + 2] = sign * 17 * DEGREES;
    pose[i.fore * 3] = -(20 + 11 * flick * Math.sin(beat)) * DEGREES; pose[i.fore * 3 + 1] = sign * 18 * flick * Math.sin(beat * 0.5) * DEGREES;
    pose[i.hand * 3] = 26 * flick * Math.sin(beat + 1.1) * DEGREES; pose[i.hand * 3 + 2] = -sign * 12 * DEGREES;
    this.rig.solveBone(pose, i.upper); this.rig.solveBelow(pose, i.upper);
  }

  /** The rock nearest to where a bent leg would put its toes. Looks again only for a foot that has to move. */
  private footingInHang(s: Side, wish: Wish): boolean {
    const c = this.body, frame = c.frame, holding = this.planner.limbs[(2 + s) as LimbIndex].state !== Hold.Free;
    if (a0.copy(c.legsVelocity).sub(c.frameVelocityNow).length() > (holding ? 6 : 4.5)) return false;
    toSimulation.identity(); if (frame) toSimulation.copy(this.matrixOf(frame)).invert().premultiply(frame.matrix);
    let found = false;
    for (const ahead of [0.12, 0.42, 0.62]) { // below the hip, or as far in front as a leg can brace itself
      a1.copy(this.rig.position[LEG[s]!.thigh]!).addScaledVector(this.renderUp, (s ? -0.56 : -0.46) + (ahead - 0.12) * 0.6).addScaledVector(this.renderFacing, ahead).addScaledVector(across, s ? -0.05 : 0.05);
      a2.copy(a1).applyMatrix4(toSimulation);
      if (this.world.closestSurface(a2, holding ? 0.6 : 0.48, hit) && hit.distance > 0 && hit.normal.y > -0.6 && hit.point.distanceTo(a3.copy(this.rig.position[LEG[s]!.thigh]!).applyMatrix4(toSimulation)) < LEG_REACH * 0.92) {
        if (hit.frame) hit.frame.velocityAt(hit.point, a0); else a0.set(0, 0, 0);
        if (a0.sub(c.legsVelocity).length() <= (holding ? 6 : 4.5)) { found = true; break; }
      }
    }
    if (!found) return false;
    toRender.copy(toSimulation).invert(); wish.home.copy(hit.point).applyMatrix4(toRender); wish.normal.copy(hit.normal).transformDirection(toRender);
    return true;
  }

  private hangLimbs(dt: number): void {
    const c = this.body, rig = this.rig; this.beginWishes();
    const anchor = this.anchor(holdPoint), normal = surface.copy(c.normalLocal); if (c.frame) normal.transformDirection(this.matrixOf(c.frame));
    if (c.ledge) { normal.copy(c.ledgeWall); across.crossVectors(WORLD_UP, a1.copy(c.ledgeWall).multiplyScalar(-1)).normalize(); }
    const speed = c.climbVelocity.length(), direction = travel.copy(c.climbVelocity); if (speed > 0.05) direction.multiplyScalar(smoothstep(0.05, 0.5, speed) / speed); else direction.set(0, 0, 0);
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, hand = this.planner.wishes[s], foot = this.planner.wishes[(2 + s) as LimbIndex];
      hand.active = !this.loose(s);
      hand.home.copy(anchor).addScaledVector(across, sign * (c.ledge ? 0.2 : 0.16)); hand.lead.copy(direction).multiplyScalar(0.15);
      hand.normal.copy(normal); hand.outward.copy(across).multiplyScalar(sign);
      if (c.ledge) {
        hand.edge = anchor.y; hand.ahead.copy(WORLD_UP);
        hand.pole.copy(c.ledgeWall).multiplyScalar(0.5).addScaledVector(WORLD_UP, -0.7).addScaledVector(across, sign * 0.7);
      } else {
        hand.ahead.copy(this.renderFacing).addScaledVector(across, -sign * 0.2);
        hand.pole.copy(this.renderFacing).multiplyScalar(-0.5).addScaledVector(across, sign * 0.8).addScaledVector(this.renderUp, -0.4);
      }
      foot.outward.copy(across).multiplyScalar(sign); foot.ahead.copy(WORLD_UP).addScaledVector(across, sign * 0.25);
      // Under a lip the feet find the wall. Elsewhere they look for whatever rock is near, and swing only when there is none or when they are thrown.
      if (!c.ledge) { foot.active = this.footingInHang(s, foot); continue; }
      foot.active = true;
      foot.home.copy(rig.position[LEG[s]!.thigh]!).addScaledVector(this.renderUp, s ? -0.62 : -0.5).addScaledVector(across, sign * 0.06); foot.lead.copy(direction).multiplyScalar(0.12);
      foot.normal.copy(normal);
    }
    this.hold(dt, c.climbVelocity, 0.3, this.beat(), this.flung());
  }

  /** Hands press on the edge and leave it when the body has passed; feet stay on the wall for as long as they reach. */
  private vaultLimbs(dt: number): void {
    const c = this.body, t = c.vaultProgress, mantling = c.vaultKind === 'mantle', lip = c.vaultKind === 'lip';
    const edge = c.vaultEdgeWorld(holdPoint);
    if (c.frame) { toRender.copy(this.matrixOf(c.frame)); edge.applyMatrix4(c.frame.inverse).applyMatrix4(toRender); }
    this.feetFree(dt, 'vault'); this.beginWishes();
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, hand = this.planner.wishes[s], foot = this.planner.wishes[(2 + s) as LimbIndex];
      hand.outward.copy(across).multiplyScalar(sign); foot.outward.copy(hand.outward);
      foot.active = t < 0.75; foot.normal.copy(this.renderFacing).multiplyScalar(-1);
      // Pulling up onto a top, the feet walk up the wall below it.
      foot.seek = mantling && t < 0.5; foot.home.copy(this.rig.position[LEG[s]!.thigh]!).addScaledVector(WORLD_UP, -0.5).addScaledVector(across, sign * 0.05); foot.ahead.copy(WORLD_UP).addScaledVector(across, sign * 0.25);
      if (lip) {
        hand.active = true; hand.seek = s === 0 || t > 0.45; hand.normal.copy(c.ledgeWall); hand.ahead.copy(this.renderUp);
        hand.home.copy(edge).addScaledVector(across, sign * (s === 0 ? 0.1 : 0.2)).addScaledVector(this.renderUp, s === 0 ? 0.1 : -0.04);
        hand.pole.copy(this.renderUp).multiplyScalar(-0.7).addScaledVector(across, sign * 0.7).addScaledVector(c.ledgeWall, 0.4);
        continue;
      }
      hand.active = (mantling || (c.vaultKind === 'vault' && s === 0 && !c.hurdling)) && t < (mantling ? 0.7 : 0.6); hand.seek = t < 0.45;
      hand.normal.copy(WORLD_UP); hand.ahead.copy(this.renderFacing).addScaledVector(across, sign * (mantling ? -0.3 : 0.4));
      hand.home.copy(edge).addScaledVector(across, sign * (mantling ? 0.23 : 0.2)).addScaledVector(this.renderFacing, 0.09);
      hand.pole.copy(this.renderFacing).multiplyScalar(-0.8).addScaledVector(across, sign * (mantling ? 0.7 : 0.3)).addScaledVector(WORLD_UP, mantling ? lerp(-0.5, 0.5, smoothstep(0.2, 0.5, t)) : 0.1);
    }
    a6b.copy(this.centre).sub(this.vaultCentre).divideScalar(Math.max(dt, 1e-3)); if (this.lastMode !== 'vault' || a6b.length() > 9) a6b.set(0, 0, 0); this.vaultCentre.copy(this.centre);
    this.hold(dt, a6b, 0.1, 0, t < 0.3 && !mantling);
  }

  // ---------------------------------------------------------------- drawing a stay

  private drawLimbs(dt: number): void {
    const c = this.body, rig = this.rig, axis = this.gripAxis, flat = smoothstep(0.55, 0.9, axis.y);
    // The grip is simulated; key and hands belong to the rock as it is drawn.
    this.grip.copy(c.drawGrip); axis.copy(c.drawAxis); if (c.frame) { a7.copy(this.matrixOf(c.frame)).multiply(c.frame.inverse); this.grip.applyMatrix4(a7); axis.transformDirection(a7); }
    this.beginWishes();
    // --- feet braced against the surface
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, foot = this.planner.wishes[(2 + s) as LimbIndex]; foot.active = true; foot.outward.copy(across).multiplyScalar(sign);
      if (c.drawStanding) {
        foot.home.copy(this.renderPosition).addScaledVector(across, sign * 0.2).addScaledVector(this.renderFacing, s === 0 ? 0.3 : -0.12); foot.normal.copy(WORLD_UP); foot.ahead.copy(this.renderFacing).addScaledVector(across, sign * 0.3);
      } else {
        foot.home.copy(this.centre).addScaledVector(this.renderUp, flat > 0.5 ? -0.6 : -0.5).addScaledVector(across, sign * 0.19).addScaledVector(this.renderFacing, flat > 0.5 ? (s ? -0.16 : 0.12) : 0.2);
        foot.normal.copy(axis); foot.ahead.copy(WORLD_UP); flatten(foot.ahead, axis); if (flat > 0.5 || foot.ahead.lengthSq() < 0.1) foot.ahead.copy(this.renderFacing); foot.ahead.normalize().addScaledVector(across, sign * 0.3);
      }
    }
    this.hold(dt, a6b.set(0, 0, 0), 0.2, 0, false);
    // --- hands on the key: hook through the ring, shaft towards the chest
    this.keyFromGrip();
    if (this.lastMode !== 'draw') this.onKey = 0; this.onKey = lerp(this.onKey, 1, approach(12, dt));
    for (const s of [0, 1] as const) {
      const sign = s ? -1 : 1, hand = this.hands[s]; hand.planted = true; hand.seen = true; hand.stepping = false; hand.weight = this.onKey;
      a1.set(0, KEY_HANDS[s], 0).applyQuaternion(this.gripRotation).add(this.gripPosition);
      hand.target.copy(a1);
      fingersA.copy(across).multiplyScalar(-sign); // knuckles across the shaft
      a2.set(0, 1, 0).applyQuaternion(this.gripRotation); basisUp.crossVectors(fingersA, a2).normalize(); if (basisUp.dot(this.renderUp) < 0) basisUp.multiplyScalar(-1);
      poleA.copy(across).multiplyScalar(sign * 0.8).addScaledVector(this.renderUp, -0.8).addScaledVector(this.renderFacing, -0.3);
      this.setArm(s, targetA.copy(a1), basisUp, fingersA, poleA, this.onKey, 0.075, 0.028);
    }
    void rig;
  }
  private onKey = 0; private readonly vaultCentre = new Vector3();

  private readonly shaftLocal = new Vector3(0, 1, 0); private readonly grip = new Vector3(); private readonly gripAxis = new Vector3();
  private readonly gripPosition = new Vector3(); private readonly gripRotation = new Quaternion();
  private keyFromGrip(): void {
    const chest = this.rig.position[B.spine2]!;
    a1.copy(this.grip).sub(chest); // from the chest to the ring
    a1.normalize().addScaledVector(this.gripAxis, -0.35).normalize();
    // The shaft passes beside the right ear: turned about the ring until hood and wood both have room.
    a3.copy(this.rig.position[B.head]!).addScaledVector(a5.set(0, 1, 0).applyQuaternion(this.rig.rotation[B.head]!), 0.09).sub(this.grip);
    for (let turn = 0; turn < 3; turn++) {
      const along = clamp(-a3.dot(a1), 0, KEY_REACH); a5.copy(a1).multiplyScalar(-along).sub(a3); // from the head to the nearest place on the shaft
      const beside = -a5.dot(across), apart = Math.sqrt(Math.max(0, a5.lengthSq() - beside * beside)), wanted = Math.sqrt(Math.max(0, HOOD_ROOM * HOOD_ROOM - apart * apart));
      // Fades out where the shaft is well in front of the face or behind the hood: a rule with a border would make the key snap there.
      const push = Math.max(0, wanted * 1.03 - beside) * (1 - smoothstep(HOOD_ROOM, HOOD_ROOM * 2, apart)) * smoothstep(0.02, 0.2, along);
      a1.addScaledVector(across, push / Math.max(along, 0.1)).normalize(); // the lower end goes to the right, so the direction towards the ring leans left
    }
    // The hook turns about its ring no faster than arms can swing it, seen from the rock: with the chest close to the ring its direction changes at a touch.
    const frame = this.body.frame; if (frame) a7.copy(this.matrixOf(frame)); else a7.identity();
    if (this.lastMode === 'draw') {
      a5.copy(this.shaftLocal).transformDirection(a7); const angle = a5.angleTo(a1), most = SHAFT_TURN * this.frameTime;
      if (angle > most) { a3.crossVectors(a5, a1); if (a3.lengthSq() < 1e-6) a3.copy(across); a1.copy(a5.applyAxisAngle(a3.normalize(), most)); }
    }
    this.shaftLocal.copy(a1).transformDirection(a7.invert());
    basisY.copy(a1); basisX.copy(this.gripAxis).multiplyScalar(-1); basisX.addScaledVector(basisY, -basisX.dot(basisY)); if (basisX.lengthSq() < 1e-4) basisX.copy(this.renderUp).addScaledVector(basisY, -this.renderUp.dot(basisY)); basisX.normalize();
    basisZ.crossVectors(basisX, basisY);
    this.gripRotation.setFromRotationMatrix(a7.makeBasis(basisX, basisY, basisZ));
    this.gripPosition.set(-0.07, -0.57, 0).applyQuaternion(this.gripRotation).add(this.grip);
    // Until the body has arrived the key is in the raised hands, not on the stay: they carry the hook up to it.
    const arriving = 1 - smoothstep(0.6, 0.9, this.body.modeTime); if (arriving <= 0) return;
    for (let round = 0; round < 3; round++) {
      let missing = 0;
      for (const s of [0, 1] as const) {
        a1.set(0, KEY_HANDS[s], 0).applyQuaternion(this.gripRotation).add(this.gripPosition); a3.copy(this.rig.position[ARM[s]!.upper]!).sub(a1);
        const short = a3.length() - ARM_REACH * 0.93; if (short > missing) { missing = short; a5.copy(a3).normalize(); }
      }
      if (missing <= 0) break; this.gripPosition.addScaledVector(a5, missing * arriving);
    }
  }
  /** The key rides on the back and swings into the hands to draw a stay. */
  private placeKey(dt: number): void {
    this.keyInHands = lerp(this.keyInHands, this.body.mode === 'draw' ? 1 : 0, approach(this.body.mode === 'draw' ? 18 : 11, dt));
    const spine = B.spine3;
    a1.set(0.03, -0.03, -0.212).applyQuaternion(this.rig.rotation[spine]!).add(this.rig.position[spine]!);
    q1.copy(this.rig.rotation[spine]!).multiply(KEY_ON_BACK);
    if (this.keyInHands > 0.002 && this.body.mode === 'draw') { a1.lerp(this.gripPosition, this.keyInHands); q1.slerp(this.gripRotation, this.keyInHands); }
    else if (this.keyInHands > 0.002) { a1.lerp(this.keyPosition, this.keyInHands * 0.8); q1.slerp(this.keyRotation, this.keyInHands * 0.8); }
    this.keyPosition.copy(a1); this.keyRotation.copy(q1);
  }
}

const AXIS_X = new Vector3(1, 0, 0);
/** Seconds on moss before the first arm lets go, and between one arm and the other. */
const REST_AFTER = 0.8, REST_SWAP = 3.6;
/** Modes in which hands or feet hold the rock. */
const HOLDING: ReadonlySet<PlayerMode> = new Set(['climb', 'hang', 'vault', 'draw']);
const a7 = new Matrix4(), q2 = new Quaternion();
const a5b = new Vector3(), a6b = new Vector3(), basisX = new Vector3(), basisY = new Vector3(), basisZ = new Vector3(), basisUp = new Vector3();
const surface = new Vector3(), across = new Vector3(), travel = new Vector3(), homeA = new Vector3(), homeB = new Vector3(), holdPoint = new Vector3();
const poleA = new Vector3(), poleB = new Vector3(), fingersA = new Vector3(), targetA = new Vector3();
/** Diagonal, hook over the right shoulder. */
const KEY_ON_BACK = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.62).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.25));
const HURDLE_LEFT = [{ at: 0, pose: P.HURDLE_RISE }, { at: 0.12, pose: P.HURDLE_RISE }, { at: 0.5, pose: P.HURDLE_OVER }, { at: 0.92, pose: P.HURDLE_DOWN }, { at: 1, pose: P.HURDLE_DOWN }];
const HURDLE_RIGHT = HURDLE_LEFT.map(({ at, pose }) => ({ at, pose: P.sided(pose, 0, createPose()) }));
const MANTLE = [
  { at: 0, pose: P.LEDGE_HANG }, { at: 0.28, pose: P.MANTLE_PULL }, { at: 0.56, pose: P.MANTLE_PRESS }, { at: 0.8, pose: P.MANTLE_STEP }, { at: 1, pose: P.CROUCH },
];
const soft = (bone: BoneName, frequency: number, damping: number, lead = 1) => ({ bone: B[bone], frequency, damping, lead, arm: /Arm|forearm|hand/.test(bone) });
const SOFT = [
  soft('spine2', 7, 0.7), soft('spine3', 6.5, 0.65), soft('neck', 6, 0.6), soft('head', 5.5, 0.6),
  soft('clavicleL', 7, 0.6), soft('clavicleR', 7, 0.6), soft('upperArmL', 6, 0.55), soft('upperArmR', 6, 0.55),
  soft('forearmL', 5, 0.5), soft('forearmR', 5, 0.5), soft('handL', 4.5, 0.45), soft('handR', 4.5, 0.45),
];
