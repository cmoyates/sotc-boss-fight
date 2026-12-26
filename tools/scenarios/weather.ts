import type { CaptureContext } from '../capture';

/**
 * Every stage of the weather from the same places. `--out` is a path prefix; STAGES and PLACES pick some of them.
 *   STAGES=golden,gathering,squall,surrender,silence,eye PLACES=vista,lake,stone
 * Put the stills on one sheet with tools/sheet.ts.
 */
interface Moment { stage: string | null; drawn?: string[]; stageTime: number; seconds: number }
const MOMENTS: Record<string, Moment> = {
  golden: { stage: null, stageTime: 0, seconds: 1 },
  indifferent: { stage: 'indifference', stageTime: 40, seconds: 1 },
  noticed: { stage: 'noticed', stageTime: 40, seconds: 1 },
  gathering: { stage: 'struggle', drawn: ['knee'], stageTime: 60, seconds: 1 },
  squall: { stage: 'struggle', drawn: ['knee', 'shoulder'], stageTime: 10, seconds: 1 },
  surrender: { stage: 'surrender', stageTime: 60, seconds: 1 },
  silence: { stage: 'silence', stageTime: 24, seconds: 1 },
  eye: { stage: 'choice', stageTime: 0, seconds: 1 },
  remain: { stage: 'remain', stageTime: 9, seconds: 1 },
  leave: { stage: 'leave', stageTime: 7, seconds: 1 },
};
/** Eye and target; y is measured from the ground. The creature stands in the first two. */
const PLACES: Record<string, [eye: number[], target: number[], fov: number]> = {
  vista: [[20, 5, 176], [8, 24, -40], 60],
  lake: [[-44, 1.8, 66], [-30, 10, -60], 62],
  stone: [[88, 1.7, 40], [106, 7, -4], 62],
  shore: [[-44, 1.8, 66], [-30, 2.5, -60], 12],
  road: [[13, 1.6, 122], [10, 2, 60], 62],
  above: [[150, 95, 230], [0, 0, -20], 55],
};
export default async ({ page, frames, shot, out }: CaptureContext) => {
  const places = (process.env.PLACES ?? 'vista,lake').split(',');
  for (const name of (process.env.STAGES ?? Object.keys(MOMENTS).join(',')).split(',')) {
    const moment = MOMENTS[name]!;
    await page.evaluate(({ stage, drawn, stageTime }) => {
      const { game } = (window as any).__toll; if (!stage) return;
      if (stage === 'remain' || stage === 'leave') {
        game.encounter.jump('choice');
        game.encounter.moon = stage === 'leave' ? 1 : 0;
        game.encounter.strikes = stage === 'remain' ? 1 : 0;
        game.encounter.sinceStrike = stageTime;
      }
      game.encounter.jump(stage, drawn); game.encounter.stageTime = stageTime;
    }, moment);
    await frames(Math.round(moment.seconds * 30), 1 / 30);
    for (const place of places) {
      if (place === 'spawn') {
        await page.evaluate(() => { const { game } = (window as any).__toll; game.freeCamera = null; game.stage.pipeline.cut(); });
        await frames(20); await shot(`${out}-${name}-spawn.png`); continue;
      }
      const [eye, target, fov] = PLACES[place]!;
      await page.evaluate(([eye, target, fov]) => {
        const { game } = (window as any).__toll, camera = game.rig.camera.clone(), { physics } = game.stage, ground = (p: number[]) => Math.max(0, physics.terrainHeight(p[0], p[2])) + p[1]!;
        camera.fov = fov; camera.up.set(0, 1, 0); camera.position.set(eye[0], ground(eye), eye[2]); camera.lookAt(target[0], ground(target), target[2]);
        game.freeCamera = camera; game.stage.pipeline.cut();
      }, [eye, target, fov] as [number[], number[], number]);
      await frames(20); await shot(`${out}-${name}-${place}.png`);
    }
  }
};
