/**
 * Contact sheets of the player's actions, tiled in one image per clip.
 *   CLIPS=run,walk bun tools/capture.ts --url "http://127.0.0.1:5201/playground.html?capture" --size 420x420 --scenario tools/scenarios/player-sheets.ts --out .tmp/sheets
 * SKELETON=1 draws the debug overlay. ANGLE=140 overrides the camera angle (0 = seen from +Z, 90 = from +X).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { CaptureContext } from '../capture';

interface Clip {
  at: string; yaw?: number; /** JS expression of t (seconds) giving a partial InputFrame. */ drive: string;
  from: number; length: number; frames?: number; columns?: number; angle?: number; distance?: number; height?: number; pitch?: number; lock?: boolean; before?: string; relative?: boolean;
}
const side = { angle: 90, distance: 6.4, height: 0.88, pitch: 3 };
export const CLIPS: Record<string, Clip> = {
  idle: { at: 'field', drive: '{}', from: 1, length: 6, frames: 8, ...side },
  walk: { at: 'field', drive: '{moveY:.32}', from: 2, length: 1.05, frames: 16, ...side },
  jog: { at: 'field', drive: '{moveY:1}', from: 1.6, length: 0.72, frames: 16, ...side },
  sprint: { at: 'field', drive: '{moveY:1,sprint:true}', from: 2.2, length: 0.56, frames: 16, ...side },
  start: { at: 'field', drive: '{moveY:t>.3?1:0,sprint:true}', from: 0.25, length: 1.2, frames: 16, ...side },
  stop: { at: 'field', drive: '{moveY:t<2?1:0,sprint:true}', from: 1.9, length: 1.2, frames: 16, ...side },
  reversal: { at: 'field', drive: '{moveY:t<2?1:-1,sprint:true}', from: 1.95, length: 1.2, frames: 16, ...side },
  turn: { at: 'field', drive: '{moveY:t<1.6?1:0,moveX:t<1.6?0:1,sprint:true}', from: 1.6, length: 1.0, frames: 16, angle: 180, distance: 5.6, height: 0.75, pitch: 8 },
  jump: { at: 'field', drive: '{moveY:1,sprint:true,jump:t>1.5&&t<1.9}', from: 1.42, length: 1.2, frames: 16, ...side, distance: 7 },
  hop: { at: 'field', drive: '{jump:t>1&&t<1.4}', from: 0.95, length: 1.3, frames: 16, ...side },
  roll: { at: 'drop-3', drive: '{moveY:1,slide:t>.72}', from: 0.7, length: 1.5, frames: 16, ...side, distance: 7 },
  land: { at: 'drop-3', drive: '{moveY:t<.9?1:0}', from: 0.8, length: 1.6, frames: 16, ...side, distance: 7 },
  slide: { at: 'hill-slow', drive: '{moveY:1,sprint:true,slide:t>1.6}', from: 1.5, length: 1.4, frames: 16, ...side, distance: 5.5 },
  vault: { at: 'vaults', drive: '{moveY:1,sprint:true}', from: 0.9, length: 1.4, frames: 16, ...side },
  mantle: { at: 'ledges', drive: '{moveY:1,jump:t>.9&&t<1.2}', from: 0.9, length: 1.6, frames: 16, ...side },
  scramble: { at: 'wall', drive: '{moveY:1,sprint:true,jump:t>1.35}', from: 1.3, length: 2.2, frames: 16, ...side, distance: 7 },
  climb: { at: 'climb-wall', drive: '{moveY:1,grip:true}', from: 1.2, length: 2.2, frames: 16, angle: 40, distance: 4.4, height: 1.0, pitch: 6 },
  climbside: { at: 'climb-wall', drive: '{moveY:1,grip:true}', from: 1.2, length: 2.2, frames: 16, angle: 90, distance: 4.4, height: 1.0, pitch: 6 },
  braced: { at: 'climb-wall', drive: '{moveY:t<1.4?1:0,grip:true}', from: 1.3, length: 2, frames: 16, angle: 50, distance: 4.4, height: 1.0, pitch: 6 },
  rest: { at: 'climb-wall', drive: '{moveY:t<1.4?1:0,grip:true}', from: 2.2, length: 6.4, frames: 16, angle: 30, distance: 5.0, height: 1.15, pitch: 4 },
  shaken: { at: 'climb-wall', drive: '{moveY:1,grip:true}', from: 1.3, length: 2, frames: 16, angle: 50, distance: 4.4, height: 1.0, pitch: 6 },
  traverse: { at: 'climb-wall', drive: '{moveY:t<1.2?1:0,moveX:t<1.2?0:1,grip:true}', from: 1.6, length: 1.6, frames: 16, angle: 12, distance: 4.4, height: 1.0, pitch: 6 },
  hang: { at: 'climb-wall', drive: '{moveY:t<7.2?1:-1,grip:true}', from: 6.5, length: 4, frames: 16, angle: 75, distance: 5, height: 1.0, pitch: -4 },
  limb: { at: 'limb', drive: '{moveY:1,grip:true,jump:t>.3&&t<.6}', from: 1, length: 4, frames: 16, angle: 50, distance: 5, height: 0.9 },
  fall: { at: 'drop-20', drive: '{moveY:t<.8?1:0}', from: 0.8, length: 3.6, frames: 16, ...side, distance: 6.5 },
  stairs: { at: 'stairs', drive: '{moveY:1}', from: 1, length: 1.4, frames: 16, ...side },
  draw: { at: 'stay', drive: '{moveY:t<1.3?1:0,grip:t>.6,interact:false}', from: 1.4, length: 4, frames: 16, angle: 60, distance: 4.5, height: 0.9 },
  awe: { at: 'field', drive: '{}', from: 0.5, length: 6, frames: 8, ...side },
  shove: { at: 'field', drive: '{moveY:.0}', before: 'setTimeout(()=>0)', from: 0.9, length: 1.3, frames: 16, ...side },
};

export default async ({ page, out }: CaptureContext) => {
  const wanted = (process.env.CLIPS ?? Object.keys(CLIPS).join(',')).split(','); mkdirSync(out, { recursive: true });
  for (const name of wanted) {
    const clip = CLIPS[name]!; if (process.env.ANGLE) clip.angle = Number(process.env.ANGLE);
    const url = await page.evaluate(({ clip, skeleton, name }) => {
      const t = (window as any).__toll, size = 420, crop = 420, canvas = document.querySelector('canvas')!;
      const total = clip.frames ?? 16, columns = clip.columns ?? 8, sheet = document.createElement('canvas'); sheet.width = columns * size * 0.62; sheet.height = Math.ceil(total / columns) * size * 0.85; const g = sheet.getContext('2d')!, w = sheet.width / columns, h = size * 0.85;
      t.courseSettings.limbSwing = 0.2; // a limb that can be caught from standing below it
      t.station(clip.at, clip.yaw); t.setDriver(clip.drive, clip.yaw ?? 0);
      const giant = new t.Vector3(6, 46, -16); t.player.setCreature(name === 'awe' ? { headPosition: giant.add(t.player.view.position) } : null); t.overlay.object.visible = skeleton;
      t.setFraming({ angle: clip.angle ?? 90, distance: clip.distance ?? 5, height: clip.height ?? 0.8, pitch: clip.pitch ?? 4, relative: clip.relative, fov: 24, lock: clip.lock });
      const step = 1 / 120; let time = 0;
      // The wall itself stands still; only the hands are told that it shakes.
      const body = t.player.controller, feel = Object.getPrototypeOf(body).feelShake;
      if (name === 'braced' || name === 'shaken') body.feelShake = (dt: number, load: number) => { const on = time > 1.6 ? 15 : 0; body.frameAcceleration.set(on * Math.sin(time * 7), 0, 0); feel.call(body, dt, Math.max(load, on)); }; else delete body.feelShake; const run = (until: number) => { while (time < until - 1e-6) { if (name === 'shove' && Math.abs(time - 1) < step / 2) t.player.applyImpulse(new t.Vector3(0, 2, 7)); if (name === 'rest') body.mossTime = Math.max(0, time - 1.6); t.frame(step); time += step; } };
      run(clip.from);
      for (let i = 0; i < total; i++) {
        run(clip.from + (clip.length * i) / total); if (name === 'rest') body.mossTime = Math.max(0, time - 1.6); t.frame(step); time += step;
        const x = (i % columns) * w, y = Math.floor(i / columns) * h; g.drawImage(canvas, (crop - w) / 2, (crop - h) / 2, w, h, x, y, w, h);
        const c = t.player.controller; g.fillStyle = '#222'; g.font = '13px ui-monospace, monospace'; g.fillText(`${time.toFixed(2)} ${c.mode} ${c.relativeVelocity.length().toFixed(1)}`, x + 6, y + 16);
      }
      return sheet.toDataURL('image/jpeg', 0.9);
    }, { clip, skeleton: !!process.env.SKELETON, name });
    writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(',')[1]!, 'base64')); console.log('sheet', `${out}/${name}.jpg`);
  }
};
