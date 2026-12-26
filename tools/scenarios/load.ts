import type { CaptureContext } from '../capture';
/** Seconds until the game can be played after opening the page, three times, and the memory it takes. */
export default async ({ page }: CaptureContext) => {
  for (let i = 0; i < 3; i++) {
    const started = performance.now(); await page.reload(); await page.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 60_000 }); await page.evaluate(() => (window as any).__toll.ready);
    const ready = performance.now(); await page.evaluate(() => (window as any).__toll.frame(1 / 60));
    console.log(`ready after ${((ready - started) / 1000).toFixed(1)} s, first picture ${((performance.now() - ready) / 1000).toFixed(1)} s, heap ${await page.evaluate(() => Math.round((performance as any).memory.usedJSHeapSize / 1e6))} MB`);
  }
};
