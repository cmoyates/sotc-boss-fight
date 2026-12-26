/** Scenario: average GPU-complete frame time, whole and with parts disabled. bun tools/capture.ts --scenario tools/perf.ts */
import type { CaptureContext } from './capture';
export default async ({ page, frames }: CaptureContext) => {
  await frames(40);
  const report = await page.evaluate(async () => {
    const toll = (window as any).__toll, gl = toll.stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4);
    const measure = (count = 50) => { const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); toll.frame(1 / 60); sync(); const start = performance.now(); for (let i = 0; i < count; i++) toll.frame(1 / 60); sync(); return +((performance.now() - start) / count).toFixed(2); };
    const s = toll.stage, p = s.pipeline, out: Record<string, number> = { size: p.size.width, all: measure(), calls: s.renderer.info.render.calls, triangles: s.renderer.info.render.triangles };
    const without = (name: string, off: () => void, on: () => void) => { off(); out[`no ${name}`] = measure(30); on(); };
    without('grass', () => (s.grass.object.visible = false), () => (s.grass.object.visible = true));
    without('volume', () => (p.settings.volumetrics = false), () => (p.settings.volumetrics = true));
    without('occlusion', () => (p.settings.occlusion = false), () => (p.settings.occlusion = true));
    without('reflection', () => (p.settings.reflections = false), () => (p.settings.reflections = true));
    return out;
  });
  console.log(JSON.stringify(report));
};
