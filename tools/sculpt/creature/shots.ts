/**
 * Many stills from one browser. SHOTS is a comma list of view:pose:light:plates|bare|drawn (drawn also hides the stays). Light `ink` is a black on white silhouette.
 *   SHOTS="front,side:walk,face:rest:back" bun tools/capture.ts --url "http://127.0.0.1:5204/tools/sculpt/creature/viewer.html?capture&quality=draft" \
 *     --scenario tools/sculpt/creature/shots.ts --out .tmp/shots
 */
import type { CaptureContext } from '../../capture';

export default async ({ page, frames, shot, out }: CaptureContext) => {
  for (const item of (process.env.SHOTS ?? 'threeQuarter').split(',')) {
    const [view, pose = 'rest', light = 'key', plates = 'plates'] = item.split(':');
    await page.evaluate(([v, p, l, s]) => (window as any).__toll.look(v, p, l, s === 'plates', s !== 'drawn'), [view!, pose, light, plates] as const);
    await frames(1);
    await shot(`${out}/${[view, pose, light, plates].join('-')}.png`);
  }
};
