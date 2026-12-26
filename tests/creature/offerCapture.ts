import type { CaptureContext } from '../../tools/capture';

// A fixed viewpoint keeps the distance travelled and the timing of the lift legible.
export default async function capture({ page, frames, record, shot, out }: CaptureContext) {
  await frames(6);
  await page.evaluate(() => {
    const { game } = (window as any).__toll;
    game.encounter.jump('surrender');
    for (let tick = 0; tick < 8000; tick++) {
      game.step(1 / 120);
      if (tick % 8 === 0) game.encounter.render(1 / 15, game.stage.pipeline.sky);
    }
    const camera = game.freeCamera = game.camera.clone();
    camera.position.set(19, 6, 74);
    camera.lookAt(15, 5.2, 54);
    camera.fov = 41;
    camera.updateProjectionMatrix();
    const hand = game.creature.view.boneMatrix('handR');
    const surface = game.player.view.position.clone().set(0, -4.9, 3.75).applyMatrix4(hand);
    game.placePlayer(surface, 0.2);
  });
  await frames(24);
  if (process.env.CLIP) await record(out + '.mp4', 12, { fps: 24 });
  else for (let index = 0; index < 4; index++) {
    if (index) await frames(96, 1 / 24);
    await shot(out + '-' + index + '.png');
  }
  const progress = await page.evaluate(() => (window as any).__toll.game.creature.debug.brain.palm.progress);
  if (progress !== 1) throw new Error('The rider did not reach the bell');
}
