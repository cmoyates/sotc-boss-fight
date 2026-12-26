import type { CaptureContext } from '../capture';
import { poseView, VIEWS } from '../reference/views';
/**
 * What a frame costs at the six reference views, whole and with single parts switched off, in milliseconds until the GPU is done.
 * Bursts take turns, so other work on the machine hits all of them alike; the quiet tenth is reported.
 *
 *   VIEWS=under,lake STAGE=struggle DRAWN=knee,shoulder (the squall) bun tools/capture.ts --size 2560x1440 --url … --scenario tools/scenarios/costs.ts --out .tmp/costs
 */
export default async (context: CaptureContext) => {
  const { page } = context, wanted = (process.env.VIEWS ?? VIEWS.map((view) => view.name).join(',')).split(',');
  for (const [i, view] of VIEWS.filter((candidate) => wanted.includes(candidate.name)).entries()) {
    if (i > 0) { await page.reload(); await page.waitForFunction(() => (window as any).__toll?.ready); await page.evaluate(() => (window as any).__toll.ready); }
    if (process.env.STAGE) await page.evaluate(([stage, drawn]) => { const { encounter } = (window as any).__toll.game; encounter.jump(stage, drawn ? drawn.split(',') : undefined); encounter.stageTime = 10; encounter.weather.settle(encounter.sense()); }, [process.env.STAGE, process.env.DRAWN] as const);
    await poseView(context, view);
    const report = await page.evaluate(() => {
      const { stage, frame } = (window as any).__toll, p = stage.pipeline, gl = stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const drawShadows = p.shadows.render, drawAll = stage.render, tufts: any[] = []; p.scene.traverse((o: any) => { if (o.material?.name === 'tufts') tufts.push(o); });
      const shown = (objects: any[], visible: boolean) => { for (const object of objects) object.layers.set(visible ? 0 : 31); };
      const parts: [string, (on: boolean) => void][] = [
        ['whole', () => {}], ['simulation only', (on) => { stage.render = on ? drawAll : () => {}; }], ['no shadows drawn', (on) => { p.shadows.render = on ? drawShadows : () => {}; }],
        ['no grass', (on) => { stage.grass.object.visible = on; }], ['no tufts', (on) => shown(tufts, on)], ['no volume', (on) => { p.settings.volumetrics = on; }], ['no occlusion', (on) => { p.settings.occlusion = on; }], ['no reflection', (on) => { p.settings.reflections = on; }],
      ];
      const times = parts.map(() => [] as number[]);
      for (let round = 0; round < 20; round++) parts.forEach(([, set], k) => { set(false); frame(1 / 60); sync(); const start = performance.now(); for (let n = 0; n < 4; n++) frame(1 / 60); sync(); times[k]!.push((performance.now() - start) / 4); set(true); });
      const quiet = (values: number[], share: number) => +values.sort((a, b) => a - b)[Math.floor(values.length * share)]!.toFixed(2);
      return Object.fromEntries([...parts.map(([name], k) => [name, quiet(times[k]!, 0.1)]), ['whole, median', quiet(times[0]!, 0.5)]]);
    });
    console.log(view.name, JSON.stringify(report));
  }
};
