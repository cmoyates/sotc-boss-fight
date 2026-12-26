import type { CaptureContext } from '../capture';

/**
 * Paired GPU cost at spawn, mid-meadow, grove and shore, plus per-part ablation on the current build.
 *   OTHER="http://127.0.0.1:PORT/?capture" bun tools/capture.ts --url ... --scenario tools/scenarios/plantsPerf.ts --size 2560x1440
 */
const PLACES: [string, number[] | null, number[] | null, number][] = [
  ['spawn', null, null, 60],
  ['meadow', [-20, 1.7, 150], [-60, 1, 90], 60],
  ['grove-30', [-70, 1.7, 165], [-98, 4, 145], 50],
  ['shore', [40, 1.6, 62], [20, 0.2, 48], 60],
];

export default async ({ page }: CaptureContext) => {
  const otherUrl = process.env.OTHER;
  const other = otherUrl ? await (await page.context().browser()!.newContext({ viewport: page.viewportSize(), deviceScaleFactor: 1 })).newPage() : null;
  if (other && otherUrl) {
    await other.goto(otherUrl);
    await other.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 180_000 });
    await other.evaluate(() => (window as any).__toll.ready);
  }
  const place = (target: typeof page, view: typeof PLACES[number]) => target.evaluate(([, eye, look, fov]) => {
    const { game, stage, frame } = (window as any).__toll;
    if (eye && look) {
      const camera = game.rig.camera.clone(), ground = (p: number[]) => stage.physics.terrainHeight(p[0], p[2]) + p[1]!;
      camera.fov = fov; camera.position.set(eye[0], ground(eye), eye[2]); camera.lookAt(look[0], ground(look), look[2]);
      game.freeCamera = camera; stage.pipeline.cut();
    } else {
      game.freeCamera = null; stage.pipeline.cut();
    }
    for (let i = 0; i < 20; i++) frame(1 / 60);
  }, view);
  const burst = (target: typeof page, count = 4) => target.evaluate((n) => {
    const { stage, frame } = (window as any).__toll, gl = stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    frame(1 / 60); sync(); const start = performance.now(); for (let i = 0; i < n; i++) frame(1 / 60); sync();
    return (performance.now() - start) / n;
  }, count);
  const rank = (values: number[], share: number) => +[...values].sort((a, b) => a - b)[Math.floor(values.length * share)]!.toFixed(2);

  for (const view of PLACES) {
    await place(page, view);
    if (other) {
      await place(other, view);
      const mine: number[] = [], theirs: number[] = [], difference: number[] = [];
      for (let i = 0; i < 24; i++) {
        let a: number, b: number;
        if (i & 1) { a = await burst(page); b = await burst(other); } else { b = await burst(other); a = await burst(page); }
        mine.push(a); theirs.push(b); difference.push(a - b);
      }
      console.log('PAIR', view[0], JSON.stringify({ thisP10: rank(mine, 0.1), thisMed: rank(mine, 0.5), otherP10: rank(theirs, 0.1), otherMed: rank(theirs, 0.5), diffMed: rank(difference, 0.5), diffP25: rank(difference, 0.25) }));
    }
    // Per-part ablation on current build (alternating on/off bursts to cancel GPU noise).
    const parts = await page.evaluate(() => {
      const { stage, frame } = (window as any).__toll, gl = stage.renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4);
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const run = (n = 4) => { frame(1 / 60); sync(); const t = performance.now(); for (let i = 0; i < n; i++) frame(1 / 60); sync(); return (performance.now() - t) / n; };
      const ablate = (off: () => void, on: () => void) => {
        const diffs: number[] = [];
        for (let i = 0; i < 10; i++) {
          let a: number, b: number;
          if (i & 1) { a = run(); off(); b = run(); on(); } else { off(); b = run(); on(); a = run(); }
          diffs.push(a - b);
        }
        diffs.sort((x, y) => x - y);
        return +diffs[Math.floor(diffs.length * 0.5)]!.toFixed(2);
      };
      const shadowToggle = (prefix: string) => {
        const meshes = stage.pipeline.shadows.scene.children.filter((c: any) => c.material?.name?.startsWith(prefix));
        return (on: boolean) => { for (const m of meshes) m.visible = on; };
      };
      const out: Record<string, number> = {
        calls: stage.renderer.info.render.calls,
        triangles: stage.renderer.info.render.triangles,
        grass: ablate(() => { stage.grass.object.visible = false; }, () => { stage.grass.object.visible = true; }),
        pebbles: ablate(() => { stage.pebbles.mesh.visible = false; }, () => { stage.pebbles.mesh.visible = true; }),
      };
      if (stage.foliage) {
        const sh = (on: boolean) => { for (const c of stage.pipeline.shadows.scene.children) { const n = (c as any).material?.name ?? ''; if (n.startsWith('tree_') || n.startsWith('dead_') || n.startsWith('bush_')) c.visible = on; } };
        out.foliage = ablate(() => { stage.foliage.object.visible = false; sh(false); }, () => { stage.foliage.object.visible = true; sh(true); });
      }
      if (stage.undergrowth) {
        const sh = shadowToggle('under-');
        out.undergrowth = ablate(() => { stage.undergrowth.object.visible = false; sh(false); }, () => { stage.undergrowth.object.visible = true; sh(true); });
      }
      return out;
    });
    console.log('PARTS', view[0], JSON.stringify(parts));
  }
};
