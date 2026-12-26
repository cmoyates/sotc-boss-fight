import type { CaptureContext } from '../capture';
/** A foot coming down in the lake, seen from afar, from the shore and from the height of a climber, at four moments. */
const VIEWS: [string, [number, number, number]][] = [['far', [24, 7, 30]], ['near', [10, 2, 13]], ['above', [6, 14, 12]]];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  for (const [name, offset] of VIEWS) {
    await page.evaluate(([x, y, z]) => {
      const { game, stage } = (window as any).__toll, physics = stage.physics;
      let centre = { x: -58, z: 46 }, best = Infinity;
      for (let px = -120; px <= 20; px += 4) for (let pz = -40; pz <= 70; pz += 4) { const depth = physics.waterHeight(px, pz) - physics.terrainHeight(px, pz), away = Math.hypot(px + 58, pz - 46); if (depth > 1.2 && depth < 3.5 && away < best) { best = away; centre = { x: px, z: pz }; } }
      const surface = physics.waterHeight(centre.x, centre.z), camera = game.rig.camera.clone(); camera.fov = 55;
      camera.position.set(centre.x + x, surface + y, centre.z + z); camera.lookAt(centre.x, surface + 3.5, centre.z);
      game.freeCamera = camera; stage.pipeline.cut();
      for (let i = 0; i < 400; i++) game.particles.update(1 / 60, camera.position);
      game.particles.impactRing(camera.position.clone().set(centre.x, surface, centre.z), 3.6, 6.6, 0, 1, 1.2, true);
    }, offset);
    for (const [moment, wait] of [['a', 10], ['b', 14], ['c', 22], ['d', 30]] as const) { await frames(wait); await shot(`${out}-${name}-${moment}.png`); }
  }
};
