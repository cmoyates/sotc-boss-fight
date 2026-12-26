import type { CaptureContext } from '../capture';

type View = [name: string, eye: number[], target: number[], fov: number];
/** Fixed views of rock, bare earth and sky, to compare before and after. y is measured from the ground. SETS=rock,earth,sky picks groups. */
const SETS: Record<string, View[]> = {
  rock: [
    ['cliff-30', [104, 1.7, -203], [136, 14, -246], 60],
    ['cliff-5', [122, 1.7, -209], [128, 3, -222], 60],
    ['cliff-west', [-158, 1.7, -108], [-206, 12, -86], 60],
    ['cliff-200', [150, 5, -50], [128, 12, -250], 50],
    ['range-1km', [-40, 6, 120], [-420, 60, -700], 40],
    ['range-east', [60, 6, 40], [900, 40, -700], 45],
  ],
  earth: [
    ['earth-stand', [9, 1.7, 168], [16, 0, 152], 60],
    ['earth-mound', [22, 1.7, 158], [34, 1.2, 140], 55],
    ['earth-5m', [28, 5, 178], [36, 0, 150], 60],
    ['earth-path', [15, 1.7, 226], [20, 0, 214], 60],
    ['earth-down', [9, 1.7, 160], [10.5, 0, 158], 60],
  ],
  sky: [
    ['sky-north', [18, 12, 176], [18, 60, -100], 75],
    ['sky-east', [0, 4, 100], [300, 70, 60], 75],
    ['sky-south', [0, 4, 40], [30, 90, 400], 75],
    ['sky-west', [60, 4, 60], [-300, 90, 0], 75],
  ],
};
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await frames(60);
  for (const set of (process.env.SETS ?? 'rock,earth,sky').split(',')) for (const [name, eye, target, fov] of SETS[set] ?? []) {
    await page.evaluate(([eye, target, fov]) => {
      const { game } = (window as any).__toll, camera = game.rig.camera.clone(), { physics } = game.stage;
      camera.fov = fov; camera.position.set(eye[0], physics.terrainHeight(eye[0], eye[2]) + eye[1], eye[2]); camera.lookAt(target[0], physics.terrainHeight(target[0], target[2]) + target[1], target[2]);
      game.freeCamera = camera; game.stage.pipeline.cut();
    }, [eye, target, fov] as [number[], number[], number]);
    await frames(14); await shot(`${out}-${name}.png`);
  }
};
