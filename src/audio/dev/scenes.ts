/** Short scripted scenes, rendered offline through the real graph so that mixes can be measured and looked at. */
import { createEventBus } from '../../core/events';
import { Engine } from '../engine';
import { DEFAULT_DIALS, MockGame, type Dials } from './mockGame';

type Cue = [at: number, what: Partial<Dials> | string];
export interface Scene { seconds: number; cues: Cue[] }

export const SCENES: Record<string, Scene> = {
  arrival: { seconds: 60, cues: [[0, { distance: 330, walking: true, grass: 0.7, wind: 0.6 }], [8, 'toll'], [28, { playerSpeed: 5, playerWalking: true }], [45, { playerSpeed: 9 }]] },
  underfoot: { seconds: 30, cues: [[0, { distance: 22, stage: 'indifference', playerSpeed: 4, playerWalking: true }], [14, 'toll'], [22, { water: 0.9, grass: 0, ground: 'water' }]] },
  climb: { seconds: 70, cues: [[0, { onCreature: true, height: 12, stage: 'noticed', awareness: 0.6, distress: 0.2, stamina: 0.7 }], [2, 'grab stone'], [5, 'grab moss'], [12, { height: 34 }], [20, 'toll'], [34, { distress: 0.75, strain: 0.6, stamina: 0.25 }], [36, 'voice: alarm'], [40, 'hand sweep'], [44, 'joint strain'], [46.4, 'heave at 10%'], [47.55, 'heave at 10%'], [48.7, 'heave at 50%'], [49.85, 'heave at 50%'], [51, 'heave at 90%'], [52.15, 'heave at 90%'], [53, 'draw knee stay']] },
  notice: { seconds: 30, cues: [[0, { distance: 40, stage: 'indifference' }], [6, 'first notice'], [6.1, { awareness: 0.9, stage: 'noticed' }], [9, 'voice: curious']] },
  wounds: { seconds: 75, cues: [[0, { distance: 60, stage: 'struggle', wind: 0.4, walking: false }], [2, 'toll'], [18, 'draw knee stay'], [28, 'toll'], [42, 'draw shoulder stay'], [54, 'toll'], [66, 'draw crown stay']] },
  leaving: { seconds: 26, cues: [[0, { distance: 60, stage: 'choice', wind: 0, walking: false, playerSpeed: 2, playerWalking: true }], [5, { stage: 'leave' }], [8, { wind: -0.3 }], [11, { wind: -0.8 }], [14, { wind: -1.25 }]] },
  ending: { seconds: 90, cues: [[0, { distance: 45, stage: 'surrender', wind: 0.3, walking: false }], [18, { stage: 'silence', wind: 0 }], [19, 'collapse'], [21, 'voice: lament'], [64, { stage: 'choice', playerSpeed: 2, playerWalking: true }], [72, 'strike the bell'], [73, { stage: 'remain', wind: 0.25 }]] },
};

export type Solo = 'music' | 'effects' | undefined;

export async function renderScene(name: string, solo?: Solo, rate = 48000): Promise<{ channels: Float32Array[]; rate: number; log: string[] }> {
  const scene = SCENES[name]!;
  const context = new OfflineAudioContext(2, scene.seconds * rate, rate);
  const events = createEventBus();
  const game = new MockGame(events);
  Object.assign(game.dials, DEFAULT_DIALS);
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const engine = new Engine(events, { context, random });
  engine.setVolumes({ master: 1, music: solo === 'effects' ? 0 : 1, effects: solo === 'music' ? 0 : 1 });
  await engine.unlock();

  const cues = [...scene.cues].sort((a, b) => a[0] - b[0]);
  const log: string[] = [];
  let lastSecond = -1;
  const dt = 1 / 30;
  const tick = async () => {
    const now = context.currentTime;
    while (cues.length && cues[0]![0] <= now + 1e-3) {
      const [, what] = cues.shift()!;
      if (typeof what === 'string') game.actions[what]!();
      else Object.assign(game.dials, what);
    }
    engine.update(game.step(dt));
    if (Math.floor(now) !== lastSecond && Math.floor(now) % 4 === 0) {
      lastSecond = Math.floor(now);
      const { section, intensity } = engine.music!.state;
      log.push(`${lastSecond}s ${section} i=${intensity.toFixed(2)} voices=${engine.mixer!.activeVoices} contact=${engine.mixer!.contact.toFixed(2)} life=${engine.mixer!.life.toFixed(2)} | ${engine.mixer!.activeSounds().join(', ')}`);
    }
    await Promise.resolve();
    const next = now + dt;
    if (next < scene.seconds - 0.01) void context.suspend(next).then(tick).then(() => context.resume());
  };
  await tick();
  const buffer = await context.startRendering();
  engine.dispose();
  return { channels: [buffer.getChannelData(0), buffer.getChannelData(1)], rate, log };
}
