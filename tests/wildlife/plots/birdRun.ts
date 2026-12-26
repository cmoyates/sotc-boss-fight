import { Vector3 } from 'three';
import { Birds, BirdMode } from '../../../src/world/wildlife/birds';
import { createCreatureCapsules } from '../../../src/world/wildlife/capsules';
import { Random } from '../../../src/world/wildlife/random';
import { createCreatureRoosts } from '../../../src/world/wildlife/roosts';
import { createValley, DT, Puppet, resetWind, valleyHeight } from '../puppet';
import { windState } from '../../../src/core/wind';

export interface BirdStats {
  minimumPair: number; closePairShare: number; terrainGap: number; capsuleGap: number; landings: number[]; launches: number[];
  airspeed: number[]; bank: number[]; flapShare: number; nan: boolean; worstStep: number;
  /** Clearance from every capsule while taking off and landing (a perch is 0.17 m off its own surface). */
  perchGap: number;
}

/** Runs birds on the walking puppet and measures what a viewer would notice. Independent of the simulation's own checks. */
export function runBirds(seconds: number, options: {
  seed?: number; scatterAt?: number; silenceAt?: number; walking?: boolean;
  sample?: (birds: Birds, puppet: Puppet, time: number) => void; sampleEvery?: number; count?: number;
}) {
  resetWind();
  const world = createValley(), puppet = new Puppet(options.walking ?? true);
  const capsules = createCreatureCapsules(puppet.frame);
  const roosts = createCreatureRoosts(puppet.frame, new Random(3));
  const birds = new Birds(world, capsules, roosts, { seed: options.seed ?? 7, count: options.count });
  const stats: BirdStats = {
    minimumPair: Infinity, closePairShare: 0, terrainGap: Infinity, capsuleGap: Infinity, landings: [], launches: [],
    airspeed: [], bank: [], flapShare: 0, nan: false, worstStep: 0, perchGap: Infinity,
  };
  const source = new Vector3(), before = new Uint8Array(birds.count), every = options.sampleEvery ?? 12;
  let pairs = 0, close = 0, flap = 0, fliers = 0;
  for (let step = 0; step < seconds / DT; step++) {
    const time = step * DT;
    puppet.step(DT);
    if (options.scatterAt !== undefined && Math.abs(time - options.scatterAt) < DT / 2) birds.scatter(source.setFromMatrixPosition(puppet.frame('bell').matrix), 1);
    if (options.silenceAt !== undefined && time > options.silenceAt) {
      windState.strength = Math.max(0, 1 - (time - options.silenceAt) / 12);
      birds.silence();
    }
    before.set(birds.mode);
    birds.update(DT, null);
    for (let i = 0; i < birds.count; i++) {
      if (before[i] === BirdMode.land && birds.mode[i] === BirdMode.perched) stats.landings.push(time);
      if (before[i] === BirdMode.perched && birds.mode[i] === BirdMode.launch) stats.launches.push(time);
      const o = i * 3, p = birds.position, q = birds.previousPosition;
      stats.worstStep = Math.max(stats.worstStep, birds.mode[i] === BirdMode.gone ? 0 : Math.hypot(p[o] - q[o], p[o + 1] - q[o + 1], p[o + 2] - q[o + 2]));
    }
    if (step % every === 0) {
      const p = birds.position, v = birds.velocity;
      for (let i = 0; i < birds.count; i++) {
        const o = i * 3, mode = birds.mode[i];
        if (!Number.isFinite(p[o] + p[o + 1] + p[o + 2] + birds.orientation[i * 4] + birds.wingFold[i] + birds.flapPhase[i])) stats.nan = true;
        if (mode === BirdMode.perched || mode === BirdMode.gone) continue;
        stats.terrainGap = Math.min(stats.terrainGap, p[o + 1] - Math.max(valleyHeight(p[o], p[o + 2]), world.waterHeight(p[o], p[o + 2])));
        if (mode !== BirdMode.land && mode !== BirdMode.launch) {
          for (let k = 0; k < capsules.count; k++) stats.capsuleGap = Math.min(stats.capsuleGap, capsules.closest(k, p[o], p[o + 1], p[o + 2]) - capsules.radius[k]);
          fliers++; if (birds.flapAmount[i] > 0.1) flap++;
          stats.airspeed.push(Math.hypot(v[o], v[o + 1], v[o + 2])); stats.bank.push(Math.abs(birds.bank[i]));
        }
        else for (let k = 0; k < capsules.count; k++) stats.perchGap = Math.min(stats.perchGap, capsules.closest(k, p[o], p[o + 1], p[o + 2]) - capsules.radius[k]);
        for (let j = i + 1; j < birds.count; j++) {
          if (birds.mode[j] === BirdMode.perched || birds.mode[j] === BirdMode.gone) continue;
          const d = Math.hypot(p[o] - p[j * 3], p[o + 1] - p[j * 3 + 1], p[o + 2] - p[j * 3 + 2]);
          stats.minimumPair = Math.min(stats.minimumPair, d); pairs++; if (d < 1.4) close++;
        }
      }
      options.sample?.(birds, puppet, time);
    }
  }
  stats.closePairShare = close / Math.max(1, pairs); stats.flapShare = flap / Math.max(1, fliers);
  return { birds, puppet, capsules, roosts, stats };
}
