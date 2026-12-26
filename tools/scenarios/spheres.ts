import type { CaptureContext } from '../capture';
/**
 * The game's image-based light beside brute force, for one page of light.html: prints brightness and mean difference per sphere.
 *   bun tools/capture.ts --size 1600x640 --url "http://127.0.0.1:5199/light.html?capture&weather=golden" --scenario tools/scenarios/spheres.ts --out .tmp/spheres.png
 */
export default async ({ page, frames, shot, out }: CaptureContext) => { await frames(64); await shot(out); console.log(await page.evaluate(() => (window as any).__toll.compare().join('   '))); };
