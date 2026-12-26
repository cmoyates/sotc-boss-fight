/**
 * Takes only the game's own frame of a view again, to set a newer build beside a reference that has already been rendered.
 *
 *   VIEW=meadow bun tools/capture.ts --url "http://127.0.0.1:5207/?capture" --scenario tools/reference/frame.ts --out .tmp/reference --size 2560x1440
 *
 * Replaces `<out>/<view>/game.png` and writes `frame.json`: the exposure and grade develop.ts then gives the reference as well, and how
 * far the camera and the creature stand from where they stood in the exported scene. The references show the open afternoon, so the
 * weather is held there; WEATHER=own leaves it to the story and writes `game-own.png` instead.
 */
import { resolve } from 'node:path';
import type { CaptureContext } from '../capture';
import { poseView, viewByName } from './views';

const AFTERNOON = { cloud: 0, haze: 1, rain: 0, fall: 1, squall: 0, wetness: 0, puddles: 0, warmth: 1, sun: 1, eye: 0 };

export default async (context: CaptureContext) => {
  const { page, frames, out, shot } = context, view = viewByName(process.env.VIEW ?? 'spawn'), folder = resolve(out, view.name), own = process.env.WEATHER === 'own';
  if (!own) await page.evaluate((state) => { (window as any).__toll.game.encounter.weather.held = state; }, AFTERNOON);
  await poseView(context, view);
  // The sky repaints itself a strip at a time, and posing skips drawing: a storm needs some 700 drawn frames to arrive in it.
  if (own) for (let i = 0; i < 9; i++) await frames(100);
  await frames(30); await shot(resolve(folder, own ? 'game-own.png' : 'game.png')); if (own) return;

  const scene = await Bun.file(resolve(folder, 'scene.json')).json() as { camera: { matrix: number[] }; objects: { group: string; name: string; matrices: number[][] }[] };
  const now = await page.evaluate(() => {
    const { game } = (window as any).__toll, { pipeline } = game.stage, { renderer } = pipeline, gl = renderer.getContext() as WebGL2RenderingContext;
    const measure = (texture: any) => {
      const buffer = gl.createFramebuffer(), before = gl.getParameter(gl.FRAMEBUFFER_BINDING), data = new Float32Array(4); gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, renderer.properties.get(texture).__webglTexture, 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, data);
      gl.bindFramebuffer(gl.FRAMEBUFFER, before); gl.deleteFramebuffer(buffer); return data[0]!;
    };
    const logAverage = measure(pipeline.exposure[(pipeline.frame + 1) & 1].texture), exposure = 2 ** (Math.min(1.4, Math.max(-2.6, -2.35 - logAverage)) * 0.55 + pipeline.exposureBias);
    const bones = Object.fromEntries(['chest', 'head', 'thighL', 'footL', 'handR'].flatMap((bone) => { try { return [[bone, [...game.creature.view.boneMatrix(bone).elements].slice(12, 15)]]; } catch { return []; } }));
    return { exposure, logAverage, grade: pipeline.grade.toArray(), weather: { ...game.encounter.weather.state }, stage: game.encounter.stage, camera: [...game.camera.matrixWorld.elements], bones };
  });
  const metres = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!), moved: Record<string, number> = { camera: metres(now.camera.slice(12, 15), scene.camera.matrix.slice(12, 15)) };
  for (const [bone, at] of Object.entries(now.bones)) { const part = scene.objects.find(({ group, name }) => group === 'creature' && name.endsWith(bone)); if (part) moved[bone] = metres(at, part.matrices[0]!.slice(12, 15)); }
  await Bun.write(resolve(folder, 'frame.json'), JSON.stringify({ ...now, moved }, null, 1));
  console.log(`${view.name}: ${now.stage}, exposure ${now.exposure.toFixed(3)}, moved ${Object.entries(moved).map(([name, by]) => `${name} ${by.toFixed(2)} m`).join(', ')}`);
};
