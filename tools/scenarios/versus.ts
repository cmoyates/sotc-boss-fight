import type { CaptureContext } from '../capture';
import { poseView, viewByName } from '../reference/views';
/**
 * What a frame costs with this code and with an older copy of it, in alternating bursts of the same picture, so that other work on the machine hits both alike.
 * The older copy lies in .tmp/old:  git archive <commit> src index.html | tar -x -C .tmp/old, with /src/ in its index.html changed to /.tmp/old/src/.
 *   VIEWS=under,shoulder bun tools/capture.ts --size 2560x1440 --url … --scenario tools/scenarios/versus.ts --out .tmp/versus
 */
export default async ({ page }: CaptureContext) => {
  const other = await page.context().browser()!.newPage({ viewport: page.viewportSize()! }), pages = [page, other]; await other.goto(page.url().replace(/\/\?/, '/.tmp/old/index.html?'));
  const framesOf = (target: typeof page) => (count: number, dt = 1 / 60) => target.evaluate(([n, step]) => { for (let i = 0; i < n!; i++) (window as any).__toll.frame(step); }, [count, dt]);
  for (const [i, name] of (process.env.VIEWS ?? 'under').split(',').entries()) {
    await Promise.all(pages.map(async (target) => {
      if (i > 0) await target.reload(); await target.waitForFunction(() => (window as any).__toll?.ready); await target.evaluate(() => (window as any).__toll.ready);
      if (process.env.STAGE) await target.evaluate(([stage, drawn]) => { const { encounter } = (window as any).__toll.game; encounter.jump(stage, drawn ? drawn.split(',') : undefined); encounter.stageTime = 10; encounter.weather.settle(encounter.sense()); }, [process.env.STAGE, process.env.DRAWN] as const);
      await poseView({ page: target, frames: framesOf(target) }, viewByName(name));
      await target.evaluate(() => { (window as any).__toll.game.step = () => {}; }); // the same picture throughout
    }));
    const times: number[][] = [[], []];
    for (let round = 0; round < 60; round++) for (const k of round % 2 ? [1, 0] : [0, 1]) times[k]!.push(await pages[k]!.evaluate(() => {
      const { stage, frame } = (window as any).__toll, gl = stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      frame(1 / 60); sync(); const start = performance.now(); for (let n = 0; n < 6; n++) frame(1 / 60); sync(); return (performance.now() - start) / 6;
    }));
    const quiet = (values: number[], share: number) => [...values].sort((a, b) => a - b)[Math.floor(values.length * share)]!, row = (share: number) => `${quiet(times[0]!, share).toFixed(2)} new, ${quiet(times[1]!, share).toFixed(2)} old, ${(quiet(times[0]!, share) - quiet(times[1]!, share)).toFixed(2)} apart`;
    const apart = times[0]!.map((value, round) => value - times[1]![round]!);
    console.log(name, `| quiet tenth: ${row(0.1)} | median: ${row(0.5)} | median of pairs ${quiet(apart, 0.5).toFixed(2)}`);
  }
};
