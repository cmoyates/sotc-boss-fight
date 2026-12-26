/** The player: simulated body, procedural animation, sculpted mesh and cloth behind one small interface. */
import { Object3D, Vector3, type Skeleton } from 'three';
import type { CreatureView, EventBus, InputFrame, PhysicsWorld, PlayerView, SurfaceHit } from '../contracts';
import { makeHit } from '../physics/world';
import { PlayerAnimator } from './animator';
import { PlayerCloth } from './cloth';
import { PlayerController, type Stay } from './controller';
import { createPlayerMaterials, type PlayerMaterials } from './materials';
import { loadRinger, type RingerModel } from './model';
import { createParams, type PlayerParams } from './params';
import { createThreeSkeleton, writeSkeleton } from './skeleton';

export type { Stay } from './controller';

export interface PlayerOptions {
  world: PhysicsWorld;
  events: EventBus;
  /** null runs headless: controller and animator without meshes. */
  scene: Object3D | null;
  materials?: PlayerMaterials;
  modelUrl?: string;
}

export interface Player {
  readonly view: PlayerView;
  /** One fixed step of 1/120 s. */
  step(dt: number, input: InputFrame, cameraYaw: number): void;
  /** Once per rendered frame, after the fixed steps. alpha 0..1 interpolates between the last two. */
  render(alpha: number, dt: number): void;
  teleport(position: Vector3, yaw: number): void;
  setStays(stays: Stay[]): void;
  applyImpulse(impulse: Vector3): void;
  /** Lets the player look up at the creature and stand in awe. */
  setCreature(creature: CreatureView | null): void;
  onDraw: (name: string, delta: number) => void;
  readonly params: PlayerParams;
  /** Resolves when the sculpted body is loaded; everything works before that, invisibly. */
  readonly ready: Promise<void>;
  readonly controller: PlayerController;
  readonly animator: PlayerAnimator;
  readonly skeleton: Skeleton;
  readonly cloth: PlayerCloth | null;
  readonly materials: PlayerMaterials | null;
  model: RingerModel | null;
}

export function createPlayer({ world, events, scene, materials, modelUrl }: PlayerOptions): Player {
  const params = createParams(), controller = new PlayerController(world, events, params), animator = new PlayerAnimator(controller, world, events);
  // Meshes live in world space under this node, which stays at the origin: skinning and cloth write world positions directly.
  const object = new Object3D(); object.name = 'player';
  const skeleton = createThreeSkeleton();
  const playerMaterials = scene ? materials ?? createPlayerMaterials() : null, cloth = playerMaterials ? new PlayerCloth(playerMaterials) : null;
  const plane = new Vector3(), planeNormal = new Vector3();

  // The controller lets go of the floor while it climbs, but to everyone else (camera, creature, sound) the Ringer is held up by the wall.
  const wall = makeHit();
  const support = (): SurfaceHit | null => {
    if (controller.hasSupport) return controller.supportHit;
    const { mode, frame } = controller; if (mode !== 'climb' && mode !== 'hang' && mode !== 'draw') return null;
    controller.anchorWorld(wall.point); controller.normalWorld(wall.normal); wall.frame = frame; wall.distance = 0; wall.material = controller.climbMaterial; wall.grip = controller.climbGrip; return wall;
  };

  const view: PlayerView = {
    get mode() { return controller.mode; }, position: controller.position, renderPosition: animator.renderPosition,
    velocity: controller.velocity, relativeVelocity: controller.relativeVelocity, facing: controller.facing, up: controller.up,
    headPosition: animator.headPosition, get support() { return support(); },
    get stamina() { return controller.stamina; }, get strain() { return controller.strain; },
    get heightAboveGround() { return controller.heightAboveGround; }, get modeTime() { return controller.modeTime; }, object,
  };
  const environment = { velocity: controller.velocity, planePoint: null as Vector3 | null, planeNormal, gravityScale: 1 };
  const player: Player = {
    view, params, controller, animator, skeleton, cloth, materials: playerMaterials, model: null, ready: Promise.resolve(),
    step(dt, input, cameraYaw) { animator.focus = input.focus; controller.step(dt, input, cameraYaw); animator.headPosition.addScaledVector(controller.velocity, dt); },
    render(alpha, dt) {
      animator.update(alpha, dt);
      writeSkeleton(animator.rig, skeleton);
      const model = player.model;
      if (model) model.key.matrix.compose(animator.keyPosition, animator.keyRotation, model.key.scale);
      if (!cloth) return;
      let touching: Vector3 | null = null;
      if (controller.hasSupport) { touching = plane.copy(animator.renderPosition); planeNormal.copy(controller.groundNormal); }
      else if (controller.mode === 'climb') { touching = controller.anchorWorld(plane); controller.normalWorld(planeNormal); }
      environment.planePoint = touching; cloth.update(dt, animator.rig, environment);
    },
    teleport(position, yaw) { controller.teleport(position, yaw); animator.reset(); animator.renderPosition.copy(controller.position); },
    setStays(stays) { controller.stays = stays; },
    applyImpulse(impulse) { controller.applyImpulse(impulse); },
    setCreature(creature) { animator.creature = creature; },
    get onDraw() { return controller.onDraw; }, set onDraw(handler) { controller.onDraw = handler; },
  };
  if (scene && playerMaterials && cloth) {
    scene.add(object); object.add(cloth.mantle, cloth.ribbons);
    (player as { ready: Promise<void> }).ready = loadRinger(skeleton, playerMaterials, modelUrl).then((model) => {
      player.model = model; object.add(model.body, model.key);
    });
  }
  return player;
}
