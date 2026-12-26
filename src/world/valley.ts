import { Vector3 } from 'three';
import type { Obstacle } from '../creature/gait';
import { recall, rememberedFigures } from '../game/memory';
import type { PropPlacement } from './props';
import type { StageData } from './stage';
import { loadTerrain } from './terrainData';

interface Layout {
  props: PropPlacement[];
  circuit: [number, number][];
  birds: [number, number, number][];
  trees: [number, number, number][];
  obstacles: Obstacle[];
  practiceStay?: { position: number[]; direction: number[] };
}
export interface Valley extends StageData { layout: Layout; spawn: Vector3; spawnYaw: number }

/** In the open palm of the dead hand on the south terrace, looking north over the lake to the gate and the moon. */
const SPAWN = { x: 18, z: 232, yaw: 0 };
/** Where the bell comes down when it is over. */
const BELL = { x: 26, z: 51 };
/**
 * Where on its circuit the creature is when the game begins: north-east, about to come down behind the colonnade. From the
 * hand it is seen at once, small enough to be weather, and it is walking this way.
 */
const FIRST_CORNER = 2;

/** The real place: baked terrain plus the layout that says where everything stands in it. */
export async function loadValley(): Promise<Valley> {
  const [terrain, layout] = await Promise.all([loadTerrain(), fetch('/assets/layout.json').then((response) => response.json() as Promise<Layout>)]);
  layout.circuit = [...layout.circuit.slice(FIRST_CORNER), ...layout.circuit.slice(0, FIRST_CORNER)];
  const { source, coreHeights, farHeights, coreSplat } = terrain;
  layout.props.push(...rememberedFigures(recall(), (x, z) => source.height(x, z), BELL, SPAWN));
  return {
    fields: { coreHeights, coreSize: 1537, coreExtent: 384, farHeights, farSize: 1025, farExtent: 6144, splat: coreSplat },
    source, placements: layout.props, layout, spawn: new Vector3(SPAWN.x, source.height(SPAWN.x, SPAWN.z), SPAWN.z), spawnYaw: SPAWN.yaw,
  };
}
