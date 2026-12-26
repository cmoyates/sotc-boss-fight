import type { CaptureContext } from '../capture';
import { installBot } from './bot';

/**
 * Films the bot at play through the game's own camera, exactly as a person would see it.
 *   SKIP=60 (seconds played without drawing first)  SECONDS=20  FROM=shoulder  ENDING=leave  FPS=30
 */
export default async ({ page, record, out }: CaptureContext) => {
  const skip = Number(process.env.SKIP ?? 0), seconds = Number(process.env.SECONDS ?? 20);
  await page.evaluate(installBot, { order: ['knee', 'shoulder', 'crown'], ending: process.env.ENDING ?? 'remain', from: process.env.FROM ?? '', brace: process.env.BRACE !== '0', seed: Number(process.env.SEED ?? 0) });
  let time = 0; const start = await page.evaluate(() => (window as any).__toll.game.time);
  while (skip - time > 0.02) { const state = await page.evaluate((span) => (window as any).__advance(span), Math.min(15, skip - time)); time = state.time - start; console.log(state.text); if (state.done) break; }
  await page.evaluate(() => (window as any).__toll.game.stage.pipeline.cut());
  await record(`${out}.mp4`, seconds, { fps: Number(process.env.FPS ?? 30) });
  console.log((await page.evaluate(() => (window as any).__advance(0.01))).text);
};
