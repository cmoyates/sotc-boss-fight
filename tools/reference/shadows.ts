/**
 * Shows what the shadow cascades do to a reference view, before and after last frame's position is cleared from their cameras.
 * See the first gap in docs/REFERENCE_GAP.md. Once Shadows.fit() is mended, both pictures and both counts must be the same.
 *
 *   VIEW=lake bun tools/capture.ts --url "http://127.0.0.1:5207/?capture" --scenario tools/reference/shadows.ts --out .tmp/shadow --size 1280x720
 */
import type { CaptureContext } from '../capture';
import { poseView, viewByName } from './views';

/** Refreshes all four cascades and counts the creature's casters that are really drawn into them. */
const countCasters = () => {
  const { game } = (window as any).__toll, { shadows, renderer } = game.stage.pipeline, camera = game.freeCamera ?? game.rig.camera; let drawn = 0;
  const casters = shadows.scene.children.filter((object: any) => /tenor/.test(object.material?.name ?? '')), before = casters.map((object: any) => object.onBeforeRender);
  for (const object of casters) object.onBeforeRender = () => { drawn++; };
  shadows.invalidate(); shadows.render(renderer, camera); casters.forEach((object: any, i: number) => { object.onBeforeRender = before[i]; });
  return drawn;
};

export default async ({ page, frames, shot, out }: CaptureContext) => {
  const view = process.env.VIEW ?? 'lake';
  await poseView({ page, frames }, viewByName(view)); await frames(16); await shot(`${out}-${view}-before.png`);
  const before = await page.evaluate(countCasters);
  await page.evaluate(() => {
    const { game } = (window as any).__toll, { shadows } = game.stage.pipeline, fit = shadows.fit;
    shadows.fit = function (index: number, camera: unknown) { this.cameras[index].matrixWorld.setPosition(0, 0, 0); fit.call(this, index, camera); };
    game.stage.pipeline.cut();
  });
  await frames(16); await shot(`${out}-${view}-after.png`);
  console.log(`${view}: creature casters drawn ${before} before, ${await page.evaluate(countCasters)} after`);
};
