import type { CaptureContext } from '../capture';
/**
 * Frame cost against another build, measured in turns inside one browser so that other work on the GPU hits both alike.
 * OTHER="http://127.0.0.1:PORT/?capture" bun tools/capture.ts --url ... --scenario tools/scenarios/perfPair.ts
 */
const PLACES: [string, number[] | null, number[] | null][] = [['spawn', null, null], ['cliff', [104, 1.7, -203], [136, 14, -246]], ['road', [9, 1.7, 168], [16, 0, 152]], ['open', [40, 3, 40], [120, 12, -250]]];
export default async ({ page }: CaptureContext) => {
  const other = await (await page.context().browser()!.newContext({ viewport: page.viewportSize(), deviceScaleFactor: 1 })).newPage(); await other.goto(process.env.OTHER!);
  await other.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 180_000 }); await other.evaluate(() => (window as any).__toll.ready);
  const place = (target: typeof page, view: typeof PLACES[number]) => target.evaluate(([, eye, look]) => {
    const { game, stage, frame } = (window as any).__toll;
    if (eye && look) { const camera = game.rig.camera.clone(), ground = (p: number[]) => stage.physics.terrainHeight(p[0], p[2]) + p[1]!; camera.fov = 60; camera.position.set(eye[0], ground(eye), eye[2]); camera.lookAt(look[0], ground(look), look[2]); game.freeCamera = camera; stage.pipeline.cut(); }
    for (let i = 0; i < 20; i++) frame(1 / 60);
  }, view);
  const burst = (target: typeof page) => target.evaluate(() => {
    const { stage, frame } = (window as any).__toll, gl = stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    frame(1 / 60); sync(); const start = performance.now(); for (let i = 0; i < 4; i++) frame(1 / 60); sync(); return (performance.now() - start) / 4;
  });
  const rank = (values: number[], share: number) => +values.sort((a, b) => a - b)[Math.floor(values.length * share)]!.toFixed(2);
  for (const view of PLACES) {
    await place(page, view); await place(other, view); const mine: number[] = [], theirs: number[] = [], difference: number[] = [];
    for (let i = 0; i < 30; i++) { let a: number, b: number; if (i & 1) { a = await burst(page); b = await burst(other); } else { b = await burst(other); a = await burst(page); } mine.push(a); theirs.push(b); difference.push(a - b); }
    // The quiet tenth is closest to what the frame costs alone.
    console.log(view[0], JSON.stringify({ this: rank(mine, 0.1), other: rank(theirs, 0.1), medianDifference: rank(difference, 0.5) }));
  }
};
