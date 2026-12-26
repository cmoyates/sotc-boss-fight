import type { CaptureContext } from '../capture';
/** The Ringer in the real valley: standing from four sides, then sprinting, seen by a camera that keeps pace. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await page.evaluate(() => {
    const { game } = (window as any).__toll, camera = game.rig.camera.clone(); camera.fov = 32; game.freeCamera = camera;
    (window as any).orbit = { angle: 0, distance: 4, height: 1.2 };
    const render = game.player.render; game.player.render = (alpha: number, dt: number) => {
      render(alpha, dt); const { angle, distance, height } = (window as any).orbit, p = game.player.view.renderPosition;
      camera.position.set(p.x + Math.sin(angle) * distance, p.y + height, p.z + Math.cos(angle) * distance); camera.lookAt(p.x, p.y + 0.95, p.z);
    };
  });
  await frames(60);
  for (const [name, angle, distance] of [['back', 0, 4], ['side', Math.PI / 2, 4], ['front', Math.PI, 4], ['close', 2.6, 1.6]] as const) {
    await page.evaluate(([angle, distance]) => { (window as any).orbit = { angle, distance, height: distance < 2 ? 1.6 : 1.2 }; (window as any).__toll.game.stage.pipeline.cut(); }, [angle, distance] as const);
    await frames(20); await shot(`${out}-${name}.png`);
  }
  await page.evaluate(() => { const { game } = (window as any).__toll, V = game.player.view.position.constructor, x = 30, z = 150; game.placePlayer(new V(x, game.stage.physics.terrainHeight(x, z), z), 0); (window as any).orbit = { angle: 1.9, distance: 5, height: 1.1 }; (window as any).__toll.game.autopilot = (frame: any) => { frame.moveY = 1; frame.sprint = true; }; });
  await frames(110);
  for (let i = 0; i < 4; i++) { await frames(7); await shot(`${out}-run${i}.png`); }
};
