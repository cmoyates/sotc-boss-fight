import type { CaptureContext } from '../capture';
import { poseView, viewByName } from '../reference/views';
/**
 * Stills to judge light and materials by, with the brightness of each in numbers. `--out` is a path prefix.
 * PLACES picks some: any reference view (spawn, meadow, under, shoulder, lake, eye), and close-ups that follow after it, such as spawn:ringer.
 *   PLACES=spawn:ringer:hood:ground,under:greave bun tools/capture.ts --url … --scenario tools/scenarios/light.ts --out .tmp/after/light
 * Prints for each: mean of the linear picture before exposure, its mean in stops, and the mean of the finished picture (0..1).
 */
/** From the Ringer's feet, turned with them: where the lens is and what it looks at. */
const NEAR_RINGER: Record<string, [eye: number[], target: number[], fov: number]> = {
  ringer: [[1.2, 1.5, 2.1], [0, 1.0, 0], 40], face: [[-0.7, 1.55, -1.5], [0, 1.25, 0], 40], hood: [[0.5, 1.75, 1.0], [0, 1.45, 0], 40],
  ground: [[0.4, 1.2, -0.4], [0.9, 0, -2.6], 55], plants: [[0, 0.9, 1.0], [-2.5, 0.2, -3.5], 50],
};
/** A camera close to what a ray from outside finds on a bone. */
const NEAR_BONE: Record<string, [bone: string, side: number[], away: number]> = {
  greave: ['shinL', [0.2, 0, 1], 2.6], foot: ['footL', [0.3, 0.4, 1], 1.6], chest: ['chest', [0.2, 0, -1], 2.2], arm: ['forearmR', [1, 0, 0.2], 2.0], bell: ['bell', [0.4, 0, 1], 3.5], lip: ['bell', [1, -0.1, 0.5], 1.4],
};
const measure = () => {
  const { stage, game, frame } = (window as any).__toll, p = stage.pipeline, { width, height } = p.composite, raw = new Uint16Array(width * height * 4);
  stage.renderer.readRenderTargetPixels(p.composite, 0, 0, width, height, raw); void game; void frame;
  const half = (h: number) => { const e = (h >> 10) & 31, m = h & 1023; return (h & 32768 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? 65504 : (1 + m / 1024) * 2 ** (e - 15)); };
  let linear = 0, stops = 0, count = 0;
  for (let i = 0; i < raw.length; i += 28) { const l = 0.2126 * half(raw[i]!) + 0.7152 * half(raw[i + 1]!) + 0.0722 * half(raw[i + 2]!); linear += Math.min(l, 8); stops += Math.log2(Math.max(l, 1e-3)); count++; }
  frame(1 / 240); const gl = stage.renderer.getContext() as WebGL2RenderingContext, shown = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4); gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, shown);
  let display = 0; for (let i = 0; i < shown.length; i += 4) display += 0.2126 * shown[i]! + 0.7152 * shown[i + 1]! + 0.0722 * shown[i + 2]!;
  return { linear: +(linear / count).toFixed(4), stops: +(stops / count).toFixed(3), display: +(display / (shown.length / 4) / 255).toFixed(4) };
};
export default async (context: CaptureContext) => {
  const { page, frames, shot, out } = context, groups = (process.env.PLACES ?? 'spawn,under,shoulder,meadow,lake,eye').split(',').map((group) => group.split(':'));
  for (const [i, [view, ...near]] of groups.entries()) {
    if (i > 0) { await page.reload(); await page.waitForFunction(() => (window as any).__toll?.ready); await page.evaluate(() => (window as any).__toll.ready); }
    await poseView(context, viewByName(view!)); await shot(`${out}-${view}.png`); console.log(view, JSON.stringify(await page.evaluate(measure)));
    for (const name of near) {
      const seen = await page.evaluate(([ringer, bone]) => {
        const { game } = (window as any).__toll, camera = game.rig.camera.clone(), { physics } = game.stage; camera.near = 0.05;
        if (ringer) {
          const [eye, target, fov] = ringer, p = game.player.view.renderPosition, yaw = game.player.view.yaw ?? 0, turned = (v: number[]) => [p.x + v[0]! * Math.cos(yaw) + v[2]! * Math.sin(yaw), p.y + v[1]!, p.z - v[0]! * Math.sin(yaw) + v[2]! * Math.cos(yaw)] as const;
          camera.fov = fov; camera.position.set(...turned(eye)); camera.up.set(0, 1, 0); camera.lookAt(...turned(target));
        } else {
          const [name, side, away] = bone!, m = game.creature.view.boneRenderMatrix(name).elements, middle = camera.position.clone().set(m[12], m[13], m[14]), towards = middle.clone().set(...side).normalize().negate(), from = middle.clone().addScaledVector(towards, -25), hit: any = { point: middle.clone(), normal: middle.clone(), distance: 0, frame: null, material: '', grip: 0 };
          if (!physics.raycast(from, towards, 40, hit)) return 'nothing hit';
          camera.fov = 50; camera.position.copy(hit.point).addScaledVector(towards, -away); camera.position.y += 0.2 * away; camera.up.set(0, 1, 0); camera.lookAt(hit.point);
        }
        camera.updateProjectionMatrix(); game.freeCamera = camera; game.stage.pipeline.cut(); return 'ok';
      }, [NEAR_RINGER[name], NEAR_BONE[name]] as unknown as [[number[], number[], number]?, [string, [number, number, number], number]?]);
      await frames(20); await shot(`${out}-${view}-${name}.png`); console.log(`${view}:${name}`, seen, JSON.stringify(await page.evaluate(measure)));
    }
  }
};
