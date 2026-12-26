import { Group, Vector3 } from 'three';
import type { PlayerView } from '../../src/contracts';
import { createCreature, type CreatureOptions } from '../../src/creature';
import { World } from '../../src/physics/world';
import { createEventBus } from '../../src/core/events';

export const dt = 1 / 120;
export const hills = (x: number, z: number) => 1.25 * Math.cos(x * 0.07) + 1.7 * Math.sin(z * 0.075);

export function fixture(height = (_x: number, _z: number) => 0, options: Partial<CreatureOptions> = {}) {
  const world = new World();
  world.terrain = { height, water: () => -Infinity, material: () => 'grass' };
  const events = createEventBus();
  const player: PlayerView = {
    mode: 'ground', position: new Vector3(500, 0, 500), renderPosition: new Vector3(),
    velocity: new Vector3(), relativeVelocity: new Vector3(), headPosition: new Vector3(500, 1.72, 500),
    facing: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), support: null, object: new Group(),
    heightAboveGround: 0, modeTime: 0, stamina: 1, strain: 0,
  };
  const creature = createCreature({ world, events, scene: new Group(), player: () => player, ...options });
  return { creature, events, world, player, ...creature.debug };
}
