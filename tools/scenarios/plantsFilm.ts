import type { CaptureContext } from '../capture';

/**
 * 8 s glide through the windy meadow past grass, flowers, stalks, shrubs and trees, to judge wind motion and LOD popping.
 *   bun tools/capture.ts --url "http://127.0.0.1:PORT/?capture" --scenario tools/scenarios/plantsFilm.ts --out progress/plants-meadow.mp4 --size 1280x720
 */
export default async ({ page, frames, record, out }: CaptureContext) => {
  await page.evaluate(() => {
    const { game, windState } = (window as any).__toll;
    windState.strength = 1.25;
    const camera = game.rig.camera.clone(), { physics } = game.stage;
    camera.fov = 52;
    camera.position.set(-60, physics.terrainHeight(-60, 170) + 1.55, 170);
    camera.lookAt(-96, physics.terrainHeight(-96, 145) + 2.8, 145);
    game.freeCamera = camera;
    game.stage.pipeline.cut();
  });
  await frames(30);
  await record(out, 8, {
    fps: 30,
    onFrame: async (_frame, time) => {
      await page.evaluate((t) => {
        const { game, windState } = (window as any).__toll, { physics } = game.stage, camera = game.freeCamera;
        // Smooth S-curve forward glide ~26 m across LOD boundaries of grass, flowers, tufts, shrubs and trees.
        const u = t / 8, s = u * u * (3 - 2 * u);
        const ex = -60 + (-82 - -60) * s, ez = 170 + (152 - 170) * s;
        const tx = -96 + (-110 - -96) * s, tz = 145 + (136 - 145) * s;
        camera.position.set(ex, physics.terrainHeight(ex, ez) + 1.55 - 0.25 * Math.sin(u * Math.PI), ez);
        camera.lookAt(tx, physics.terrainHeight(tx, tz) + 2.6, tz);
        // Roll a visible wind gust through the meadow halfway through the shot.
        windState.strength = 1.15 + 0.45 * Math.sin(t * 0.9);
      }, time);
    },
  });
};
