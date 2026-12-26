/** bun tests/wildlife/plots/recordBirds.ts out.json  ->  then plotBirds.py out.json outputDirectory */
import { BirdMode, PERCH_HEIGHT } from '../../../src/world/wildlife/birds';
import { Vector3 } from 'three';
import { runBirds } from './birdRun';

const TOLL = 15, SILENCE = 125, END = 330;
const round = (v: number) => Math.round(v * 1000) / 1000;
const tracks: number[][][] = [];
const creature: number[][] = [];
const source = new Vector3(), point = new Vector3();
const wave: number[][] = [];
const landing: number[][] = [];
let followed = -1, landingStart = 0;
const roostLocal = new Vector3();
const { birds } = runBirds(END, {
  scatterAt: TOLL, silenceAt: SILENCE, sampleEvery: 6,
  sample(b, puppet, time) {
    if (Math.abs(time - TOLL) < 0.026) {
      source.setFromMatrixPosition(puppet.frame('bell').matrix);
      wave.length = 0;
      for (let i = 0; i < b.count; i++) wave.push([i, b.mode[i], Math.hypot(b.position[i * 3] - source.x, b.position[i * 3 + 1] - source.y, b.position[i * 3 + 2] - source.z)]);
    }
    if (Math.abs(time - (TOLL + 6)) < 0.026) for (const w of wave) w[3] = b.launchedAt[w[0]] - TOLL;
    source.setFromMatrixPosition(puppet.frame('chest').matrix);
    creature.push([source.x, source.y, source.z].map(round));
    // One landing, seen from the perch it is flying to.
    if (followed < 0 && time > 60) for (let i = 0; i < b.count; i++) if (b.mode[i] === BirdMode.land) { followed = i; landingStart = tracks.length; break; }
    tracks.push(Array.from({ length: b.count }, (_, i) => [b.position[i * 3], b.position[i * 3 + 1], b.position[i * 3 + 2], b.mode[i], b.bank[i], b.flapAmount[i],
      Math.hypot(b.velocity[i * 3], b.velocity[i * 3 + 1], b.velocity[i * 3 + 2]), b.wingFold[i], b.flockOf[i]].map(round)));
  },
});
void PERCH_HEIGHT; void point; void roostLocal; void landing; void landingStart;
await Bun.write(process.argv[2], JSON.stringify({ step: 0.05, toll: TOLL, silence: SILENCE, tracks, creature, wave: wave.filter((w) => w[1] === 0 && w[3] > 0), followed }));
console.log('recorded', tracks.length, 'frames; alive at the end', birds.alive);
