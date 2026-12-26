import type { CaptureContext } from '../capture';
/** The creature from 60 cm and from 20 cm, on several parts: what somebody sees who climbs it with the camera right behind them. `--out` is a path prefix. */
const PARTS: [string, [number, number, number]][] = [['shinL', [0, 0, 1]], ['footL', [0.3, 0.4, 1]], ['chest', [0.2, 0, -1]], ['forearmR', [1, 0, 0.2]]];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await frames(60);
  for (const [part, side] of PARTS) for (const away of [0.6, 0.2]) {
    const seen = await page.evaluate(([part, side, away]) => {
      const { game } = (window as any).__toll, bone = game.creature.view.boneRenderMatrix(part).elements, camera = game.rig.camera.clone(), { physics } = game.stage;
      const middle = camera.position.clone().set(bone[12], bone[13], bone[14]), towards = middle.clone().set(...side).normalize().negate(), from = middle.clone().addScaledVector(towards, -25), hit: any = { point: middle.clone(), normal: middle.clone(), distance: 0, frame: null, material: '', grip: 0 };
      if (!physics.raycast(from, towards, 40, hit)) return 'nothing hit';
      camera.position.copy(hit.point).addScaledVector(hit.normal, away * 0.92).addScaledVector(camera.up.set(0, 1, 0), away * 0.4); camera.near = 0.02; camera.fov = 60; camera.lookAt(hit.point); camera.updateProjectionMatrix();
      game.freeCamera = camera; game.step = () => {}; game.stage.pipeline.cut(); return `${hit.frame?.id} ${hit.material}`;
    }, [part, side, away] as [string, [number, number, number], number]);
    await frames(20); console.log(part, away, seen); await shot(`${out}-${part}-${away}.png`);
  }
};
