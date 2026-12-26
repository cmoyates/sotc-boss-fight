import type { CaptureContext } from '../capture';
/** Jumps to the surrender and lets the end play out in big steps, with a still every few seconds of story time. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const seconds = (s: number) => frames(Math.round(s * 12), 1 / 12);
  const look = (yaw: number, pitch: number) => page.evaluate(([yaw, pitch]) => { const { game } = (window as any).__toll; game.rig.reset(game.player.view, game.creature.view, yaw, pitch); game.stage.pipeline.cut(); }, [yaw, pitch] as const);
  const stand = (distance: number) => page.evaluate((distance) => {
    const { game } = (window as any).__toll, V = game.player.view.position.constructor, p = game.creature.view.boneMatrix('pelvis').elements, x = p[12] + distance * 0.3, z = p[14] + distance;
    game.placePlayer(new V(x, game.stage.physics.terrainHeight(x, z), z), 0.25, 0.2);
  }, distance);
  const state = () => page.evaluate(() => { const { game } = (window as any).__toll, v = game.creature.view, y = (b: string) => v.boneMatrix(b).elements[13].toFixed(1); return `${game.encounter.stage} ${game.encounter.stageTime.toFixed(1)}s mood ${v.mood} pelvis ${y('pelvis')} skull ${y('head')} bell ${y('bell')}`; });
  await frames(30);
  await page.evaluate(() => (window as any).__toll.game.encounter.jump('surrender'));
  await stand(75); await seconds(3); await shot(`${out}-0-surrender3.png`); console.log(await state());
  await seconds(14); await shot(`${out}-1-surrender17.png`); console.log(await state());
  // It walks to the water and kneels before the bell can be reached.
  for (let i = 0; i < 40 && !(await page.evaluate(() => (window as any).__toll.game.encounter.tongueOffered)); i++) await seconds(3);
  await page.evaluate(() => (window as any).__toll.game.encounter.jump('silence'));
  let k = 2; for (const s of [6, 12, 14, 10]) { await seconds(s); await shot(`${out}-${k++}-silence.png`); console.log(await state()); }
  await seconds(6); await look(0.05, 0.28); await seconds(1); await shot(`${out}-${k++}-choice.png`); console.log(await state());
  await page.evaluate(() => { const { game } = (window as any).__toll, V = game.player.view.position.constructor, b = game.creature.view.boneMatrix('bell').elements, x = b[12] + 6, z = b[14] + 6; game.placePlayer(new V(x, game.stage.physics.terrainHeight(x, z), z), 0.8, 0.2); });
  await seconds(1); await shot(`${out}-${k++}-bell.png`);
};
