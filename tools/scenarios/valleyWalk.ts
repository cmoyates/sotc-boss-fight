import type { CaptureContext } from '../capture';
/** A walk at eye height past bare earth, then along a cliff, to look for shimmer and popping. PATHS=earth,cliff picks. */
const PATHS: Record<string, [from: number[], to: number[], look: number[]]> = {
  earth: [[9, 1.7, 172], [10, 1.7, 154], [15, -1.2, 143]],
  cliff: [[104, 1.7, -190], [112, 1.7, -208], [136, 12, -246]],
};
export default async ({ page, frames, record, out }: CaptureContext) => {
  await frames(30);
  for (const name of (process.env.PATHS ?? 'earth,cliff').split(',')) {
    const [from, to, look] = PATHS[name]!, seconds = 3;
    const place = (t: number) => page.evaluate(([from, to, look, t]) => {
      const { game, stage } = (window as any).__toll, camera = game.freeCamera ?? game.rig.camera.clone(), x = from[0]! + (to[0]! - from[0]!) * t, z = from[2]! + (to[2]! - from[2]!) * t, ground = (a: number, b: number) => stage.physics.terrainHeight(a, b);
      camera.fov = 58; camera.position.set(x, ground(x, z) + from[1]!, z); camera.lookAt(look[0], ground(look[0]!, look[2]!) + look[1]!, look[2]); game.freeCamera = camera;
    }, [from, to, look, t] as [number[], number[], number[], number]);
    await place(0); await frames(20);
    await record(`${out}-${name}.mp4`, seconds, { fps: 30, onFrame: (_, time) => place(time / seconds) });
  }
};
