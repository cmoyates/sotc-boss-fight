/**
 * Films the player's actions in the playground, one take per action, joined into one video.
 *   REEL=ground bun tools/capture.ts --url "http://127.0.0.1:5201/playground.html?capture" --size 1280x720 --scenario tools/scenarios/player-film.ts --out progress/player-ground
 */
import { writeFileSync } from 'node:fs';
import type { CaptureContext } from '../capture';

interface Take { name: string; at: string; drive: string; /** Seconds played before the camera rolls. */ from: number; seconds: number; angle: number; distance: number; height?: number; pitch?: number; relative?: boolean; act?: 'braced' | 'rest' | 'shove' }
const side = { angle: 90, distance: 7.5, height: 0.9, pitch: 4 };
const REELS: Record<string, Take[]> = {
  ground: [
    { name: 'walk', at: 'field', drive: '{moveY:.32}', from: 1, seconds: 3, ...side, angle: 60, distance: 6 },
    { name: 'start, sprint, stop', at: 'field', drive: '{moveY:t>.5&&t<3.2?1:0,sprint:true}', from: 0, seconds: 4.8, ...side },
    { name: 'jog from the front', at: 'field', drive: '{moveY:1}', from: 1.5, seconds: 2.5, angle: 155, distance: 6, height: 0.9, pitch: 5 },
    { name: 'turns', at: 'field', drive: '{moveY:t<1.6||t>3?1:0,moveX:t<1.6?0:t<3?1:-1,sprint:true}', from: 1, seconds: 4, angle: 180, distance: 8, height: 0.8, pitch: 14 },
    { name: 'reversal', at: 'field', drive: '{moveY:t<2?1:-1,sprint:true}', from: 1.4, seconds: 2.4, ...side },
    { name: 'jump', at: 'field', drive: '{moveY:1,sprint:true,jump:t>1.5&&t<1.9}', from: 0.9, seconds: 2.4, ...side },
    { name: 'vaults', at: 'vaults', drive: '{moveY:1,sprint:true}', from: 0.5, seconds: 3.4, ...side, angle: 70 },
    { name: 'stairs', at: 'stairs', drive: '{moveY:1}', from: 0.6, seconds: 2.6, ...side },
    { name: 'roll', at: 'drop-3', drive: '{moveY:1,slide:t>.72&&t<1.3}', from: 0.2, seconds: 2.8, ...side },
    { name: 'shove', at: 'field', drive: '{}', from: 0.4, seconds: 2.4, ...side, act: 'shove' },
  ],
  climb: [
    { name: 'scramble', at: 'wall', drive: '{moveY:1,sprint:true,jump:t>1.35}', from: 0.8, seconds: 3.2, ...side },
    { name: 'mantle', at: 'ledges', drive: '{moveY:1,jump:t>.9&&t<1.2}', from: 0.5, seconds: 2.8, ...side, angle: 60 },
    { name: 'climb', at: 'climb-wall', drive: '{moveY:1,grip:true}', from: 0.8, seconds: 3.6, angle: 40, distance: 5.4, height: 1, pitch: 6 },
    { name: 'traverse', at: 'climb-wall', drive: '{moveY:t<1.2?1:0,moveX:t<1.2?0:1,grip:true}', from: 1.4, seconds: 2.6, angle: 12, distance: 5.4, height: 1, pitch: 6 },
    { name: 'braced against shaking', at: 'climb-wall', drive: '{moveY:t<1.4?1:0,grip:true}', from: 1.2, seconds: 3.4, angle: 50, distance: 5.2, height: 1, pitch: 6, act: 'braced' },
    { name: 'rest on moss', at: 'climb-wall', drive: '{moveY:t<1.4?1:0,grip:true}', from: 1.2, seconds: 7.4, angle: 30, distance: 5, height: 1.1, pitch: 4, act: 'rest' },
    { name: 'under a roof', at: 'climb-wall', drive: '{moveY:t<7.2?1:-1,grip:true}', from: 5.6, seconds: 5, angle: 75, distance: 6, height: 1, pitch: -4 },
    { name: 'along a moving limb', at: 'limb', drive: '{moveY:1,grip:true,jump:t>.3&&t<.6}', from: 0.6, seconds: 5, angle: -130, distance: 7, height: 0.9 },
    { name: 'draw', at: 'stay', drive: '{moveY:t<1.3||t>2?1:0,grip:t>.6}', from: 1, seconds: 5, angle: 60, distance: 5.4, height: 0.9 },
    { name: 'fall', at: 'drop-20', drive: '{moveY:t<.8?1:0}', from: 0.5, seconds: 4.6, ...side },
  ],
};

export default async ({ page, record, out }: CaptureContext) => {
  const takes = REELS[process.env.REEL ?? 'ground']!, files: string[] = [];
  for (const [i, take] of takes.entries()) {
    await page.evaluate((take) => {
      const t = (window as any).__toll, body = t.player.controller, feel = Object.getPrototypeOf(body).feelShake;
      t.courseSettings.limbSwing = 0.2; t.station(take.at); t.setDriver(take.drive, 0); t.setFraming({ angle: take.angle, distance: take.distance, height: take.height ?? 0.9, pitch: take.pitch ?? 4, fov: 26 });
      // The playground's wall stands still: what a shaking or mossy one would tell the body is put in by hand.
      const plain = (t.plainFrame ??= t.frame); let time = 0, shoved = false; delete body.feelShake;
      if (take.act === 'braced') body.feelShake = (dt: number, load: number) => { const on = time > 1.9 && time < 3.6 ? 15 : 0; body.frameAcceleration.set(on * Math.sin(time * 7), 0, 0); feel.call(body, dt, Math.max(load, on)); };
      t.frame = (dt: number) => {
        time += dt; if (take.act === 'rest') body.mossTime = Math.max(0, time - 1.6);
        if (take.act === 'shove' && !shoved && time > 1) { shoved = true; t.player.applyImpulse(new t.Vector3(0, 2, 7)); }
        plain(dt);
      };
      for (let k = 0; k < take.from * 60; k++) t.frame(1 / 60);
    }, take);
    files.push(`${out}-take${i}.mp4`); await record(files.at(-1)!, take.seconds, { fps: 30 });
  }
  const list = `${out}-takes.txt`; writeFileSync(list, files.map((f) => `file '${f.split('/').at(-1)}'`).join('\n'));
  await Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}.mp4`]).exited;
  let at = 0; console.log(takes.map((take) => { const from = at; at += take.seconds; return `${from.toFixed(1)}s ${take.name}`; }).join('; '));
};
