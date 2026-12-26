import type { CaptureContext } from '../capture';
import { installBot } from './bot';

/**
 * Films the bot at play through the game's own camera, exactly as a person would see it.
 *   SKIP=60 (seconds played without drawing first)  SECONDS=20 (at most: it stops when the game is over)  FROM=shoulder  ENDING=leave  FPS=30
 * Skipped time runs through the very same frames as filmed time, only without the drawing, so a film can go on where another one ended.
 */
export default async ({ page, record, out }: CaptureContext) => {
  const skip = Number(process.env.SKIP ?? 0), seconds = Number(process.env.SECONDS ?? 20), fps = Number(process.env.FPS ?? 30);
  await page.evaluate(installBot, { order: ['knee', 'shoulder', 'crown'], ending: process.env.ENDING ?? 'remain', from: process.env.FROM ?? '', brace: process.env.BRACE !== '0', seed: Number(process.env.SEED ?? 0) });
  await page.evaluate(() => { (window as any).__toll.game.leaving = true; }); // the page stays when the game is over
  const play = (span: number) => page.evaluate(([span, step]) => {
    const { game, frame } = (window as any).__toll, { encounter } = game, { pipeline } = game.stage, drawing = pipeline.render;
    pipeline.render = (_camera: unknown, dt: number) => { pipeline.scene.updateMatrixWorld(); pipeline.sky.update(dt); }; // the clouds go on, or the light would jump where the film begins
    for (let i = 0; i < Math.round(span! / step!) && !encounter.finished; i++) frame(step);
    pipeline.render = drawing; const { position, mode } = game.player.view;
    return { finished: encounter.finished as boolean, text: `${game.time.toFixed(1)}s ${encounter.stage} ${encounter.stageTime.toFixed(0)}s ${mode} at ${position.toArray().map((n: number) => n.toFixed(2))}` };
  }, [span, 1 / fps / 2]);
  for (let time = 0; skip - time > 0.02; time += 20) { const state = await play(Math.min(20, skip - time)); console.log(state.text); if (state.finished) break; }
  await page.evaluate(() => (window as any).__toll.game.stage.pipeline.cut());
  if (seconds > 0) await record(`${out}.mp4`, seconds, { fps, onFrame: async (frame) => {
    if (frame % fps) return;
    const state = await play(0); if (frame % (fps * 20) === 0) console.log(state.text);
    return state.finished ? 'stop' : undefined;
  } });
  console.log((await play(0)).text);
};
