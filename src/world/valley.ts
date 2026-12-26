import { Vector3 } from 'three';
import type { Obstacle } from '../creature/gait';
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

/** The real place: baked terrain plus the layout that says where everything stands in it. */
export async function loadValley(): Promise<Valley> {
  const [terrain, layout] = await Promise.all([loadTerrain(), fetch('/assets/layout.json').then((response) => response.json() as Promise<Layout>)]);
  const { source, coreHeights, farHeights, coreSplat } = terrain;
  return {
    fields: { coreHeights, coreSize: 1537, coreExtent: 384, farHeights, farSize: 1025, farExtent: 6144, splat: coreSplat },
    source, placements: layout.props, layout, spawn: new Vector3(SPAWN.x, source.height(SPAWN.x, SPAWN.z), SPAWN.z), spawnYaw: SPAWN.yaw,
  };
}
