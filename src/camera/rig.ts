import { Euler, PerspectiveCamera, Vector3 } from 'three';
import type { CameraRig, CreatureView, EventBus, InputFrame, PhysicsWorld, PlayerView, SurfaceHit } from '../contracts';
import type { InputDevice } from '../input';
import type { SettingsStore } from '../ui/settings';
import { createSettings } from '../ui/settings';
import { OcclusionSolver, type ProbeDebug } from './occlusion';
import { PhotoCameraController, type PhotoAuxInput } from './photo';
import { CameraShake } from './shake';
import { Standpoint } from './standpoint';
import {
  clamp,
  CriticallyDampedSpring,
  DEG2RAD,
  expDamp,
  lerp,
  RAD2DEG,
  shortestAngleDelta,
  smoothstep,
  wrapAngle,
} from './spring';

export interface CreateCameraRigOptions {
  world: PhysicsWorld;
  events: EventBus;
  settings?: SettingsStore;
  /** Optional active-device query so mouse/keyboard avoids unwanted horizontal auto-follow. */
  getDevice?: () => InputDevice;
  aspect?: number;
  near?: number;
  far?: number;
}

export interface CameraDebugState {
  pivot: Vector3;
  desiredPos: Vector3;
  resolvedPos: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  distance: number;
  desiredDistance: number;
  fov: number;
  playerFade: number;
  fadedCreatureParts: ReadonlyArray<string>;
  autoHelpActive: boolean;
  focusWeight: number;
  underCreature: boolean;
  predictiveWarning: boolean;
  probes: ReadonlyArray<ProbeDebug>;
  /** 0 when the climber is in plain view, 1 when hidden behind the body. */
  blocked: number;
  /** Away from the rock under the climber. */
  outward: Vector3;
}

export interface TollCameraRig extends CameraRig {
  readonly camera: PerspectiveCamera;
  /** 1 = fully visible, 0 = fully faded out when camera is pushed inside minimum player clearance. */
  readonly playerFade: number;
  /** Moving creature bone/frame IDs currently sweeping between camera and player. */
  readonly fadedCreatureParts: ReadonlyArray<string>;
  /** 1 while the climber can only be seen through a part of the creature. */
  readonly seeThrough: number;
  readonly photoMode: boolean;
  setPhotoMode(enabled: boolean): void;
  updatePhoto(dt: number, input: InputFrame, aux?: PhotoAuxInput): void;
  setAspect(aspect: number): void;
  reset(player: PlayerView, creature?: CreatureView, initialYaw?: number, initialPitch?: number): void;
  /** What the story turns to, 0 weight for nothing. The view drifts there while the look stick rests. */
  readonly regard: { yaw: number; pitch: number; weight: number };
  readonly debugState: CameraDebugState;
  dispose(): void;
}

// Tuning constants (metres, seconds, radians)
const AUTO_HELP_IDLE_DELAY = 1.6;
const BASE_DIST_FOOT = 4.6;
const BASE_DIST_CREATURE = 7.0;
const BASE_FOV_CRUISE = 50;
const BASE_FOV_VISTA = 44;
const MAX_FOV_ACTION = 62;
const MAX_ROLL_RAD = 2.8 * DEG2RAD; // Hard safety cap below 3 deg
const MAX_AUTO_ANGULAR_RATE = 1.15; // rad/s (~1.1 deg/frame at 60 fps, always well under 2.5 deg)
const MAX_RESCUE_RATE = 2.3; // rad/s, only while the climber cannot be seen at all
const MIN_PITCH_RAD = -64 * DEG2RAD;
const MAX_PITCH_NORMAL_RAD = 72 * DEG2RAD;
const MAX_PITCH_UNDER_RAD = 85 * DEG2RAD;
/** rad/s, how fast the view may be led towards something in the story. */
const REGARD_RATE = 0.42;
const FIXED_SUBSTEP = 1 / 120;

/** How long the view may wait for a pillar or a crest to pass before it goes round to the front of it, in seconds. */
const WAIT_BEHIND_WALL = 0.45;
const LIMB_PUSH_TIME = 0.28;
const PIVOT_BACK_TIME = 0.22;

type ThreeSprings = readonly [CriticallyDampedSpring, CriticallyDampedSpring, CriticallyDampedSpring];
const threeSprings = (): ThreeSprings => [new CriticallyDampedSpring(0), new CriticallyDampedSpring(0), new CriticallyDampedSpring(0)];
/** Replaces `offset` by where the springs are on their way to it. */
function glide(springs: ThreeSprings, offset: Vector3, smoothTime: number, dt: number): void {
  offset.set(springs[0].step(offset.x, smoothTime, dt), springs[1].step(offset.y, smoothTime, dt), springs[2].step(offset.z, smoothTime, dt));
}

const LIMB_BONES = ['footL', 'footR', 'handL', 'handR'] as const;

export function createCameraRig(options: CreateCameraRigOptions): TollCameraRig {
  const { world, events, getDevice } = options;
  const settings = options.settings ?? createSettings({ persist: false });

  const camera = new PerspectiveCamera(
    BASE_FOV_CRUISE,
    options.aspect ?? 16 / 9,
    options.near ?? 0.14,
    options.far ?? 8000,
  );

  const occlusion = new OcclusionSolver();
  const shake = new CameraShake();
  const standpoint = new Standpoint();
  const photo = new PhotoCameraController();

  // Separate critically damped springs for horizontal, vertical, distance, FOV, shoulder, look-ahead
  const pivotX = new CriticallyDampedSpring(0);
  const pivotY = new CriticallyDampedSpring(1.35);
  const pivotZ = new CriticallyDampedSpring(0);
  const distSpring = new CriticallyDampedSpring(BASE_DIST_FOOT);
  const occDistSpring = new CriticallyDampedSpring(BASE_DIST_FOOT);
  const fovSpring = new CriticallyDampedSpring(BASE_FOV_CRUISE);
  const shoulderSpring = new CriticallyDampedSpring(0.34);
  const lookAheadX = new CriticallyDampedSpring(0);
  const lookAheadZ = new CriticallyDampedSpring(0);
  const focusSpring = new CriticallyDampedSpring(0);
  const underSpring = new CriticallyDampedSpring(0);
  const nudgeYawSpring = new CriticallyDampedSpring(0);
  const nudgePitchSpring = new CriticallyDampedSpring(0);
  const creatureFramingPitchSpring = new CriticallyDampedSpring(0);
  const creatureFramingDistSpring = new CriticallyDampedSpring(0);
  const creatureFramingFovSpring = new CriticallyDampedSpring(0);
  const fallPitchSpring = new CriticallyDampedSpring(0);

  // Primary orbit angles (world-space, NEVER inherit creature frame rotation)
  let orbitYaw = 0;
  let orbitPitch = -8 * DEG2RAD;
  let renderYaw = 0;
  let renderPitch = -8 * DEG2RAD;
  let renderRoll = 0;

  // Focus mode manual offset (allows player to tweak framing while holding focus)
  let focusOffsetYaw = 0;
  let focusOffsetPitch = 0;

  // Idle timer & auto-help state
  let timeSinceLookInput = 0;
  const regard = { yaw: 0, pitch: 0, weight: 0 };
  let autoHelpBlend = 0;
  let highAltitudeClock = 0;
  let calmTime = 0;
  let initialized = false;
  let photoMode = false;

  // Hop vs fall tracking for vertical spring laziness
  let lastGroundY = 0;
  let airTime = 0;

  // Moving-collider fade hysteresis (frameId -> remaining fade seconds)
  const fadedPartsMap = new Map<string, number>();
  const fadedCreatureParts: string[] = [];
  let playerFade = 1;

  // Limb approach velocity tracking (pre-allocated)
  const prevLimbPos: Record<string, Vector3> = {
    footL: new Vector3(),
    footR: new Vector3(),
    handL: new Vector3(),
    handR: new Vector3(),
  };
  let limbPosPrimed = false;
  let throughTime = 0;
  /** How long a wall or a hill has been between the lens and the Ringer. */
  let coveredTime = 0;
  /** A limb that comes over the lens moves it aside, but not in one frame: meanwhile the stone at the lens is glass. */
  const limbPush = threeSprings();
  const pivotBack = threeSprings();
  let seeThrough = 0;

  // Pre-allocated vectors & scratch objects (zero per-frame allocations)
  const pivot = new Vector3();
  const desiredPos = new Vector3();
  const resolvedPos = new Vector3();
  const prevResolvedPos = new Vector3();
  const camVelocity = new Vector3();
  const camForward = new Vector3();
  const camBack = new Vector3();
  const camRight = new Vector3();
  const toCreature = new Vector3();
  const toHead = new Vector3();
  const limbPos = new Vector3();
  const limbVel = new Vector3();
  const toPlayer = new Vector3();
  const euler = new Euler(0, 0, 0, 'YXZ');
  // Away from the rock under the climber, filtered, and how far the pivot is moved that way so that it never sits inside the wall.
  const outward = new Vector3(0, 0, 1);
  const pivotLift = new Vector3();
  const clearPivot = new Vector3();
  const pivotHit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };
  const liftGoal = new Vector3();

  const debugState: CameraDebugState = {
    pivot,
    desiredPos,
    resolvedPos,
    yaw: 0,
    pitch: 0,
    roll: 0,
    distance: BASE_DIST_FOOT,
    desiredDistance: BASE_DIST_FOOT,
    fov: BASE_FOV_CRUISE,
    playerFade: 1,
    fadedCreatureParts,
    autoHelpActive: false,
    focusWeight: 0,
    underCreature: false,
    predictiveWarning: false,
    probes: occlusion.probes,
    blocked: 0,
    outward,
  };

  // Subscribe to world/creature impact events for physical camera shake
  const unsubs: Array<() => void> = [];
  unsubs.push(events.on('creature/footstep', (e) => shake.addImpulse(e.position, e.impact * 0.65, camera.position)));
  unsubs.push(events.on('creature/handImpact', (e) => shake.addImpulse(e.position, e.impact * 0.85, camera.position)));
  unsubs.push(events.on('creature/collapse', (e) => shake.addImpulse(e.position, 1.55, camera.position)));
  unsubs.push(events.on('creature/plateBreak', (e) => shake.addImpulse(e.position, e.size * 0.45, camera.position)));
  unsubs.push(events.on('world/structureBreak', (e) => shake.addImpulse(e.position, e.size * 0.55, camera.position)));
  unsubs.push(events.on('creature/toll', (e) => shake.addImpulse(e.position, e.strength * 0.32, camera.position)));
  unsubs.push(events.on('world/bellStruck', (e) => shake.addImpulse(e.position, 0.5, camera.position)));
  unsubs.push(
    events.on('player/land', (e) => {
      // Impact is in m/s. An ordinary landing must stay well below one of the creature's footsteps.
      const s = clamp((e.impact - 3) / 18, 0, 1) * (e.rolled ? 0.3 : 0.6);
      if (s > 0.08) shake.addImpulse(e.position, s, camera.position);
    }),
  );

  const reset = (player: PlayerView, _creature?: CreatureView, initialYaw?: number, initialPitch?: number) => {
    const startYaw =
      initialYaw !== undefined
        ? wrapAngle(initialYaw)
        : Math.atan2(-player.facing.x, -player.facing.z);
    const startPitch = initialPitch !== undefined ? initialPitch : -8 * DEG2RAD;

    orbitYaw = startYaw;
    orbitPitch = startPitch;
    renderYaw = startYaw;
    renderPitch = startPitch;
    renderRoll = 0;

    const py = player.renderPosition.y + 1.38;
    pivotX.reset(player.renderPosition.x);
    pivotY.reset(py);
    pivotZ.reset(player.renderPosition.z);
    pivot.set(player.renderPosition.x, py, player.renderPosition.z);

    distSpring.reset(BASE_DIST_FOOT);
    occDistSpring.reset(BASE_DIST_FOOT);
    fovSpring.reset(BASE_FOV_CRUISE + settings.get().fovOffset);
    shoulderSpring.reset(0.34);
    lookAheadX.reset(0);
    lookAheadZ.reset(0);
    focusSpring.reset(0);
    underSpring.reset(0);
    nudgeYawSpring.reset(0);
    nudgePitchSpring.reset(0);
    creatureFramingPitchSpring.reset(0);
    creatureFramingDistSpring.reset(0);
    creatureFramingFovSpring.reset(0);
    fallPitchSpring.reset(0);

    focusOffsetYaw = 0;
    focusOffsetPitch = 0;
    timeSinceLookInput = 0;
    autoHelpBlend = 0;
    highAltitudeClock = 0;
    calmTime = 0;
    lastGroundY = player.renderPosition.y;
    airTime = 0;
    playerFade = 1;
    fadedPartsMap.clear();
    fadedCreatureParts.length = 0;
    limbPosPrimed = false;
    throughTime = seeThrough = 0;
    shake.reset();
    standpoint.reset();
    outward.set(0, 0, 1);
    pivotLift.set(0, 0, 0);

    // Place camera immediately at starting pose
    const cp = Math.cos(renderPitch);
    camBack.set(Math.sin(renderYaw) * cp, -Math.sin(renderPitch), Math.cos(renderYaw) * cp);
    camRight.set(Math.cos(renderYaw), 0, -Math.sin(renderYaw));
    resolvedPos.copy(pivot).addScaledVector(camBack, BASE_DIST_FOOT).addScaledVector(camRight, 0.34);
    occlusion.resolvePenetration(world, resolvedPos, pivot);
    prevResolvedPos.copy(resolvedPos); coveredTime = 0; for (const spring of [...limbPush, ...pivotBack]) spring.reset(0);
    camVelocity.set(0, 0, 0);

    camera.position.copy(resolvedPos);
    euler.set(renderPitch, renderYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);
    camera.fov = fovSpring.value;
    camera.updateProjectionMatrix();
    initialized = true;
  };

  /**
   * Core single substep (<= 1/120 s) so 30, 60, and 120 fps produce equivalent trajectories.
   */
  const stepOnce = (
    dt: number,
    lookX: number,
    lookY: number,
    input: InputFrame,
    player: PlayerView,
    creature: CreatureView,
  ) => {
    const cfg = settings.get();
    const onCreature =
      player.mode === 'climb' ||
      player.mode === 'hang' ||
      player.mode === 'draw' ||
      player.support?.frame != null;
    const isClimbing = player.mode === 'climb' || player.mode === 'hang' || player.mode === 'draw';
    const airborne = player.mode === 'air' || player.mode === 'tumble' || player.mode === 'vault';
    const isFalling =
      (player.mode === 'air' || player.mode === 'tumble') &&
      (player.velocity.y < -4.2 || player.heightAboveGround > 5.5);

    const horizSpeed = Math.hypot(player.velocity.x, player.velocity.z);
    const relSpeed = Math.hypot(player.relativeVelocity.x, player.relativeVelocity.z);

    // Track whether the player is under the towering creature
    const dxC = creature.centreOfMass.x - player.renderPosition.x;
    const dzC = creature.centreOfMass.z - player.renderPosition.z;
    const creatureHorizDist = Math.hypot(dxC, dzC);
    const creatureHeightAbove = creature.headPosition.y - player.renderPosition.y;
    const isUnderCreature = !onCreature && creatureHorizDist < 28 && creatureHeightAbove > 18;
    const underFactor = underSpring.step(isUnderCreature ? 1 : 0, 0.35, dt);

    // Track hop vs fall vertical laziness
    if (player.mode === 'ground' || player.mode === 'slide' || player.mode === 'roll') {
      lastGroundY = player.renderPosition.y;
      airTime = 0;
    } else if (player.mode === 'air' || player.mode === 'tumble') {
      airTime += dt;
    } else {
      lastGroundY = player.renderPosition.y;
      airTime = 0;
    }

    // --- 1. Manual Look Input (ALWAYS wins) ---
    const manualLookMag = Math.hypot(lookX, lookY);
    const hasManualLook = manualLookMag > 1e-6;
    const maxPitch = lerp(MAX_PITCH_NORMAL_RAD, MAX_PITCH_UNDER_RAD, underFactor);

    if (hasManualLook) {
      timeSinceLookInput = 0;
      autoHelpBlend = 0;
      // If holding Focus, manual look adjusts the focus framing offset AND underlying orbit
      if (input.focus) {
        focusOffsetYaw = clamp(focusOffsetYaw - lookX, -42 * DEG2RAD, 42 * DEG2RAD);
        focusOffsetPitch = clamp(focusOffsetPitch + lookY, -28 * DEG2RAD, 32 * DEG2RAD);
      } else {
        orbitYaw = wrapAngle(orbitYaw - lookX);
        orbitPitch = clamp(orbitPitch + lookY, MIN_PITCH_RAD, maxPitch);
      }
      // Manual look also relaxes any active obstacle nudge smoothly so stick feels 1:1
      nudgeYawSpring.reset(nudgeYawSpring.value * 0.85, 0);
      nudgePitchSpring.reset(nudgePitchSpring.value * 0.85, 0);
    } else {
      timeSinceLookInput += dt;
      if (!input.focus) {
        focusOffsetYaw = expDamp(focusOffsetYaw, 0, 0.35, dt);
        focusOffsetPitch = expDamp(focusOffsetPitch, 0, 0.35, dt);
      }
    }

    // Clamp pitch softly if walking out from under the creature (rate-limited so no snap)
    if (orbitPitch > maxPitch) {
      const maxDrop = MAX_AUTO_ANGULAR_RATE * dt;
      orbitPitch = Math.max(maxPitch, orbitPitch - maxDrop);
    }

    // --- 2. Smoothed Pivot (upper body; inherits creature translation only, NEVER rotation) ---
    // Lower pivot slightly when pitching sharply up under the creature to emphasize towering scale.
    const lowAngleDrop = underFactor * smoothstep(25 * DEG2RAD, 75 * DEG2RAD, orbitPitch) * 0.72;
    liftGoal.set(0, 0, 0);
    if (onCreature || airborne) {
      if (isClimbing && player.support) liftGoal.copy(player.support.normal);
      else liftGoal.set(-dxC, 0, -dzC).normalize();
      outward.lerp(liftGoal, 1 - Math.exp(-3.5 * dt)).normalize();
      // Against a wall or under an overhang a point straight above the feet can lie inside the rock.
      if (isClimbing && player.support) liftGoal.copy(player.support.normal).multiplyScalar(0.55).setY(Math.min(0, player.support.normal.y) * 1.1);
      else liftGoal.set(0, 0, 0);
    }
    pivotLift.lerp(liftGoal, 1 - Math.exp(-6 * dt));
    const targetPivotX = player.renderPosition.x + pivotLift.x;
    const targetPivotZ = player.renderPosition.z + pivotLift.z;
    const targetPivotY = player.renderPosition.y + 1.38 - lowAngleDrop + pivotLift.y;

    // Velocity look-ahead (gentle horizontal lead on foot; muted while climbing so player stays anchored)
    const lookAheadScale = onCreature ? 0.035 : clamp(horizSpeed / 12, 0, 1) * 0.085;
    const targetLeadX = clamp(player.relativeVelocity.x * lookAheadScale, -1.0, 1.0);
    const targetLeadZ = clamp(player.relativeVelocity.z * lookAheadScale, -1.0, 1.0);
    const leadX = lookAheadX.step(targetLeadX, 0.38, dt);
    const leadZ = lookAheadZ.step(targetLeadZ, 0.38, dt);

    // Horizontal spring: crisp on foot, slightly calmer on fast-moving creature limbs so rider feels steady
    const horizSmooth = onCreature ? 0.14 : 0.095;
    // Vertical spring: LAZY for small hops, TIGHT for falls!
    let vertSmooth = 0.13;
    if (isFalling) {
      vertSmooth = 0.055; // Tight vertical follow in falls
    } else if (player.mode === 'air' && airTime < 0.55 && player.renderPosition.y >= lastGroundY - 0.5 && player.renderPosition.y < lastGroundY + 3.0) {
      vertSmooth = 0.42; // Lazy vertical follow on small hops
    } else if (onCreature) {
      vertSmooth = 0.14;
    }

    pivot.set(
      pivotX.step(targetPivotX + leadX, horizSmooth, dt),
      pivotY.step(targetPivotY, vertSmooth, dt),
      pivotZ.step(targetPivotZ + leadZ, horizSmooth, dt),
    );
    // On real rock the spring can carry the pivot through a boss or a root. It is brought back to the climber's side of the stone, but the view does not jump there.
    clearPivot.copy(pivot);
    if (onCreature) {
      liftGoal.copy(player.renderPosition).addScaledVector(player.up, 0.9);
      if (player.support) liftGoal.addScaledVector(player.support.normal, 0.12);
      toPlayer.copy(pivot).sub(liftGoal); const reach = toPlayer.length();
      if (reach > 0.05 && world.raycast(liftGoal, toPlayer.multiplyScalar(1 / reach), reach + 0.2, pivotHit)) {
        clearPivot.copy(liftGoal).addScaledVector(toPlayer, Math.max(0, Math.min(reach, pivotHit.distance - 0.2)));
      }
    }
    glide(pivotBack, liftGoal.copy(clearPivot).sub(pivot), PIVOT_BACK_TIME, dt); pivot.add(liftGoal);

    // --- 3. Auto-Help (strictly after 1.6 s idle, never fights mouse, backpedaling, or small strafes) ---
    const activeDevice = getDevice ? getDevice() : 'gamepad';
    const autoAlignEnabled =
      cfg.autoAlign === 'always' || (cfg.autoAlign === 'gamepad' && activeDevice === 'gamepad');
    const autoHelpAllowed =
      autoAlignEnabled && timeSinceLookInput >= AUTO_HELP_IDLE_DELAY && !input.focus && !hasManualLook;
    autoHelpBlend = expDamp(autoHelpBlend, autoHelpAllowed ? 1 : 0, autoHelpAllowed ? 0.55 : 0.08, dt);

    if (autoHelpAllowed && autoHelpBlend > 1e-3) {
      let desiredAutoYaw = orbitYaw;
      let desiredAutoPitch = orbitPitch;
      let autoYawStrength = 0;
      let autoPitchStrength = 0;

      if (isClimbing) {
        // The side to look from is the standpoint's business. Here only the pitch is helped, so that the route above stays in view.
        // Near the top (high altitude on the creature), periodically drift slightly downward to show the valley floor.
        const highUp = player.renderPosition.y > 40 || player.heightAboveGround > 34;
        if (highUp) {
          highAltitudeClock += dt;
          // Gentle slow wave: mostly looking slightly up the route (+12 deg), dipping to -22 deg now and then.
          const glanceWave = smoothstep(0.35, 0.9, Math.sin(highAltitudeClock * 0.42 - 0.5));
          desiredAutoPitch = lerp(12 * DEG2RAD, -22 * DEG2RAD, glanceWave);
          autoPitchStrength = 0.48;
        } else {
          highAltitudeClock = 0;
          desiredAutoPitch = 14 * DEG2RAD; // Route above visible
          autoPitchStrength = 0.42;
        }
      } else if (isFalling) {
        // Show the landing area below while falling
        desiredAutoPitch = -28 * DEG2RAD;
        autoPitchStrength = 0.85;
      } else if (relSpeed > 1.2) {
        // On foot & moving:
        // 1) Never fight backpedaling (running toward the camera to watch the giant behind you!).
        // 2) Free-Move Zone (18 deg cone) avoids nervous drift during small zig-zags.
        const moveDirX = player.velocity.x / Math.max(1e-4, horizSpeed);
        const moveDirZ = player.velocity.z / Math.max(1e-4, horizSpeed);
        const camFwdX = -Math.sin(orbitYaw);
        const camFwdZ = -Math.cos(orbitYaw);
        const forwardDot = moveDirX * camFwdX + moveDirZ * camFwdZ;

        if (forwardDot > -0.45) {
          const moveYaw = Math.atan2(-moveDirX, -moveDirZ);
          const yawErr = Math.abs(shortestAngleDelta(orbitYaw, moveYaw));
          if (yawErr > 18 * DEG2RAD) {
            desiredAutoYaw = moveYaw;
            autoYawStrength = clamp((relSpeed - 1.0) / 5.5, 0.15, 0.65);
          }
          // Only relax pitch gently while actively moving forward (never yank pitch when standing & admiring a vista)
          if (!isUnderCreature && Math.abs(orbitPitch - -7 * DEG2RAD) > 12 * DEG2RAD) {
            desiredAutoPitch = -7 * DEG2RAD;
            autoPitchStrength = 0.28;
          }
        }
      }

      if (autoYawStrength > 0) {
        const dYaw = shortestAngleDelta(orbitYaw, desiredAutoYaw);
        const stepYaw = clamp(
          dYaw * autoYawStrength * autoHelpBlend * dt,
          -MAX_AUTO_ANGULAR_RATE * 0.6 * dt,
          MAX_AUTO_ANGULAR_RATE * 0.6 * dt,
        );
        orbitYaw = wrapAngle(orbitYaw + stepYaw);
      }
      if (autoPitchStrength > 0) {
        const dPitch = desiredAutoPitch - orbitPitch;
        const stepPitch = clamp(
          dPitch * autoPitchStrength * autoHelpBlend * dt,
          -MAX_AUTO_ANGULAR_RATE * 0.5 * dt,
          MAX_AUTO_ANGULAR_RATE * 0.5 * dt,
        );
        orbitPitch = clamp(orbitPitch + stepPitch, MIN_PITCH_RAD, maxPitch);
      }
    }

    // --- 3b. Standpoint: while on the creature, drift to a side from which the climber can be seen ---
    // A mouse is always in hand, so it gets a longer grace and help only when the Ringer is hidden.
    const mouse = activeDevice !== 'gamepad';
    const regarding = regard.weight > 0.01 && cfg.autoAlign !== 'off' && !input.focus && !hasManualLook ? regard.weight * smoothstep(1.4, 3.4, timeSinceLookInput) : 0;
    if (regarding > 0) {
      // Something the whole valley turns to. Slow, like a head that is raised, and gone at the first touch of the look stick.
      const pace = REGARD_RATE * regarding * dt, yawLeft = shortestAngleDelta(orbitYaw, regard.yaw), pitchLeft = regard.pitch - orbitPitch;
      orbitYaw = wrapAngle(orbitYaw + clamp(yawLeft * 1.1 * dt * regarding, -pace, pace));
      orbitPitch = clamp(orbitPitch + clamp(pitchLeft * 0.9 * dt * regarding, -pace * 0.5, pace * 0.5), MIN_PITCH_RAD, maxPitch);
    }
    if (regarding === 0 && (onCreature || (airborne && creatureHorizDist < 24)) && !input.focus && cfg.autoAlign !== 'off') {
      standpoint.update(dt, world, pivot, orbitYaw, orbitPitch, distSpring.value, outward, isClimbing);
      const patience = mouse ? 1.2 : lerp(1.1, 0.4, standpoint.blocked);
      if (timeSinceLookInput > patience && (!mouse || standpoint.blocked > 0.5)) {
        orbitYaw = wrapAngle(orbitYaw + standpoint.yawRate * dt);
        orbitPitch = clamp(orbitPitch + standpoint.pitchRate * dt, MIN_PITCH_RAD, maxPitch);
      }
    } else standpoint.reset();

    // --- 4. Focus Mode (frames creature head and player together, blends smoothly, allows offset) ---
    const focusW = focusSpring.step(input.focus ? 1 : 0, 0.24, dt);
    toHead.copy(creature.headPosition).sub(pivot);
    const headHoriz = Math.hypot(toHead.x, toHead.z);
    const headDist = toHead.length();
    const focusTargetYaw = headHoriz > 0.2 ? Math.atan2(-toHead.x, -toHead.z) : orbitYaw;
    // Frame BOTH player (lower third) and creature head (upper third) together:
    // center pitch partway between player-to-camera elevation (~10 deg) and head elevation,
    // capped so the player never drops off the bottom edge of the vertical frustum.
    const rawHeadPitch = headDist > 0.5 ? Math.atan2(toHead.y, Math.max(2.0, headHoriz)) : 0;
    const halfFovRad = (fovSpring.value * 0.5) * DEG2RAD;
    const maxPitchKeepingPlayerVisible = 10 * DEG2RAD + halfFovRad * 0.62;
    const focusTargetPitch = clamp(
      Math.min(rawHeadPitch * 0.72, maxPitchKeepingPlayerVisible),
      -34 * DEG2RAD,
      maxPitch,
    );

    // When focus is active, slowly bring base orbit toward focus angle so releasing focus doesn't jump back abruptly
    if (focusW > 0.25 && input.focus) {
      const syncYaw = clamp(shortestAngleDelta(orbitYaw, focusTargetYaw) * 1.4 * dt, -MAX_AUTO_ANGULAR_RATE * dt, MAX_AUTO_ANGULAR_RATE * dt);
      const syncPitch = clamp((focusTargetPitch - orbitPitch) * 1.4 * dt, -MAX_AUTO_ANGULAR_RATE * dt, MAX_AUTO_ANGULAR_RATE * dt);
      orbitYaw = wrapAngle(orbitYaw + syncYaw);
      orbitPitch = clamp(orbitPitch + syncPitch, MIN_PITCH_RAD, maxPitch);
    }

    // --- 5. Contextual Framing (60-250 m full-body framing, incoming limb widen, high falls) ---
    toCreature.copy(creature.centreOfMass).sub(pivot);
    const creatureDist = toCreature.length();
    camForward.set(
      -Math.sin(orbitYaw) * Math.cos(orbitPitch),
      Math.sin(orbitPitch),
      -Math.cos(orbitYaw) * Math.cos(orbitPitch),
    );
    const lookAtCreatureDot = creatureDist > 1e-3 ? toCreature.dot(camForward) / creatureDist : 0;
    const creatureInView = lookAtCreatureDot > 0.42;

    let targetFramePitch = 0;
    let targetFrameDist = 0;
    let targetFrameFov = 0;

    // Approaching creature in view from 60-250 m: keep its entire 65 m silhouette (feet to yoke) in frame subtly.
    const lookIdleFactor = smoothstep(0.25, 1.0, timeSinceLookInput);
    if (!onCreature && creatureDist >= 55 && creatureDist <= 260 && creatureInView) {
      const rangeWeight = smoothstep(55, 75, creatureDist) * (1 - smoothstep(225, 260, creatureDist));
      const viewWeight = smoothstep(0.42, 0.78, lookAtCreatureDot);
      const w = rangeWeight * viewWeight * (1 - focusW);

      // Creature spans roughly from base (headY - 51) up to yoke crown (headY + 15) = 66 m.
      const baseY = creature.headPosition.y - 51;
      const crownY = creature.headPosition.y + 15;
      const hDist = Math.max(30, creatureHorizDist);
      const lowAngle = Math.atan2(baseY - pivot.y, hDist);
      const highAngle = Math.atan2(crownY - pivot.y, hDist);
      // Center silhouette slightly above horizon with sky margin above yoke
      const idealPitch = clamp((lowAngle + highAngle) * 0.5 + 2.5 * DEG2RAD, -6 * DEG2RAD, 30 * DEG2RAD);
      const angularSpanDeg = (highAngle - lowAngle) * RAD2DEG;
      const extraFov = clamp(angularSpanDeg * 1.28 - BASE_FOV_CRUISE, 0, 10);

      targetFramePitch = clamp((idealPitch - orbitPitch) * 0.85, -8 * DEG2RAD, 22 * DEG2RAD) * w * lookIdleFactor;
      targetFrameDist = 1.25 * w;
      targetFrameFov = extraFov * w;
    }

    // High fall contextual framing: smoothly tilt down to reveal the landing area (yields immediately to manual look)
    const targetFallPitch =
      isFalling && !hasManualLook && !input.focus
        ? clamp((-24 * DEG2RAD - orbitPitch) * lookIdleFactor, -28 * DEG2RAD, 0)
        : 0;
    const fallPitch = fallPitchSpring.step(targetFallPitch, 0.35, dt);

    // Incoming foot or hand proximity widen
    let limbThreat = 0;
    for (let i = 0; i < LIMB_BONES.length; i++) {
      const name = LIMB_BONES[i]!;
      const mat = creature.boneRenderMatrix(name);
      limbPos.setFromMatrixPosition(mat);
      const prev = prevLimbPos[name]!;
      if (limbPosPrimed && dt > 1e-5) {
        limbVel.copy(limbPos).sub(prev).divideScalar(dt);
        toPlayer.copy(pivot).sub(limbPos);
        const d = toPlayer.length();
        if (d < 20 && d > 0.5) {
          const closingSpeed = limbVel.dot(toPlayer) / d;
          if (closingSpeed > 1.5) {
            const t = (1 - d / 20) * clamp((closingSpeed - 1.5) / 8, 0, 1);
            if (t > limbThreat) limbThreat = t;
          }
        }
      }
      prev.copy(limbPos);
    }
    limbPosPrimed = true;

    targetFrameDist += limbThreat * 1.45;
    targetFrameFov += limbThreat * 4.0;

    const framePitch = creatureFramingPitchSpring.step(targetFramePitch, 0.55, dt);
    const frameDist = creatureFramingDistSpring.step(targetFrameDist, 0.45, dt);
    const frameFov = creatureFramingFovSpring.step(targetFrameFov, 0.45, dt);

    // --- 6. Distance, Shoulder Offset & FOV Targets ---
    let targetDist = BASE_DIST_FOOT;
    if (onCreature) {
      // ~7 m on the creature, further when the creature fills the frame
      targetDist = BASE_DIST_CREATURE + (creatureInView ? 2.1 : 0.6);
    } else {
      // Widen with speed on foot
      const speedExtra = smoothstep(3.5, 14, horizSpeed) * 1.65;
      targetDist = BASE_DIST_FOOT + speedExtra;
    }
    if (isFalling) {
      targetDist += clamp(Math.abs(player.velocity.y) * 0.14, 0.8, 2.8);
    }
    if (focusW > 0.01) {
      // Slightly wider framing in Focus when looking steeply up at the head so both figures breathe in frame
      const steepFocusBonus = smoothstep(18 * DEG2RAD, 52 * DEG2RAD, rawHeadPitch);
      targetDist = lerp(targetDist, onCreature ? 8.4 : 5.6 + steepFocusBonus * 1.4, focusW);
    }
    // Under creature looking up: pull slightly closer horizontally while dropping low near ground
    targetDist = lerp(targetDist, Math.max(3.6, targetDist - 0.55), underFactor * smoothstep(35 * DEG2RAD, 80 * DEG2RAD, orbitPitch));
    targetDist += frameDist;

    const desiredDistance = distSpring.step(targetDist, 0.34, dt);

    // Quiet vista detection -> calm 44 deg FOV; cruising 50 deg; high speed & falls up to 62 deg
    const isCalm = !onCreature && !isFalling && relSpeed < 1.8 && !input.sprint && !input.focus;
    calmTime = isCalm ? Math.min(3, calmTime + dt) : Math.max(0, calmTime - dt * 2.5);
    const vistaBlend = smoothstep(0.9, 2.4, calmTime);

    const speedFov = smoothstep(5.5, 16, horizSpeed) * 8.5;
    const fallFov = isFalling ? smoothstep(5, 22, -player.velocity.y) * 11.5 : 0;
    const focusSteepFov = focusW * smoothstep(20 * DEG2RAD, 55 * DEG2RAD, rawHeadPitch) * 7.5;
    let targetFov =
      lerp(BASE_FOV_CRUISE, BASE_FOV_VISTA, vistaBlend) + Math.max(speedFov, fallFov) + frameFov + focusSteepFov;
    if (onCreature) targetFov = Math.max(targetFov, 52 + frameFov);
    targetFov = clamp(targetFov, BASE_FOV_VISTA, MAX_FOV_ACTION) + cfg.fovOffset;
    targetFov = clamp(targetFov, 36, 78);
    const currentFov = fovSpring.step(targetFov, 0.42, dt);

    // Slight shoulder offset (reduces smoothly when looking straight up under creature or focusing)
    const upPitchFade = 1 - smoothstep(45 * DEG2RAD, 80 * DEG2RAD, orbitPitch);
    const targetShoulder = (onCreature ? 0.42 : 0.34) * upPitchFade * (1 - 0.55 * focusW);
    const currentShoulder = shoulderSpring.step(targetShoulder, 0.3, dt);

    // --- 7. Combine Target Angles (with strict rate cap on non-manual angle changes) ---
    const focusYawWithOffset = wrapAngle(focusTargetYaw + focusOffsetYaw);
    const focusPitchWithOffset = clamp(focusTargetPitch + focusOffsetPitch, MIN_PITCH_RAD, maxPitch);

    const baseTargetYaw = wrapAngle(
      orbitYaw + shortestAngleDelta(orbitYaw, focusYawWithOffset) * focusW + nudgeYawSpring.value,
    );
    const baseTargetPitch = clamp(
      lerp(orbitPitch, focusPitchWithOffset, focusW) + framePitch + fallPitch + nudgePitchSpring.value,
      MIN_PITCH_RAD,
      maxPitch,
    );

    if (hasManualLook) {
      // Manual input applies instantaneously (full manual control always wins)
      renderYaw = wrapAngle(renderYaw - lookX);
      renderPitch = clamp(renderPitch + lookY, MIN_PITCH_RAD, maxPitch);
    }

    // Any residual automatic angular change (focus blend, obstacle nudge, framing) is strictly rate-capped
    // so frame-to-frame view angle change without look input stays well below 2.5 deg at 60 fps.
    const maxAutoDelta = lerp(MAX_AUTO_ANGULAR_RATE, MAX_RESCUE_RATE, onCreature ? standpoint.blocked : 0) * dt;
    const remYaw = shortestAngleDelta(renderYaw, baseTargetYaw);
    const remPitch = baseTargetPitch - renderPitch;
    renderYaw = wrapAngle(renderYaw + clamp(remYaw, -maxAutoDelta, maxAutoDelta));
    renderPitch = clamp(renderPitch + clamp(remPitch, -maxAutoDelta, maxAutoDelta), MIN_PITCH_RAD, maxPitch);

    // --- 8. Desired Camera Position & Multi-Whisker Occlusion / Collision ---
    const cosP = Math.cos(renderPitch);
    const sinP = Math.sin(renderPitch);
    const sinY = Math.sin(renderYaw);
    const cosY = Math.cos(renderYaw);

    camRight.set(cosY, 0, -sinY);

    // When pitching UP near the ground (looking up at the 65 m Tenor or Focus mode),
    // slide the camera back and low along the ground rather than stabbing the arm underground into the player's spine.
    let horizDist = desiredDistance * cosP;
    let vertOffset = -desiredDistance * sinP;
    if (renderPitch > 0) {
      // At mid upward angles (Focus / approaching giant), keep comfortable distance so player stays in lower third;
      // at extreme 75-85 deg right under the giant, tuck slightly closer so the silhouette rises vertically overhead.
      const extremeUp = smoothstep(58 * DEG2RAD, 84 * DEG2RAD, renderPitch);
      const minLowHoriz =
        lerp(2.4, 2.8, underFactor) * smoothstep(8 * DEG2RAD, 42 * DEG2RAD, renderPitch) * lerp(1, 0.72, extremeUp);
      horizDist = Math.max(horizDist, Math.min(desiredDistance * 0.82, minLowHoriz));
    }

    desiredPos.set(
      pivot.x + sinY * horizDist + camRight.x * currentShoulder,
      pivot.y + vertOffset,
      pivot.z + cosY * horizDist + camRight.z * currentShoulder,
    );

    // Clamp desired camera height above local terrain before whisker casting so upward views skim smoothly
    // low along the meadow behind the player instead of colliding with the floor at 0.3 m distance.
    const desiredGroundY = Math.max(world.terrainHeight(desiredPos.x, desiredPos.z), world.waterHeight(desiredPos.x, desiredPos.z));
    const minSkimY = (Number.isFinite(desiredGroundY) ? desiredGroundY : -Infinity) + occlusion.clearRadius + 0.16;
    if (desiredPos.y < minSkimY) {
      desiredPos.y = minSkimY;
    }

    // Recompute unit direction from pivot to ground-clamped desiredPos so occlusion pulls along the true sightline
    camBack.copy(desiredPos).sub(pivot);
    const effectiveDesiredDist = Math.max(occlusion.minDistance, camBack.length());
    camBack.multiplyScalar(1 / effectiveDesiredDist);

    const occ = occlusion.solveWhiskers(world, pivot, desiredPos, camVelocity);

    // Update obstacle slide nudge springs (only when user isn't steering on that axis)
    const manualYawActive = Math.abs(lookX) > 1e-6;
    const manualPitchActive = Math.abs(lookY) > 1e-6;
    const targetNudgeYaw = manualYawActive || timeSinceLookInput < 0.4 ? 0 : occ.nudgeYaw;
    const targetNudgePitch = manualPitchActive || timeSinceLookInput < 0.4 ? 0 : occ.nudgePitch;
    nudgeYawSpring.step(targetNudgeYaw, 0.55, dt);
    nudgePitchSpring.step(targetNudgePitch, 0.55, dt);

    // Update moving-creature-part fade list with smooth hysteresis (0.22 s linger to avoid flicker)
    for (let i = 0; i < occ.occludingFrameIds.length; i++) {
      fadedPartsMap.set(occ.occludingFrameIds[i]!, 0.22);
    }
    fadedCreatureParts.length = 0;
    for (const [id, ttl] of fadedPartsMap) {
      const nextTtl = ttl - dt;
      if (nextTtl <= 0) {
        fadedPartsMap.delete(id);
      } else {
        fadedPartsMap.set(id, nextTtl);
        fadedCreatureParts.push(id);
      }
    }

    // Nearer quickly, farther slowly. Only a wall that stays before the Ringer, or one the lens would end up in, is worth a cut.
    let targetSafeDist = occ.safeStaticDistance;
    if (occ.safeMovingDistance < targetSafeDist) {
      targetSafeDist = Math.min(targetSafeDist, Math.max(occ.safeMovingDistance, occDistSpring.value - 6.5 * dt));
    }

    // In front of a limb or beyond it, never inside. Beyond may be farther out than wanted, as long as nothing solid stands there.
    let reach = effectiveDesiredDist, buried = false;
    if (onCreature || occ.occludingFrameIds.length > 0) {
      const beyond = occ.safeStaticDistance < effectiveDesiredDist - 0.01 ? occ.safeStaticDistance : effectiveDesiredDist + 4;
      const open = occlusion.openDistance(world, clearPivot, camBack, targetSafeDist, beyond);
      if (Math.abs(open - targetSafeDist) > 0.01) { targetSafeDist = open; reach = Math.max(reach, open); buried = true; }
    }
    reach = Math.max(reach, Math.min(occDistSpring.value, effectiveDesiredDist + 4));

    const before = Math.min(occDistSpring.value, reach), covered = occ.coveredFrom < before;
    coveredTime = covered ? coveredTime + dt : 0;
    if (covered) {
      // From the open air behind a pillar or a crest the view is often clear again in a moment.
      const waits = coveredTime < WAIT_BEHIND_WALL && occlusion.openBehindWall(world, liftGoal.copy(pivot).addScaledVector(camBack, before), pivot) < before - occlusion.clearRadius;
      if (waits) occDistSpring.reset(before); else occDistSpring.reset(Math.min(targetSafeDist, occ.coveredFrom));
    } else if (buried) occDistSpring.step(targetSafeDist, 0.2, dt);
    else occDistSpring.step(targetSafeDist, targetSafeDist < occDistSpring.value ? 0.22 : 0.52, dt);

    const actualDist = clamp(occDistSpring.value, occlusion.minDistance, reach);
    resolvedPos.copy(pivot).addScaledVector(camBack, actualDist);
    occlusion.resolvePenetration(world, resolvedPos, pivot, false);

    liftGoal.copy(resolvedPos); occlusion.resolvePenetration(world, liftGoal, pivot); liftGoal.sub(resolvedPos);
    glide(limbPush, liftGoal, LIMB_PUSH_TIME, dt); resolvedPos.add(liftGoal);
    occlusion.resolvePenetration(world, resolvedPos, pivot, false);

    // A limb that only sweeps past gets the small window; one that hides both chest and head and stays is taken away.
    const through = (onCreature || occ.occludingFrameIds.length > 0) &&
      occlusion.covered(world, resolvedPos, liftGoal.copy(player.renderPosition).addScaledVector(player.up, 1)) &&
      occlusion.covered(world, resolvedPos, liftGoal.copy(player.renderPosition).addScaledVector(player.up, 1.5));
    // Quick to clear and slow to close again, or a breathing flank would come and go before the Ringer.
    throughTime = through ? Math.min(0.75, throughTime + dt) : Math.max(0, throughTime - dt * (seeThrough > 0.95 ? 0.25 : 0.8));
    seeThrough = smoothstep(0.1, 0.4, throughTime);

    // Track camera velocity for next step's predictive whiskers
    if (dt > 1e-5) {
      camVelocity.copy(resolvedPos).sub(prevResolvedPos).divideScalar(dt);
    }
    prevResolvedPos.copy(resolvedPos);

    // --- 9. Player Fade near minimum distance ---
    const distToPivot = resolvedPos.distanceTo(pivot);
    const targetFade = smoothstep(0.75, 1.55, distToPivot);
    playerFade = expDamp(playerFade, targetFade, 0.06, dt);

    // --- 10. Shake & Handheld Breathing (horizon stays readable, roll strictly < 3 deg) ---
    const sh = shake.step(dt, cfg.shake);
    renderRoll = clamp(sh.roll, -MAX_ROLL_RAD, MAX_ROLL_RAD);

    // Apply small vertical bounce only if it won't violate terrain clearance
    const finalY = resolvedPos.y + sh.offsetY;
    const floorY = Math.max(world.terrainHeight(resolvedPos.x, resolvedPos.z), world.waterHeight(resolvedPos.x, resolvedPos.z));
    if (!Number.isFinite(floorY) || finalY >= floorY + occlusion.clearRadius + 0.04) {
      resolvedPos.y = finalY;
    }

    // Re-verify penetration after tiny bounce offset (cheap early-out if clear)
    occlusion.resolvePenetration(world, resolvedPos, pivot, false);

    // Apply final camera transform
    camera.position.copy(resolvedPos);
    euler.set(
      clamp(renderPitch + sh.pitch, -88 * DEG2RAD, 88 * DEG2RAD),
      wrapAngle(renderYaw + sh.yaw),
      renderRoll,
      'YXZ',
    );
    camera.quaternion.setFromEuler(euler);

    if (Math.abs(camera.fov - currentFov) > 0.01) {
      camera.fov = currentFov;
      camera.updateProjectionMatrix();
    }

    // Update debug telemetry
    debugState.yaw = renderYaw;
    debugState.pitch = renderPitch;
    debugState.roll = renderRoll;
    debugState.distance = distToPivot;
    debugState.desiredDistance = desiredDistance;
    debugState.fov = currentFov;
    debugState.playerFade = playerFade;
    debugState.autoHelpActive = autoHelpAllowed && autoHelpBlend > 0.05;
    debugState.focusWeight = focusW;
    debugState.underCreature = underFactor > 0.4;
    debugState.predictiveWarning = occ.predictiveWarning;
    debugState.blocked = standpoint.blocked;
  };

  return {
    camera,

    get yaw(): number {
      return photoMode ? photo.yaw : renderYaw;
    },

    get playerFade(): number {
      return photoMode ? 1 : playerFade;
    },

    regard,
    get fadedCreatureParts(): ReadonlyArray<string> {
      return fadedCreatureParts;
    },

    /** 1 while the climber can only be seen through a part of the creature. */
    get seeThrough(): number {
      return seeThrough;
    },

    get photoMode(): boolean {
      return photoMode;
    },

    get debugState(): CameraDebugState {
      return debugState;
    },

    setPhotoMode(enabled: boolean): void {
      if (enabled === photoMode) return;
      photoMode = enabled;
      if (enabled) {
        photo.syncFromCamera(camera, renderYaw, renderPitch);
      }
    },

    updatePhoto(dt: number, input: InputFrame, aux?: PhotoAuxInput): void {
      if (!photoMode) return;
      photo.update(dt, input, camera, aux);
    },

    setAspect(aspect: number): void {
      if (aspect > 0 && Math.abs(camera.aspect - aspect) > 1e-4) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
    },

    reset,

    addImpulse(worldPosition: Vector3, strength: number): void {
      shake.addImpulse(worldPosition, strength, camera.position);
    },

    update(dt: number, input: InputFrame, player: PlayerView, creature: CreatureView): void {
      if (photoMode) {
        photo.update(dt, input, camera);
        return;
      }
      if (!initialized) {
        reset(player, creature);
      }
      const clampedDt = clamp(dt, 0, 0.1);
      if (clampedDt <= 0) return;

      // Substep cleanly at <= 1/120 s so 30 fps, 60 fps, and 120 fps yield matching trajectories.
      const steps = Math.max(1, Math.round(clampedDt / FIXED_SUBSTEP));
      const subDt = clampedDt / steps;
      const subLookX = input.lookX / steps;
      const subLookY = input.lookY / steps;

      for (let i = 0; i < steps; i++) {
        stepOnce(subDt, subLookX, subLookY, input, player, creature);
      }
    },

    dispose(): void {
      for (const unsub of unsubs) unsub();
      unsubs.length = 0;
    },
  };
}
