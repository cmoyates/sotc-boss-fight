import type { CaptureContext } from '../capture';
import { installBot } from './bot';

/**
 * Whether the game holds its frame rate while it is really played: the game's own loop on the real clock (open the page without ?capture),
 * the bot at the controls, for a whole game. Reports, for every half minute, the frames that came late and the resolution the game had settled on.
 *
 *   SEED=9 FROM=shoulder MINUTES=11 bun tools/capture.ts --size 2560x1440 --url "http://127.0.0.1:5199/" --scenario tools/scenarios/livePlay.ts
 */
export default async ({ page }: CaptureContext) => {
  await page.waitForTimeout(6000); // the scans and the undergrowth arrive after the start
  await page.evaluate(installBot, { order: ['knee', 'shoulder', 'crown'], ending: process.env.ENDING ?? 'leave', from: process.env.FROM ?? '', brace: true, seed: Number(process.env.SEED ?? 9) });
  await page.evaluate(() => {
    const { game } = (window as any).__toll, log = ((window as any).__late = { rows: [] as any[], times: [] as number[], work: [] as number[], worst: [] as any[] }), draw = game.frame.bind(game);
    const heap = () => Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1e6); let last = performance.now(), heapBefore = heap(); game.leaving = true; // stay on the page: the report is still to come
    game.frame = (dt: number) => {
      const now = performance.now(), gap = now - last; last = now; log.times.push(gap);
      if (gap > 40) log.worst.push([+game.time.toFixed(1), Math.round(gap), game.encounter.stage, game.player.view.mode, `script ${log.work.slice(-2).map((n) => Math.round(n)).join('+')}`, heap() - heapBefore, game.stage.renderer.info.programs.length, game.stage.renderer.info.memory.textures]);
      heapBefore = heap();
      draw(dt); log.work.push(performance.now() - now);
      if (log.times.length < 1800) return;
      const sorted = [...log.times].sort((a, b) => a - b), work = [...log.work].sort((a, b) => a - b), sum = sorted.reduce((a, b) => a + b, 0);
      log.rows.push([game.time.toFixed(0).padStart(4), `${game.encounter.stage}/${game.player.view.mode}`.padEnd(20), `${(1000 * sorted.length / sum).toFixed(1)} fps`, `half ${sorted[900]!.toFixed(1)}`, `99% ${sorted[1782]!.toFixed(1)}`, `late ${sorted.filter((t) => t > 25).length}/1800`, `script ${work[900]!.toFixed(1)}, 99% ${work[1782]!.toFixed(1)}`, `scale ${game.resolution.scale}`].join('  '));
      log.times.length = 0; log.work.length = 0;
    };
  });
  const end = performance.now() + Number(process.env.MINUTES ?? 12) * 60_000; let printed = 0;
  while (performance.now() < end) {
    await page.waitForTimeout(5000);
    const { rows, finished } = await page.evaluate(() => ({ rows: (window as any).__late.rows as string[], finished: (window as any).__toll.game.encounter.finished as boolean }));
    for (; printed < rows.length; printed++) console.log(rows[printed]);
    if (finished) break;
  }
  console.log(await page.evaluate(() => { const { canvas } = (window as any).__toll.stage.renderer.getContext(); return `canvas ${canvas.width}x${canvas.height}; ${(window as any).__bot.milestones.join(', ')}; frames over 40 ms: ${JSON.stringify((window as any).__late.worst.slice(0, 60))}`; }));
};
