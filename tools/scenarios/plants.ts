import type { CaptureContext } from '../capture';

/**
 * Fixed views of plants, loose rock and shore, to compare before and after. y is measured from the ground.
 *   VIEWS=tree-5,meadow (all when absent)   HIDE=1 puts the creature and the player out of the way
 */
const VIEWS: [name: string, eye: number[], target: number[], fov: number][] = [
  ['tree-5', [47, 1.7, 214], [53, 3.0, 209], 60],
  ['tree-leaves', [51, 3.4, 209.5], [53.5, 4.4, 207], 50],
  ['grove-30', [-70, 1.7, 165], [-98, 4, 145], 50],
  ['trees-200', [-40, 6, -30], [-148, 5, -64], 24],
  ['meadow', [-20, 1.7, 150], [-60, 1, 90], 60],
  ['meadow-down', [2, 1.5, 128], [4, 0, 125], 60],
  ['hand', [15, 1.7, 220], [30, 0.5, 205], 60],
  ['rocks', [46, 1.6, 153], [54, 0.6, 147], 55],
  ['scree', [-160, 1.7, 60], [-172, 2, 48], 60],
  ['ruin-shade', [-46, 1.7, 212], [-38, 1.5, 220], 60],
  ['shore', [40, 1.6, 62], [20, 0.2, 48], 60],
  ['shore-west', [-118, 1.7, 40], [-95, 0.2, 30], 60],
];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await frames(60);
  const only = process.env.VIEWS?.split(',');
  if (!only || only.includes('spawn')) await shot(`${out}-spawn.png`);
  for (const [name, eye, target, fov] of VIEWS) {
    if (only && !only.includes(name)) continue;
    await page.evaluate(([eye, target, fov]) => {
      const { game } = (window as any).__toll, camera = game.rig.camera.clone(), { physics } = game.stage;
      camera.fov = fov; camera.position.set(eye[0], physics.terrainHeight(eye[0], eye[2]) + eye[1], eye[2]); camera.lookAt(target[0], physics.terrainHeight(target[0], target[2]) + target[1], target[2]);
      game.freeCamera = camera; game.stage.pipeline.cut();
    }, [eye, target, fov] as [number[], number[], number]);
    await frames(24); await shot(`${out}-${name}.png`);
  }
};
