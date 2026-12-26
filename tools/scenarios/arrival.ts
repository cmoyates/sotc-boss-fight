import type { CaptureContext } from '../capture';
/** Opens the game as a player would and watches its first seconds: when it starts, its longest frames, and when the scanned surfaces are in. */
export default async ({ page }: CaptureContext) => {
  const url = page.url().replace(/\?capture.*/, ''); await page.goto('about:blank'); const opened = performance.now(); await page.goto(url);
  await page.waitForFunction(() => (window as any).__toll?.game.encounter.arrivalSeconds > 1, null, { timeout: 60_000 }); console.log(`starts after ${((performance.now() - opened) / 1000).toFixed(1)} s`);
  console.log(await page.evaluate(() => new Promise<string>((resolve) => {
    const amounts: number[] = (window as any).__toll.game.stage.terrain.material.color.uniforms.uScanAmount.value, started = performance.now(), slow: string[] = []; let last = started, frames = 0;
    const look = (now: number) => {
      const passed = now - last; last = now; frames++; if (passed > 34 && frames > 1) slow.push(`${passed.toFixed(0)} ms at ${((now - started) / 1000).toFixed(1)} s`);
      if (amounts.every((amount) => amount >= 1) || now - started > 40_000) resolve(`scans in after ${((now - started) / 1000).toFixed(1)} s (${amounts.filter((amount) => amount >= 1).length} of ${amounts.length}), ${frames} frames, slow: ${slow.join(', ') || 'none'}`); else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  })));
};
