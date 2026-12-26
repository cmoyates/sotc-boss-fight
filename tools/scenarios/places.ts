import type { CaptureContext } from '../capture';

/** Stills of the valley's landmarks from fixed world positions, to judge placement and composition. `--out` is a path prefix. */
const VIEWS: [name: string, eye: number[], target: number[], fov: number][] = [
  ['terrace', [30, 34, 262], [16, 26, 200], 55],
  ['road', [18, 12, 176], [10, 10, 60], 55],
  ['colonnade', [70, 9, 92], [107, 18, -20], 60],
  ['lake', [-125, 5, 60], [-60, 6, -10], 55],
  ['gate', [35, 14, -120], [38, 34, -260], 62],
  ['above', [150, 120, 250], [0, 0, 0], 55],
];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await frames(90);
  await shot(`${out}-spawn.png`);
  console.log(await page.evaluate(() => {
    const { game } = (window as any).__toll, view = game.player.view, p = view.position;
    return JSON.stringify({ missing: [...game.stage.props.missing], player: view.mode, at: [p.x, p.y, p.z].map((n: number) => +n.toFixed(2)), ground: +game.stage.physics.terrainHeight(p.x, p.z).toFixed(2) });
  }));
  for (const [name, eye, target, fov] of VIEWS) {
    await page.evaluate(([eye, target, fov]) => {
      const { game } = (window as any).__toll, camera = game.rig.camera.clone(), ground = game.stage.physics.terrainHeight(eye[0], eye[2]);
      camera.fov = fov; camera.position.set(eye[0], Math.max(eye[1], ground + 1.7), eye[2]); camera.lookAt(target[0], target[1], target[2]);
      game.freeCamera = camera; game.stage.pipeline.cut();
    }, [eye, target, fov] as [number[], number[], number]);
    await frames(20); await shot(`${out}-${name}.png`);
  }
};
