/** What the wildlife costs: CPU per frame, and the GPU-complete frame with and without it, alternating so that drift cancels. */
import type { CaptureContext } from '../capture';
export default async ({ page, frames }: CaptureContext) => {
  await frames(90);
  const report = await page.evaluate(() => {
    const toll = (window as any).__toll, { game } = toll, { wildlife, stage } = game, { renderer } = stage, gl = renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4);
    let spent = 0;
    for (const name of ['step', 'render'] as const) { const original = wildlife[name].bind(wildlife); wildlife[name] = (...values: unknown[]) => { const start = performance.now(); original(...values); spent += performance.now() - start; }; }
    const measure = (count: number) => {
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); game.frame(1 / 60); sync(); spent = 0; let calls = 0, triangles = 0;
      const start = performance.now(); for (let i = 0; i < count; i++) { game.frame(1 / 60); sync(); calls += renderer.info.render.calls; triangles += renderer.info.render.triangles; } return { frame: (performance.now() - start) / count, cpu: spent / count, calls: Math.round(calls / count), triangles: Math.round(triangles / count) };
    };
    // Shadow casters live in a scene of their own, so meshes are switched off at the draw: an empty instance range costs nothing.
    const meshes: any[] = []; for (const root of [wildlife.view.object, wildlife.strandsView.object]) root.traverse((mesh: any) => { if (mesh.isMesh) meshes.push(mesh); });
    const { step, render } = wildlife, counts = new Map<any, number>();
    const off = () => { wildlife.step = wildlife.render = () => {}; for (const { geometry } of meshes) { counts.set(geometry, geometry.instanceCount); geometry.instanceCount = 0; } };
    const on = () => { wildlife.step = step; wildlife.render = render; for (const [geometry, count] of counts) geometry.instanceCount = count; };
    const places: Record<string, () => void> = {
      spawn: () => { game.freeCamera = null; },
      shoulder: () => { const camera = game.rig.camera.clone(), at = game.creature.view.headPosition; camera.position.copy(at).add({ x: 14, y: 6, z: 14 }); camera.lookAt(at); camera.updateMatrixWorld(); game.freeCamera = camera; },
    };
    const out: Record<string, unknown> = { size: stage.pipeline.size.width };
    for (const [place, go] of Object.entries(places)) {
      go(); const withIt: number[] = [], without: number[] = [], cpu: number[] = []; let calls = 0, bare = 0, triangles = 0, bareTriangles = 0; game.frame(1 / 60);
      for (let round = 0; round < 10; round++) {
        const a = measure(30); withIt.push(a.frame); cpu.push(a.cpu); calls = a.calls; triangles = a.triangles;
        off(); const b = measure(30); without.push(b.frame); bare = b.calls; bareTriangles = b.triangles; on();
      }
      const extra = withIt.map((frame, i) => frame - without[i]!), middle = (values: number[]) => Number(values.sort((a, b) => a - b)[values.length >> 1]!.toFixed(3));
      out[place] = { with: middle(withIt), without: middle(without), extra: middle(extra), cpu: middle(cpu), calls: [bare, calls], triangles: [bareTriangles, triangles] };
    }
    return out;
  });
  console.log(JSON.stringify(report, null, 1));
};
