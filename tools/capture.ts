/**
 * Drive a page in GPU Chromium and capture stills or video with deterministic time.
 *
 *   bun tools/capture.ts --url "http://127.0.0.1:5199/?capture" --scenario tools/scenarios/foo.ts --out progress/foo
 *   bun tools/capture.ts --url ... --shot progress/foo.png [--wait 2] [--size 1920x1080] [--eval "js"]
 *
 * A page in capture mode does not run its own frame loop. It exposes window.__toll:
 *   ready: Promise<void>;  frame(dt: number): void  (advance and render one frame);  plus anything page specific.
 * A scenario module default-exports  async (ctx) => {...}; ctx = { page, frames(n, dt?), record(name, seconds, {fps, onFrame}), shot(name) }.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1]! : fallback;
};
const url = option('url', 'http://127.0.0.1:5199/?capture')!;
const [width, height] = option('size', '1600x900')!.split('x').map(Number) as [number, number];

const browser = await chromium.launch({
  channel: 'chromium', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() !== 'debug') console.log(`[${m.type()}] ${m.text().slice(0, 1500)}`); });
page.on('pageerror', (e) => console.log('[pageerror]', e.stack ?? e.message));
// A mistake in a file that is being edited must not cover a film that has been running since before it.
await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = 'vite-error-overlay { display: none }'; document.head.append(style); }));
await page.goto(url);
// A script that does not even start would otherwise be waited for until the time is up.
const broken = new Promise<never>((_, reject) => page.once('pageerror', reject)); broken.catch(() => {});
await Promise.race([broken, page.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 180_000 })]);
await page.evaluate(() => (window as any).__toll.ready);

const frames = (count: number, dt = 1 / 60) =>
  page.evaluate(([n, step]) => { for (let i = 0; i < n!; i++) (window as any).__toll.frame(step); }, [count, dt]);
const shot = async (path: string) => {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  await page.screenshot({ path });
  console.log('shot', resolve(path));
};
const record = async (
  path: string, seconds: number,
  { fps = 30, onFrame }: { fps?: number; onFrame?: (frame: number, time: number) => unknown } = {},
) => {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const encoder = Bun.spawn(
    ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', '-',
      '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path],
    { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' });
  const total = Math.round(seconds * fps);
  for (let i = 0; i < total; i++) {
    if ((await onFrame?.(i, i / fps)) === 'stop') break;
    await frames(2, 1 / fps / 2);
    encoder.stdin.write(await page.screenshot({ type: 'jpeg', quality: 93 }));
    await encoder.stdin.flush();
  }
  await encoder.stdin.end();
  await encoder.exited;
  console.log('video', resolve(path));
};
export type CaptureContext = { page: typeof page; frames: typeof frames; shot: typeof shot; record: typeof record; out: string };

try {
  const scenario = option('scenario');
  if (scenario) {
    const module = await import(resolve(scenario));
    await module.default({ page, frames, shot, record, out: option('out', 'progress/raw')! } satisfies CaptureContext);
  } else {
    const code = option('eval');
    if (code) console.log('eval ->', JSON.stringify(await page.evaluate(code)));
    await frames(Math.round(Number(option('wait', '1')) * 60));
    await shot(option('shot', 'progress/raw/shot.png')!);
  }
} finally {
  await browser.close();
}
