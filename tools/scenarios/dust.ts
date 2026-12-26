import type { CaptureContext } from '../capture';
/** Stomp dust seen from outside, from close by and from within, at three moments after the impact. */
const VIEWS: [string, [number, number, number]][] = [['far', [22, 9, 26]], ['near', [12, 2, 9]], ['within', [5, 1.7, 3]]];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  for (const [name, offset] of VIEWS) {
    await page.evaluate(([x, y, z]) => {
      const { game, stage } = (window as any).__toll;
      const centre = { x: 34, z: 160 }, ground = (px: number, pz: number) => stage.physics.terrainHeight(px, pz);
      const camera = game.rig.camera.clone(); camera.fov = 60;
      camera.position.set(centre.x + x, ground(centre.x + x, centre.z + z) + y, centre.z + z); camera.lookAt(centre.x, ground(centre.x, centre.z) + 2, centre.z);
      game.freeCamera = camera; stage.pipeline.cut();
      for (let i = 0; i < 400; i++) game.particles.update(1 / 60, camera.position);
      const at = camera.position.clone().set(centre.x, ground(centre.x, centre.z), centre.z);
      game.particles.impactRing(at, 4, 6, 0, 1, 1, false);
    }, offset);
    await frames(24);
    for (const moment of ['early', 'middle', 'late']) {
      await shot(`${out}-${name}-${moment}.png`);
      await frames(60);
    }
  }
};
