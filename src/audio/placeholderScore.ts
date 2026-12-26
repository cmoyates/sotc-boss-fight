/** Stand-in music: bare sines on the bell's partials, one per stem, so the director can be heard before the score exists. */
import { STEM_IDS, STINGER_IDS, type ScoreManifest, type ScoreStem, type ScoreStinger, type StemId, type StingerId } from './manifest';
import type { Transport } from './transport';

const PRIME = 82.4;
const RATE = 16000;
const BARS = 16;

/** Ratios to the prime, one note each `every` beats, ringing for `ring` seconds. */
const STEMS: Record<StemId, { notes: number[]; every: number; ring: number; level: number }> = {
  drone: { notes: [1], every: 3, ring: 3, level: 0.1 },
  lowStrings: { notes: [2, 2, 3, 2.4], every: 3, ring: 1.4, level: 0.07 },
  highStrings: { notes: [6, 6.4, 7.2, 6], every: 3, ring: 1.5, level: 0.03 },
  viol: { notes: [4.8, 4, 4.8, 4, 6, 5.333, 4.8, 4.8], every: 1.5, ring: 0.7, level: 0.05 },
  choir: { notes: [4, 4.8, 6], every: 6, ring: 2.4, level: 0.03 },
  bronze: { notes: [8, 12], every: 6, ring: 1.6, level: 0.02 },
  drums: { notes: [0.8, 0.8, 1], every: 1.5, ring: 0.12, level: 0.2 },
  plucked: { notes: [4, 6, 4.8, 8], every: 0.75, ring: 0.3, level: 0.035 },
};
const STINGERS: Partial<Record<StingerId, number[]>> = {
  firstNotice: [2], firstGrab: [4, 6], heightReached: [4, 6, 8], nearMiss: [2.1, 2.2],
  stayDrawn1: [4.8, 4, 6, 4], stayDrawn2: [4, 6, 4], stayDrawn3: [4, 4],
  surrender: [4.8, 4, 4.8, 4, 6, 5.333, 4.8], skyTone: [16.9, 17], remain: [4.8, 4, 4.8, 4, 6, 8], leave: [4, 3, 2],
};

export function placeholderScore(): ScoreManifest {
  const seconds = (BARS * 3 * 60) / 66;
  return {
    bpm: 66, beatsPerBar: 3,
    stems: STEM_IDS.map((id) => ({ id, file: '', bars: BARS, seconds, loopStart: 0, loopEnd: seconds, role: 'placeholder' })),
    stingers: STINGER_IDS.map((id) => ({ id, file: '', seconds: id === 'skyTone' ? 12 : 8, quantise: 'beat' })),
  };
}

export function placeholderStem(context: BaseAudioContext, stem: ScoreStem, transport: Transport): AudioBuffer {
  const { notes, every, ring, level } = STEMS[stem.id];
  const step = every * transport.beatSeconds;
  return render(context, stem.seconds, Array.from({ length: Math.round(stem.seconds / step) }, (_, i) => ({ at: i * step, ratio: notes[i % notes.length]!, ring, level })));
}

export function placeholderStinger(context: BaseAudioContext, stinger: ScoreStinger): AudioBuffer {
  const notes = STINGERS[stinger.id] ?? [2, 3];
  const together = stinger.id === 'skyTone' || stinger.id === 'nearMiss';
  return render(context, stinger.seconds, notes.map((ratio, i) => ({ at: together ? 0 : i * 0.9, ratio, ring: together ? 60 : 1.2, level: together ? 0.02 : 0.08 })));
}

function render(context: BaseAudioContext, seconds: number, notes: { at: number; ratio: number; ring: number; level: number }[]): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(seconds * RATE), RATE);
  const out = buffer.getChannelData(0);
  for (const { at, ratio, ring, level } of notes) {
    const start = Math.round(at * RATE);
    const length = Math.min(out.length, Math.round(ring * 5 * RATE));
    for (let i = 0; i < length; i++) {
      const t = i / RATE;
      out[(start + i) % out.length]! += level * Math.sin(2 * Math.PI * PRIME * ratio * t) * Math.exp(-t / ring) * (1 - Math.exp(-t / 0.02));
    }
  }
  return buffer;
}
