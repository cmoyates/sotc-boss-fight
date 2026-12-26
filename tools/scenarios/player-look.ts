/** Stills of the standing body from four sides. */
import type { CaptureContext } from '../capture';
export default async ({ page, frames, shot, out }: CaptureContext) => {
  await page.evaluate(() => { const t = (window as any).__toll; t.station('field'); t.setDriver('{}', 0); });
  await frames(90);
  for (const [name, angle] of [['front', 180], ['side', 90], ['back', 0], ['three', 215]] as const) {
    await page.evaluate((a) => (window as any).__toll.setFraming({ angle: a, distance: 4.2, fov: 30, pitch: 4 }), angle);
    await frames(2); await shot(`${out}/look-${name}.png`);
  }
};
