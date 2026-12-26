import { CapsuleGeometry, Mesh, Object3D, Vector3 } from 'three';
import type { EventBus, InputFrame, PhysicsWorld, PlayerView } from '../contracts';
import { PlayerController, type Stay } from '../player/controller';
import { createParams } from '../player/params';

/** What the game needs from the player, whichever body is drawn over the controller. */
export interface PlayerSystem {
  readonly view: PlayerView;
  step(dt: number, input: InputFrame, cameraYaw: number): void;
  render(alpha: number, dt: number): void;
  teleport(position: Vector3, yaw: number): void;
  setStays(stays: Stay[]): void;
  applyImpulse(impulse: Vector3): void;
  onDraw: (name: string, delta: number) => void;
}
export type { Stay };

/** Controller with a stand-in body, used until the animated Ringer is present. */
export function createStandInPlayer(world: PhysicsWorld, events: EventBus, scene: Object3D): PlayerSystem & { body: Mesh; controller: PlayerController } {
  const controller = new PlayerController(world, events, createParams());
  const object = new Object3D(), body = new Mesh(new CapsuleGeometry(0.28, 1.15, 8, 20));
  body.position.y = 0.87; object.add(body); scene.add(object);
  const headPosition = new Vector3(), renderPosition = new Vector3(), target = new Vector3();
  const view: PlayerView = {
    get mode() { return controller.mode; }, position: controller.position, renderPosition, velocity: controller.velocity, relativeVelocity: controller.relativeVelocity,
    facing: controller.facing, up: controller.up, headPosition, get support() { return controller.hasSupport ? controller.supportHit : null; },
    get stamina() { return controller.stamina; }, get strain() { return controller.strain; }, get heightAboveGround() { return controller.heightAboveGround; }, get modeTime() { return controller.modeTime; }, object,
  };
  return {
    view, body, controller,
    step: (dt, input, yaw) => { controller.step(dt, input, yaw); headPosition.copy(controller.position).addScaledVector(controller.up, 1.6); },
    render(alpha) {
      renderPosition.lerpVectors(controller.previousPosition, controller.position, alpha); object.position.copy(renderPosition);
      object.up.copy(controller.up); object.lookAt(target.copy(renderPosition).add(controller.facing)); object.updateMatrixWorld(true);
    },
    teleport: (position, yaw) => controller.teleport(position, yaw),
    setStays: (stays) => { controller.stays = stays; },
    applyImpulse: (impulse) => controller.applyImpulse(impulse),
    get onDraw() { return controller.onDraw; }, set onDraw(handler) { controller.onDraw = handler; },
  };
}
