import type { CaptureContext } from '../capture';
/** Stills of the creature from set distances. `--out` is a path prefix. Views are offsets from the pelvis, in metres. */
const VIEWS: [string, number[], number[], number][] = [
  ['vista', [-20, 8, 190], [0, 30, 0], 44], ['front', [10, -20, 62], [0, 36, 0], 62], ['face', [6, 50, 40], [0, 50, 8], 42], ['foot', [-14, 2.0, 14], [-6, 7, 0], 60], ['back', [16, 52, -26], [2, 44, -3], 55], ['under', [2, 1.8, 12], [0, 40, 0], 75],
];
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await frames(120);
  await shot(`${out}-spawn.png`);
  console.log(await page.evaluate(() => {
    const { game } = (window as any).__toll;
    return JSON.stringify({ missing: [...game.stage.props.missing], feet: ['footL', 'footR'].map((name) => game.creature.view.boneMatrix(name).elements.slice(12, 15)), player: game.player.view.mode });
  }));
  for (const [name, eye, target, fov] of VIEWS) {
    await page.evaluate(([eye, target, fov]) => {
      const { game } = (window as any).__toll, bone = game.creature.view.boneRenderMatrix('pelvis').elements;
      const camera = game.rig.camera.clone(); camera.fov = fov; const ground = game.stage.physics.terrainHeight(bone[12] + eye[0], bone[14] + eye[2]);
      const base = eye[1] < 0 ? ground - eye[1] - 18 : eye[1] < 3 ? ground + eye[1] : eye[1];
      camera.position.set(bone[12] + eye[0], base, bone[14] + eye[2]); camera.lookAt(bone[12] + target[0], target[1], bone[14] + target[2]); game.freeCamera = camera; game.stage.pipeline.cut();
    }, [eye, target, fov] as [number[], number[], number]);
    await frames(24); await shot(`${out}-${name}.png`);
  }
};
