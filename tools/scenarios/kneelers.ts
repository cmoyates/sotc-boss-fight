import type { CaptureContext } from '../capture';
/** The kneeling figures from both sides, with four remembered journeys: two who stayed and two who left. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await page.evaluate(() => localStorage.setItem('toll.ringers', JSON.stringify(['remain', 'leave', 'remain', 'leave'])));
  await page.reload(); await page.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 60_000 }); await page.evaluate(() => (window as any).__toll.ready);
  await frames(90);
  const figures = await page.evaluate(() => (window as any).__toll.stage.data.placements.filter((prop: any) => prop.part.startsWith('kneeler')).map((prop: any) => prop.position)) as number[][];
  console.log(figures.length, 'figures', JSON.stringify(figures.map((p) => p.map(Math.round))));
  const view = (from: number[], to: number[], fov: number) => page.evaluate(([from, to, fov]) => {
    const { game } = (window as any).__toll, camera = game.rig.camera.clone(); camera.fov = fov; camera.position.set(...from); camera.lookAt(...to as [number, number, number]); camera.updateMatrixWorld(); game.freeCamera = camera; game.stage.pipeline.cut();
  }, [from, to, fov] as [number[], number[], number]);
  for (const [i, [x, y, z]] of figures.entries()) for (const [name, dx, dz] of [['a', 1.6, 2.2], ['b', -1.6, -2.2]] as const) {
    if (i < 6 && name === 'b' && i !== 0) continue;
    await view([x! + dx, y! + 1.1, z! + dz], [x!, y! + 0.6, z!], 45); await frames(20); await shot(`${out}-${i}${name}.png`);
  }
};
