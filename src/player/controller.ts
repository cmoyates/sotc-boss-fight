/**
 * The simulated body: a small vehicle driven by InputFrame + PhysicsWorld at 120 Hz. It knows nothing about animation; the
 * animator reads its public state. Everything that touches a moving thing is stored in that thing's local space and carried
 * by its exact matrix each step, so holding on never drifts.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { EventBus, InputFrame, MovingFrame, PhysicsWorld, PlayerMode, SurfaceHit, SurfaceMaterial } from '../contracts';
import { copyHit, makeHit } from '../physics/world';
import { BALL, Crawler } from './crawl';
import { DEGREES, WORLD_UP, approach, clamp, flatten, lerp, saturate, smoothstep } from './math';
import type { PlayerParams } from './params';

export interface Stay {
  name: string;
  frame: MovingFrame | null;
  localPosition: Vector3;
  /** Unit, points out of the body: the way the spike travels. */
  localDirection: Vector3;
  length: number;
  progress: number;
}

export type VaultKind = 'vault' | 'mantle' | 'step' | 'lip';
/** Finer-grained description of what the body is doing in the air, for animation. */
/** Seconds of pushing without moving, and of moving without getting anywhere, before the climber looks for another way. */
/** Shortest time in a mode before a voluntary change to the next, in seconds: anything briefer reads as a twitch. */
const SETTLE = 0.16;
const STALL_PATIENCE = 0.35, DETOUR_PATIENCE = 1.5;
/** Where the hook takes the shaft, measured out from the wall, and how thick the shaft is there. */
const DRAW_REACH_OUT = 0.95, SHAFT = 0.27;
export type AirKind = 'jump' | 'fall' | 'scramble' | 'wallJump' | 'leap' | 'thrown';

/** Pelvis height above the feet: the point the body pivots about. */
export const CENTRE = 0.97;
/** Hanging pendulum: hands to chest, chest to lower legs; the chest mass sits this far above the pelvis. */
export const UPPER_LINK = 0.76, LOWER_LINK = 0.9, CHEST_ABOVE_CENTRE = 0.28;

const v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3();
const forwardScratch = new Vector3(), sideScratch = new Vector3(), frameVelocity = new Vector3(), relative = new Vector3();
const contactPoint = new Vector3(), contactNormal = new Vector3(), pendulumHold = new Vector3(), centreScratch = new Vector3();
const seedChest = new Vector3(), seedLegs = new Vector3();
const headScratch = new Vector3(), oldNormal = new Vector3();
const carry = new Matrix4(), inversePrevious = new Matrix4();
const turn = new Quaternion(), prone = new Quaternion();
const rayHit = makeHit(), rayHit2 = makeHit(), nearHit = makeHit(), probeHit = makeHit();
/** Seconds a hang lasts at least, so that uneven rock does not have the climber change their mind three times a second. */
const LINGER = 0.4;
const hangingWay = new Vector3(), clearFrom = new Vector3(), clearWay = new Vector3(), wallBefore = new Vector3(), savedAnchor = new Vector3(), climbUp = new Vector3(), swing = new Vector3();
/** Heights on the body that follow the way of a mantle. */
const CLEAR_AT = [0.95, 1.35] as const, END_ROOM = [[0.95, 0.05], [1.35, -0.1]] as const;
/** Metres by which rock pushes a hanging body per solver round, and metres per second it may gain by it in one step. */
/** Heights along the body and the room each needs while it goes over an edge, and how fast it can be pushed aside, in m/s. */
const BODY_ROOM = [[0.95, 0.15], [1.25, 0.2], [1.6, 0.17]] as const, VAULT_GIVE = 4;
const SQUEEZE = 0.012, SQUEEZED_SPEED = 0.6;
/** A body that lies flat (its up vector this level) beside or above its hold for this many seconds does not hang: it is swung under the hold, or climbs where there is no room. */
const LYING = 0.3, LYING_TIME = 0.25;
const DOWN = new Vector3(0, -1, 0);
const ball = new Vector3(), goal = new Vector3(), way = new Vector3(), wantedWay = new Vector3();
const launch = new Vector3(), exit = new Vector3(), lip = new Vector3(), beyond = new Vector3();

export class PlayerController {
  // ---- body state, world space
  readonly position = new Vector3();
  readonly previousPosition = new Vector3();
  readonly velocity = new Vector3();
  readonly relativeVelocity = new Vector3();
  readonly facing = new Vector3(0, 0, -1);
  readonly up = new Vector3(0, 1, 0);
  readonly previousUp = new Vector3(0, 1, 0);
  readonly previousFacing = new Vector3(0, 0, -1);
  mode: PlayerMode = 'air';
  previousMode: PlayerMode = 'air';
  modeTime = 0;
  /** Where the stick points in the world, length 0..1. */
  readonly wish = new Vector3();
  time = 0;

  // ---- support
  readonly supportHit = makeHit();
  hasSupport = false;
  readonly groundNormal = new Vector3(0, 1, 0);
  frame: MovingFrame | null = null;
  readonly frameVelocityNow = new Vector3();
  private readonly frameVelocityBefore = new Vector3();
  private frameTracked: MovingFrame | null = null;
  /** Filtered acceleration of the thing we are attached to, and its rotation speed. */
  readonly frameAcceleration = new Vector3();
  frameSpin = 0;
  /** 0..1: how hard it is to keep standing. */
  unsteady = 0;
  /** 0..1: crouched on a moving surface with a hand down. */
  bracing = 0;
  crouch = 0;
  waterDepth = 0;
  heightAboveGround = 0;

  // ---- things the animator reacts to: counters only ever increase
  landings = 0; landingImpact = 0; landedRolling = false;
  jumps = 0; grabs = 0; lastGrabOneHanded = false; heaves = 0; hits = 0;
  readonly lastHitDirection = new Vector3();
  /** Seconds until predicted ground contact while airborne, or Infinity. */
  timeToLand = Infinity;
  readonly landingNormal = new Vector3(0, 1, 0);
  airKind: AirKind = 'fall';
  /** Skidding against the current velocity before pushing off the other way. */
  skid = 0;

  private readonly magnet = new Vector3(); private magnetSpent = 0;
  private readonly launches = Array.from({ length: 12 }, () => new Vector3()); private launchCount = 0; private launchNext = 0;

  // ---- roll and vault
  rollProgress = 0; rollDuration = 0.6;
  readonly rollDirection = new Vector3(0, 0, -1);
  vaultKind: VaultKind = 'vault';
  vaultProgress = 0; vaultDuration = 0.4; vaultHeight = 1;
  private readonly vaultStart = new Vector3(); private readonly vaultEdge = new Vector3(); private readonly vaultEnd = new Vector3();
  private vaultFrame: MovingFrame | null = null;
  private readonly vaultExitVelocity = new Vector3();
  /** Going round a lip: the path swings out through this point, and may end holding the face above. */
  private readonly vaultVia = new Vector3(); private vaultRound = false; private vaultCatch = false; private readonly vaultFace = new Vector3();

  // ---- climbing (local to `frame`)
  readonly anchorLocal = new Vector3(); readonly normalLocal = new Vector3(); readonly upLocal = new Vector3();
  standoffNow = 0.3;
  /** World-space climbing velocity relative to the surface. */
  readonly climbVelocity = new Vector3();
  /** Distance wheel for climbing; one unit is one hand reach. */
  climbPhase = 0;
  climbGrip = 1;
  climbMaterial: SurfaceMaterial = 'stone';
  stamina = 1; strain = 0;
  /** 0 = both hands hold, 1 = one hand is swinging free. */
  handLoose = 0;
  /** 0..1: how violently the hold moves. Climbing fades out with it. */
  shaken = 0;
  /** 0..1: pressed flat and holding on, because the stick is left alone. Holds far more than a climber who keeps reaching. */
  braced = 0;
  /** Seconds of reaching for the next hold while being shaken; too many and a hand slips. */
  private overreaching = 0;
  private steepTime = 0;
  private airStill = 0; private wedges = 0; private lastWedge = -99;
  looseHand: 'L' | 'R' = 'R';
  private loadFiltered = 0; private overloadTime = 0; private regrabDelay = 0; private slippedAt = -1;

  // ---- hanging: two-link pendulum in world space
  readonly chest = new Vector3(); readonly legs = new Vector3();
  readonly chestVelocity = new Vector3(); readonly legsVelocity = new Vector3();
  ledge = false;
  /** Horizontal, out of the wall below a held ledge. */
  readonly ledgeWall = new Vector3();
  /** Seconds of pushing along an underside without getting anywhere. */
  private stalled = 0; private readonly climbMark = new Vector3();
  /** Where the climber is really attached: a ball resting on the surface, local to `frame`. The hands reach from there. */
  private readonly ballLocal = new Vector3();
  private readonly crawler: Crawler;
  /** Velocity over the ground, smoothed over a few tenths of a second. */
  private readonly headway = new Vector3();
  private fruitless = 0; private pushing = 0; private wandered = 0; private readonly wanderMark = new Vector3(); private wanderFrame: MovingFrame | null = null;
  /** A way round an obstacle, kept to for a while once found. Local to `frame`. */
  private readonly detour = new Vector3(); private detourTime = 0; private overhangTime = 0; private overhangLeads = false; private overhangRoom = true; private lyingTime = 0;
  private readonly ledgeWallLocal = new Vector3();

  // ---- tumble
  readonly tumbleSpin = new Vector3(); readonly tumbleRotation = new Quaternion();
  private restTime = 0;
  /** After a fall that would have killed anyone else: seconds still to lie, and how far the body has got up from lying (0..1). */
  private stunned = 0; lying = 0; gettingUp = 0;

  // ---- drawing a stay
  stays: Stay[] = [];
  drawing: Stay | null = null;
  drawPulsePhase = 0;
  /** 0..1 effort within the current heave. */
  drawEffort = 0;
  /** World position of the head of the spike, where the hands go, and the direction it travels. */
  readonly drawGrip = new Vector3();
  readonly drawAxis = new Vector3();
  onDraw: (name: string, delta: number) => void = () => {};

  /** Visual-only correction for discontinuities such as stair steps; decays in the renderer. */
  readonly smoothing = new Vector3();
  /** The correction as it stood before the latest step. It is interpolated like the position it corrects. */
  readonly previousSmoothing = new Vector3();

  private airTime = 0; private jumpBuffered = 0; private slideBuffered = 0;
  private jumpWasDown = false; private slideWasDown = false; private gripWasDown = false;
  private jumpHeld = false; private rising = false; private scrambles = 0; private slideCooldown = 0; private ledgeCooldown = 0;
  private slideStuck = 0; private slideWedged = 0; private tumbleStill = 0; private wasInWater = false; private standCheck = 0; private standing = true; private surroundingsTick = 0;
  private catchSide: 'L' | 'R' = 'L';
  private input: InputFrame = {
    moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: false, slide: false, sprint: false, focus: false, interact: false,
  };
  private readonly cameraForward = new Vector3(); private readonly cameraRight = new Vector3();

  constructor(readonly world: PhysicsWorld, readonly events: EventBus, readonly params: PlayerParams) {
    this.crawler = new Crawler(world, params.minimumGrip);
  }

  // ================================================================ step

  step(dt: number, input: InputFrame, cameraYaw: number): void {
    this.time += dt; this.modeTime += dt;
    this.input = input; this.previousSmoothing.copy(this.smoothing);
    this.previousPosition.copy(this.position); this.previousUp.copy(this.up); this.previousFacing.copy(this.facing);
    this.cameraForward.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    this.cameraRight.set(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));
    this.wish.set(0, 0, 0).addScaledVector(this.cameraRight, input.moveX).addScaledVector(this.cameraForward, input.moveY);
    if (this.wish.lengthSq() > 1) this.wish.normalize();

    const jumpPressed = input.jump && !this.jumpWasDown, slidePressed = input.slide && !this.slideWasDown;
    this.jumpWasDown = input.jump; this.slideWasDown = input.slide;
    // A jump asked for during a move that cannot be interrupted waits for it to end.
    const committed = this.mode === 'roll' || this.mode === 'vault';
    this.jumpBuffered = jumpPressed ? this.params.jumpBuffer : committed ? this.jumpBuffered : Math.max(0, this.jumpBuffered - dt);
    this.slideBuffered = slidePressed ? this.params.rollWindow : Math.max(0, this.slideBuffered - dt);
    this.regrabDelay = Math.max(0, this.regrabDelay - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.ledgeCooldown = Math.max(0, this.ledgeCooldown - dt);
    if (!input.jump) this.jumpHeld = false;

    switch (this.mode) {
      case 'ground': case 'swim': this.stepGround(dt); break;
      case 'slide': this.stepSlide(dt); break;
      case 'roll': this.stepRoll(dt); break;
      case 'air': this.stepAir(dt); break;
      case 'climb': this.stepClimb(dt); break;
      case 'hang': this.stepHang(dt); break;
      case 'vault': this.stepVault(dt); break;
      case 'tumble': this.stepTumble(dt); break;
      case 'draw': this.stepDraw(dt); break;
      case 'dead': break;
    }
    this.gripWasDown = input.grip;
    this.checkSqueeze(dt);
    this.updateStamina(dt);
    this.updateSurroundings(dt);
    this.guard();
  }

  private setMode(mode: PlayerMode): void {
    if (mode === this.mode) return;
    if (this.mode === 'slide' || mode === 'slide') {
      this.events.emit('player/slide', { position: this.position, material: this.supportHit.material, active: mode === 'slide' });
    }
    this.previousMode = this.mode; this.mode = mode; this.modeTime = 0;
    this.heldBack = 0; this.footing = 0; // what the drawn limbs said belongs to the mode before
    if (mode !== 'ground') this.skid = 0;
    this.airStill = 0; if (mode !== 'climb' && mode !== 'hang' && mode !== 'draw') { this.shaken = 0; this.braced = 0; }
    if (mode === 'air' || mode === 'tumble') { this.airTime = 0; this.hasSupport = false; this.frame = null; this.climbVelocity.set(0, 0, 0); }
    if (mode === 'ground' || mode === 'slide' || mode === 'roll') { this.scrambles = 0; this.handLoose = 0; }
  }

  /** Last line of defence: bad numbers must never leave the player. */
  private guard(): void {
    const p = this.position, v = this.velocity;
    if (Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z + this.up.x + this.facing.x)) return;
    p.copy(this.previousPosition); v.set(0, 0, 0); this.up.set(0, 1, 0); this.facing.set(0, 0, -1);
    this.setMode('air');
  }

  teleport(position: Vector3, yaw: number): void {
    this.setMode('air'); this.airKind = 'fall'; this.airTime = 1;
    this.position.copy(position); this.velocity.set(0, 0, 0); this.relativeVelocity.set(0, 0, 0);
    this.facing.set(-Math.sin(yaw), 0, -Math.cos(yaw)); this.up.set(0, 1, 0);
    this.smoothing.set(0, 0, 0); this.previousSmoothing.set(0, 0, 0); this.squeezeTime = 0; this.stalled = 0; this.fruitless = 0; this.refusedLast = -10; this.lyingTime = 0; this.heldBack = 0; this.footing = 0; this.stamina = 1; this.strain = 0; this.drawing = null; this.ledge = false; this.unsteady = 0; this.crouch = 0;
    if (this.probeGround(0.6)) {
      this.position.copy(rayHit.point); this.takeSupport(); this.setMode('ground');
      this.trackFrame(1 / 120, rayHit.point); this.velocity.copy(this.frameVelocityNow);
    }
    this.previousPosition.copy(this.position); this.previousUp.copy(this.up); this.previousFacing.copy(this.facing);
  }

  applyImpulse(impulse: Vector3): void {
    const strength = impulse.length();
    if (strength < 1e-6) return;
    this.velocity.add(impulse);
    this.hits++; this.lastHitDirection.copy(impulse).divideScalar(strength);
    this.unsteady = Math.max(this.unsteady, saturate(strength / 6));
    if (strength > 7.5) { this.enterTumble(); return; }
    if (this.mode === 'climb' || this.mode === 'hang') {
      this.chestVelocity.add(impulse); this.legsVelocity.add(impulse);
      this.loadFiltered += strength * 3.5;
    } else if ((this.mode === 'ground' || this.mode === 'slide') && impulse.y > 2) this.leaveGround();
  }

  // ================================================================ frames

  /** Moves the body exactly with the rigid frame since the last step, and measures how that frame accelerates here. */
  private carryWithFrame(dt: number): void {
    const frame = this.frame;
    if (frame) {
      carry.multiplyMatrices(frame.matrix, inversePrevious.copy(frame.previousMatrix).invert());
      this.position.applyMatrix4(carry);
      this.supportHit.point.applyMatrix4(carry);
      this.groundNormal.transformDirection(carry);
      this.facing.transformDirection(carry);
    }
    this.trackFrame(dt, this.supportHit.point);
  }
  private trackFrame(dt: number, at: Vector3): void {
    const frame = this.frame;
    if (frame) frame.velocityAt(at, this.frameVelocityNow); else this.frameVelocityNow.set(0, 0, 0);
    if (frame !== this.frameTracked) {
      this.frameTracked = frame; this.frameVelocityBefore.copy(this.frameVelocityNow); this.frameAcceleration.multiplyScalar(0.3);
      this.launchCount = 0; this.launchNext = 0;
    }
    if (frame) {
      this.launches[this.launchNext]!.copy(this.frameVelocityNow);
      this.launchNext = (this.launchNext + 1) % this.launches.length; this.launchCount = Math.min(this.launchCount + 1, this.launches.length);
    }
    v0.copy(this.frameVelocityNow).sub(this.frameVelocityBefore).divideScalar(dt);
    if (v0.lengthSq() > 160000) v0.setLength(400);
    this.frameAcceleration.lerp(v0, approach(22, dt));
    this.frameVelocityBefore.copy(this.frameVelocityNow);
    this.frameSpin = lerp(this.frameSpin, frame ? frame.angularVelocity.length() : 0, approach(10, dt));
  }
  private static hitVelocity(hit: SurfaceHit, out: Vector3): Vector3 {
    return hit.frame ? hit.frame.velocityAt(hit.point, out) : out.set(0, 0, 0);
  }

  // ================================================================ ground probing and collision

  /** Finds the floor under the body. Result in rayHit; the normal is a fitted slope rather than one noisy triangle. */
  private probeGround(below: number): boolean {
    const above = 0.62, radius = 0.17, distance = above + below;
    v0.copy(this.position).addScaledVector(WORLD_UP, above);
    const centre = this.world.raycast(v0, DOWN, distance, rayHit);
    forwardScratch.set(this.facing.x, 0, this.facing.z);
    if (forwardScratch.lengthSq() < 1e-6) forwardScratch.set(0, 0, 1); else forwardScratch.normalize();
    sideScratch.crossVectors(WORLD_UP, forwardScratch);
    let sides = 0, bestHeight = -Infinity;
    let front = NaN, back = NaN, left = NaN, right = NaN;
    const normalSum = v3.set(0, 0, 0);
    for (let i = 0; i < 4; i++) {
      v1.copy(v0).addScaledVector(i < 2 ? forwardScratch : sideScratch, i % 2 ? -radius : radius);
      if (!this.world.raycast(v1, DOWN, distance, rayHit2)) continue;
      sides++;
      const height = rayHit2.point.y;
      if (i === 0) front = height; else if (i === 1) back = height; else if (i === 2) left = height; else right = height;
      normalSum.add(rayHit2.normal);
      if (height > bestHeight) { bestHeight = height; if (!centre) copyHit(rayHit2, nearHit); }
    }
    if (!centre) {
      if (sides < 2) return false;
      copyHit(nearHit, rayHit);
      rayHit.point.set(this.position.x, bestHeight, this.position.z);
    }
    normalSum.addScaledVector(rayHit.normal, 2).normalize();
    // The slope fitted to four heights spikes on stairs and rubble, so trust it only when it agrees with the faces.
    const forwardGrade = (front - back) / (2 * radius), sideGrade = (left - right) / (2 * radius);
    if (!Number.isNaN(forwardGrade + sideGrade)) {
      v2.copy(WORLD_UP).addScaledVector(forwardScratch, -forwardGrade).addScaledVector(sideScratch, -sideGrade).normalize();
      if (v2.dot(normalSum) > 0.93) normalSum.lerp(v2, 0.6).normalize();
    }
    rayHit.normal.copy(normalSum);
    return true;
  }

  /** Adopts rayHit as the support. */
  private takeSupport(): void {
    copyHit(rayHit, this.supportHit);
    this.groundNormal.copy(rayHit.normal);
    this.hasSupport = true;
    this.frame = rayHit.frame;
  }

  /** Pushes the capsule out of everything and removes inward velocity. Returns the hardest impact speed. */
  private collideBody(low: number, high: number, radius: number): number {
    let impact = 0;
    const count = high - low > radius * 1.6 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const height = low + ((high - low) * i) / (count - 1);
      for (let iteration = 0; iteration < 2; iteration++) {
        v0.copy(this.position).addScaledVector(WORLD_UP, height);
        const contacts = this.world.sphereContacts(v0, radius, 0.02);
        let moved = false;
        for (let c = 0; c < contacts.count; c++) {
          const hit = contacts.hits[c]!;
          if (hit.distance > 0) continue;
          // Floors belong to the ground probe, which handles steps smoothly.
          if (i === 0 && hit.normal.y > 0.7 && hit.distance > -0.12) continue;
          const depth = Math.min(-hit.distance, 0.6);
          this.position.addScaledVector(hit.normal, depth);
          PlayerController.hitVelocity(hit, v1);
          const inward = v2.copy(this.velocity).sub(v1).dot(hit.normal);
          if (inward < 0) {
            this.velocity.addScaledVector(hit.normal, -inward);
            if (-inward > impact) { impact = -inward; contactPoint.copy(hit.point); contactNormal.copy(hit.normal); }
          }
          moved = true;
          for (let later = c + 1; later < contacts.count; later++) {
            const next = contacts.hits[later]!;
            next.distance += depth * hit.normal.dot(next.normal);
          }
        }
        if (!moved) break;
      }
    }
    return impact;
  }

  private canStand(): boolean {
    if (this.crouch < 0.2 && !this.input.slide) return true;
    if (--this.standCheck <= 0) {
      this.standCheck = 8;
      v0.copy(this.position).addScaledVector(WORLD_UP, 0.5);
      this.standing = !this.world.raycast(v0, WORLD_UP, this.params.height - 0.5, rayHit2);
    }
    return this.standing;
  }

  /** Moves the body with this.velocity taken as relative to the ground, colliding with walls. */
  private integrateOverGround(dt: number, low: number, high: number): void {
    const pieces = Math.min(6, Math.max(1, Math.ceil((this.velocity.length() * dt) / 0.16)));
    this.velocity.add(this.frameVelocityNow); // collisions work in world velocities
    for (let i = 0; i < pieces; i++) {
      v0.copy(this.velocity).sub(this.frameVelocityNow);
      this.position.addScaledVector(v0, dt / pieces);
      const impact = this.collideBody(low, high, this.params.radius);
      if (impact > 13 && contactNormal.y < 0.6) { this.hurt(impact, contactPoint); this.enterTumble(); return; }
    }
    this.velocity.sub(this.frameVelocityNow);
  }

  /** Follows the floor, or decides that the body has left it. Expects this.velocity relative to the ground. */
  private finishGrounded(dt: number, speed: number): void {
    if (this.mode === 'tumble') return;
    const p = this.params, before = this.position.y;
    oldNormal.copy(this.groundNormal);
    const fast = speed > 6.5;
    if (this.probeGround(p.snapDistance * (this.frame && this.input.grip ? 1.7 : 1) + speed * dt)) { // on a rough back, one keeps to it
      const gap = before - rayHit.point.y, agreement = rayHit.normal.dot(oldNormal);
      // A crest throws you when the ground falls away faster than gravity can follow.
      const separation = this.velocity.dot(rayHit.normal);
      const launches = fast && gap > 0.012 && separation > (this.mode === 'slide' ? 1.6 : 2.1) && agreement < 0.995;
      // A floor dropping away faster than free fall leaves us behind unless we hold on.
      const dropping = this.frame !== null && rayHit.frame === this.frame && !this.input.grip
        && this.frameAcceleration.y < -p.gravity * 1.7 && this.frameVelocityNow.y < -2;
      if (!launches && !dropping && -gap < p.stepHeight + 0.2 && rayHit.normal.y > 0.16) {
        const changed = rayHit.frame !== this.frame;
        copyHit(rayHit, this.supportHit);
        this.frame = rayHit.frame;
        if (changed) {
          v1.copy(this.velocity).add(this.frameVelocityNow);
          this.trackFrame(dt, rayHit.point);
          this.velocity.copy(v1).sub(this.frameVelocityNow);
        }
        this.groundNormal.lerp(rayHit.normal, approach(28, dt)).normalize();
        this.position.y = rayHit.point.y;
        // Stair-like jumps are hidden from the eye, not from the simulation.
        const allowance = speed * dt * 1.2 + 0.004;
        if (Math.abs(gap) > allowance) this.smoothing.y += gap - Math.sign(gap) * allowance;
        relative.copy(this.velocity);
        const kept = relative.length();
        flatten(relative, this.groundNormal);
        // Curved ground redirects speed instead of eating it.
        const after = relative.length();
        if (after > 0.01 && fast && agreement > 0.8) relative.multiplyScalar(lerp(1, kept / after, 0.92));
        this.relativeVelocity.copy(relative);
        this.velocity.copy(relative).add(this.frameVelocityNow);
        this.hasSupport = true;
        this.up.lerp(WORLD_UP, approach(16, dt)).normalize();
        return;
      }
    }
    this.position.y = before;
    this.relativeVelocity.copy(this.velocity);
    this.velocity.add(this.frameVelocityNow);
    if (this.frame && this.input.grip && this.previousMode === 'vault' && this.modeTime < 0.4) {
      // Hoisted onto a narrow ledge: stop at its far edge before deciding to go down the other side.
      this.position.copy(this.previousPosition).addScaledVector(this.frameVelocityNow, dt); this.velocity.copy(this.frameVelocityNow); this.relativeVelocity.set(0, 0, 0); this.hasSupport = true; return;
    }
    if (this.frame && this.input.grip && this.stamina > 0.04 && this.catchEdge()) return;
    this.leaveGround();
  }
  /** Holding on means holding on: stepping over an edge with the grip held ends with the hands on the face below it, not in the air. */
  private catchEdge(): boolean {
    const walkable = Math.cos((this.params.walkableDegrees - 1) * DEGREES), ahead = v1.copy(this.relativeVelocity).setY(0);
    if (ahead.lengthSq() < 0.04) ahead.copy(this.facing).setY(0); ahead.normalize();
    for (const drop of [0.5, 0.95, 0.15]) {
      v2.copy(this.position).addScaledVector(ahead, 0.4); v2.y -= drop;
      if (!this.world.closestSurface(v2, 1.05, nearHit) || nearHit.frame === null || nearHit.grip <= this.params.minimumGrip || nearHit.normal.y > walkable || nearHit.normal.y < -0.6) continue;
      this.attach(nearHit, this.relativeVelocity.length() > 5.5); return true;
    }
    return false;
  }

  private leaveGround(): void { this.regrabDelay = Math.max(this.regrabDelay, SETTLE); this.setMode('air'); this.airKind = 'fall'; this.rising = false; }

  // ================================================================ ground

  private stepGround(dt: number): void {
    const p = this.params;
    this.carryWithFrame(dt);
    const normal = this.groundNormal;
    relative.copy(this.velocity).sub(this.frameVelocityNow);
    flatten(relative, normal);

    const steep = normal.y < Math.cos(p.walkableDegrees * DEGREES);
    if (this.input.grip && this.regrabDelay <= 0) {
      const stay = this.findStay();
      if (stay) { this.enterDraw(stay); return; }
      // Pushing against something without getting anywhere counts as wanting to climb it.
      // It is headway that counts, not speed: wedged between two toes one is thrown to and fro all the time.
      this.headway.lerp(relative, approach(6, dt));
      this.pushing = this.wish.lengthSq() > 0.1 && this.headway.dot(this.wish) / this.wish.length() < 0.6 && this.modeTime > 0.2 ? this.pushing + dt : 0;
      if ((steep || this.pushing > 0.15 || this.wallAhead()) && this.tryGrab()) return;
    }
    // On a body one climbs, a step that lands on something steep is only a step; it has to stay steep to become a slide.
    this.steepTime = steep ? this.steepTime + dt : 0;
    if (steep && relative.y < 1.5 && (this.frame === null || !this.input.grip || this.steepTime > SETTLE)) { this.enterSlide(false); return; }

    // --- intent
    const stick = this.wish.length();
    const crouching = (this.input.slide && relative.length() < 4) || !this.canStand();
    const shaking = saturate((this.frameAcceleration.length() - 9) / 22);
    this.bracing = lerp(this.bracing, this.input.grip && this.frame ? Math.max(shaking, saturate(this.frameSpin * 1.2 - 0.2)) : 0, approach(10, dt));
    this.crouch = lerp(this.crouch, crouching ? 1 : this.bracing * 0.9, approach(14, dt));
    let target = stick < 0.02 ? 0
      : this.input.sprint && stick > 0.6 ? p.sprintSpeed * stick
        : stick < 0.45 ? p.walkSpeed * (stick / 0.45) : lerp(p.walkSpeed, p.jogSpeed, smoothstep(0.45, 0.95, stick));
    target *= lerp(1, 0.32, this.crouch) * lerp(1, 0.42, smoothstep(0.12, 0.95, this.waterDepth));
    v4.copy(this.wish); flatten(v4, normal);
    const wishLength = v4.length();
    if (wishLength > 1e-4) v4.divideScalar(wishLength);
    const grade = wishLength > 1e-4 ? v4.y : 0; // rise per metre along the wish
    if (grade > 0) target *= 1 - p.slopeUphillCost * smoothstep(0.08, 0.75, grade);

    // --- slope pull: standing feet hold, moving feet are carried
    let speed = relative.length();
    const carried = smoothstep(1.5, 5, speed);
    v5.copy(WORLD_UP).multiplyScalar(-p.gravity); flatten(v5, normal);
    const downhill = speed > 0.1 ? v5.dot(relative) / speed : 0;
    relative.addScaledVector(v5, dt * carried * (downhill > 0 && stick > 0.1 ? p.slopeGain : 0.35));

    // --- steering
    speed = relative.length();
    if (wishLength > 1e-4 && target > 0) {
      const along = relative.dot(v4), opposing = speed > 0.3 && along < -0.35 * speed;
      this.skid = lerp(this.skid, opposing && speed > 2.5 ? 1 : 0, approach(opposing ? 26 : 12, dt));
      if (opposing) relative.addScaledVector(v4, Math.min(p.reverseAcceleration * dt, target - along));
      else {
        // Rotate the velocity towards the wish at little cost, then change its length.
        if (speed > 0.3) {
          v3.copy(relative).divideScalar(speed);
          const cosine = clamp(v3.dot(v4), -1, 1), angle = Math.acos(cosine);
          const amount = Math.min(1, (p.turnRate * lerp(1, 0.42, smoothstep(5, 16, speed)) * dt) / Math.max(angle, 1e-3));
          v3.lerp(v4, amount);
          if (v3.lengthSq() > 1e-6) relative.copy(v3.normalize()).multiplyScalar(speed * (1 - 0.35 * (1 - cosine) * amount));
        }
        speed = relative.length();
        if (speed < target) {
          const rate = speed < p.jogSpeed ? p.groundAcceleration * lerp(1, 0.62, smoothstep(1.5, p.jogSpeed, speed)) : p.sprintAcceleration;
          relative.addScaledVector(speed > 0.3 ? v3.copy(relative).normalize() : v4, Math.min(rate * (0.35 + 0.65 * stick) * dt, target - speed));
        } else {
          // Above running pace momentum is precious and bleeds slowly; below it, legs simply brake.
          const excess = speed - target, fast = smoothstep(p.jogSpeed + 0.5, p.sprintSpeed + 0.5, speed);
          const drag = lerp(p.brakeAcceleration * 0.45, p.overspeedDrag + p.overspeedDragSquared * excess * excess, fast);
          relative.multiplyScalar(Math.max(target, speed - drag * dt) / speed);
        }
      }
    } else {
      this.skid = lerp(this.skid, speed > 4 ? 0.6 : 0, approach(12, dt));
      const drop = p.brakeAcceleration * lerp(1, 0.7, smoothstep(6, 16, speed)) * dt;
      relative.multiplyScalar(speed > drop ? (speed - drop) / speed : 0);
    }
    speed = relative.length();
    if (speed > p.topSpeed) { relative.multiplyScalar(p.topSpeed / speed); speed = p.topSpeed; }

    // --- a surface that accelerates harder than feet can push slips away underneath
    v3.copy(this.frameAcceleration); flatten(v3, normal);
    const slip = v3.length() - (this.input.grip ? 160 : 58);
    if (slip > 0) relative.addScaledVector(v3.normalize(), -slip * dt * 0.8);
    this.unsteady = lerp(this.unsteady, this.frame ? saturate(this.frameAcceleration.length() / 30 + this.frameSpin * 0.35 - 0.06) : 0, approach(5, dt));
    this.velocity.copy(this.frameVelocityNow).add(relative);
    if (slip > 30 && !this.input.grip) { this.enterTumble(); return; }

    this.turnFacing(relative, speed, dt);

    if (this.jumpBuffered > 0 && this.modeTime > 0.02) { this.jump(relative); return; }
    if (this.slideBuffered > 0 && (speed > 3.2 || (normal.y < 0.97 && speed > 1.5))) { this.slideBuffered = 0; this.enterSlide(true); return; }
    if (speed > 3.4 && stick > 0.5 && this.tryVault(relative, speed)) return;

    this.velocity.copy(relative);
    const oldX = this.position.x, oldZ = this.position.z;
    this.integrateOverGround(dt, 0.7, this.standing ? 1.46 : lerp(1.46, 0.95, this.crouch));
    if (this.mode !== 'ground' && this.mode !== 'swim') return;
    if (speed > 5.5 && stick > 0.6 && Math.hypot(this.position.x - oldX, this.position.z - oldZ) / dt < speed * 0.4) {
      this.velocity.add(this.frameVelocityNow);
      if (this.tryScramble(speed)) return;
      this.velocity.sub(this.frameVelocityNow);
    }
    this.finishGrounded(dt, speed);
  }

  /** Holding grip while pressing into a wall, or grabbing at one, takes hold of it from the ground. */
  private wallAhead(): boolean {
    if (this.gripWasDown && this.wish.dot(this.facing) < 0.4) return false;
    v0.copy(this.position).addScaledVector(WORLD_UP, 1.2);
    forwardScratch.copy(this.facing).setY(0).normalize();
    return this.world.raycast(v0, forwardScratch, 0.75, rayHit2) && rayHit2.normal.y < 0.66 && rayHit2.grip > this.params.minimumGrip;
  }

  private turnFacing(velocity: Vector3, speed: number, dt: number): void {
    v3.set(velocity.x, 0, velocity.z);
    const flat = v3.length();
    // While skidding the body keeps facing where it was going, then whips round with the push.
    if (this.skid > 0.35 && speed > 1.6) return;
    const wants = this.wish.lengthSq() > 0.01;
    if (flat > 0.6) v3.divideScalar(flat); else if (wants) v3.copy(this.wish).normalize(); else return;
    if (wants && flat <= 5) { v3.lerp(v4.copy(this.wish).normalize(), 0.65); if (v3.lengthSq() < 0.01) v3.copy(v4); v3.normalize(); }
    this.turnToward(v3, lerp(13, 17, saturate(speed / 6)), 16, dt);
  }
  /** Yaw the body towards a horizontal unit direction. */
  private turnToward(direction: Vector3, rate: number, limit: number, dt: number): void {
    this.facing.y = 0;
    if (this.facing.lengthSq() < 1e-4) this.facing.copy(direction);
    this.facing.normalize();
    const angle = Math.atan2(this.facing.z * direction.x - this.facing.x * direction.z, clamp(this.facing.dot(direction), -1, 1));
    this.facing.applyQuaternion(turn.setFromAxisAngle(WORLD_UP, clamp(angle * approach(rate, dt), -limit * dt, limit * dt))).normalize();
  }

  // ================================================================ jumping

  /**
   * Velocity to launch with from a moving surface: the best of the last tenth of a second in the direction of the jump, so
   * leaving a swinging limb a moment late still works.
   */
  private bestLaunch(direction: Vector3): Vector3 {
    launch.copy(this.frameVelocityNow);
    if (!this.frame) return launch;
    let best = launch.dot(direction);
    for (let i = 0; i < this.launchCount; i++) { const past = this.launches[i]!, along = past.dot(direction); if (along > best) { best = along; launch.copy(past); } }
    return launch;
  }

  private jump(relativeGround: Vector3): void {
    const p = this.params;
    this.jumpBuffered = 0; this.jumpHeld = true; this.rising = true;
    const flatSpeed = Math.hypot(relativeGround.x, relativeGround.z);
    this.velocity.copy(this.bestLaunch(WORLD_UP)).add(relativeGround);
    // A rising slope adds its lift; running downhill does not steal height.
    if (relativeGround.y < 0) this.velocity.y -= relativeGround.y * 0.75;
    v3.copy(this.groundNormal).multiplyScalar(0.3).addScaledVector(WORLD_UP, 0.7).normalize();
    this.velocity.addScaledVector(v3, p.jumpVelocity * (this.mode === 'slide' ? 1 : lerp(1, 0.8, this.crouch)));
    // The push forward helps a slow start; at a sprint only the terrain gives more speed.
    const push = p.jumpForward * (1 - smoothstep(p.sprintSpeed - 1.5, p.sprintSpeed - 0.2, flatSpeed));
    if (flatSpeed > 1 && push > 0) this.velocity.addScaledVector(v4.copy(relativeGround).setY(0).normalize(), push);
    this.jumps++;
    this.events.emit('player/jump', { position: this.position, power: saturate(0.5 + flatSpeed / 18) });
    this.setMode('air'); this.airKind = 'jump'; this.modeTime = 0;
    this.airTime = 1; // no coyote jump after a real one
    this.regrabDelay = 0.16; this.crouch = 0;
  }

  // ================================================================ air

  private stepAir(dt: number): void {
    const p = this.params;
    this.airTime += dt;
    if (this.jumpBuffered > 0 && this.airTime < p.coyoteTime && this.airKind === 'fall') {
      relative.copy(this.relativeVelocity); relative.y = Math.max(0, relative.y);
      this.frameVelocityNow.copy(this.velocity).sub(this.relativeVelocity);
      this.frameVelocityNow.y = Math.max(0, this.frameVelocityNow.y);
      this.jump(relative); return;
    }
    if (this.velocity.y < 0) this.rising = false;
    const cut = this.rising && !this.jumpHeld && this.airKind !== 'leap' && this.velocity.y > 1.5;
    this.velocity.y = Math.max(-p.terminalVelocity, this.velocity.y - p.gravity * (cut ? p.shortHopGravity : 1) * dt);

    // Air control changes direction and builds a little speed but never takes momentum away for free.
    if (this.wish.lengthSq() > 0.01) {
      v3.set(this.velocity.x, 0, this.velocity.z);
      const limit = Math.max(p.airTopSpeed, v3.length());
      // A fast body answers less, so one jump cannot cancel a sprint.
      v3.addScaledVector(this.wish, lerp(p.airAcceleration, p.airAccelerationFast, smoothstep(5, p.sprintSpeed, v3.length())) * dt);
      if (v3.length() > limit) v3.setLength(limit);
      this.velocity.x = v3.x; this.velocity.z = v3.z;
      if (this.airKind !== 'scramble') {
        v4.copy(this.wish).normalize();
        if (v3.length() > 3) { v4.lerp(v3.normalize(), 0.5); if (v4.lengthSq() < 0.01) v4.copy(this.facing); v4.normalize(); }
        this.turnToward(v4, 5, 9, dt);
      }
    }
    this.up.lerp(WORLD_UP, approach(7, dt));
    if (this.up.lengthSq() < 0.01) this.up.copy(WORLD_UP); this.up.normalize();
    flatten(this.facing, this.up);
    if (this.facing.lengthSq() < 1e-4) this.facing.copy(this.cameraForward); this.facing.normalize();

    if (this.input.grip && this.regrabDelay <= 0) {
      const stay = this.findStay(); if (stay) { this.enterDraw(stay); return; }
      if (this.tryGrab()) return;
    }
    if (this.input.grip) this.bendTowardsHold(dt);
    if (this.regrabDelay <= 0 && this.ledgeCooldown <= 0 && this.tryLedge()) return;
    if (this.jumpBuffered > 0 && this.tryWallJump()) return;

    const flatBefore = Math.hypot(this.velocity.x, this.velocity.z);
    const pieces = Math.min(6, Math.max(1, Math.ceil((this.velocity.length() * dt) / 0.16)));
    for (let i = 0; i < pieces; i++) {
      this.position.addScaledVector(this.velocity, dt / pieces);
      const impact = this.collideBody(0.36, 1.46, p.radius);
      if (impact > 15) { this.hurt(impact, contactPoint); this.enterTumble(); this.stun(impact); return; }
    }
    if (this.wish.lengthSq() > 0.25 && flatBefore > 3 && Math.hypot(this.velocity.x, this.velocity.z) < flatBefore * 0.55 && this.tryScramble(flatBefore)) return;
    this.tryLand(dt);
    if (this.mode === 'air') this.escapeWedge(dt);
  }

  /** In the air but going nowhere: caught between two surfaces too steep to stand on. Wriggle out to the nearest free place. */
  private escapeWedge(dt: number): void {
    if (this.modeTime < 0.25) { this.airStill = 0; return; }
    let frame: MovingFrame | null = null;
    v1.copy(this.position).sub(this.previousPosition).divideScalar(dt);
    if (v1.length() < 12) {
      this.centreOf(v2); if (this.world.closestSurface(v2, 0.8, probeHit)) { frame = probeHit.frame; v1.sub(PlayerController.hitVelocity(probeHit, frameVelocity)); }
    }
    this.airStill = v1.length() < 0.5 ? this.airStill + dt : 0;
    if (this.airStill < 0.3) return;
    this.wriggleOut(frame);
  }

  /** Finds the nearest free standing place around a wedged body and mantles out to it. */
  private wriggleOut(frame: MovingFrame | null): boolean {
    this.wedges = this.time - this.lastWedge < 5 ? this.wedges + 1 : 0; this.lastWedge = this.time;
    let best = Infinity, bestFrame = frame, bestMaterial = this.hasSupport ? this.supportHit.material : probeHit.material;
    exit.set(0, 0, 0);
    for (let ring = 1 + Math.min(this.wedges, 4); ring <= 9; ring++) for (let i = 0; i < 12; i++) for (let level = -1; level <= 3; level++) {
      const angle = (i / 12) * Math.PI * 2, out = ring * 0.35, cost = out + Math.abs(level) * 0.35;
      if (cost - 0.9 > best) continue;
      v2.copy(this.position); v2.x += Math.sin(angle) * out; v2.z += Math.cos(angle) * out; v2.y += level * 0.5;
      let free = true;
      for (let k = 0; k < 3 && free; k++) free = this.world.sphereContacts(v3.copy(v2).addScaledVector(WORLD_UP, 0.34 + k * 0.52), 0.32, 0).count === 0;
      if (!free) continue;
      const floor = this.world.raycast(v3.copy(v2).addScaledVector(WORLD_UP, 0.4), DOWN, 1, rayHit) && rayHit.normal.y > 0.72;
      const total = cost - (floor ? 0.9 : 0) - 0.3 * (this.wish.x * Math.sin(angle) + this.wish.z * Math.cos(angle));
      if (total < best) {
        best = total; beyond.copy(v2);
        if (floor) { beyond.y = rayHit.point.y; bestFrame = rayHit.frame; bestMaterial = rayHit.material; }
        else bestFrame = frame;
        exit.set(Math.sin(angle), 0, Math.cos(angle));
      }
    }
    if (best === Infinity) return false;
    this.centreOf(v0).addScaledVector(exit, 0.3); lip.copy(v0); v1.copy(beyond); rayHit.material = bestMaterial;
    this.facing.copy(exit); this.vaultExitVelocity.copy(exit).multiplyScalar(1.8);
    this.startVault('mantle', bestFrame, lip, v1, 0.45 + 0.12 * v1.distanceTo(this.position), v1.y - this.position.y);
    return true;
  }

  /** With grip held, an arc that would just miss a hold bends a little towards it, never against the stick. */
  private bendTowardsHold(dt: number): void {
    if (this.modeTime < 0.05) { this.magnetSpent = 0; this.magnet.set(0, 0, 0); }
    const p = this.params;
    if (this.surroundingsTick % 6 === 0) {
      this.magnet.set(0, 0, 0);
      v1.copy(this.position).addScaledVector(WORLD_UP, 1.3); v2.copy(this.velocity);
      const slice = 0.1, walkable = Math.cos((p.walkableDegrees - 1) * DEGREES);
      for (let i = 1; i <= 8; i++) {
        v1.addScaledVector(v2, slice); v1.y -= 0.5 * p.gravity * slice * slice; v2.y -= p.gravity * slice;
        if (!this.world.closestSurface(v1, 1.2, probeHit)) continue;
        if (probeHit.grip > p.minimumGrip && probeHit.normal.y <= walkable && probeHit.distance > 0.4) {
          this.magnet.copy(probeHit.point).sub(v1);
          if (this.wish.lengthSq() > 0.04) { v3.copy(this.wish).normalize(); const against = this.magnet.dot(v3); if (against < 0) this.magnet.addScaledVector(v3, -against); }
          this.magnet.divideScalar(Math.max(0.15, i * slice));
        }
        break;
      }
    }
    const pull = this.magnet.length(), step = Math.min(pull, 7 * dt, p.magnetism - this.magnetSpent);
    if (step <= 0 || pull < 1e-3) return;
    this.velocity.addScaledVector(this.magnet, step / pull); this.magnetSpent += step; this.magnet.multiplyScalar(1 - step / pull);
  }

  private tryLand(dt: number): void {
    const p = this.params;
    if (this.airKind !== 'fall' && this.modeTime < 0.05) return;
    if (!this.probeGround(0.02) || rayHit.normal.y < 0.3) return;
    PlayerController.hitVelocity(rayHit, frameVelocity);
    relative.copy(this.velocity).sub(frameVelocity);
    const normal = rayHit.normal, impact = -relative.dot(normal), gap = this.position.y - rayHit.point.y;
    if (impact < 0.05 || gap > Math.max(0.02, impact * dt) || gap < -0.55) return;
    const before = relative.length();
    flatten(relative, normal);
    const along = relative.length(), alignment = before > 0.1 ? along / before : 1;
    this.position.y = rayHit.point.y; this.smoothing.y += Math.min(0, gap + impact * dt);
    this.takeSupport(); this.trackFrame(dt, rayHit.point);
    this.landings++; this.landingImpact = impact; this.landedRolling = false;
    const rolls = this.slideBuffered > 0 && normal.y > 0.8 && impact > 4;
    this.events.emit('player/land', { position: this.position, material: rayHit.material, impact, rolled: rolls });
    if (rolls) {
      this.slideBuffered = 0; this.landedRolling = true;
      // The roll turns part of the fall into forward speed.
      const saved = Math.min(p.topSpeed, Math.max(along, 5.5) + Math.min(3, impact * 0.12));
      if (along > 0.5) relative.multiplyScalar(saved / along); else relative.copy(this.facing).multiplyScalar(saved);
      this.velocity.copy(frameVelocity).add(relative);
      if (impact > 27) this.hurt(impact, this.position);
      this.enterRoll(relative);
      return;
    }
    // A slam into flat ground costs speed; meeting a slope along its surface costs nothing.
    const loss = smoothstep(p.softImpact, p.hardImpact, impact) * (1 - smoothstep(0.55, 0.92, alignment));
    relative.multiplyScalar(1 - 0.82 * loss);
    this.relativeVelocity.copy(relative);
    this.velocity.copy(frameVelocity).add(relative);
    if (impact > p.tumbleImpact && alignment < 0.75) { this.hurt(impact, this.position); this.enterTumble(); this.stun(impact); return; }
    if (normal.y < Math.cos(p.walkableDegrees * DEGREES) || (this.input.slide && along > 3)) this.enterSlide(false); else this.setMode('ground');
  }

  private stun(impact: number): void { this.stunned = Math.max(this.stunned, 2.4 * smoothstep(25, 44, impact)); if (this.stunned > 0.2) this.tumbleSpin.multiplyScalar(0.35); }

  private hurt(impact: number, position: Vector3): void {
    this.events.emit('player/hurt', { position, severity: saturate((impact - 10) / 25) });
  }

  private tryWallJump(): boolean {
    v0.copy(this.position).addScaledVector(WORLD_UP, 1.0);
    if (!this.world.closestSurface(v0, 0.62, nearHit) || Math.abs(nearHit.normal.y) > 0.5 || nearHit.distance < 0) return false;
    const p = this.params;
    PlayerController.hitVelocity(nearHit, frameVelocity);
    v3.copy(nearHit.normal).setY(0).normalize();
    this.velocity.sub(frameVelocity);
    const into = this.velocity.dot(v3);
    this.velocity.addScaledVector(v3, -into + p.wallJumpOut + Math.min(3, Math.max(0, -into) * 0.35));
    this.velocity.y = Math.max(this.velocity.y * 0.35, 0) + p.wallJumpUp;
    this.facing.copy(this.velocity).setY(0).normalize();
    this.velocity.add(frameVelocity);
    this.jumpBuffered = 0; this.jumpHeld = true; this.rising = true; this.jumps++; this.modeTime = 0; this.airKind = 'wallJump'; this.airTime = 1;
    this.regrabDelay = 0.2; this.ledgeCooldown = 0.2; this.scrambles = Math.min(this.scrambles, 1);
    this.events.emit('player/jump', { position: this.position, power: 0.8 });
    return true;
  }

  /** Running at a wall turns speed into height: up to two kicks. */
  private tryScramble(speed: number): boolean {
    if (this.scrambles >= 2) return false;
    v0.copy(this.position).addScaledVector(WORLD_UP, 0.9);
    v3.copy(this.wish).setY(0);
    if (v3.lengthSq() < 0.1) return false;
    v3.normalize();
    if (!this.world.raycast(v0, v3, 0.75, rayHit2) || Math.abs(rayHit2.normal.y) > 0.45 || v3.dot(rayHit2.normal) > -0.6) return false;
    // No point kicking up something low enough to step on.
    v0.y = this.position.y + 1.5;
    if (!this.world.raycast(v0, v3, 0.8, rayHit)) return false;
    const lift = this.scrambles === 0 ? Math.min(3.2 + speed * 0.52, 8.2) : 4.4;
    this.scrambles++;
    PlayerController.hitVelocity(rayHit2, frameVelocity);
    this.ledgeWall.copy(rayHit2.normal).setY(0).normalize();
    const kept = this.scrambles;
    this.setMode('air'); this.scrambles = kept;
    this.airKind = 'scramble'; this.modeTime = 0; this.rising = false; this.airTime = 1; this.jumpHeld = true;
    this.velocity.set(
      frameVelocity.x - this.ledgeWall.x * 0.8,
      Math.max(this.velocity.y - frameVelocity.y, 0) * 0.3 + lift + frameVelocity.y,
      frameVelocity.z - this.ledgeWall.z * 0.8);
    this.facing.copy(this.ledgeWall).multiplyScalar(-1);
    this.jumps++;
    this.events.emit('player/jump', { position: this.position, power: 0.45 });
    return true;
  }

  // ================================================================ slide and roll

  private enterSlide(voluntary: boolean): void {
    this.setMode('slide');
    this.slideStuck = 0; this.slideWedged = 0;
    if (!voluntary || this.slideCooldown > 0) return;
    v3.copy(this.velocity).sub(this.frameVelocityNow); flatten(v3, this.groundNormal);
    const speed = v3.length();
    if (speed > 0.5 && speed < 12) this.velocity.addScaledVector(v3.divideScalar(speed), this.params.slideBoost);
    this.slideCooldown = 0.9;
  }

  private stepSlide(dt: number): void {
    const p = this.params;
    this.carryWithFrame(dt);
    const normal = this.groundNormal;
    relative.copy(this.velocity).sub(this.frameVelocityNow);
    flatten(relative, normal);
    this.crouch = lerp(this.crouch, 1, approach(14, dt));
    this.unsteady = lerp(this.unsteady, 0.15, approach(5, dt));

    v5.copy(WORLD_UP).multiplyScalar(-p.gravity); flatten(v5, normal);
    relative.addScaledVector(v5, dt);
    let speed = relative.length();
    const friction = p.slideFriction * p.gravity * Math.max(0.15, normal.y) + p.slideDrag * speed * speed;
    if (speed > 1e-3) relative.multiplyScalar(Math.max(0, speed - friction * dt) / speed);
    speed = relative.length();
    if (this.wish.lengthSq() > 0.02 && speed > 0.5) {
      v4.copy(this.wish); flatten(v4, normal);
      if (v4.lengthSq() > 1e-4) {
        v4.normalize(); v3.copy(relative).divideScalar(speed);
        const angle = Math.acos(clamp(v3.dot(v4), -1, 1));
        if (angle < 2.4) relative.copy(v3.lerp(v4, Math.min(1, (p.slideSteer * dt) / Math.max(angle, 1e-3))).normalize()).multiplyScalar(speed);
        else relative.multiplyScalar(1 - 1.4 * dt);
      }
    }
    if (speed > p.topSpeed) { relative.multiplyScalar(p.topSpeed / speed); speed = p.topSpeed; }
    v3.set(relative.x, 0, relative.z);
    if (v3.lengthSq() > 0.5) this.turnToward(v3.normalize(), 8, 12, dt);
    this.velocity.copy(this.frameVelocityNow).add(relative);
    const walkableSlope = Math.cos((p.walkableDegrees - 4) * DEGREES);
    if (this.input.grip && this.regrabDelay <= 0) {
      const stay = this.findStay(); if (stay) { this.enterDraw(stay); return; }
      if ((normal.y <= walkableSlope || this.slideStuck > 0.2) && this.tryGrab()) return;
    }
    if (this.jumpBuffered > 0) { this.jump(relative); return; }

    this.velocity.copy(relative);
    this.integrateOverGround(dt, 0.62, 0.8);
    if (this.mode !== 'slide') return;
    this.finishGrounded(dt, speed);
    if (this.mode !== 'slide') return;
    const walkable = normal.y > walkableSlope;
    this.slideStuck = speed < 1.4 ? this.slideStuck + dt : 0;
    if (walkable && this.modeTime > 0.22 && ((!this.input.slide && this.canStand()) || this.slideStuck > 0.15)) { this.setMode('ground'); return; }
    // Sliding on steep stone without getting anywhere means a wedge or trough has caught the body.
    v1.copy(this.position).sub(this.previousPosition).divideScalar(dt).sub(this.frameVelocityNow);
    this.slideWedged = !walkable && v1.length() < 0.5 ? this.slideWedged + dt : 0;
    if (this.slideWedged > 0.35) {
      if (this.input.grip && this.regrabDelay <= 0 && this.tryGrab()) return;
      if (!this.wriggleOut(this.frame)) this.slideWedged = -0.5; // no way out yet: the giant moves, look again in a while
    }
  }

  private enterRoll(direction: Vector3): void {
    this.setMode('roll');
    this.rollProgress = 0;
    this.rollDirection.copy(direction).setY(0);
    if (this.rollDirection.lengthSq() < 0.01) this.rollDirection.copy(this.facing);
    this.rollDirection.normalize(); this.facing.copy(this.rollDirection);
    this.rollDuration = clamp(0.74 - direction.length() * 0.016, 0.48, 0.7);
  }

  private stepRoll(dt: number): void {
    this.carryWithFrame(dt);
    relative.copy(this.velocity).sub(this.frameVelocityNow); flatten(relative, this.groundNormal);
    v5.copy(WORLD_UP).multiplyScalar(-this.params.gravity); flatten(v5, this.groundNormal);
    relative.addScaledVector(v5, dt * 0.8).multiplyScalar(1 - 0.25 * dt);
    let speed = relative.length();
    if (this.wish.lengthSq() > 0.1 && speed > 1) {
      v3.copy(relative).normalize().lerp(v4.copy(this.wish).normalize(), 1.6 * dt);
      relative.copy(flatten(v3, this.groundNormal).normalize()).multiplyScalar(speed);
      this.rollDirection.copy(relative).setY(0).normalize(); this.facing.copy(this.rollDirection);
    }
    speed = relative.length();
    this.rollProgress = Math.min(1, this.rollProgress + dt / this.rollDuration);
    this.crouch = 1;
    this.velocity.copy(relative);
    this.integrateOverGround(dt, 0.62, 0.8);
    if (this.mode !== 'roll') return;
    this.finishGrounded(dt, speed);
    if (this.mode !== 'roll') return;
    if (this.jumpBuffered > 0 && this.rollProgress > 0.7) { relative.copy(this.relativeVelocity); this.jump(relative); return; }
    if (this.rollProgress >= 1) { this.setMode(this.input.slide && speed > 3 ? 'slide' : 'ground'); this.crouch = 0.75; }
  }

  // ================================================================ vault, mantle, ledges

  /** Looks for something waist-high in the way that can be cleared. */
  private tryVault(relativeGround: Vector3, speed: number): boolean {
    v3.copy(relativeGround).setY(0).normalize();
    if (v3.dot(v4.copy(this.wish).normalize()) < 0.7) return false;
    v0.copy(this.position).addScaledVector(WORLD_UP, 0.52);
    if (!this.world.raycast(v0, v3, 0.5 + speed * 0.105, rayHit2)) return false;
    if (rayHit2.normal.y > 0.5 || v3.dot(rayHit2.normal) > -0.72) return false;
    const distance = rayHit2.distance;
    v1.copy(v0).addScaledVector(v3, distance + 0.14); v1.y = this.position.y + 1.75;
    if (!this.world.raycast(v1, DOWN, 1.4, rayHit)) return false;
    const height = rayHit.point.y - this.position.y;
    if (height < 0.5 || height > 1.32 || rayHit.normal.y < 0.6) return false;
    const frame = rayHit.frame;
    v2.copy(rayHit.point); // edge
    // Is the far side lower (go over) or level (go onto)?
    const over = distance + 0.95 + speed * 0.06;
    v1.copy(this.position).addScaledVector(v3, over); v1.y = this.position.y + 1.75;
    let kind: VaultKind = 'vault', endY = this.position.y - 0.1;
    if (this.world.raycast(v1, DOWN, 3.4, rayHit)) {
      if (rayHit.point.y < v2.y - 0.3) endY = Math.max(rayHit.point.y, this.position.y - 0.25);
      else { kind = 'step'; endY = rayHit.point.y; }
    }
    if (endY > v2.y + 0.5) return false;
    v0.copy(v2).addScaledVector(WORLD_UP, 0.32);
    if (this.world.raycast(v0, v3, 0.7, rayHit2)) return false;
    v1.set(this.position.x + v3.x * over, endY, this.position.z + v3.z * over);
    const duration = Math.max(0.27, (over / Math.max(speed, 4.5)) * (kind === 'vault' ? 1.02 : 1.15));
    this.vaultExitVelocity.copy(v3).multiplyScalar(Math.max(speed * (kind === 'vault' ? 0.97 : 0.82), 3.5));
    this.facing.copy(v3);
    this.startVault(kind, frame, v2, v1, duration, height);
    return true;
  }

  private startVault(kind: VaultKind, frame: MovingFrame | null, edge: Vector3, end: Vector3, duration: number, height: number): void { this.vaultAside.set(0, 0, 0);
    this.setMode('vault'); this.vaultRound = false; this.vaultCatch = false;
    this.vaultKind = kind; this.vaultProgress = 0; this.vaultDuration = duration; this.vaultFrame = frame; this.vaultHeight = height;
    this.frame = frame; this.hasSupport = false; this.ledge = false;
    this.vaultStart.copy(this.position); this.vaultEdge.copy(edge); this.vaultEnd.copy(end);
    this.events.emit('player/grab', { position: edge, material: rayHit.material, oneHanded: kind === 'vault' });
    if (frame) { this.vaultStart.applyMatrix4(frame.inverse); this.vaultEdge.applyMatrix4(frame.inverse); this.vaultEnd.applyMatrix4(frame.inverse); }
    this.grabs++; this.lastGrabOneHanded = kind === 'vault';
  }
  /** Too fast to lean on it: the obstacle is hurdled, without a hand. */
  get hurdling(): boolean { return this.vaultKind === 'vault' && Math.hypot(this.vaultExitVelocity.x, this.vaultExitVelocity.z) > 5.5; }
  /** World position of the edge the hands are planted on. */
  vaultEdgeWorld(out: Vector3): Vector3 {
    out.copy(this.vaultEdge); return this.vaultFrame ? out.applyMatrix4(this.vaultFrame.matrix) : out;
  }

  private stepVault(dt: number): void {
    const frame = this.vaultFrame;
    this.vaultProgress = Math.min(1, this.vaultProgress + dt / this.vaultDuration);
    const t = this.vaultProgress;
    v3.copy(this.vaultStart); v4.copy(this.vaultEdge); v5.copy(this.vaultEnd);
    if (frame) { v3.applyMatrix4(frame.matrix); v4.applyMatrix4(frame.matrix); v5.applyMatrix4(frame.matrix); }
    if (this.vaultRound) {
      v0.copy(this.vaultVia); if (frame) v0.applyMatrix4(frame.matrix);
      // Hang back, then one long pull out, round and up.
      const e = smoothstep(0.04, 1, t), k = 1 - e;
      this.position.copy(v3).multiplyScalar(k * k).addScaledVector(v0, 2 * k * e).addScaledVector(v5, e * e);
    } else if (this.vaultKind === 'mantle') {
      // Up first, then over: pull, press, step through.
      const rise = smoothstep(0, 0.74, t), across = smoothstep(0.4, 1, t);
      this.position.set(lerp(v3.x, v5.x, across), lerp(v3.y, v5.y, rise), lerp(v3.z, v5.z, across));
    } else {
      // Quadratic through the start, a clearance above the edge, and the end: a hop with a hand on top.
      const top = v4.y + (this.vaultKind === 'vault' ? 0.1 : 0.03), peak = 0.5;
      const a = (v5.y - v3.y - (top - v3.y) / peak) / (1 - peak), b = (top - v3.y) / peak - a * peak;
      this.position.set(lerp(v3.x, v5.x, t), v3.y + b * t + a * t * t, lerp(v3.z, v5.z, t));
    }
    this.up.lerp(WORLD_UP, approach(14, dt)).normalize();
    this.keepVaultClear(dt, t);
    this.trackFrame(dt, this.position);
    this.velocity.copy(this.position).sub(this.previousPosition).divideScalar(dt);
    this.relativeVelocity.copy(this.velocity).sub(this.frameVelocityNow);
    this.crouch = lerp(this.crouch, this.vaultKind === 'mantle' ? 0.8 : 0.3, approach(12, dt));
    if (t < 1) return;
    if (this.vaultCatch) {
      // The far hand is already on the face above: hold it.
      v0.copy(this.vaultFace); if (frame) v0.applyMatrix4(frame.matrix);
      this.velocity.copy(this.frameVelocityNow);
      if (this.input.grip && this.world.closestSurface(v0, 0.6, nearHit) && nearHit.grip > this.params.minimumGrip) { this.attach(nearHit, false); return; }
      this.leaveGround(); return;
    }
    this.velocity.copy(this.frameVelocityNow).add(this.vaultExitVelocity);
    this.relativeVelocity.copy(this.vaultExitVelocity);
    // A ledge with the next wall right behind it is only a hold on the way up.
    if (this.input.grip && this.wish.lengthSq() > 0.1 && this.regrabDelay <= 0 && this.wallAhead() && this.tryGrab()) return;
    if (this.probeGround(0.3)) {
      this.smoothing.y += this.position.y - rayHit.point.y;
      this.position.y = rayHit.point.y; this.takeSupport(); this.setMode('ground'); this.regrabDelay = Math.max(this.regrabDelay, SETTLE + 0.05);
      if (this.vaultKind === 'vault') { this.landings++; this.landingImpact = 3; this.landedRolling = false; }
    } else { this.velocity.y -= 1; this.leaveGround(); }
  }

  /** The way over is planned from the feet; hips, chest and head bend it outwards where the rock bulges into it, and it settles back behind. */
  private keepVaultClear(dt: number, t: number): void {
    const aside = this.vaultAside, frame = this.vaultFrame; aside.multiplyScalar(Math.exp(-(t > 0.8 ? 16 : 5) * dt));
    v0.copy(aside); if (frame) v0.transformDirection(frame.matrix).multiplyScalar(aside.length()); this.position.add(v0); v3.set(0, 0, 0);
    if (t < 0.85) for (const [above, radius] of BODY_ROOM) {
      v4.copy(this.position).addScaledVector(this.up, above).add(v3);
      if (this.world.closestSurface(v4, 0.6, rayHit) && rayHit.distance < radius) v3.addScaledVector(rayHit.normal, radius - rayHit.distance);
    }
    const push = v3.length(); if (push < 1e-4) return;
    v3.multiplyScalar(Math.min(1, (VAULT_GIVE * dt) / push)); this.position.add(v3); aside.copy(v0).add(v3); if (aside.length() > 0.6) aside.setLength(0.6);
    if (frame) { const size = aside.length(); aside.transformDirection(frame.inverse).multiplyScalar(size); }
  }
  private readonly vaultAside = new Vector3();

  /** Finds a graspable edge in front of the head and shoulders, and takes it. */
  private tryLedge(): boolean {
    if (this.stamina < 0.04) return false;
    if (!this.input.grip && this.wish.dot(this.facing) < 0.35) return false;
    v3.copy(this.facing).setY(0).normalize();
    let wall = false;
    for (let i = 0; i < 3 && !wall; i++) {
      v0.copy(this.position).addScaledVector(WORLD_UP, i === 0 ? 1.25 : i === 1 ? 0.75 : 1.7);
      wall = this.world.raycast(v0, v3, 0.72, rayHit2) && Math.abs(rayHit2.normal.y) < 0.5 && v3.dot(rayHit2.normal) < -0.5;
    }
    if (!wall) return false;
    v5.copy(rayHit2.normal).setY(0).normalize();
    const highest = 2.32, lowest = 1.15;
    if (this.world.raycast(headScratch.copy(this.position).addScaledVector(WORLD_UP, 1.6), WORLD_UP, 0.6, rayHit)) return false;
    v1.copy(this.position).addScaledVector(v3, rayHit2.distance + 0.1); v1.y = this.position.y + highest;
    if (!this.world.raycast(v1, DOWN, highest - lowest, rayHit) || rayHit.normal.y < 0.7 || rayHit.grip < 0.05) return false;
    const height = rayHit.point.y - this.position.y;
    if (this.world.raycast(v0.copy(rayHit.point).addScaledVector(WORLD_UP, 0.15), WORLD_UP, 0.5, probeHit)) return false;
    PlayerController.hitVelocity(rayHit, frameVelocity);
    const rise = this.velocity.y - frameVelocity.y;
    if (rise > 2.4) return false; // still going up: let the jump carry on
    v2.copy(rayHit.point).addScaledVector(v3, -0.09); // the lip itself
    this.climbGrip = Math.max(0.5, rayHit.grip); this.climbMaterial = rayHit.material;
    this.enterHangAt(v2, v5, rayHit.frame, true, rise < -7.5 || height > 2.12);
    return true;
  }

  /** A blocked way is refused, but nobody stays stuck for it: who keeps pushing for most of a second is let through. */
  private noOtherWay(): boolean {
    const gap = this.time - this.refusedLast; this.refusedLast = this.time;
    // The same place, whichever part of the creature it is held by.
    clearFrom.copy(this.refusedAt); if (this.refusedFrame) clearFrom.applyMatrix4(this.refusedFrame.matrix);
    if (gap > 4 || clearFrom.distanceTo(this.anchorWorld(clearWay)) > 1.2) { this.refusedFor = 0; this.refusedFrame = this.frame; this.refusedAt.copy(this.anchorLocal); }
    else this.refusedFor += Math.min(gap, 0.35); // the detours in between do not count in full
    return this.refusedFor > 0.7;
  }
  private refusedFor = 0; private refusedLast = -10; private refusedFrame: MovingFrame | null = null; private readonly refusedAt = new Vector3();

  /** Whether chest and head are in the open where a mantle ends. Pushing for long opens a tight way, but never one that ends in stone: who gets in there is lost from sight. */
  private roomFor(end: Vector3): boolean {
    for (const [above, room] of END_ROOM) if (this.world.closestSurface(clearFrom.copy(end).addScaledVector(WORLD_UP, above), 0.6, rayHit2) && rayHit2.distance < room) return false;
    return true;
  }

  /** Chest and head follow the way of a mantle, first up and then over, or round a lip by way of `via`, without passing through rock. */
  private clearWay(end: Vector3, via: Vector3 | null): boolean {
    const from = this.position, probe = clearFrom, way = clearWay; let deepest = 0;
    if (!this.roomFor(end)) return false;
    for (const above of CLEAR_AT) {
      probe.copy(from).addScaledVector(this.up, above); let entered = false;
      for (let k = 1; k <= 7; k++) {
        const t = k / 7, across = via ? t : smoothstep(0.4, 1, t), rise = via ? t : smoothstep(0, 0.74, t), left = 1 - t;
        if (via) way.copy(from).multiplyScalar(left * left).addScaledVector(via, 2 * left * t).addScaledVector(end, t * t);
        else way.set(lerp(from.x, end.x, across), lerp(from.y, end.y, rise), lerp(from.z, end.z, across));
        const tilted = Math.exp(-9 * t); way.addScaledVector(this.up, above * tilted); way.y += above * (1 - tilted); way.sub(probe); // upright long before it is over
        const distance = way.length(); if (distance < 1e-3) continue;
        if (this.world.raycast(probe, way.divideScalar(distance), distance, rayHit2) && !entered) { entered = true; wallBefore.copy(rayHit2.normal); }
        probe.addScaledVector(way, distance); if (!entered) continue;
        // In at one side and out at the opposite one is a wall, however thin: refused like deep rock, but not for ever. Brushing past a bump is climbing.
        if (this.world.raycast(probe, way.negate(), distance, rayHit2)) { if (rayHit2.normal.dot(wallBefore) < -0.5) deepest = Math.max(deepest, 0.3); entered = false; }
        const depth = this.world.closestSurface(probe, 0.6, rayHit2) ? -rayHit2.distance : entered ? 1 : 0;
        if (depth >= 0.5) return false; deepest = Math.max(deepest, depth);
      }
    }
    return deepest <= 0.2 || this.noOtherWay(); // the body bends this much out of the way as it goes
  }

  private startMantle(): boolean {
    this.anchorWorld(v0);
    v3.copy(this.ledgeWall).multiplyScalar(-1);
    v1.copy(v0).addScaledVector(v3, 0.42); v1.y += 1.2;
    if (!this.world.raycast(v1, DOWN, 1.9, rayHit) || rayHit.normal.y < 0.6) return false;
    v2.copy(rayHit.point);
    if (v2.y > v0.y + 0.45) return false; // the top of something else, above the edge in hand
    if (this.world.raycast(v1.copy(v2).addScaledVector(WORLD_UP, 0.2), WORLD_UP, 0.9, rayHit2)) return false;
    if (!this.clearWay(v2, null)) return false;
    const height = v2.y - this.position.y;
    this.facing.copy(v3);
    this.vaultExitVelocity.copy(v3).multiplyScalar(this.wish.lengthSq() > 0.3 ? 2.6 : 0.6);
    this.startVault('mantle', this.frame, v0, v2, clamp(0.4 + height * 0.18, 0.5, 0.85), height);
    return true;
  }

  // ================================================================ climbing

  private centreOf(out: Vector3): Vector3 { return out.copy(this.position).addScaledVector(this.up, CENTRE); }
  /** Point on the surface that the body, or the hands when hanging, are fixed to. */
  anchorWorld(out: Vector3): Vector3 { out.copy(this.anchorLocal); return this.frame ? out.applyMatrix4(this.frame.matrix) : out; }
  normalWorld(out: Vector3): Vector3 { out.copy(this.normalLocal); return this.frame ? out.transformDirection(this.frame.matrix) : out; }
  private storeAnchor(point: Vector3, normal: Vector3, up: Vector3): void {
    this.anchorLocal.copy(point); this.normalLocal.copy(normal); this.upLocal.copy(up);
    if (!this.frame) return;
    this.anchorLocal.applyMatrix4(this.frame.inverse);
    this.normalLocal.transformDirection(this.frame.inverse); this.upLocal.transformDirection(this.frame.inverse);
  }

  /** Where the climber is attached, for debugging. */
  ballPosition(out: Vector3): Vector3 { return this.ballWorld(out); }
  private ballWorld(out: Vector3): Vector3 { out.copy(this.ballLocal); return this.frame ? out.applyMatrix4(this.frame.matrix) : out; }
  private storeBall(centre: Vector3): void { this.ballLocal.copy(centre); if (this.frame) this.ballLocal.applyMatrix4(this.frame.inverse); }
  /** A new climb starts with no memory; going from wall to ceiling and back is still the same climb. */
  private resetProgress(): void {
    this.stalled = 0; this.climbMark.set(1e3, 0, 0); this.overhangTime = 0; this.lookTurn = -1;
    if (this.mode === 'climb' || this.mode === 'hang' || this.mode === 'vault') return;
    this.wandered = 0; this.detourTime = 0; this.wanderFrame = null;
  }

  /** Average surface direction around a point, so rough stone does not make the body twitch. */
  private surfaceNormal(at: Vector3, up: Vector3, fallback: Vector3, frame: MovingFrame | null, out: Vector3): Vector3 {
    sideScratch.crossVectors(up, fallback).normalize();
    forwardScratch.set(0, 0, 0);
    for (let i = 0; i < 5; i++) {
      v0.copy(at);
      if (i === 1) v0.addScaledVector(up, 0.42); else if (i === 2) v0.addScaledVector(up, -0.42);
      else if (i === 3) v0.addScaledVector(sideScratch, 0.26); else if (i === 4) v0.addScaledVector(sideScratch, -0.26);
      if (!this.world.closestSurface(v0, 0.95, probeHit) || probeHit.normal.dot(fallback) < -0.2) continue;
      const weight = (i === 0 ? 1.6 : 1) * (probeHit.frame === frame ? 1 : 0.35) * smoothstep(0.95, 0.3, Math.abs(probeHit.distance));
      forwardScratch.addScaledVector(probeHit.normal, weight);
    }
    if (forwardScratch.lengthSq() < 1e-4) forwardScratch.copy(fallback);
    return out.copy(forwardScratch).normalize();
  }

  /** Tries to take hold of whatever is within reach: first in front, then anywhere near, then overhead. */
  private tryGrab(): boolean {
    const p = this.params;
    if (this.stamina < 0.04) return false;
    this.centreOf(v1).addScaledVector(this.up, 0.28);
    v2.copy(v1).addScaledVector(this.facing, 0.25);
    const walkable = Math.cos((p.walkableDegrees - (this.mode === 'slide' ? 4 : 1)) * DEGREES);
    // Nobody swings from their feet to a hang under the floor they stand on.
    const holds = () => nearHit.grip > p.minimumGrip && nearHit.normal.y <= walkable && (nearHit.normal.y > p.hangEnter || nearHit.point.y > this.position.y + 0.7);
    // Standing on something that has just become too steep: the hands go down to it.
    const reach = this.hasSupport && this.groundNormal.y < walkable ? 1.4 : p.reach;
    let found = this.world.closestSurface(v2, reach, nearHit) && holds();
    if (!found) found = this.world.closestSurface(v1, reach, nearHit) && holds();
    if (!found && !this.hasSupport) found = this.world.closestSurface(v2.addScaledVector(WORLD_UP, 0.75), 0.6, nearHit) && holds();
    if (!found && this.mode === 'slide' && this.hasSupport && this.supportHit.grip > p.minimumGrip && this.supportHit.normal.y <= walkable && this.supportHit.normal.y > p.hangEnter) {
      copyHit(this.supportHit, nearHit); found = true;
    }
    if (!found && (this.pushing > 0.15 || (this.mode === 'slide' && (this.slideStuck > 0.2 || this.slideWedged > 0.2)))) {
      // The nearest thing is slick or a floor; look for anything else within arm's reach on the side we lean towards.
      for (let i = 0; i < 9 && !found; i++) {
        v2.copy(v1).addScaledVector(this.facing, 0.3).addScaledVector(v3.crossVectors(WORLD_UP, this.facing), (i % 3 - 1) * 0.45).addScaledVector(WORLD_UP, Math.floor(i / 3) * 0.45 - 0.35);
        const contacts = this.world.sphereContacts(v2, 0, reach);
        for (let k = 0; k < contacts.count && !found; k++) {
          const hit = contacts.hits[k]!;
          if (hit.frame === null || hit.grip <= p.minimumGrip || hit.normal.y > walkable || hit.normal.dot(this.facing) > 0.2) continue;
          copyHit(hit, nearHit); found = true;
        }
      }
    }
    if (!found) return false;
    PlayerController.hitVelocity(nearHit, frameVelocity);
    const relativeSpeed = v3.copy(this.velocity).sub(frameVelocity).length();
    this.attach(nearHit, relativeSpeed > 9 || (!this.hasSupport && Math.abs(nearHit.distance) > 0.66));
    return true;
  }

  private attach(hit: SurfaceHit, oneHanded: boolean): void {
    const p = this.params, frame = hit.frame;
    this.climbGrip = hit.grip; this.climbMaterial = hit.material;
    contactPoint.copy(hit.point);
    v4.copy(hit.normal);
    v5.copy(this.up); flatten(v5, v4);
    if (v5.lengthSq() < 0.05) { v5.copy(this.facing); flatten(v5, v4); }
    if (v5.lengthSq() < 0.01) { v5.copy(this.cameraRight); flatten(v5, v4); }
    v5.normalize();
    this.surfaceNormal(v2.copy(contactPoint).addScaledVector(v4, 0.3), v5, v4, frame, contactNormal);
    if (contactNormal.y < p.hangEnter && this.roomToHang(contactPoint)) {
      // Overhead: take it with the hands.
      v2.copy(this.position).addScaledVector(this.up, 1.75);
      if (this.world.closestSurface(v2, 0.9, nearHit) && nearHit.grip > p.minimumGrip && nearHit.normal.y < -0.2) contactPoint.copy(nearHit.point);
      this.enterHangAt(contactPoint, contactNormal, frame, false, oneHanded);
      return;
    }
    this.centreOf(centreScratch);
    const relativeStart = v3.copy(this.velocity).sub(PlayerController.hitVelocity(hit, frameVelocity));
    this.resetProgress(); this.setMode('climb'); this.frame = frame; this.ledge = false; this.hasSupport = false;
    ball.copy(contactPoint).addScaledVector(v4, BALL); this.crawler.settle(ball);
    if (this.crawler.findHold(ball, probeHit) && probeHit.frame === frame) contactPoint.copy(probeHit.point);
    this.storeBall(ball);
    this.climbVelocity.copy(flatten(relativeStart, contactNormal)).multiplyScalar(0.35);
    if (this.climbVelocity.length() > 2.5) this.climbVelocity.setLength(2.5);
    v5.copy(WORLD_UP); flatten(v5, contactNormal);
    if (v5.lengthSq() < 0.03) { v5.copy(this.up); flatten(v5, contactNormal); }
    v5.normalize();
    this.storeAnchor(contactPoint, contactNormal, v5);
    this.standoffNow = clamp(BALL + v0.copy(centreScratch).sub(ball).dot(contactNormal), 0.1, 0.9);
    this.grabs++; this.lastGrabOneHanded = oneHanded;
    this.handLoose = oneHanded ? 1 : 0; this.slippedAt = this.time; this.looseHand = this.catchSide; this.catchSide = this.catchSide === 'L' ? 'R' : 'L';
    this.crouch = 0; this.overloadTime = 0; this.loadFiltered = 0; this.overreaching = 0; this.shaken = 0; this.braced = 0;
    this.trackFrame(1 / 120, contactPoint);
    this.placeOnSurface(1 / 120, centreScratch);
    this.events.emit('player/grab', { position: contactPoint, material: this.climbMaterial, oneHanded });
  }

  /** Puts the body at its standing-off distance from the anchor; `keep` is where the centre was, for visual smoothing. */
  private placeOnSurface(dt: number, keep: Vector3 | null): void {
    this.ballWorld(v0); this.normalWorld(v1);
    v2.copy(this.upLocal); if (this.frame) v2.transformDirection(this.frame.matrix);
    this.standoffNow = lerp(this.standoffNow, this.params.standoff, approach(11, dt));
    const blend = keep ? 0.25 : approach(13, dt);
    // Rotate with the surface first, so a spinning hold does not leave the body lagging behind.
    if (this.frame && !keep) {
      carry.multiplyMatrices(this.frame.matrix, inversePrevious.copy(this.frame.previousMatrix).invert());
      this.up.transformDirection(carry); this.facing.transformDirection(carry);
    }
    if (this.up.dot(v2) < -0.95) this.up.addScaledVector(this.facing, 0.3);
    this.up.lerp(v2, blend).normalize();
    v3.copy(v1).multiplyScalar(-1);
    if (this.facing.dot(v3) < -0.95) this.facing.addScaledVector(v4.crossVectors(this.up, this.facing), 0.3);
    this.facing.lerp(v3, keep ? 0.3 : blend);
    flatten(this.facing, this.up); if (this.facing.lengthSq() < 1e-4) this.facing.copy(v3); this.facing.normalize();
    // The hold sits a little above the pelvis.
    v3.copy(v0).addScaledVector(v1, this.standoffNow - BALL).addScaledVector(v2, -0.16);
    if (keep) this.smoothing.add(v4.copy(keep).sub(v3));
    this.position.copy(v3).addScaledVector(this.up, -CENTRE);
  }

  private stepClimb(dt: number): void {
    const p = this.params;
    if (!this.input.grip) { this.release('fall'); return; }
    const stay = this.findStay();
    if (stay) { this.enterDraw(stay); return; }
    this.anchorWorld(contactPoint); this.trackFrame(dt, contactPoint);
    const normal = this.normalWorld(contactNormal);
    if (this.updateHold(dt, normal) || this.holdBroke(dt)) return;
    const up = climbUp.copy(this.upLocal); if (this.frame) up.transformDirection(this.frame.matrix);

    // --- directions on the surface: "forward" is up the wall, turning into camera-forward as the wall lies down
    forwardScratch.copy(WORLD_UP); flatten(forwardScratch, normal);
    const upness = smoothstep(0.12, 0.5, forwardScratch.length());
    if (forwardScratch.lengthSq() > 1e-6) forwardScratch.normalize();
    v3.copy(this.cameraForward); flatten(v3, normal); if (v3.lengthSq() > 1e-6) v3.normalize();
    forwardScratch.multiplyScalar(upness).addScaledVector(v3, 1 - upness);
    if (forwardScratch.lengthSq() < 1e-6) forwardScratch.copy(up);
    forwardScratch.normalize();
    v2.crossVectors(v3.copy(normal).multiplyScalar(-1), forwardScratch); // right hand when facing the wall
    sideScratch.copy(this.cameraRight); flatten(sideScratch, normal);
    // On near-horizontal undersides the camera's right is the honest answer.
    if (!(upness < 0.5 && sideScratch.length() > 0.6)) sideScratch.copy(v2);
    sideScratch.normalize();

    const stick = Math.min(1, Math.hypot(this.input.moveX, this.input.moveY));
    if (this.jumpBuffered > 0 && this.modeTime > 0.08) { this.leapFromSurface(normal, forwardScratch, sideScratch, stick); return; }

    // --- velocity: each reach is a pull, so speed swells and fades with the wheel
    v4.set(0, 0, 0).addScaledVector(forwardScratch, this.input.moveY * (this.input.moveY > 0 ? p.climbUp : p.climbDown))
      .addScaledVector(sideScratch, this.input.moveX * p.climbSide);
    const pull = 0.4 + 1.2 * Math.sin(Math.PI * (this.climbPhase - Math.floor(this.climbPhase))) ** 2;
    v4.multiplyScalar((0.55 + 0.45 * this.climbGrip) * (0.55 + 0.45 * smoothstep(0, 0.35, this.stamina)) * pull
      * (this.input.sprint ? 1.35 : 1) * (1 - 0.8 * this.handLoose) * (1 - 0.94 * this.shaken) * (1 - 0.75 * this.heldBack));
    const commanded = v4.length() / pull;
    this.climbVelocity.lerp(v4, approach(12, dt));
    if (stick < 0.05 && this.climbVelocity.lengthSq() < 0.0009) this.climbVelocity.set(0, 0, 0);
    flatten(this.climbVelocity, normal);
    const speed = this.climbVelocity.length();
    this.climbPhase += (Math.min(commanded, speed * 2.5) * dt) / 0.46; // even beat, uneven pace

    this.ballWorld(ball);
    const pushed = this.giveWay(ball, dt);
    if (speed > 0) {
      goal.copy(WORLD_UP).multiplyScalar(this.input.moveY * upness).addScaledVector(forwardScratch, this.input.moveY * (1 - upness)).addScaledVector(sideScratch, this.input.moveX * 0.9);
      if (goal.lengthSq() > 1e-4) goal.normalize(); else goal.copy(this.climbVelocity).normalize();
      way.copy(this.climbVelocity).divideScalar(speed);
      wantedWay.copy(forwardScratch).multiplyScalar(this.input.moveY).addScaledVector(sideScratch, this.input.moveX);
      if (this.detourTime > 0 && stick > 0.2) {
        this.detourTime -= dt; v3.copy(this.detour); if (this.frame) v3.transformDirection(this.frame.matrix);
        if (flatten(v3, normal).lengthSq() > 0.05) { way.copy(v3.normalize()); this.detour.copy(way); if (this.frame) this.detour.transformDirection(this.frame.inverse); }
      }
      v4.copy(ball);
      if (this.crawl(ball, v4, normal, way, speed * dt)) this.followSurface(dt, ball, nearHit, normal, up);
      else { this.climbVelocity.multiplyScalar(0.8); if (pushed && this.shovedOff(dt, ball, normal, up)) return; }
      if (stick > 0.3 && this.handLoose < 0.5 && this.shaken < 0.35 && this.lookForAWay(dt, ball, normal)) return;
    } else {
      if (pushed && this.shovedOff(dt, ball, normal, up)) return;
      this.stalled = 0; this.wandered = 0; this.climbMark.set(1e3, 0, 0); this.lookTurn = -1;
      // At rest nothing is re-queried, so nothing can drift. Only the body's up settles.
      v3.copy(WORLD_UP); flatten(v3, normal);
      if (v3.length() > 0.35) {
        v3.normalize(); if (v3.dot(up) < -0.95) v3.crossVectors(normal, up);
        up.lerp(v3, approach(2.5, dt)); flatten(up, normal).normalize();
        this.upLocal.copy(up); if (this.frame) this.upLocal.transformDirection(this.frame.inverse);
      }
    }
    centreScratch.copy(up);
    this.placeOnSurface(dt, null);
    this.velocity.copy(this.frameVelocityNow).add(this.climbVelocity);
    this.relativeVelocity.copy(this.climbVelocity);

    if (this.modeTime > SETTLE && this.input.moveY > 0.4 && speed > 0.2 && normal.y > -0.35 && normal.y < 0.6 && this.tryTopOut(normal, centreScratch)) return;
    if (this.input.moveY < -0.3 && normal.y > -0.2) {
      // Feet found the floor on the way down.
      v0.copy(this.position).addScaledVector(WORLD_UP, 0.45).addScaledVector(normal, 0.1);
      if (this.world.raycast(v0, DOWN, 0.5, rayHit) && rayHit.normal.y > 0.7 && this.standUp()) { this.regrabDelay = 0.3; return; }
    }
    if (normal.y > Math.cos((p.walkableDegrees - 4) * DEGREES)) { if (this.modeTime > SETTLE) this.standUp(); }
    else if (normal.y < p.hangEnter) {
      // A short overhang is climbed straight through; under a real ceiling the legs come off.
      if (this.overhangTime <= 0) {
        this.ballWorld(ball);
        this.overhangLeads = speed > 0.1 && this.crawler.lookAhead(ball, normal, way.copy(this.climbVelocity).normalize(), WORLD_UP, 1.3) > 0.2 && this.crawler.reachedNormal.y > -0.25;
        this.overhangRoom = this.overhangLeads || this.roomToHang(this.anchorWorld(contactPoint)); this.overhangTime = 0.15;
      }
      this.overhangTime -= dt;
      if (!this.overhangLeads && this.overhangRoom && this.modeTime > LINGER) { this.anchorWorld(contactPoint); this.enterHangAt(contactPoint, normal, this.frame, false, false); }
    } else this.overhangTime = 0;
  }

  /** Holds are not taken from the ground or from another body's floor while there is a wall to climb. */
  private allowedHold(hit: SurfaceHit): boolean {
    return hit.grip > this.params.minimumGrip && !(hit.frame === null && this.frame !== null && hit.normal.y > -0.6);
  }

  /** One step of the ball, ending where there is something to hold (left in `nearHit`); otherwise it stays at `before`. */
  private crawl(centre: Vector3, before: Vector3, normal: Vector3, direction: Vector3, distance: number, prefer?: Vector3): boolean {
    if (this.crawler.roll(centre, normal, direction, distance) && this.crawler.findHold(centre, nearHit, prefer) && this.allowedHold(nearHit)) return true;
    centre.copy(before);
    // A notch the size of a finger can trap a tiny step; a hand's width gets over it.
    if (this.stalled > 0.12 && this.crawler.roll(centre, normal, direction, 0.07) && this.crawler.findHold(centre, nearHit, prefer) && this.allowedHold(nearHit)) {
      this.smoothing.add(v3.copy(before).sub(centre)); return true;
    }
    centre.copy(before);
    return false;
  }

  /** Takes the new place on the surface: hold, smoothed normal, and the body's up. */
  /** Another limb has pushed the body aside. The hold goes with it: whatever is within reach there, and if there is nothing the climber is knocked off. */
  private shovedOff(dt: number, centre: Vector3, normal: Vector3, up: Vector3): boolean {
    this.storeBall(centre);
    if (centre.distanceTo(this.anchorWorld(v0)) < BALL + 0.3) return false;
    if (this.crawler.findHold(centre, probeHit)) { copyHit(probeHit, nearHit); this.followSurface(dt, centre, nearHit, normal, up); return false; }
    this.events.emit('player/gripLost', { position: this.position, cause: 'thrown' });
    this.release('thrown'); this.regrabDelay = 0.55; return true;
  }
  private followSurface(dt: number, centre: Vector3, hit: SurfaceHit, normal: Vector3, up: Vector3): void {
    const frame = hit.frame, changed = frame !== this.frame;
    contactPoint.copy(hit.point); this.climbMaterial = hit.material;
    this.climbGrip = lerp(this.climbGrip, hit.grip, approach(10, dt));
    this.surfaceNormal(centre, up, normal, frame, v3);
    normal.lerp(v3, approach(9, dt)).normalize();
    // Body up: world up where that means something, otherwise the way we are going.
    v3.copy(WORLD_UP); flatten(v3, normal);
    if (v3.length() > 0.35) v3.normalize(); else { v3.copy(this.climbVelocity).normalize(); if (v3.dot(up) < -0.2) v3.copy(up); }
    flatten(up, normal).normalize(); up.lerp(v3, approach(5, dt)); flatten(up, normal).normalize();
    if (changed && this.detourTime > 0) {
      if (this.frame) this.detour.transformDirection(this.frame.matrix);
      if (frame) this.detour.transformDirection(frame.inverse);
    }
    this.frame = frame;
    if (changed) this.trackFrame(dt, contactPoint);
    this.storeAnchor(contactPoint, normal, up); this.storeBall(centre);
  }

  /** Other body parts can close in on us; get pushed along rather than swallowed. */
  private giveWay(centre: Vector3, dt: number): boolean {
    const contacts = this.world.sphereContacts(centre, 0, BALL - 0.03);
    let pushed = false;
    for (let i = 0; i < contacts.count; i++) {
      const hit = contacts.hits[i]!;
      if (hit.frame === this.frame) continue;
      if (hit.distance < -0.25 && this.allowedHold(hit)) {
        // Swallowed: change hosts.
        this.frame = hit.frame; contactPoint.copy(hit.point); v3.copy(hit.normal);
        v4.copy(this.up); flatten(v4, v3); if (v4.lengthSq() < 0.01) { v4.copy(this.facing); flatten(v4, v3); }
        centre.copy(hit.point).addScaledVector(v3, BALL);
        this.storeAnchor(contactPoint, v3, v4.normalize()); this.storeBall(centre);
        return true;
      }
      centre.addScaledVector(hit.normal, Math.min(BALL - 0.03 - hit.distance, 6 * dt)); pushed = true;
    }
    return pushed;
  }

  /** The search under way: which look comes next (-1: none), how far they go, and the best so far, its direction local to the surface. */
  private lookTurn = -1; private lookFar = 0; private lookBest = 0; private lookFirst = 0; private lookLeads = false; private readonly lookWay = new Vector3();
  /**
   * Boxed in, or going round in circles: look a couple of metres along other directions, and if none of them leads anywhere make
   * one long reach for the best hold around. `goal` is where the stick wants to go in the world. One look per step: all of them
   * at once would hold up the picture for three frames, and nobody misses a fifth of a second in a dead end.
   */
  private lookForAWay(dt: number, centre: Vector3, normal: Vector3): boolean {
    if (this.wanderFrame !== this.frame) {
      if (this.wanderFrame === null) { this.wandered = 0; this.wanderMark.copy(this.ballLocal); }
      else { this.wanderMark.applyMatrix4(this.wanderFrame.matrix); if (this.frame) this.wanderMark.applyMatrix4(this.frame.inverse); }
      this.wanderFrame = this.frame; this.climbMark.copy(this.ballLocal); this.stalled = 0; this.lookTurn = -1;
    }
    this.stalled += dt; this.wandered += dt;
    if (this.lookTurn < 0) {
      let lost = false, far = 2.6;
      if (this.stalled > STALL_PATIENCE) {
        lost = this.climbMark.distanceTo(this.ballLocal) < 0.05;
        this.climbMark.copy(this.ballLocal); this.stalled = 0;
      }
      if (this.wandered > DETOUR_PATIENCE) {
        v3.copy(this.ballLocal).sub(this.wanderMark); if (this.frame) v3.applyQuaternion(turn.setFromRotationMatrix(this.frame.matrix));
        if (v3.dot(goal) < 0.22) { lost = true; far = 5; } this.wanderMark.copy(this.ballLocal); this.wandered = 0;
      }
      if (!lost) return false;
      this.lookTurn = 0; this.lookFar = far; this.lookBest = 0.4; this.lookFirst = 0; this.lookLeads = false;
    }
    if (this.lookTurn > 24) return this.lookForAReach(centre, normal);
    // Nine directions, each all the way (only this for straight on), or a little of it and then on as before.
    const look = this.lookTurn++, i = Math.ceil(look / 3), far = this.lookFar, leg = look === 0 ? far : [0.8, 1.7, far][(look - 1) % 3]!;
    const angle = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.62;
    if (flatten(way.copy(wantedWay), normal).lengthSq() < 1e-4) { this.lookTurn = -1; return false; }
    way.normalize(); v3.crossVectors(way, normal).normalize();
    way.multiplyScalar(Math.cos(angle)).addScaledVector(v3, Math.sin(angle)); flatten(way, normal);
    if (way.lengthSq() > 0.01) {
      way.normalize();
      let gain = this.crawler.lookAhead(centre, normal, way, goal, far, leg) - 0.12 * Math.abs(angle) - 0.03 * leg;
      // Twice without an answer: anywhere else is a better place to try from.
      const ahead = gain > this.lookBest; if (this.fruitless > 1) gain += Math.min(0.2 * this.fruitless, 1.4) * this.crawler.travelled;
      if (gain > this.lookBest) { this.lookBest = gain; this.lookFirst = leg; this.lookLeads = ahead; this.lookWay.copy(way); if (this.frame) this.lookWay.transformDirection(this.frame.inverse); }
    }
    if (look < 24) return false;
    if (this.lookFirst > 0) {
      this.endLook();
      this.detour.copy(this.lookWay); this.detourTime = this.lookFirst * 0.55; this.fruitless = this.lookLeads ? 0 : this.fruitless + 1; return false;
    }
    this.fruitless++; this.lookBest = 0; return false;
  }
  private endLook(): void { this.lookTurn = -1; this.stalled = 0; this.wandered = 0; this.climbMark.copy(this.ballLocal); this.wanderMark.copy(this.ballLocal); }
  /** Nothing to crawl to: seven steps each try one direction for a long reach, and the eighth goes the best way, measured from where everything is by then. */
  private lookForAReach(centre: Vector3, normal: Vector3): boolean {
    const turn = this.lookTurn++ - 28, last = turn > 3; if (last) this.endLook();
    if (last && this.lookBest === 0) return false;
    v3.crossVectors(goal, normal); if (v3.lengthSq() < 0.01) v3.crossVectors(wantedWay, normal); v3.normalize();
    const gain = this.crawler.longReach(centre, normal, goal, v3, this.fruitless > 1 ? 1.9 : 1.3, this.frame, last ? this.lookFirst : turn);
    if (!last) { if (gain > this.lookBest) { this.lookBest = gain; this.lookFirst = turn; } return false; }
    return gain > 0 && this.reachAcross(this.crawler.reached, this.crawler.reachedNormal, this.crawler.hold);
  }

  /** One long stretch, body swinging after the hand, to a hold that cannot be crawled to. */
  private reachAcross(centre: Vector3, normal: Vector3, hold: SurfaceHit): boolean {
    const target = headScratch.copy(centre), outward = oldNormal.copy(normal), from = this.normalWorld(relative);
    lip.copy(hold.point);
    v3.copy(WORLD_UP); flatten(v3, outward); if (v3.lengthSq() < 0.05) v3.copy(this.up); v3.normalize();
    const end = beyond.copy(target).addScaledVector(outward, this.params.standoff - BALL).addScaledVector(v3, -0.16 - CENTRE);
    const distance = end.distanceTo(this.position);
    v5.copy(this.position).lerp(end, 0.4).addScaledVector(from, 0.22).addScaledVector(outward, 0.22);
    if (!this.clearWay(end, v5)) { v5.addScaledVector(from, 0.3).addScaledVector(outward, 0.3); if (!this.clearWay(end, v5)) return false; }
    rayHit.material = hold.material;
    this.startVault('lip', hold.frame, lip, end, clamp(0.4 + distance * 0.2, 0.45, 0.75), end.y - this.position.y);
    this.vaultRound = true; this.vaultCatch = true;
    this.vaultVia.copy(v5); this.vaultFace.copy(lip); this.ledgeWall.copy(outward);
    if (hold.frame) { this.vaultVia.applyMatrix4(hold.frame.inverse); this.vaultFace.applyMatrix4(hold.frame.inverse); }
    this.stamina = Math.max(0, this.stamina - 0.015);
    return true;
  }

  /** A flat top just above the hands: pull up onto it. */
  private tryTopOut(normal: Vector3, up: Vector3): boolean {
    v3.copy(normal).setY(0);
    if (v3.lengthSq() < 0.05) return false;
    v3.normalize();
    this.centreOf(v0).addScaledVector(up, 0.62);
    v1.copy(v0).addScaledVector(v3, -(this.params.standoff + 0.3)); v1.y += 0.45;
    if (!this.world.raycast(v1, DOWN, 0.75, rayHit) || rayHit.normal.y < 0.8 || rayHit.frame !== this.frame) return false;
    // Rock overhead, in front of the wall: this is the corner under a roof, not a top.
    if (this.world.raycast(v0, WORLD_UP, Math.max(0, rayHit.point.y - v0.y) + 0.9, rayHit2)) return false;
    // The wall must really end here: nothing in front of the head.
    v2.copy(v0); v2.y = rayHit.point.y + 0.22;
    if (this.world.raycast(v2, v4.copy(v3).multiplyScalar(-1), 0.8, rayHit2)) return false;
    this.ledgeWall.copy(v3);
    savedAnchor.copy(this.anchorLocal);
    this.anchorLocal.copy(rayHit.point).addScaledVector(v3, 0.18); if (this.frame) this.anchorLocal.applyMatrix4(this.frame.inverse);
    if (this.startMantle()) return true;
    this.anchorLocal.copy(savedAnchor);
    return false;
  }

  private standUp(): boolean {
    this.centreOf(centreScratch);
    this.anchorWorld(v4); v5.copy(this.position);
    this.position.copy(this.input.moveY < -0.3 ? v5 : v4); this.position.y += 0.1;
    if (!this.probeGround(0.6) || rayHit.normal.y < Math.cos((this.params.walkableDegrees - 2) * DEGREES)) { this.position.copy(v5); return false; }
    copyHit(rayHit, probeHit);
    if (this.world.raycast(v1.copy(probeHit.point).addScaledVector(WORLD_UP, 0.3), WORLD_UP, 1, rayHit2)) { this.position.copy(v5); return false; }
    // A knob that falls away again within a step is crawled over: getting up on it would only mean sliding off.
    flatten(v2.copy(this.climbVelocity), WORLD_UP); if (v2.lengthSq() < 0.01) flatten(v2.copy(this.cameraForward), WORLD_UP);
    v1.copy(probeHit.point).addScaledVector(v2.normalize(), 0.45).y += 0.6;
    if (!this.world.raycast(v1, DOWN, 1.3, rayHit2) || rayHit2.normal.y < Math.cos(this.params.walkableDegrees * DEGREES)) { this.position.copy(v5); return false; }
    copyHit(probeHit, rayHit);
    this.position.y = rayHit.point.y; this.regrabDelay = Math.max(this.regrabDelay, 0.2);
    this.takeSupport();
    this.smoothing.add(v1.copy(centreScratch).sub(this.centreOf(v4)));
    this.facing.setY(0); if (this.facing.lengthSq() < 0.02) this.facing.copy(this.cameraForward); this.facing.normalize();
    this.setMode('ground'); this.crouch = 0.9;
    this.trackFrame(1 / 120, rayHit.point);
    this.velocity.copy(this.frameVelocityNow).add(this.climbVelocity); this.climbVelocity.set(0, 0, 0);
    return true;
  }

  private release(kind: AirKind): void {
    if (this.frame) this.frame.velocityAt(this.centreOf(v1), frameVelocity); else frameVelocity.set(0, 0, 0);
    if (this.mode === 'hang') this.velocity.copy(this.chestVelocity).lerp(this.legsVelocity, 0.45);
    else this.velocity.copy(frameVelocity).add(this.climbVelocity).addScaledVector(this.normalWorld(v1), 0.8);
    this.regrabDelay = Math.max(this.regrabDelay, 0.14); this.ledgeCooldown = 0.35;
    this.setMode('air'); this.airKind = kind; this.rising = false; this.ledge = false; this.airTime = 1;
  }

  private leapFromSurface(normal: Vector3, upward: Vector3, sideways: Vector3, stick: number): void {
    const p = this.params, x = this.input.moveX, y = this.input.moveY;
    this.jumpBuffered = 0;
    const n = v3.copy(normal), u = v4.copy(upward), s = v5.copy(sideways);
    const carried = exit.copy(this.bestLaunch(v2.copy(u).multiplyScalar(Math.max(0.3, y)).addScaledVector(s, x).addScaledVector(n, 0.2).normalize()));
    this.release('leap');
    this.velocity.copy(carried);
    if (stick < 0.3 || y < -0.5) {
      this.velocity.addScaledVector(n, p.leapOut + 0.6).addScaledVector(WORLD_UP, 5.6 * saturate(1 + n.y));
      v1.copy(n).setY(0); if (v1.lengthSq() > 0.05) this.facing.copy(v1.normalize());
      this.airKind = 'wallJump'; this.regrabDelay = 0.35;
    } else {
      // Along the surface: mostly up, or sideways with a hop. Peels off slightly so the next grab is a real catch.
      this.velocity.addScaledVector(u, Math.max(0, y) * p.leapUp + Math.abs(x) * 3.2)
        .addScaledVector(s, x * p.leapSide).addScaledVector(n, 0.9 + Math.abs(x) * 0.5);
      this.regrabDelay = 0.26; this.stamina = Math.max(0, this.stamina - p.leapStamina * (1.4 - 0.4 * this.climbGrip));
    }
    this.jumps++; this.ledgeCooldown = 0.25;
    this.events.emit('player/jump', { position: this.position, power: 0.75 });
  }

  /** What the hands feel, how much of it reaches the body, and whether the climber is sitting it out. */
  private feelShake(dt: number, load: number): void {
    const p = this.params, stick = Math.min(1, Math.hypot(this.input.moveX, this.input.moveY));
    this.loadFiltered = lerp(this.loadFiltered, load, approach(12, dt));
    // Tense at once, relaxed slowly: between two jolts nobody lets go of their fear.
    const now = smoothstep(p.shakeFrom, p.shakeFull, this.loadFiltered); this.shaken = Math.max(now, lerp(this.shaken, now, approach(3.2, dt)));
    this.braced = stick < 0.15 ? lerp(this.braced, 1, approach(8, dt)) : lerp(this.braced, 0, approach(16, dt));
    this.unsteady = lerp(this.unsteady, saturate(this.loadFiltered / 20) * (1 - 0.5 * this.braced), approach(8, dt));
  }

  /**
   * Load on the hands. Returns true when the player has been thrown. Reaching for the next hold while being shaken costs a hand,
   * holding still costs little; a strong shake takes a hand anyway, and if it goes on, the other one too.
   */
  private updateHold(dt: number, normal: Vector3): boolean {
    const p = this.params;
    const pressing = Math.max(0, this.frameAcceleration.dot(normal)); // a surface that comes at us carries us
    this.feelShake(dt, Math.max(0, this.frameAcceleration.length() - pressing * 0.55));
    const pushing = Math.min(1, Math.hypot(this.input.moveX, this.input.moveY)) * (1 - this.braced);
    const limit = p.handLooseAcceleration * (0.75 + 0.25 * this.climbGrip) * (0.6 + 0.4 * smoothstep(0, 0.3, this.stamina)) * lerp(1, p.braceHold, this.braced);
    // One jolt can be ridden out. Beyond the limit there is half a second to stop reaching and hold on, which is as fast as anyone reacts.
    const risk = Math.max(this.loadFiltered > limit ? 1.4 : 0, this.shaken * pushing);
    this.overreaching = Math.max(0, this.overreaching + dt * (risk > 0.08 ? risk : -0.8));
    if (this.handLoose < 0.1 && this.overreaching > p.pushPatience) {
      this.handLoose = 1; this.overreaching = 0; this.slippedAt = this.time; this.looseHand = Math.floor(this.climbPhase) % 2 ? 'R' : 'L';
      this.events.emit('player/gripLost', { position: this.position, cause: 'slip' });
    }
    if (this.loadFiltered < limit * 0.7 && this.shaken * pushing < 0.3) this.handLoose = Math.max(0, this.handLoose - dt / 0.42);
    const losing = this.handLoose > 0 ? Math.max(this.loadFiltered > limit ? 1 : 0, this.shaken * pushing) : 0;
    this.overloadTime = losing > 0.15 ? this.overloadTime + dt * losing : Math.max(0, this.overloadTime - dt * 1.5);
    // However hard the shake, there is half a second between the first hand slipping and the second.
    const exhausted = this.stamina <= 0;
    if (!exhausted && (this.overloadTime < p.throwAfter || this.time - this.slippedAt < p.throwDelay)) return false;
    this.events.emit('player/gripLost', { position: this.position, cause: exhausted && this.shaken < 0.3 ? 'exhausted' : 'thrown' });
    this.release('thrown'); this.regrabDelay = 0.55;
    return true;
  }

  /** A plate can break off under someone who rests on it: at rest nothing else would ask. */
  private holdBroke(dt: number): boolean {
    this.holdChecked += dt; if (this.holdChecked < 0.2) return false; this.holdChecked = 0;
    if (this.world.closestSurface(this.anchorWorld(v0), 0.3, probeHit)) return false;
    this.release('fall'); return true;
  }
  private holdChecked = 0;

  // ================================================================ hanging

  /** Is there space for a body below this hold, straight down or leaning to one side? In a crack one goes on climbing. Leaves the way down in `hangingWay`. */
  private roomToHang(point: Vector3): boolean {
    for (let i = 0; i < 9; i++) {
      const lean = i === 0 ? 0 : i < 5 ? 0.45 : 0.8, turn = (i * Math.PI) / 2 + (i < 5 ? 0 : Math.PI / 4);
      hangingWay.set(Math.sin(lean) * Math.cos(turn), -Math.cos(lean), Math.sin(lean) * Math.sin(turn));
      if (this.world.raycast(v0.copy(point).addScaledVector(hangingWay, 0.05), hangingWay, UPPER_LINK + LOWER_LINK, probeHit)) continue; // deep inside the rock no surface is near either
      if (this.world.closestSurface(v0.copy(point).addScaledVector(hangingWay, UPPER_LINK), 0.2, probeHit) && probeHit.distance < 0.16) continue;
      if (!this.world.closestSurface(v0.addScaledVector(hangingWay, LOWER_LINK), 0.16, probeHit) || probeHit.distance > 0.12) return true;
    }
    return false;
  }

  private enterHangAt(point: Vector3, normal: Vector3, frame: MovingFrame | null, ledge: boolean, oneHanded: boolean): void {
    contactPoint.copy(point); contactNormal.copy(normal);
    this.centreOf(centreScratch);
    if (frame) frame.velocityAt(centreScratch, frameVelocity); else frameVelocity.set(0, 0, 0);
    // Seed the pendulum from where the body actually is and how it moves.
    this.chest.copy(centreScratch).addScaledVector(this.up, CHEST_ABOVE_CENTRE);
    this.legs.copy(centreScratch).addScaledVector(this.up, CHEST_ABOVE_CENTRE - LOWER_LINK);
    if (this.mode === 'climb') this.chestVelocity.copy(frameVelocity).add(this.climbVelocity); else this.chestVelocity.copy(this.velocity);
    this.legsVelocity.copy(this.chestVelocity);
    // A body hangs below its hands. Where it came from above them it is swung under, instead of tumbling over the hold.
    v0.copy(point).sub(this.chest).normalize(); if (v0.y < 0.35) { v0.y = 0; if (v0.lengthSq() < 1e-4) v0.copy(this.facing).setY(0); v0.normalize().multiplyScalar(0.94).setY(0.35); }
    v1.copy(this.up); if (v1.y < 0.2) { v1.y = 0; if (v1.lengthSq() < 1e-4) v1.copy(this.facing).negate().setY(0); v1.normalize().multiplyScalar(0.98).setY(0.2); }
    this.chest.copy(point).addScaledVector(v0, -UPPER_LINK); this.legs.copy(this.chest).addScaledVector(v1, -LOWER_LINK);
    // Where that is inside the rock, the body takes the way that is free: squeezed out blindly it can end up lying above its own hands.
    if (!ledge && this.world.closestSurface(this.chest, 0.2, probeHit) && probeHit.distance < 0.12 && this.roomToHang(point)) this.hangAlong(point, hangingWay);
    this.lyingTime = 0; this.resetProgress(); this.setMode('hang'); this.frame = frame; this.hasSupport = false; this.ledge = ledge; this.crouch = 0;
    if (ledge) {
      this.ledgeWall.copy(contactNormal).setY(0).normalize(); this.facing.copy(this.ledgeWall).multiplyScalar(-1);
      this.ledgeWallLocal.copy(this.ledgeWall); if (frame) this.ledgeWallLocal.transformDirection(frame.inverse);
    }
    v0.copy(this.facing); flatten(v0, contactNormal); if (v0.lengthSq() < 0.01) { v0.copy(this.up); flatten(v0, contactNormal); }
    this.storeAnchor(contactPoint, contactNormal, v0.normalize());
    ball.copy(contactPoint).addScaledVector(contactNormal, BALL); if (!ledge) this.crawler.settle(ball);
    this.storeBall(ball);
    this.grabs++; this.lastGrabOneHanded = oneHanded; this.handLoose = oneHanded ? 1 : 0; this.slippedAt = this.time;
    this.looseHand = this.catchSide; this.catchSide = this.catchSide === 'L' ? 'R' : 'L';
    this.overloadTime = 0; this.loadFiltered = 0; this.overreaching = 0; this.shaken = 0; this.braced = 0; this.climbVelocity.set(0, 0, 0);
    this.trackFrame(1 / 120, contactPoint);
    // Placing the body under the hold is not motion: it keeps the velocity it came with.
    seedChest.copy(this.chestVelocity); seedLegs.copy(this.legsVelocity);
    for (let i = 0; i < 3; i++) { this.solvePendulum(1 / 120, pendulumHold.copy(contactPoint)); this.chestVelocity.copy(seedChest); this.legsVelocity.copy(seedLegs); }
    this.smoothing.add(centreScratch.sub(this.centreOf(v0)));
    this.events.emit('player/grab', { position: contactPoint, material: this.climbMaterial, oneHanded });
  }

  private hangAlong(hold: Vector3, down: Vector3): void { this.chest.copy(hold).addScaledVector(down, UPPER_LINK); this.legs.copy(this.chest).addScaledVector(down, LOWER_LINK); }

  private solvePendulum(dt: number, hold: Vector3): void {
    const chestBefore = v1.copy(this.chest), legsBefore = v2.copy(this.legs), quickest = Math.max(v3.copy(this.chestVelocity).sub(this.frameVelocityNow).length(), v3.copy(this.legsVelocity).sub(this.frameVelocityNow).length()) + SQUEEZED_SPEED;
    // Toes on the rock steady the swing: a foot that stands takes the motion out of the legs.
    const damping = approach((this.ledge ? 2.6 : 0.75) + 3 * this.footing, dt), legDamping = approach((this.ledge ? 2.6 : 0.75) + 9 * this.footing, dt);
    this.chestVelocity.y -= this.params.gravity * dt; this.legsVelocity.y -= this.params.gravity * dt;
    // Muscles and air resist motion relative to the hold, not to the world.
    this.chestVelocity.addScaledVector(v3.copy(this.chestVelocity).sub(this.frameVelocityNow), -damping);
    this.legsVelocity.addScaledVector(v3.copy(this.legsVelocity).sub(this.frameVelocityNow), -legDamping);
    if (!this.ledge && this.wish.lengthSq() > 0.02) this.legsVelocity.addScaledVector(this.wish, 5.5 * dt); // pump the swing
    this.chest.addScaledVector(this.chestVelocity, dt); this.legs.addScaledVector(this.legsVelocity, dt);
    for (let i = 0; i < 4; i++) {
      v3.copy(this.chest).sub(hold); const upper = v3.length();
      if (upper > 1e-5) this.chest.addScaledVector(v3, (UPPER_LINK - upper) / upper);
      v3.copy(this.legs).sub(this.chest); const lower = v3.length();
      if (lower > 1e-5) {
        const correction = (LOWER_LINK - lower) / lower;
        this.legs.addScaledVector(v3, correction * 0.6); this.chest.addScaledVector(v3, -correction * 0.4);
      }
      // The spine does not fold: keep the lower link within about 60 degrees of the upper one.
      v3.copy(hold).sub(this.chest).normalize(); v4.copy(this.chest).sub(this.legs).normalize();
      const bend = v3.dot(v4);
      if (bend < 0.5) this.legs.copy(this.chest).addScaledVector(v4.lerp(v3, (0.5 - bend) * 0.7).normalize(), -LOWER_LINK);
      this.pushOut(this.chest, 0.24); this.pushOut(this.legs, this.ledge ? 0.17 : 0.2);
      // Nor does a hanging body turn over, however tight the place: the chest stays below the hands and the legs below the chest.
      this.keepBelow(this.chest, hold, UPPER_LINK, 0.3); this.keepBelow(this.legs, this.chest, LOWER_LINK, 0.15);
    }
    this.chestVelocity.copy(this.chest).sub(chestBefore).divideScalar(dt); this.legsVelocity.copy(this.legs).sub(legsBefore).divideScalar(dt);
    // Being squeezed out of a narrow place is no swing: what the rock pushes is not kept as speed.
    this.limitSwing(this.chestVelocity, quickest); this.limitSwing(this.legsVelocity, quickest);
    this.up.copy(this.chest).sub(this.legs).normalize();
    this.position.copy(this.chest).addScaledVector(this.up, -(CENTRE + CHEST_ABOVE_CENTRE));
  }
  private limitSwing(velocity: Vector3, quickest: number): void {
    velocity.copy(swing.copy(velocity).sub(this.frameVelocityNow).clampLength(0, quickest)).add(this.frameVelocityNow).clampLength(0, 45);
  }
  private keepBelow(point: Vector3, above: Vector3, length: number, highest: number): void {
    v3.copy(point).sub(above); const distance = v3.length(); if (distance < 1e-4 || v3.y <= highest * distance) return;
    v3.y = 0; const flat = v3.length(); if (flat < 1e-4) v3.copy(this.facing).setY(0).normalize(); else v3.divideScalar(flat);
    v3.multiplyScalar(Math.sqrt(1 - highest * highest)).setY(highest); point.copy(above).addScaledVector(v3, length);
  }
  private pushOut(point: Vector3, radius: number): void {
    const contacts = this.world.sphereContacts(point, radius, 0);
    for (let i = 0; i < contacts.count; i++) {
      const hit = contacts.hits[i]!;
      if (hit.distance < 0) point.addScaledVector(hit.normal, Math.min(-hit.distance, SQUEEZE));
    }
  }

  private stepHang(dt: number): void {
    const p = this.params;
    if (!this.ledge && !this.input.grip) { this.release('fall'); return; }
    if (this.ledge && this.slideBuffered > 0) { this.slideBuffered = 0; this.release('fall'); this.ledgeCooldown = 0.6; return; }
    if (this.input.grip) { const stay = this.findStay(); if (stay) { this.enterDraw(stay); return; } }
    const hold = this.anchorWorld(contactPoint); this.trackFrame(dt, hold);
    const normal = this.normalWorld(contactNormal);
    // The body's own swing already carries what the frame does; the hands still feel all of it.
    if (this.updateHold(dt, normal) || this.holdBroke(dt)) return;
    if (this.ledge ? this.moveAlongLedge(dt, hold) : this.moveUnderCeiling(dt, hold, normal)) return;
    if (this.mode !== 'hang') return;
    if (this.modeTime > SETTLE && this.touchDown()) return;

    pendulumHold.copy(hold).addScaledVector(normal, 0.025);
    this.solvePendulum(dt, pendulumHold);
    flatten(this.facing, this.up);
    if (this.facing.lengthSq() < 0.01) { this.facing.copy(this.cameraForward); flatten(this.facing, this.up); }
    this.facing.normalize();
    this.velocity.copy(this.chestVelocity).lerp(this.legsVelocity, 0.4);
    this.relativeVelocity.copy(this.velocity).sub(this.frameVelocityNow);
    this.lyingTime = !this.ledge && this.up.y < LYING && this.chest.y > hold.y - 0.12 ? this.lyingTime + dt : 0;
    let cramped = false;
    if (this.lyingTime > LYING_TIME) {
      this.lyingTime = 0; cramped = !this.roomToHang(contactPoint.copy(hold));
      if (!cramped) { // there is room, only the body is on the wrong side of the hold
        this.centreOf(centreScratch); this.hangAlong(hold, hangingWay); this.chestVelocity.copy(this.frameVelocityNow); this.legsVelocity.copy(this.frameVelocityNow);
        this.up.copy(this.chest).sub(this.legs).normalize(); this.position.copy(this.chest).addScaledVector(this.up, -(CENTRE + CHEST_ABOVE_CENTRE));
        this.smoothing.add(centreScratch.sub(this.centreOf(v0)));
      }
    }
    if (!cramped && (this.ledge || normal.y < p.hangLeave || (this.modeTime < LINGER && normal.y < 0))) return;

    // The hold has turned back into a wall.
    nearHit.point.copy(contactPoint); nearHit.normal.copy(normal); nearHit.frame = this.frame; nearHit.grip = this.climbGrip; nearHit.material = this.climbMaterial;
    this.ballWorld(ball); if (this.crawler.findHold(ball, probeHit)) copyHit(probeHit, nearHit);
    this.velocity.lerp(this.frameVelocityNow, 0.6);
    this.attach(nearHit, false);
  }

  private moveAlongLedge(dt: number, hold: Vector3): boolean {
    this.ledgeWall.copy(this.ledgeWallLocal); if (this.frame) this.ledgeWall.transformDirection(this.frame.matrix);
    this.ledgeWall.setY(0).normalize();
    this.facing.copy(this.ledgeWall).multiplyScalar(-1);
    sideScratch.crossVectors(WORLD_UP, this.ledgeWall); // the climber's right when facing the wall
    const along = this.wish.dot(sideScratch), into = -this.wish.dot(this.ledgeWall);
    if (this.modeTime > 0.22 && (this.jumpBuffered > 0 ? into > -0.3 : into > 0.55) && this.startMantle()) { this.jumpBuffered = 0; return true; }
    if (this.jumpBuffered > 0) { this.leapFromSurface(this.ledgeWall, WORLD_UP, sideScratch, 0); return true; }
    const pull = 0.35 + 1.1 * Math.sin(Math.PI * (this.climbPhase - Math.floor(this.climbPhase))) ** 2;
    this.climbVelocity.lerp(v3.copy(sideScratch).multiplyScalar(Math.abs(along) > 0.35 ? along * 1.05 * pull * (1 - 0.94 * this.shaken) : 0), approach(10, dt));
    const speed = this.climbVelocity.length();
    let moved = false;
    if (speed >= 0.01) {
      this.climbPhase += (speed * dt) / 0.4;
      v0.copy(hold).addScaledVector(this.climbVelocity, dt).addScaledVector(this.ledgeWall, 0.35); v0.y -= 0.12;
      v4.copy(this.ledgeWall).multiplyScalar(-1);
      if (this.world.raycast(v0, v4, 0.8, rayHit2) && Math.abs(rayHit2.normal.y) < 0.5) {
        v1.copy(rayHit2.point).addScaledVector(v4, 0.1); v1.y += 0.5;
        if (this.world.raycast(v1, DOWN, 0.8, rayHit) && rayHit.normal.y > 0.65) {
          hold.set(rayHit2.point.x, rayHit.point.y, rayHit2.point.z).addScaledVector(v4, 0.01);
          this.ledgeWall.lerp(v3.copy(rayHit2.normal).setY(0).normalize(), approach(12, dt)).normalize();
          this.frame = rayHit.frame; this.storeAnchor(hold, this.ledgeWall, WORLD_UP);
          this.ledgeWallLocal.copy(this.ledgeWall); if (this.frame) this.ledgeWallLocal.transformDirection(this.frame.inverse);
          moved = true;
        }
      }
      if (!moved) this.climbVelocity.set(0, 0, 0); // the ledge ends
    }
    this.stalled = !moved && this.wish.lengthSq() > 0.15 && this.shaken < 0.35 ? this.stalled + dt : 0;
    if (this.stalled > 0.45) {
      if (this.input.grip) {
        v0.copy(hold).addScaledVector(this.ledgeWall, 0.25); v0.y -= 0.45;
        if (this.world.closestSurface(v0, 0.9, nearHit) && nearHit.grip > this.params.minimumGrip && nearHit.normal.y < 0.68) { this.attach(nearHit, false); return true; }
        if (this.tryGrab()) return true;
      } else if (into < -0.5) {
        this.release('fall'); this.ledgeCooldown = 0.6; return true;
      }
    }
    return false;
  }

  /** Hand over hand, camera relative. */
  private moveUnderCeiling(dt: number, hold: Vector3, normal: Vector3): boolean {
    if (this.jumpBuffered > 0 && this.modeTime > 0.1) {
      this.jumpBuffered = 0; this.release('leap');
      this.velocity.addScaledVector(this.wish, 3.4); this.velocity.y += 4.2; this.jumps++; this.regrabDelay = 0.3;
      this.events.emit('player/jump', { position: this.position, power: 0.6 });
      return true;
    }
    const pull = 0.4 + 1.2 * Math.sin(Math.PI * (this.climbPhase - Math.floor(this.climbPhase))) ** 2;
    v3.copy(this.wish); flatten(v3, normal);
    this.climbVelocity.lerp(v3.multiplyScalar(0.95 * pull * (1 - this.handLoose) * (1 - 0.94 * this.shaken)), approach(9, dt));
    if (this.wish.lengthSq() > 0.05) this.facing.lerp(v3.copy(this.wish).normalize(), approach(3.5, dt));
    const speed = this.climbVelocity.length();
    if (speed < 0.02 && this.wish.lengthSq() < 0.05) { this.stalled = 0; this.lookTurn = -1; return false; }
    this.climbPhase += (speed * dt) / 0.44;
    this.ballWorld(ball); this.giveWay(ball, dt);
    goal.copy(this.wish); if (this.input.moveY > 0.3) goal.addScaledVector(WORLD_UP, 0.9); goal.normalize();
    way.copy(this.climbVelocity).normalize();
    if (this.detourTime > 0 && this.wish.lengthSq() > 0.05) {
      this.detourTime -= dt; v3.copy(this.detour); if (this.frame) v3.transformDirection(this.frame.matrix);
      if (flatten(v3, normal).lengthSq() > 0.05) { way.copy(v3.normalize()); this.detour.copy(way); if (this.frame) this.detour.transformDirection(this.frame.inverse); }
    }
    v4.copy(ball);
    // Only something overhead can be hung from: the same body curving up into a wall is fine, a floor or a wall going down is not.
    const usable = this.crawl(ball, v4, normal, way, speed * dt, hold) && (this.crawler.heading.y > -0.75 || this.detourTime > 0);
    if (!usable) { ball.copy(v4); this.climbVelocity.multiplyScalar(0.8); this.storeBall(ball); } else {
      // Reaching across a slick band or crease moves the pendulum pivot smoothly instead of teleporting it.
      const jump = v3.copy(nearHit.point).sub(hold).length(), limit = Math.max(speed * 2, 2.5) * dt;
      if (jump > limit) hold.addScaledVector(v3, limit / jump); else hold.copy(nearHit.point);
      this.climbGrip = nearHit.grip; this.climbMaterial = nearHit.material; this.frame = nearHit.frame;
      this.surfaceNormal(ball, way, normal, this.frame, v3);
      normal.lerp(v3, approach(9, dt)).normalize();
      this.storeAnchor(hold, normal, flatten(way, normal).normalize()); this.storeBall(ball);
    }
    if (this.wish.lengthSq() < 0.1 || this.handLoose > 0.5 || this.shaken > 0.35) return false;
    // Rolling up over an edge: one swing round it reads better than crawling, and lands on top where someone fits.
    if (usable && this.modeTime > LINGER && this.crawler.heading.y > 0.35 && this.reachRoundLip(hold)) return true;
    wantedWay.copy(this.wish);
    if (this.stalled + dt > STALL_PATIENCE && this.climbMark.distanceTo(this.ballLocal) < 0.05 && this.reachRoundLip(hold)) return true;
    return this.lookForAWay(dt, ball, normal);
  }

  /**
   * An edge blocks the way along an underside, or a wall does. Finds the nearest lip in any horizontal direction and swings
   * round it: onto the top if someone fits there, otherwise onto the outer face.
   */
  private reachRoundLip(hold: Vector3): boolean {
    const p = this.params, frame = this.frame;
    let nearest = 1.25; exit.set(0, 0, 0);
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2; v3.set(Math.sin(angle), 0, Math.cos(angle));
      v0.copy(hold); v0.y -= 0.14;
      const clear = this.world.raycast(v0, v3, 1.5, rayHit) ? rayHit.distance : 1.5; // a wall on this side ends the search there
      // Of two lips equally far away, take the one the stick points at.
      const bias = this.wish.dot(v3) * 0.15;
      for (let reach = 0.1; reach < Math.min(clear - 0.3, nearest + bias); reach += 0.1) {
        v1.copy(v0).addScaledVector(v3, reach);
        if (this.world.raycast(v1, WORLD_UP, 0.6, rayHit)) continue;
        nearest = reach - bias; exit.copy(v3); lip.copy(v1); break;
      }
    }
    if (exit.lengthSq() === 0) return false;
    v4.copy(exit).multiplyScalar(-1);
    // The top: come down on it from above, just inside the lip.
    beyond.copy(lip).addScaledVector(exit, -0.32); beyond.y = hold.y + 1.35;
    let topped = this.world.raycast(beyond, DOWN, 1.4, rayHit) && rayHit.normal.y > 0.72 && rayHit.frame === frame && rayHit.point.y > hold.y + 0.02;
    if (topped) {
      v2.copy(rayHit.point);
      if (this.world.raycast(v1.copy(v2).addScaledVector(WORLD_UP, 0.2), WORLD_UP, 1, rayHit2)) topped = false;
    }
    this.legsVelocity.copy(this.frameVelocityNow); this.chestVelocity.copy(this.frameVelocityNow);
    this.ledgeWall.copy(exit);
    if (topped) {
      const end = beyond.copy(v2); lip.y = v2.y; lip.addScaledVector(exit, -0.06);
      if (!this.beginRound(frame, end, clamp(0.55 + (v2.y - hold.y) * 0.25, 0.6, 0.85), false)) return false;
      this.vaultExitVelocity.copy(v4).multiplyScalar(0.8);
      return true;
    }
    // The outer face, tried a little higher and a little lower.
    for (let k = 0; k < 4; k++) {
      v1.copy(lip).addScaledVector(exit, 0.6); v1.y = hold.y + 0.55 - k * 0.14;
      if (!this.world.raycast(v1, v4, 1.3, rayHit) || rayHit.grip <= p.minimumGrip || rayHit.frame !== frame || rayHit.normal.dot(exit) < 0.25) continue;
      this.vaultFace.copy(rayHit.point); lip.copy(rayHit.point);
      const end = beyond.copy(rayHit.point).addScaledVector(exit, p.standoff + 0.02); end.y -= CENTRE + 0.16;
      if (!this.beginRound(frame, end, 0.62, true)) continue;
      if (frame) this.vaultFace.applyMatrix4(frame.inverse);
      return true;
    }
    return false;
  }
  private beginRound(frame: MovingFrame | null, end: Vector3, duration: number, catches: boolean): boolean {
    const height = end.y - this.position.y;
    v5.copy(this.position); v5.y = lerp(this.position.y, end.y, 0.35);
    // Swing well clear of the edge on the way.
    const out = Math.max(v0.copy(end).sub(v5).dot(exit), v0.copy(lip).sub(v5).dot(exit)) + 0.95;
    v5.addScaledVector(exit, out);
    let clear = this.clearWay(end, v5); for (let wider = 0; wider < 3 && !clear; wider++) clear = this.clearWay(end, v5.addScaledVector(exit, 0.35)); if (!clear) return false;
    this.facing.copy(exit).multiplyScalar(-1);
    this.startVault(catches ? 'lip' : 'mantle', frame, lip, end, duration, height);
    this.vaultRound = true; this.vaultCatch = catches; this.vaultVia.copy(v5); if (frame) this.vaultVia.applyMatrix4(frame.inverse);
    return true;
  }

  /** Feet that can reach the floor stand on it. */
  private touchDown(): boolean {
    // Who has just reached up from a ledge and climbs on is not put back on it.
    if (this.input.grip && this.wish.lengthSq() > 0.1 && this.input.moveY > -0.2 && this.modeTime < 1.4) return false;
    v0.copy(this.chest);
    const standing = CENTRE + CHEST_ABOVE_CENTRE;
    if (!this.world.raycast(v0, DOWN, standing + 0.02, rayHit) || rayHit.normal.y < 0.7) return false;
    if (rayHit.distance < 0.8) return false; // no room; the squeeze takes care of it
    PlayerController.hitVelocity(rayHit, frameVelocity);
    if (this.chestVelocity.y - frameVelocity.y > 1.5) return false; // on the way up
    this.centreOf(centreScratch);
    v2.set(this.chest.x, rayHit.point.y, this.chest.z); v5.copy(this.position); this.position.copy(v2);
    if (!this.probeGround(0.3) || rayHit.normal.y < 0.7) { this.position.copy(v5); return false; }
    this.position.y = rayHit.point.y; this.takeSupport(); this.up.lerp(WORLD_UP, 0.5).normalize();
    this.smoothing.add(centreScratch.sub(this.centreOf(v4)));
    this.facing.setY(0); if (this.facing.lengthSq() < 0.02) this.facing.copy(this.cameraForward); this.facing.normalize();
    v5.copy(this.velocity); this.ledge = false; this.setMode('ground'); this.crouch = 0.7; this.regrabDelay = 0.35;
    this.trackFrame(1 / 120, rayHit.point);
    flatten(v5.sub(this.frameVelocityNow), this.groundNormal); if (v5.length() > 5) v5.setLength(5);
    this.velocity.copy(this.frameVelocityNow).add(v5); this.relativeVelocity.copy(v5); this.climbVelocity.set(0, 0, 0);
    return true;
  }

  // ================================================================ caught between a heavy thing and the floor

  /** A foot, a hand or a belly closing on the floor with us in between shoves us out sideways; it never passes through. */
  private checkSqueeze(dt: number): void {
    if (this.squeezeTime > 0) { this.escapeSqueeze(dt); return; }
    if (this.mode === 'vault' || this.mode === 'draw' || this.mode === 'dead') return;
    const hanging = this.mode === 'hang';
    if (hanging) v0.copy(this.chest); else if (this.mode === 'tumble') v0.copy(this.position).addScaledVector(WORLD_UP, 0.36); else this.centreOf(v0);
    if (!this.world.raycast(v0, WORLD_UP, 1.15, rayHit) || rayHit.frame === null || rayHit.normal.y > -0.35) return;
    const above = rayHit.distance;
    if (!this.world.raycast(v0, DOWN, 1.4, rayHit2) || rayHit2.normal.y < 0.5 || rayHit2.frame === rayHit.frame) return;
    const gap = above + rayHit2.distance;
    PlayerController.hitVelocity(rayHit, v1); PlayerController.hitVelocity(rayHit2, v2);
    const closing = v2.y - v1.y;
    if (closing < 0.4 || gap - closing * 0.12 > 1.05) return;
    // Nearest way out from under it.
    const floor = headScratch.copy(rayHit2.point); floor.y += 0.12;
    let nearest = 6; exit.copy(this.facing).setY(0).normalize();
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2; v3.set(Math.sin(angle), 0, Math.cos(angle));
      for (let reach = 0.35; reach < nearest; reach += 0.35) {
        v4.copy(floor).addScaledVector(v3, reach); v4.y += 0.2;
        if (this.world.raycast(v4, WORLD_UP, 1.7, rayHit) && rayHit.normal.y < 0) continue;
        nearest = reach; exit.copy(v3); break;
      }
    }
    this.squeezeDirection.copy(exit); this.squeezeTime = 0.9; this.squeezeSpeed = clamp((nearest + 0.45) / Math.max(0.06, (gap - 0.35) / closing), 6, 20);
    this.position.set(v0.x, Math.max(rayHit2.point.y, v0.y - 0.5), v0.z);
    this.velocity.copy(exit).multiplyScalar(this.squeezeSpeed);
    this.hits++; this.lastHitDirection.copy(exit);
    this.events.emit('player/hurt', { position: this.position, severity: saturate(0.35 + closing * 0.05) });
    if (hanging || this.mode === 'climb') this.events.emit('player/gripLost', { position: this.position, cause: 'thrown' });
    this.enterTumble(); this.regrabDelay = 0.6;
  }
  private escapeSqueeze(dt: number): void {
    this.squeezeTime -= dt;
    v0.copy(this.position); v0.y += 0.1;
    const covered = this.world.raycast(v0, WORLD_UP, 1.3, rayHit) && rayHit.normal.y < 0 && rayHit.frame !== null
      || (this.world.closestSurface(v0, 0.5, rayHit) && rayHit.distance < -0.05 && rayHit.frame !== null);
    if (this.mode === 'tumble' && covered && this.squeezeTime > 0) return;
    this.squeezeTime = 0;
    const flat = Math.hypot(this.velocity.x, this.velocity.z);
    if (flat > 6.5) { this.velocity.x *= 6.5 / flat; this.velocity.z *= 6.5 / flat; }
  }
  private squeezeTime = 0; private squeezeSpeed = 0; private readonly squeezeDirection = new Vector3();

  // ================================================================ stamina

  /** 0..1, set by the animator: hands and feet have not caught up, so the climb waits for them. Never needed headless. */
  footing = 0;
  heldBack = 0;
  /** Seconds the climber has kept still on moss. */
  mossTime = 0;
  private updateStamina(dt: number): void {
    const p = this.params, climbing = this.mode === 'climb' || this.mode === 'hang';
    if (climbing) {
      const base = 1 / lerp(p.staminaStone, p.staminaMoss, smoothstep(0.35, 1, this.climbGrip));
      const overhang = this.mode === 'hang' ? (this.ledge ? 0.7 : 1.4) : 1 + 0.9 * saturate(-this.normalWorld(v0).y * 2);
      const effort = saturate(this.climbVelocity.length() / 0.9), idle = lerp(0.4, 0.65, saturate(this.shaken * 3)), moving = idle + (1 - idle) * effort * (this.input.sprint ? 1.6 : 1);
      const fight = lerp(p.shakeDrain, p.shakeDrainBraced, this.braced) * this.shaken;
      // Moss is a place to rest: deep holds, and a hand to spare. Whoever keeps still there gets most of their strength back, so green patches make a route.
      const steep = this.normalWorld(v0).y > -0.3, resting = this.mode === 'climb' && steep && this.climbGrip > p.restGrip && effort < 0.2 && this.shaken < 0.05;
      this.mossTime = resting ? this.mossTime + dt : 0;
      if (this.mossTime > 0.7) this.stamina = Math.max(this.stamina, Math.min(p.restCeiling, this.stamina + dt / p.restRecovery));
      else this.stamina = Math.max(0, this.stamina - dt * base * overhang * moving * (1 + fight));
    } else if (this.mode === 'draw') {
      // Heaving is what tires. Hugging the spike lets the hook carry the weight, so the arms come back a little; more so on a floor.
      const rest = this.drawStanding ? 1 / 7 : 1 / 11;
      this.stamina = clamp(this.stamina + dt * (rest * this.braced * (1 - this.shaken) - (1 - this.braced) / p.drawDrain - 0.04 * this.shaken), 0, 1);
    } else if (this.airStill > 0.3) this.stamina = Math.min(1, this.stamina + dt / p.staminaRecovery);
    else if (this.hasSupport) this.stamina = Math.min(1, this.stamina + dt / p.staminaRecovery);
    if (!climbing) this.mossTime = 0;
    // Three clear stages, at a half, a quarter and a tenth. They last until the arms have recovered, also on the ground.
    const tired = 0.3 * smoothstep(0.52, 0.48, this.stamina) + 0.3 * smoothstep(0.27, 0.23, this.stamina) + 0.4 * smoothstep(0.12, 0.08, this.stamina);
    const goal = saturate(tired + (climbing || this.mode === 'draw' ? 0.5 * this.shaken : 0));
    this.strain = lerp(this.strain, goal, approach(5, dt));
  }

  // ================================================================ drawing a stay

  private stayWorld(stay: Stay, position: Vector3, direction: Vector3): void {
    position.copy(stay.localPosition); direction.copy(stay.localDirection);
    if (stay.frame) { position.applyMatrix4(stay.frame.matrix); direction.transformDirection(stay.frame.matrix); }
  }
  private findStay(): Stay | null {
    if (this.stays.length === 0 || this.regrabDelay > 0 || this.shaken > 0.4 || this.handLoose > 0.5) return null; // no seating a hook in the middle of a shake
    this.centreOf(v0).addScaledVector(this.up, 0.25);
    let best: Stay | null = null, nearest = this.params.drawReach;
    for (const stay of this.stays) {
      if (stay.progress >= 1) continue;
      this.stayWorld(stay, v1, v2);
      const distance = v0.distanceTo(v1);
      if (distance < nearest) { nearest = distance; best = stay; }
    }
    return best;
  }

  private enterDraw(stay: Stay): void {
    this.centreOf(centreScratch);
    this.setMode('draw'); this.drawing = stay; this.frame = stay.frame; this.hasSupport = false; this.drawPulsePhase = 0; this.drawEffort = 0;
    this.stayWorld(stay, contactPoint, v2); this.trackFrame(1 / 120, contactPoint);
    this.grabs++; this.lastGrabOneHanded = false; this.handLoose = 0; this.loadFiltered = 0; this.overloadTime = 0; this.climbVelocity.set(0, 0, 0);
    this.poseForDraw(1 / 120, centreScratch);
    this.events.emit('player/grab', { position: contactPoint, material: 'bronze', oneHanded: false });
  }

  /**
   * A tug of war with the spike: hook over the shaft outside its collar, body beside it, thrown back with each heave. Between
   * heaves the hook is slid back along the shaft. Where there is a floor the feet stand on it, otherwise they brace on the wall.
   */
  private poseForDraw(dt: number, keep: Vector3 | null): void {
    const stay = this.drawing!;
    this.stayWorld(stay, v1, this.drawAxis);
    const axis = this.drawAxis, effort = this.drawEffort;
    // Up along the surface; on level ground, keep the tangent continuous instead of flipping when the stay tilts past vertical.
    if (keep) {
      v3.copy(WORLD_UP); flatten(v3, axis);
      if (v3.length() < 0.35) { v3.copy(this.facing).multiplyScalar(-1); flatten(v3, axis); }
      if (v3.lengthSq() < 1e-4) { v3.set(1, 0, 0); flatten(v3, axis); }
      v3.normalize();
    } else {
      v3.copy(this.drawUpLocal); if (stay.frame) v3.transformDirection(stay.frame.matrix);
      flatten(v3, axis);
      if (v3.lengthSq() < 1e-4) { v3.copy(this.facing).multiplyScalar(-1); flatten(v3, axis); }
      if (v3.lengthSq() < 1e-4) { v3.set(1, 0, 0); flatten(v3, axis); }
      v3.normalize();
      v4.copy(WORLD_UP); flatten(v4, axis);
      const upness = smoothstep(0.3, 0.7, v4.length());
      if (upness > 0.01) {
        v4.normalize();
        if (v3.dot(v4) < -0.95) v4.addScaledVector(v2.crossVectors(axis, v3), 0.2).normalize();
        v3.lerp(v4, approach(4 * upness, dt)); flatten(v3, axis).normalize();
      }
    }
    this.drawUpLocal.copy(v3); if (stay.frame) this.drawUpLocal.transformDirection(stay.frame.inverse);
    v2.crossVectors(axis, v3);
    if (keep) { this.drawSide = v0.copy(keep).sub(v1).dot(v2) < 0 ? -1 : 1; this.drawTravel = 0; this.drawFloor = NaN; }
    const flat = smoothstep(0.55, 0.9, axis.y);
    v2.multiplyScalar(this.drawSide);
    const shaft = v5.copy(v1).addScaledVector(axis, DRAW_REACH_OUT + this.drawTravel);
    this.drawGrip.copy(shaft).addScaledVector(v2, SHAFT * 0.75 * (1 - flat)).addScaledVector(v3, SHAFT * (0.7 - flat * 1.7));
    // Is there a floor to stand on under the place beside the shaft?
    // A spike that points down hangs under an overhang: no floor there is for standing on. Each limit has a margin, so a swaying giant does not flip the pose.
    if (axis.y < 0.55 && axis.y > (this.drawStanding ? -0.45 : -0.3)) {
      v0.copy(shaft).addScaledVector(v2, 0.5).addScaledVector(axis, 0.1);
      const floor = this.world.raycast(v0, DOWN, this.drawStanding ? 1.9 : 1.7, rayHit) && rayHit.normal.y > 0.6 && rayHit.distance > 0.55 ? rayHit.point.y : NaN;
      this.drawFloor = Number.isNaN(floor) || Number.isNaN(this.drawFloor) ? floor : lerp(this.drawFloor, floor, approach(8, dt));
    } else this.drawFloor = NaN;
    this.drawStanding = !Number.isNaN(this.drawFloor);
    const lean = (this.drawStanding ? 0.12 + 0.5 * effort : 0.42 + 0.38 * effort), blend = keep ? 0.3 : approach(10, dt);
    v4.copy(this.drawStanding ? WORLD_UP : v3).multiplyScalar(1 - flat * 0.75).addScaledVector(axis, lerp(lean, 1, flat)).normalize();
    this.up.lerp(v4, blend).normalize();
    v4.copy(axis).multiplyScalar(flat - 1).addScaledVector(v3, -flat); if (this.drawStanding) v4.setY(0).normalize().addScaledVector(v2, -0.35);
    this.facing.lerp(v4, blend);
    flatten(this.facing, this.up); if (this.facing.lengthSq() < 1e-4) this.facing.copy(this.cameraForward); this.facing.normalize();
    if (this.drawStanding) {
      v4.copy(shaft).addScaledVector(v2, 0.5).addScaledVector(axis, 0.12 - this.drawTravel * 0.45); v4.y = this.drawFloor;
      v5.copy(v4).addScaledVector(this.up, CENTRE);
    } else {
      v5.copy(shaft).addScaledVector(v2, lerp(0.34, 0, flat)).addScaledVector(v3, lerp(-0.92, 0.6 + 0.1 * effort, flat))
        .addScaledVector(axis, lerp(-0.36 + 0.2 * effort - 0.4 * this.drawTravel, // below the shaft, knees bent, no farther out than the legs reach
           -0.1 + 0.16 * effort, flat));
    }
    // A real step, or reach, to the spike: the hook is over the shaft before the body has arrived.
    if (keep) {
      this.drawFrom.copy(keep); if (stay.frame) this.drawFrom.applyMatrix4(stay.frame.inverse);
      this.drawArrival = 0; this.drawArrivalTime = clamp(0.14 + 0.16 * keep.distanceTo(v5), 0.25, 0.4);
    }
    if (this.drawArrival < 1) {
      this.drawArrival = Math.min(1, this.drawArrival + dt / this.drawArrivalTime);
      v0.copy(this.drawFrom); if (stay.frame) v0.applyMatrix4(stay.frame.matrix);
      v5.lerpVectors(v0, v5, smoothstep(0, 1, this.drawArrival));
    }
    this.position.copy(v5).addScaledVector(this.up, -CENTRE);
  }
  private drawSide = 1; private drawFloor = NaN; private readonly drawUpLocal = new Vector3(0, 1, 0);
  /** Where the body came from, local to the stay's frame, and how far it is on its way to the spike. */
  private readonly drawFrom = new Vector3(); private drawArrivalTime = 0.3; drawArrival = 1;
  /** How far the hook has come with the spike since it was last seated. */
  private drawTravel = 0;
  /** Whether both feet are on a floor beside the spike rather than braced on the wall. */
  drawStanding = false;

  private stepDraw(dt: number): void {
    const stay = this.drawing, p = this.params;
    if (!stay || !this.input.grip || stay.progress >= 1) { this.leaveDraw(false); return; }
    this.stayWorld(stay, contactPoint, v2); this.trackFrame(dt, contactPoint);
    this.feelShake(dt, this.frameAcceleration.length());
    const exhausted = this.stamina <= 0;
    this.overloadTime = this.loadFiltered > p.drawBreakAcceleration * lerp(1, p.drawBraceHold, this.braced) ? this.overloadTime + dt : Math.max(0, this.overloadTime - dt);
    if (exhausted || this.overloadTime > p.drawBreakAfter) {
      this.events.emit('player/gripLost', { position: this.position, cause: exhausted ? 'exhausted' : 'drawBroken' }); this.flungFromDraw(); return;
    }
    // Set, heave, breathe, for as long as the stick is pushed. The spike only gives during the heave, a little more each time, and
    // what it has given it keeps. With the stick at rest the body hugs the shaft and nothing moves.
    if (this.modeTime > 0.45 && Math.hypot(this.input.moveX, this.input.moveY) > 0.3) {
      const before = this.drawPulsePhase;
      this.drawPulsePhase += dt / p.drawPulse;
      const cycle = this.drawPulsePhase % 1;
      this.drawEffort = lerp(this.drawEffort, smoothstep(0.08, 0.4, cycle) * (1 - smoothstep(0.66, 0.92, cycle)), approach(30, dt));
      if (before % 1 === 0 || Math.floor(before) !== Math.floor(this.drawPulsePhase)) {
        this.heaves++; this.events.emit('player/heave', { position: this.drawGrip, progress: stay.progress });
      }
      const give = smoothstep(0.24, 0.64, cycle) - smoothstep(0.24, 0.64, Math.max(0, cycle - dt / p.drawPulse));
      if (give > 0) {
        const left = 1 - stay.progress; let delta = (give * (0.74 + 0.55 * stay.progress)) / p.drawPulses;
        if (left - delta < 0.002) delta = left; // the very last bit must be reported too, or nobody learns that the stay is out
        stay.progress = delta === left ? 1 : stay.progress + delta; this.drawTravel += delta * stay.length; this.onDraw(stay.name, delta);
      } else if (cycle > 0.7) this.drawTravel = lerp(this.drawTravel, 0, approach(9, dt));
    } else {
      this.drawPulsePhase = Math.ceil(this.drawPulsePhase);
      this.drawEffort = lerp(this.drawEffort, 0, approach(14, dt)); this.drawTravel = lerp(this.drawTravel, 0, approach(5, dt));
    }
    this.poseForDraw(dt, null);
    this.velocity.copy(this.frameVelocityNow); this.relativeVelocity.set(0, 0, 0);
    if (stay.progress >= 1) this.leaveDraw(true);
  }

  /** Torn off the spike in mid-heave: left dangling by one hand beside it, or, with spent arms, thrown clear. */
  private flungFromDraw(): void {
    this.drawing = null; this.drawEffort = 0; this.stamina = Math.max(0, this.stamina - 0.12);
    this.centreOf(v1);
    if (this.stamina > 0.12 && this.world.closestSurface(v1, 1.5, nearHit) && nearHit.grip > this.params.minimumGrip && nearHit.normal.y < 0.68) {
      PlayerController.hitVelocity(nearHit, this.velocity).addScaledVector(this.drawAxis, 1.5); this.attach(nearHit, true); this.regrabDelay = 0.9; return;
    }
    v5.copy(this.drawAxis); v4.copy(this.frameVelocityNow);
    this.setMode('air'); this.airKind = 'thrown'; this.airTime = 1; this.regrabDelay = 0.4;
    this.velocity.copy(v4).addScaledVector(v5, 3.2).addScaledVector(WORLD_UP, 2);
  }

  private leaveDraw(finished: boolean): void {
    this.drawing = null; this.drawEffort = 0;
    v5.copy(this.drawAxis); v4.copy(this.frameVelocityNow);
    if (finished) {
      // The last pull comes free all at once and carries us with it.
      this.setMode('air'); this.airKind = 'thrown'; this.airTime = 1; this.regrabDelay = 0.3;
      this.velocity.copy(v4).addScaledVector(v5, 2.6).addScaledVector(WORLD_UP, 2.4);
      return;
    }
    this.regrabDelay = 0.12;
    this.centreOf(v1);
    if (this.input.grip && this.world.closestSurface(v1, 1.2, nearHit) && nearHit.grip > this.params.minimumGrip && nearHit.normal.y < 0.68) {
      PlayerController.hitVelocity(nearHit, this.velocity); this.attach(nearHit, false); return;
    }
    this.setMode('air'); this.airKind = 'fall'; this.airTime = 1; this.velocity.copy(v4).addScaledVector(v5, 0.6);
  }

  // ================================================================ tumble

  private enterTumble(): void {
    if (this.mode === 'tumble') return;
    if (this.frame) this.frame.velocityAt(this.position, v1); else v1.set(0, 0, 0);
    this.setMode('tumble'); this.drawing = null; this.ledge = false;
    this.tumbleRotation.identity(); this.restTime = 0; this.tumbleStill = 0; this.stunned = 0; this.lying = 0; this.gettingUp = 0; this.crouch = 0.6; this.regrabDelay = 0.3;
    v2.copy(this.velocity).sub(v1);
    this.tumbleSpin.crossVectors(WORLD_UP, v2).multiplyScalar(0.9);
    if (this.tumbleSpin.length() < 2) this.tumbleSpin.addScaledVector(sideScratch.crossVectors(WORLD_UP, this.facing), 3.5);
    if (this.tumbleSpin.length() > 13) this.tumbleSpin.setLength(13);
  }

  private stepTumble(dt: number): void {
    const p = this.params, ball = 0.36;
    this.velocity.y -= p.gravity * dt;
    if (this.velocity.length() > p.terminalVelocity) this.velocity.setLength(p.terminalVelocity);
    const pieces = Math.min(8, Math.max(1, Math.ceil((this.velocity.length() * dt) / 0.15)));
    let touching = false; let touchFrame: MovingFrame | null = null; let hitAny = false; let hitFrame: MovingFrame | null = null;
    const squeezed = this.squeezeTime > 0;
    if (squeezed) {
      this.velocity.x = this.squeezeDirection.x * this.squeezeSpeed; this.velocity.z = this.squeezeDirection.z * this.squeezeSpeed; this.velocity.y = Math.min(this.velocity.y, 0);
    }
    for (let piece = 0; piece < pieces; piece++) {
      this.position.addScaledVector(this.velocity, dt / pieces);
      v0.copy(this.position).addScaledVector(WORLD_UP, ball);
      const contacts = this.world.sphereContacts(v0, ball, 0.03);
      for (let i = 0; i < contacts.count; i++) {
        const hit = contacts.hits[i]!;
        if (hit.distance > 0.02 || (squeezed && hit.frame !== null && hit.normal.y < 0.45)) continue;
        hitAny = true; hitFrame = hit.frame;
        if (hit.normal.y > 0.45) { touching = true; touchFrame = hit.frame; this.groundNormal.copy(hit.normal); copyHit(hit, this.supportHit); }
        if (hit.distance < 0) this.position.addScaledVector(hit.normal, Math.min(-hit.distance, 0.6));
        PlayerController.hitVelocity(hit, v1);
        relative.copy(this.velocity).sub(v1);
        const inward = relative.dot(hit.normal);
        if (inward >= 0) continue;
        relative.addScaledVector(hit.normal, -inward * (inward < -4 ? 1.28 : 1));
        if (inward < -6) {
          this.events.emit('player/land', { position: this.position, material: hit.material, impact: -inward, rolled: false });
          this.landings++; this.landingImpact = -inward; this.landedRolling = false; this.stun(-inward);
        }
        flatten(v2.copy(relative), hit.normal);
        relative.addScaledVector(v2, -Math.min(1, (3.2 - inward * 1.5) * dt));
        // Rolling contact: spin follows the ground speed.
        this.tumbleSpin.lerp(v3.crossVectors(hit.normal, v2).divideScalar(ball * 1.25), Math.min(1, 9 * dt));
        this.velocity.copy(relative).add(v1);
      }
    }
    if (this.stunned > 0.05 && hitAny) {
      // Down flat, chest to the ground, and for a while nothing. Then the hands find the ground.
      this.stunned -= dt; this.gettingUp = 1 - smoothstep(0, 0.95, this.stunned); this.lying = lerp(this.lying, 1, approach(9, dt));
      this.tumbleSpin.multiplyScalar(1 - approach(12, dt)); flatten(v3.copy(this.facing), this.groundNormal).normalize();
      prone.setFromUnitVectors(WORLD_UP, v3).slerp(turn.identity(), this.gettingUp); this.tumbleRotation.slerp(prone, approach(lerp(7, 16, this.gettingUp), dt));
      flatten(v3.copy(this.velocity).sub(touchFrame ? (touchFrame as MovingFrame).velocityAt(this.position, v1) : v1.set(0, 0, 0)), this.groundNormal); this.velocity.addScaledVector(v3, -approach(5, dt));
    }
    const spin = this.tumbleSpin.length();
    if (spin > 1e-4) this.tumbleRotation.premultiply(turn.setFromAxisAngle(v3.copy(this.tumbleSpin).divideScalar(spin), spin * dt)).normalize();
    this.up.lerp(WORLD_UP, approach(3, dt)); if (this.up.lengthSq() < 0.01) this.up.copy(WORLD_UP); this.up.normalize();
    const refFrame = touchFrame ?? hitFrame;
    if (refFrame) (refFrame as MovingFrame).velocityAt(this.position, v1); else v1.set(0, 0, 0);
    const slow = relative.copy(this.velocity).sub(v1).length();
    this.relativeVelocity.copy(relative);
    if (touching) this.velocity.addScaledVector(relative, -Math.min(1, 1.1 * dt));
    this.restTime = touching && slow < 3.4 ? this.restTime + dt : 0;
    this.tumbleStill = hitAny && this.stunned <= 0.05 && this.modeTime > 0.8 && slow < 0.5 ? this.tumbleStill + dt : 0;
    if (this.input.grip && this.modeTime > 0.35 && this.regrabDelay <= 0 && this.tryGrab()) return;
    if (this.tumbleStill > 0.6) { if (this.wriggleOut(refFrame)) return; this.tumbleStill = -0.5; }
    const choosesTo = touching && this.stunned < 0.5 && this.modeTime > 0.35 && slow < 12 && (this.slideBuffered > 0 || this.jumpBuffered > 0);
    const canRise = ((this.restTime > 0.2 && this.stunned <= 0.05) || choosesTo) && this.groundNormal.y > 0.66;
    if (!canRise && !(touching && this.modeTime > 4)) return;
    if (!this.probeGround(0.5)) return;
    this.position.y = rayHit.point.y; this.takeSupport(); this.trackFrame(dt, rayHit.point);
    if (slow > 3.5 || choosesTo) {
      this.slideBuffered = 0; this.jumpBuffered = 0;
      flatten(relative, this.groundNormal); if (relative.length() < 4) relative.copy(this.facing).multiplyScalar(4);
      this.velocity.copy(relative).add(this.frameVelocityNow); this.enterRoll(relative);
    } else { this.setMode('ground'); this.crouch = 1; }
  }

  // ================================================================ surroundings

  private updateSurroundings(dt: number): void {
    const water = this.world.waterHeight(this.position.x, this.position.z);
    this.waterDepth = clamp(water - this.position.y, 0, 3);
    const inWater = this.waterDepth > 0.05;
    if (inWater && !this.wasInWater && this.velocity.y < -2) {
      this.events.emit('player/splash', { position: this.position, strength: saturate(-this.velocity.y / 14) });
    }
    this.wasInWater = inWater;
    if (this.waterDepth > 1.25) {
      // Out of depth: float upright and paddle.
      this.velocity.y += (this.waterDepth - 1.3) * 60 * dt; this.velocity.multiplyScalar(1 - 1.8 * dt);
      if (this.mode === 'ground' || this.mode === 'air') this.setMode('swim');
    } else if (this.mode === 'swim') this.setMode('ground');

    if (++this.surroundingsTick % 4 === 0) {
      v0.copy(this.position).addScaledVector(WORLD_UP, 0.4);
      this.heightAboveGround = this.hasSupport ? 0 : this.world.raycast(v0, DOWN, 90, rayHit2) ? Math.max(0, rayHit2.distance - 0.4) : 90;
      if (this.mode === 'air') this.predictLanding(); else this.timeToLand = Infinity;
    }
    if (this.mode !== 'ground') this.bracing = lerp(this.bracing, 0, approach(8, dt));
    if (this.mode === 'air' || this.mode === 'hang' || this.mode === 'climb') this.crouch = lerp(this.crouch, 0, approach(8, dt));
    if (this.mode === 'air') this.unsteady = lerp(this.unsteady, 0, approach(2, dt));
  }

  /** Marches the ballistic arc a short way ahead to anticipate the landing. */
  private predictLanding(): void {
    this.timeToLand = Infinity;
    v1.copy(this.position).addScaledVector(WORLD_UP, 0.3); v2.copy(this.velocity);
    const slice = 0.09;
    for (let i = 0; i < 7; i++) {
      v3.copy(v2).multiplyScalar(slice); v3.y -= 0.5 * this.params.gravity * slice * slice;
      const length = v3.length();
      if (length > 1e-5 && this.world.raycast(v1, v4.copy(v3).divideScalar(length), length + 0.3, rayHit2)) {
        if (rayHit2.normal.y > 0.3) {
          this.timeToLand = Math.max(0, i * slice + ((rayHit2.distance - 0.3) / length) * slice);
          this.landingNormal.copy(rayHit2.normal);
        }
        return;
      }
      v1.add(v3); v2.y -= this.params.gravity * slice;
    }
  }
}
