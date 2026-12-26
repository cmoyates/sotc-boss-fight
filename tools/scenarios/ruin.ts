import type { CaptureContext } from '../capture';
/** Everything that can fall, in turn: a knee stay and its plates, the back plates, then a pillar of the aqueduct with its lintels. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const view = (at: number[], target: number[], fov = 55) => page.evaluate(([at, target, fov]) => {
    const { game } = (window as any).__toll, camera = game.rig.camera.clone(); camera.fov = fov; camera.position.set(...at as [number, number, number]);
    camera.up.set(0, 1, 0); camera.lookAt(...target as [number, number, number]); camera.updateMatrixWorld(); game.freeCamera = camera; game.stage.pipeline.cut();
  }, [at, target, fov] as [number[], number[], number]);
  const state = () => page.evaluate(() => { const { game } = (window as any).__toll, { stats, eventCount } = game.ruin.destruction.bodies; return `${JSON.stringify(stats)} events ${eventCount} step ${(game.stepSeconds * 1000).toFixed(2)} ms followers ${game.ruin.view.followers.length} pillars ${game.ruin.pillars.filter((p: any) => p.falling).map((p: any) => p.falling.structure.state)}`; });
  await frames(30);
  const pelvis = await page.evaluate(() => Array.from((window as any).__toll.game.creature.view.boneMatrix('shinR').elements as number[]).slice(12, 15));
  await view([pelvis[0]! + 26, 7, pelvis[2]! + 24], [pelvis[0]!, 10, pelvis[2]!]);
  await page.evaluate(() => (window as any).__toll.game.encounter.jump('struggle'));
  for (const [i, n] of [12, 24, 36, 90].entries()) { await frames(n); await shot(`${out}-0-plate${i}.png`); console.log('plate', await state()); }
  const foot = await page.evaluate(() => { const { game } = (window as any).__toll; return game.ruin.pillars[2].foot.toArray() as number[]; });
  await view([foot[0]! - 34, foot[1]! + 6, foot[2]! + 38], [foot[0]! + 2, foot[1]! + 13, foot[2]!]);
  await page.evaluate(() => { const { game } = (window as any).__toll, pillar = game.ruin.pillars[2]; game.ruin.topple(pillar, pillar.foot.clone().add({ x: -10, y: 0, z: -14 })); });
  for (const [i, n] of [20, 90, 60, 30, 30, 120].entries()) { await frames(n); await shot(`${out}-1-pillar${i}.png`); console.log('pillar', await state()); }
};
