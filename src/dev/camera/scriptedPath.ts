import { CapsuleGeometry, ConeGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import type { EventBus, PlayerMode, PlayerView, SurfaceHit } from '../../contracts';
import type { PhysicsWorld } from '../../contracts';
import type { MockCreature } from './arena';

export type LabScenarioId =
  | 'full'
  | 'approach'
  | 'colonnade'
  | 'corridor'
  | 'under'
  | 'climb'
  | 'hang_sweep'
  | 'fall'
  | 'focus';

export interface ScriptedPlayerController {
  readonly view: PlayerView;
  readonly materials: MeshStandardMaterial[];
  readonly currentPhase: string;
  update(time: number, dt: number, world: PhysicsWorld, creature: MockCreature, events?: EventBus): void;
  applyFade(fade: number): void;
  reset(): void;
}

export const SCENARIO_START_TIMES: Record<LabScenarioId, number> = {
  full: 0,
  approach: 0.5,
  colonnade: 5.5,
  corridor: 11.5,
  under: 21.5,
  climb: 30.5,
  hang_sweep: 43.0,
  fall: 51.5,
  focus: 57.5,
};

function makeVisualPlayer(): { group: Group; materials: MeshStandardMaterial[] } {
  const group = new Group();
  group.name = 'MockRinger';

  const darkMat = new MeshStandardMaterial({ color: 0x22252b, roughness: 0.9, transparent: false, opacity: 1 });
  const vermilionMat = new MeshStandardMaterial({ color: 0xc93f2b, roughness: 0.85, transparent: false, opacity: 1 });
  const boneMat = new MeshStandardMaterial({ color: 0xe9e1cf, roughness: 0.82, transparent: false, opacity: 1 });

  // Slim body (1.75 m tall)
  const body = new Mesh(new CapsuleGeometry(0.19, 0.85, 4, 8), darkMat);
  body.position.y = 0.65;
  body.castShadow = true;
  group.add(body);

  // Vermilion mantle / hood — the one saturated red flame in the valley
  const mantle = new Mesh(new ConeGeometry(0.34, 0.68, 10), vermilionMat);
  mantle.position.y = 1.24;
  mantle.castShadow = true;
  group.add(mantle);

  // Bone face-plate
  const mask = new Mesh(new CapsuleGeometry(0.11, 0.08, 4, 8), boneMat);
  mask.position.set(0, 1.56, -0.06);
  mask.castShadow = true;
  group.add(mask);

  return { group, materials: [darkMat, vermilionMat, boneMat] };
}

/**
 * Deterministic 60 s scripted mock player covering every camera stress scenario:
 *   0..5 s   : Approaching creature from 100+ m, quiet vista pause
 *   5..11 s  : Sprinting & weaving through colonnade pillars
 *   11..20 s : Entering narrow low-ceiling stone corridor & L-wall corner
 *   20..29 s : Walking underneath the towering 65 m Tenor
 *   29..42 s : Climbing animated rotating/translating shinL -> thighL
 *   42..51 s : Hanging high on upper chest (~46 m) while forearmR sweeps at 12+ m/s
 *   51..56 s : High fall (45 m -> ground) & rolling landing
 *   56..60 s : Standing on meadow framing the Tenor
 */
export function createScriptedPlayer(createVisuals = true): ScriptedPlayerController {
  const visual = createVisuals ? makeVisualPlayer() : { group: new Object3D(), materials: [] };

  const position = new Vector3(12, 0, 74);
  const renderPosition = new Vector3(12, 0, 74);
  const prevPos = new Vector3(12, 0, 74);
  const velocity = new Vector3();
  const relativeVelocity = new Vector3();
  const facing = new Vector3(0, 0, -1);
  const up = new Vector3(0, 1, 0);
  const headPosition = new Vector3(12, 1.62, 74);

  const supportHit: SurfaceHit = {
    point: new Vector3(),
    normal: new Vector3(0, 1, 0),
    distance: 0,
    material: 'stone',
    grip: 0.7,
    frame: null,
  };

  const view: PlayerView = {
    mode: 'ground',
    position,
    renderPosition,
    velocity,
    relativeVelocity,
    facing,
    up,
    headPosition,
    support: null,
    stamina: 1,
    strain: 0,
    heightAboveGround: 0,
    modeTime: 0,
    object: visual.group,
  };

  let currentPhase = 'approach';
  let prevMode: PlayerMode = 'ground';
  let modeTime = 0;
  let landedTriggered = false;
  let primed = false;

  const tmpLocal = new Vector3();
  const tmpFrameVel = new Vector3();
  const tmpNormal = new Vector3();

  const smoothLerp = (a: number, b: number, t: number) => {
    const s = Math.max(0, Math.min(1, t));
    const k = s * s * (3 - 2 * s);
    return a + (b - a) * k;
  };

  const update = (
    rawTime: number,
    dt: number,
    world: PhysicsWorld,
    creature: MockCreature,
    events?: EventBus,
  ) => {
    const time = ((rawTime % 60) + 60) % 60;
    const safeDt = Math.max(1 / 240, dt);
    prevPos.copy(position);

    let mode: PlayerMode = 'ground';
    let onFrame: string | null = null;
    let strain = 0;

    if (time < 5.0) {
      // Phase 1: Distant approach & brief quiet vista pause (z = 82 -> 42, facing creature at z = -34 -> ~100 m away)
      currentPhase = 'approach';
      const u = time < 2.2 ? 0 : (time - 2.2) / 2.8;
      const x = 12;
      const z = smoothLerp(78, 42, u);
      const y = world.terrainHeight(x, z);
      position.set(x, Number.isFinite(y) ? y : 0, z);
      facing.set(0, 0, -1);
      up.set(0, 1, 0);
      mode = 'ground';
      landedTriggered = false;
    } else if (time < 11.0) {
      // Phase 2: Fast colonnade weave close past stone pillars (aisle clear x = 9.7..14.3)
      currentPhase = 'colonnade';
      const u = (time - 5.0) / 6.0;
      const z = 42 - u * 34;
      const x = 12 + Math.sin(u * Math.PI * 3.0) * 1.85;
      const y = world.terrainHeight(x, z);
      // Small hop around u = 0.55 to exercise lazy vertical hop spring
      const hopPhase = (u - 0.52) / 0.14;
      const hopY = hopPhase > 0 && hopPhase < 1 ? Math.sin(hopPhase * Math.PI) * 1.45 : 0;
      position.set(x, (Number.isFinite(y) ? y : 0) + hopY, z);
      mode = hopY > 0.05 ? 'air' : 'ground';
      up.set(0, 1, 0);
    } else if (time < 20.0) {
      // Phase 3: Tight L-wall corner -> narrow low-ceiling corridor (x = -20.9, z = 15 -> -4)
      currentPhase = 'corridor';
      const u = (time - 11.0) / 9.0;
      let x: number;
      let z: number;
      if (u < 0.35) {
        const k = u / 0.35;
        x = smoothLerp(11, -10.5, k);
        z = smoothLerp(8, 25, k);
      } else if (u < 0.55) {
        const k = (u - 0.35) / 0.2;
        x = smoothLerp(-10.5, -20.9, k);
        z = smoothLerp(25, 14.5, k);
      } else {
        const k = (u - 0.55) / 0.45;
        x = -20.9 + Math.sin(k * Math.PI * 2) * 0.65;
        z = smoothLerp(14.5, -4.5, k);
      }
      const y = world.terrainHeight(x, z);
      position.set(x, Number.isFinite(y) ? y : 0, z);
      mode = 'ground';
      up.set(0, 1, 0);
    } else if (time < 29.0) {
      // Phase 4: Walk directly under the towering 65 m Tenor
      currentPhase = 'under';
      const u = (time - 20.0) / 9.0;
      const x = smoothLerp(-18, 0.5, Math.min(1, u * 1.45));
      const z = smoothLerp(-5, -31, Math.min(1, u * 1.35));
      const y = world.terrainHeight(x, z);
      position.set(x, Number.isFinite(y) ? y : 0, z);
      mode = 'ground';
      up.set(0, 1, 0);
    } else if (time < 42.0) {
      // Phase 5: Climb moving, rotating creature leg (shinL -> thighL)
      currentPhase = 'climb';
      const u = (time - 29.0) / 13.0;
      const boneName = u < 0.52 ? 'shinL' : 'thighL';
      onFrame = boneName;
      const boneMat = creature.boneMatrix(boneName);
      if (boneName === 'shinL') {
        const k = u / 0.52;
        // Climb up outer rear face of shinL (from ankle up to knee)
        tmpLocal.set(0.3, -10.5 + k * 10.0, 2.95);
      } else {
        const k = (u - 0.52) / 0.48;
        // Climb up thighL toward pelvis
        tmpLocal.set(0.5, -11.0 + k * 10.5, 3.65);
      }
      position.copy(tmpLocal).applyMatrix4(boneMat);
      tmpNormal.set(0.15, 0.1, 1).normalize().transformDirection(boneMat);
      supportHit.point.copy(position);
      supportHit.normal.copy(tmpNormal);
      supportHit.frame = creature.frame(boneName);
      supportHit.material = 'stone';
      supportHit.grip = 0.65;
      mode = 'climb';
      strain = 0.25 + 0.25 * Math.sin(time * 2.1);
      up.set(0, 1, 0).lerp(tmpNormal, 0.25).normalize();
    } else if (time < 51.0) {
      // Phase 6: High hang on exterior front-right chest surface (~46 m) while forearmR sweeps at 12+ m/s across sightline
      currentPhase = 'hang_sweep';
      onFrame = 'chest';
      const boneMat = creature.boneMatrix('chest');
      const u = (time - 42.0) / 9.0;
      tmpLocal.set(-3.2 + Math.sin(u * Math.PI) * 1.2, 2.2, 6.25);
      position.copy(tmpLocal).applyMatrix4(boneMat);
      tmpNormal.set(-0.35, 0.1, 1).normalize().transformDirection(boneMat);
      supportHit.point.copy(position);
      supportHit.normal.copy(tmpNormal);
      supportHit.frame = creature.frame('chest');
      supportHit.material = 'moss';
      supportHit.grip = 1.0;
      mode = 'hang';
      strain = 0.45 + 0.45 * Math.sin(u * Math.PI);
      up.set(0, 1, 0);
    } else if (time < 56.0) {
      // Phase 7: High fall from ~46 m back to meadow + rolling landing
      currentPhase = 'fall';
      const fallT = time - 51.0;
      const startX = -2.2;
      const startZ = -26.0;
      const startY = 45.0;
      const g = 19.6; // Architecture spec: 19.6 m/s^2 gravity for player
      const groundY = world.terrainHeight(startX, startZ + fallT * 3.0);
      const yFree = startY - 0.5 * g * fallT * fallT;
      if (yFree > groundY) {
        position.set(startX, yFree, startZ + fallT * 3.0);
        mode = 'air';
        landedTriggered = false;
      } else {
        const slideT = Math.max(0, fallT - Math.sqrt((2 * (startY - groundY)) / g));
        const z = startZ + fallT * 3.0 - Math.max(0, slideT - 0.5) * 2.2;
        const gy = world.terrainHeight(startX, z);
        position.set(startX, Number.isFinite(gy) ? gy : 0, z);
        mode = slideT < 0.55 ? 'roll' : 'ground';
        if (!landedTriggered) {
          landedTriggered = true;
          events?.emit('player/land', {
            position: position.clone(),
            material: 'grass',
            impact: 1.2,
            rolled: true,
          });
        }
      }
      up.set(0, 1, 0);
    } else {
      // Phase 8: Calm recovery walk facing the Tenor (good for Focus framing)
      currentPhase = 'focus';
      const u = (time - 56.0) / 4.0;
      const x = smoothLerp(-2.2, 6.0, u);
      const z = smoothLerp(-10.0, 26.0, u);
      const y = world.terrainHeight(x, z);
      position.set(x, Number.isFinite(y) ? y : 0, z);
      facing.set(-x, 0, -34 - z).normalize();
      mode = 'ground';
      up.set(0, 1, 0);
    }

    if (!primed) {
      prevPos.copy(position);
      primed = true;
    }

    // Compute world velocity and frame-relative velocity
    velocity.copy(position).sub(prevPos).divideScalar(safeDt);
    // Clamp jump spikes on 60 s loop wrap
    if (velocity.lengthSq() > 45 * 45) velocity.set(0, 0, 0);

    if (onFrame) {
      const f = creature.frame(onFrame);
      f.velocityAt(position, tmpFrameVel);
      relativeVelocity.copy(velocity).sub(tmpFrameVel);
      view.support = supportHit;
    } else {
      relativeVelocity.copy(velocity);
      view.support = null;
    }

    if (mode === 'ground' && Math.hypot(velocity.x, velocity.z) > 0.35) {
      facing.set(velocity.x, 0, velocity.z).normalize();
    }

    if (mode !== prevMode) {
      modeTime = 0;
      prevMode = mode;
    } else {
      modeTime += safeDt;
    }

    renderPosition.copy(position);
    headPosition.copy(position).addScaledVector(up, 1.62);
    const groundAtPlayer = world.terrainHeight(position.x, position.z);

    view.mode = mode;
    view.strain = strain;
    view.stamina = Math.max(0.1, 1 - strain * 0.7);
    view.heightAboveGround = Number.isFinite(groundAtPlayer) ? Math.max(0, position.y - groundAtPlayer) : 0;
    view.modeTime = modeTime;

    if (createVisuals) {
      visual.group.position.copy(renderPosition);
      visual.group.rotation.y = Math.atan2(-facing.x, -facing.z);
    }
  };

  return {
    view,
    materials: visual.materials,
    get currentPhase(): string {
      return currentPhase;
    },
    update,
    applyFade(fade: number): void {
      const clamped = Math.max(0, Math.min(1, fade));
      for (const mat of visual.materials) {
        mat.opacity = clamped;
        mat.transparent = clamped < 0.99;
        mat.depthWrite = clamped >= 0.99;
      }
      visual.group.visible = clamped > 0.03;
    },
    reset(): void {
      primed = false;
      landedTriggered = false;
      modeTime = 0;
    },
  };
}
