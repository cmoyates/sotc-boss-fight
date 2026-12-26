import type { CaptureContext } from '../capture';
/** Plays one ending with real input from the choice onward. ENDING=remain|leave. Big steps, a still every few seconds. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const ending = process.env.ENDING ?? 'remain', seconds = (s: number) => frames(Math.round(s * 12), 1 / 12);
  const state = () => page.evaluate(() => { const { game, windState } = (window as any).__toll, e = game.encounter; return `${e.stage} ${e.stageTime.toFixed(1)}s strikes ${e.strikes} since ${e.sinceStrike.toFixed(1)} eye ${e.moon.toFixed(2)} wind ${windState.strength.toFixed(2)} fade ${e.fade.toFixed(2)} fallen ${game.creature.bellFallen}`; });
  const take = async (name: string) => { await shot(`${out}-${name}.png`); console.log(name, await state()); };
  await frames(20);
  await page.evaluate(() => { const { game } = (window as any).__toll; game.encounter.jump('surrender'); (window as any).__strike = false; game.autopilot = (input: any) => { input.interact = (window as any).__strike; }; });
  // It walks to the water and kneels before the bell can be reached.
  for (let i = 0; i < 40 && !(await page.evaluate(() => (window as any).__toll.game.encounter.tongueOffered)); i++) await seconds(3);
  await page.evaluate(() => (window as any).__toll.game.encounter.jump('silence'));
  await seconds(50);
  if (ending === 'remain') {
    await page.evaluate(() => { const { game } = (window as any).__toll, V = game.player.view.position.constructor, b = game.creature.view.boneMatrix('bell').elements, x = b[12] + 5, z = b[14] + 7.5; game.placePlayer(new V(x, game.stage.physics.terrainHeight(x, z), z), 0.12, 0.12); });
    await seconds(2); await take('0-before');
    const strike = async () => { await page.evaluate(() => { (window as any).__strike = true; }); await seconds(0.3); await page.evaluate(() => { (window as any).__strike = false; }); };
    await strike(); await seconds(1); await take('1-struck'); await seconds(16); await take('2-closed');
    await seconds(28); await take('3-reopening'); await strike(); await seconds(28); await strike(); await seconds(20); await strike(); await seconds(11); await take('4-dusk'); await seconds(9); await take('5-dark'); await seconds(13); await page.waitForTimeout(9000); await take('6-title');
  } else {
    await page.evaluate(() => { const { game } = (window as any).__toll, spawn = game.options.places.spawn; game.placePlayer(spawn.clone(), 0, 0.1); });
    await seconds(3); await take('0-hand'); await seconds(5); await take('1-inhale'); await seconds(4); await take('2-inhale'); await seconds(3.4); await take('3-late'); await seconds(2); await take('4-cut'); await seconds(8); await page.waitForTimeout(9000); await take('5-title');
  }
};
