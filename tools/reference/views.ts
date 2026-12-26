/**
 * The six game views that have a path-traced reference. Each one plays the real game to a fixed moment, so the pose of the
 * creature, the cloth and the camera are the same on every run.
 */
import type { CaptureContext } from '../capture';

/** x, z and height above the ground (or absolute with `absolute`). */
export type Spot = { x: number; z: number; up: number; absolute?: boolean };
export interface ReferenceView {
  name: string;
  title: string;
  /** Seconds the world runs before the picture, without drawing. */
  play?: number;
  /** Where the Ringer stands and which way they look (radians, 0 = north). Omitted: where the game put them. */
  ringer?: { x: number; z: number; yaw: number } | { bone: string; offset: [number, number, number]; yaw: number };
  /** Seconds for the cloth and the stance to settle after the Ringer has been put there. */
  settle?: number;
  /** A camera of our own. Omitted: the game's own third-person camera. */
  camera?: { eye: Spot; target: Spot; fov: number } | { fromRinger: [number, number, number]; toRinger: [number, number, number]; fov: number };
  /** Jump to the end of the story first. */
  ending?: boolean;
  /** Yaw and pitch for the game's own camera. */
  look?: [yaw: number, pitch: number];
}

export const VIEWS: ReferenceView[] = [
  { name: 'spawn', title: 'Spawn', play: 1.6 },
  { name: 'meadow', title: 'The meadow', play: 76, ringer: { x: 38, z: 128, yaw: -0.2 }, camera: { fromRinger: [-1.1, 1.75, 4.6], toRinger: [5.2, 7.4, -20], fov: 60 } },
  { name: 'under', title: 'Under the creature', play: 96, ringer: { x: 66.5, z: 70, yaw: 0 }, camera: { fromRinger: [0.9, 1.5, 4.2], toRinger: [0.1, 4.6, -4], fov: 78 } },
  { name: 'shoulder', title: 'On its shoulder', play: 176, settle: 1, ringer: { bone: 'clavL', offset: [4, 3.8, 3], yaw: 0 }, camera: { fromRinger: [0.2, 2.3, 5.5], toRinger: [0.6, 1.1, -8], fov: 62 } },
  { name: 'lake', title: 'The lake', play: 238, ringer: { x: -44, z: 60, yaw: 0.8 }, camera: { fromRinger: [2.4, 1.3, 4.4], toRinger: [-14, 2.6, -14], fov: 55 } },
  { name: 'eye', title: 'The open eye', ending: true },
];

export const viewByName = (name: string): ReferenceView => {
  const view = VIEWS.find((candidate) => candidate.name === name);
  if (!view) throw new Error(`unknown view ${name}; known: ${VIEWS.map((candidate) => candidate.name).join(', ')}`);
  return view;
};

/** Runs the world on without drawing it. Coarse frames are safe: the simulation always advances in 1/120 s steps. */
const skip = (page: CaptureContext['page'], seconds: number) => page.evaluate((seconds) => {
  const { game } = (window as any).__toll, { stage } = game, render = stage.render; stage.render = () => {};
  for (let i = 0; i < seconds * 15; i++) game.frame(1 / 15);
  // The sky repaints itself strip by strip while the game draws. After a jump in time it has to be painted at once.
  stage.render = render; stage.pipeline.sky.rebuild(); stage.pipeline.cut();
}, seconds);

/** Brings the game to the view's moment and leaves it settled: temporal filter converged, exposure adapted. */
export async function poseView({ page, frames }: Pick<CaptureContext, 'page' | 'frames'>, view: ReferenceView): Promise<void> {
  await frames(20);
  if (view.ending) {
    await page.evaluate(() => (window as any).__toll.game.encounter.jump('surrender'));
    for (let i = 0; i < 60 && !(await page.evaluate(() => (window as any).__toll.game.encounter.tongueOffered)); i++) await skip(page, 3);
    const standByTheBell = () => page.evaluate(() => {
      const { game } = (window as any).__toll, V = game.player.view.position.constructor, bell = game.creature.view.boneMatrix('bell').elements, x = bell[12] + 5, z = bell[14] + 7.5;
      game.placePlayer(new V(x, game.stage.physics.terrainHeight(x, z), z), 0.12, 0.12);
    });
    // Far from the hand on the terrace: to stand there once it is over is to leave.
    await standByTheBell();
    await page.evaluate(() => (window as any).__toll.game.encounter.jump('silence'));
    await skip(page, 60); await standByTheBell(); await skip(page, 3);
  } else await skip(page, view.play ?? 0);
  if (view.ringer) {
    await page.evaluate((ringer) => {
      const { game } = (window as any).__toll, V = game.player.view.position.constructor, { physics } = game.stage;
      if ('bone' in ringer) {
        // Stand on the topmost stone under a point given in the bone's own metres.
        const start = new V(...ringer.offset).applyMatrix4(game.creature.view.boneMatrix(ringer.bone)), hit = { point: new V(), normal: new V(), distance: 0 };
        if (!physics.raycast(start, new V(0, -1, 0), 14, hit)) throw new Error('nothing to stand on');
        game.placePlayer(hit.point.clone(), ringer.yaw);
      } else game.placePlayer(new V(ringer.x, physics.terrainHeight(ringer.x, ringer.z), ringer.z), ringer.yaw);
    }, view.ringer);
    await skip(page, view.settle ?? 2.4);
  }
  await page.evaluate(({ camera: wanted, look }) => {
    const { game } = (window as any).__toll, p = game.player.view.renderPosition, { physics } = game.stage;
    if (look) game.rig.reset(game.player.view, game.creature.view, look[0], look[1]);
    if (!wanted) { game.stage.pipeline.cut(); return; }
    const camera = game.rig.camera.clone(); camera.fov = wanted.fov; camera.up.set(0, 1, 0);
    if ('eye' in wanted) {
      const height = (spot: Spot) => (spot.absolute ? spot.up : physics.terrainHeight(spot.x, spot.z) + spot.up);
      camera.position.set(wanted.eye.x, height(wanted.eye), wanted.eye.z); camera.lookAt(wanted.target.x, height(wanted.target), wanted.target.z);
    } else {
      const [ex, ey, ez] = wanted.fromRinger, [tx, ty, tz] = wanted.toRinger;
      camera.position.set(p.x + ex, p.y + ey, p.z + ez); camera.lookAt(p.x + tx, p.y + ty, p.z + tz);
    }
    game.freeCamera = camera; game.stage.pipeline.cut();
  }, { camera: view.camera, look: view.look });
  await frames(24);
}
