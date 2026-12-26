import type { CaptureContext } from '../capture';
import { installBot } from './bot';

/**
 * A bot that plays the whole game with controller-like input: practice stay, knee, shoulder, crown, tongue, then an ending.
 * The simulation is stepped without drawing, so ten minutes of play take about a minute. A still is drawn now and then.
 *
 * The bot sees through the game's own camera, and the run ends with a table of what that camera showed: how often the Ringer was off screen or hidden,
 * and how much of the picture was filled by the creature in front of them.
 *
 *   BADVIEWS=1 (also draw a still whenever the view has been bad for a second)
 *   SEED=3 (another player: other start, other reactions)
 *   UNTIL=crown (stop at the first milestone with this text in it)
 *   BRACE=0 (a bot that never holds still while it is shaken)
 *   WALL=100 (real seconds before it gives up)  LIMIT=900 (game seconds)  STILLS=45 (seconds between stills)  ENDING=remain|leave  ORDER=knee,shoulder,crown  FROM=knee
 */
export default async ({ page, shot, out }: CaptureContext) => {
  const limit = Number(process.env.LIMIT ?? 900), stills = Number(process.env.STILLS ?? 45);
  await page.evaluate(installBot, { order: (process.env.ORDER ?? 'knee,shoulder,crown').split(','), ending: process.env.ENDING ?? 'remain', from: process.env.FROM ?? '', brace: process.env.BRACE !== '0', seed: Number(process.env.SEED ?? 0) });
  await page.evaluate((stop) => { (window as any).__stopAtBadViews = stop; }, !!process.env.BADVIEWS);
  const wall = performance.now(); let time = 0, lastStill = 0, index = 0;
  while (time < limit && performance.now() - wall < Number(process.env.WALL ?? 100) * 1000) {
    const result = await page.evaluate(() => (window as any).__advance(15)); time = result.time;
    for (const line of result.log) console.log('   ', line);
    console.log(result.moment ? `** ${result.moment} | ${result.text}` : result.text);
    if (result.moment || time - lastStill > stills || result.stuck > 14) {
      lastStill = time;
      await page.evaluate(() => { const { game } = (window as any).__toll, { step } = game, { update } = game.rig; game.player.render(1, 0); game.stage.pipeline.cut(); game.step = () => {}; game.rig.update = () => {}; for (let i = 0; i < 14; i++) game.frame(1 / 60); game.step = step; game.rig.update = update; });
      await shot(`${out}-${String(index++).padStart(2, '0')}.png`);
    }
    if (result.done || (process.env.UNTIL && result.moment.includes(process.env.UNTIL))) break;
    if (result.stuck > 14) { console.log('the bot is stuck'); break; }
  }
  console.log(await page.evaluate(() => { const b = (window as any).__bot; return `milestones: ${b.milestones.join(', ')}\nreturns to ground ${b.falls}, grips lost ${b.thrown}`; }));
  const views = await page.evaluate(() => (window as any).__sight.tables) as Record<string, Record<string, number>>;
  for (const [kind, row] of Object.entries(views)) {
    const share = (name: string) => `${(100 * row[name]! / row.time!).toFixed(1)}%`;
    console.log(`view ${kind.padEnd(6)} ${row.time!.toFixed(0).padStart(4)} s  off screen ${share('offScreen')}  hidden ${share('hidden')}  covered ${share('cover')}  crowded ${share('crowded')}  buried ${share('buried')}  distance ${(row.distance! / row.time!).toFixed(1)} m  turning ${(57.3 * row.turning! / row.time!).toFixed(0)} deg/s  unseen ${share('unseen')}`);
  }
};
