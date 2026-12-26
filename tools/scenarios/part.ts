import type { CaptureContext } from '../capture';
/**
 * Close stills of the creature's parts while it leans, from points fixed to a part. VIEWS is a list of part/eye/target in the part's own metres:
 *   VIEWS="chest/14,-2,-12/7,-3,-3;handL/6,-6,16/0,-5,2" DRAWN=knee bun tools/capture.ts --url … --scenario tools/scenarios/part.ts --out .tmp/part
 */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const drawn = (process.env.DRAWN ?? 'knee').split(',').filter(Boolean);
  await page.evaluate((names) => {
    const { game } = (window as any).__toll; game.encounter.practice.stay.progress = 1;
    for (const name of names) { game.encounter.stays.find((s: any) => s.name === name).progress = 1; game.creature.setDrawn(name); }
    for (let i = 0; i < 120 * 20; i++) game.step(1 / 120);
  }, drawn);
  const views = (process.env.VIEWS ?? 'chest/14,-2,-12/7,-3,-3;handL/6,-6,16/0,-5,2;upperArmL/16,-4,-14/2,-6,-1').split(';');
  for (const [index, view] of views.entries()) {
    const [part, eye, target] = view.split('/');
    await page.evaluate(([part, eye, target]) => {
      const { game } = (window as any).__toll, V = game.player.view.position.constructor, matrix = game.creature.view.boneMatrix(part), camera = game.rig.camera.clone();
      const place = (text: string) => { const [x, y, z] = text.split(',').map(Number); return new V(x, y, z).applyMatrix4(matrix); };
      camera.fov = 50; camera.position.copy(place(eye!)); camera.lookAt(place(target!)); game.freeCamera = camera; game.stage.pipeline.cut();
    }, [part!, eye!, target!] as const);
    await frames(14); await shot(`${out}-${index}.png`);
  }
};
