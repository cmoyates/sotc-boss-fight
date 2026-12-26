import type { Object3D, Vector3 } from 'three';
import type { CreatureView, InputFrame, PlayerView } from '../contracts';
import type { Stay } from '../player/controller';

/** What the game needs from the player, whichever body is drawn over the controller. */
export interface PlayerSystem {
  readonly view: PlayerView & { object: Object3D };
  step(dt: number, input: InputFrame, cameraYaw: number): void;
  render(alpha: number, dt: number): void;
  teleport(position: Vector3, yaw: number): void;
  setStays(stays: Stay[]): void;
  applyImpulse(impulse: Vector3): void;
  setCreature(creature: CreatureView | null): void;
  onDraw: (name: string, delta: number) => void;
}
export type { Stay };
