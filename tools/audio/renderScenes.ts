/**
 * Render the scripted mock scenes through the real WebAudio graph and save them as WAV.
 *
 *   bunx vite --host 127.0.0.1 --port 5205 --strictPort      (in another terminal)
 *   bun tools/audio/renderScenes.ts .tmp/audio/mix [scene ...] [--solo music|effects] [--port 5205]
 *   .venv/bin/python tools/audio/report.py --wav .tmp/audio/mix/climb.wav climb.png
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const portAt = args.indexOf('--port');
const port = portAt >= 0 ? args.splice(portAt, 2)[1] : '5205';
const soloAt = args.indexOf('--solo');
const solo = soloAt >= 0 ? args.splice(soloAt, 2)[1] : undefined;
const [out = '.tmp/audio/mix', ...wanted] = args;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('console', (message) => { if (message.type() !== 'debug') console.log(`[${message.type()}] ${message.text()}`); });
  page.on('pageerror', (error) => console.log('[pageerror]', error.stack));
  await page.goto(`http://127.0.0.1:${port}/audio.html?capture`);
  await page.waitForFunction(() => '__toll' in window);
  const names = wanted.length ? wanted : await page.evaluate(() => (window as any).__toll.scenes.names as string[]);
  for (const name of names) {
    const started = Date.now();
    const { base64, rate, log } = await page.evaluate(([scene, part]) => (window as any).__toll.scenes.render(scene, part), [name, solo] as const);
    const data = Buffer.from(base64, 'base64');
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + data.length, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(3, 20); // float
    header.writeUInt16LE(2, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 8, 28);
    header.writeUInt16LE(8, 32);
    header.writeUInt16LE(32, 34);
    header.write('data', 36);
    header.writeUInt32LE(data.length, 40);
    await Bun.write(`${out}/${name}.wav`, Buffer.concat([header, data]));
    console.log(`== ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)\n${log.join('\n')}`);
  }
} finally {
  await browser.close();
}
