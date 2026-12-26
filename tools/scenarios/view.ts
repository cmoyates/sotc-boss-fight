import type { CaptureContext } from '../capture';
/** Free views given in the environment: VIEWS='[["name",[x,y,z],[x,y,z],fov],...]' with y measured from the ground. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const views = JSON.parse(process.env.VIEWS ?? '[]') as [string, number[], number[], number][];
  await frames(60);
  for (const [name, eye, target, fov] of views) {
    await page.evaluate(([eye, target, fov]) => {
      const { game } = (window as any).__toll, camera = game.rig.camera.clone(), { physics } = game.stage;
      camera.fov = fov; camera.position.set(eye[0], physics.terrainHeight(eye[0], eye[2]) + eye[1], eye[2]); camera.lookAt(target[0], physics.terrainHeight(target[0], target[2]) + target[1], target[2]); game.freeCamera = camera; game.stage.pipeline.cut();
    }, [eye, target, fov] as [number[], number[], number]);
    await frames(16); await shot(`${out}-${name}.png`);
  }
};
