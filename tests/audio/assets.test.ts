import { expect, test } from 'bun:test';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { STEM_IDS, STINGER_IDS, type ScoreManifest, type SoundManifest } from '../../src/audio/manifest';
import { ESSENTIAL_BANKS, LATER_BANKS, LOOPS, SOUNDS, SPACES } from '../../src/audio/soundMap';

const folder = join(import.meta.dir, '../../public/assets/audio');
const manifest: SoundManifest = await Bun.file(join(folder, 'manifest.json')).json();

test('every sound the code refers to exists', () => {
  for (const { group } of Object.values(SOUNDS)) {
    expect(manifest.groups, group).toHaveProperty([group]);
    expect(manifest.groups[group]!.loop, group).toBeUndefined();
  }
  for (const loop of Object.values(LOOPS)) {
    expect(manifest.groups[loop.group]?.loop, loop.group).toBe(true);
    expect(manifest.groups[loop.group]!.clips.length).toBeGreaterThan('variant' in loop ? loop.variant : 0);
  }
  for (const group of Object.values(SPACES)) expect(manifest.groups).toHaveProperty([group]);
});

test('every rendered sound is used', () => {
  const used = new Set<string>([...Object.values(SOUNDS), ...Object.values(LOOPS)].map(({ group }) => group).concat(Object.values(SPACES)));
  expect(Object.keys(manifest.groups).filter((group) => !used.has(group))).toEqual([]);
});

test('banks exist, match the manifest, are all loaded, and stay within budget', () => {
  let total = 0;
  for (const [name, bank] of Object.entries(manifest.banks)) {
    expect(statSync(join(folder, bank.file)).size, name).toBe(bank.bytes);
    expect([...ESSENTIAL_BANKS, ...LATER_BANKS]).toContain(name);
    total += bank.bytes;
  }
  expect(total).toBeLessThan(25e6);
});

test('clips lie inside their bank and do not overlap', () => {
  const ends: Record<string, number> = {};
  for (const [name, { bank, clips }] of Object.entries(manifest.groups)) {
    for (const clip of clips) {
      expect(clip.start, name).toBeGreaterThanOrEqual(ends[bank] ?? 0);
      ends[bank] = clip.start + clip.duration;
      expect(ends[bank]!).toBeLessThanOrEqual(manifest.banks[bank]!.seconds);
      expect(clip.peak).toBeGreaterThan(0.05);
    }
  }
});

const scorePath = join(folder, 'score/manifest.json');
test.skipIf(!existsSync(scorePath))('the score has every stem and stinger, on disk and in time', async () => {
  const score: ScoreManifest = await Bun.file(scorePath).json();
  expect(score.stems.map(({ id }) => id).sort()).toEqual([...STEM_IDS].sort());
  expect(score.stingers.map(({ id }) => id).sort()).toEqual([...STINGER_IDS].sort());
  const barSeconds = (60 / score.bpm) * score.beatsPerBar;
  for (const stem of score.stems) {
    expect(existsSync(join(folder, 'score', stem.file)), stem.file).toBe(true);
    expect(stem.loopEnd - stem.loopStart).toBeCloseTo(stem.bars * barSeconds, 2);
  }
  for (const { file } of score.stingers) expect(existsSync(join(folder, 'score', file)), file).toBe(true);
  const files = ['manifest.json', ...Object.values(manifest.banks).map(bank => bank.file), 'score/manifest.json',
    ...[...score.stems, ...score.stingers].map(track => 'score/' + track.file)];
  expect(files.reduce((total, file) => total + statSync(join(folder, file)).size, 0)).toBeLessThan(25e6);
});
