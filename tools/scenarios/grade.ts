import type { CaptureContext } from '../capture';
/** Meadow, creature and player in one frame, towards the sun and away from it, at several exposures. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  for (const [name, side] of [['sun', 1], ['back', -1]] as const) {
    await page.evaluate((side) => {
      const { game } = (window as any).__toll, V = game.player.view.position.constructor, sun = (window as any).__sun ?? [0.4, 0.5];
      const pelvis = game.creature.view.boneMatrix('pelvis').elements, { physics } = game.stage;
      const angle = Math.atan2(-sun[0], -sun[1]) + (side > 0 ? 0 : Math.PI), x = pelvis[12] + Math.sin(angle) * 55, z = pelvis[14] + Math.cos(angle) * 55;
      game.placePlayer(new V(x, physics.terrainHeight(x, z), z), angle, 0.18);
    }, side);
    await frames(50);
    for (const bias of [0.62, 0.4, 0.2]) { await page.evaluate((bias) => { (window as any).__toll.game.stage.pipeline.exposureBias = bias; }, bias); await frames(3); await shot(`${out}-${name}-${bias}.png`); }
  }
};
