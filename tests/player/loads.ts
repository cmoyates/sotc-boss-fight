/** What a climber's hands feel on the real rig: filtered acceleration (m/s2) of the surface, per mood and body part. bun tests/player/loads.ts */
import { Vector3 } from 'three';
import type { CreatureMood } from '../../src/contracts';
import { stage } from './climbReal';

const DT = 1 / 120, { world, creature } = await stage(), { rig } = creature.debug;
const bones = ['footL', 'shinL', 'thighL', 'pelvis', 'spine2', 'chest', 'yoke', 'clavL', 'upperArmL', 'forearmL', 'head'].filter((name) => (rig.bones as any)[name]);
const moods: [CreatureMood, number][] = [['patrol', 20], ['drink', 21], ['toll', 9], ['kneel', 19], ['curious', 17], ['inspect', 12], ['wary', 8], ['brush', 10], ['shake', 6], ['stomp', 6], ['scrape', 20], ['reach', 10], ['stagger', 4.5]];
console.log(`${'peak / seconds above 8'.padEnd(24)}${bones.map((name) => name.padStart(11)).join('')}`);
for (const [mood, seconds] of moods) {
  const states = bones.map((name) => ({ frame: (rig.bones as any)[name].frame, local: new Vector3(1.5, 0, 1.5), before: new Vector3(), smooth: new Vector3(), load: 0, peak: 0, over: 0 }));
  creature.force(null); for (let i = 0; i < 480; i++) { creature.step(DT); world.refreshMovers(); }
  creature.force(mood); const at = new Vector3(), now = new Vector3(), raw = new Vector3();
  for (let i = 0; i < seconds * 120; i++) {
    creature.step(DT); world.refreshMovers();
    for (const s of states) {
      s.frame.velocityAt(at.copy(s.local).applyMatrix4(s.frame.matrix), now);
      raw.copy(now).sub(s.before).divideScalar(DT); s.before.copy(now); if (i < 2) continue;
      s.smooth.lerp(raw, 1 - Math.exp(-22 * DT)); s.load += (s.smooth.length() - s.load) * (1 - Math.exp(-12 * DT));
      if (i > 30) { s.peak = Math.max(s.peak, s.load); if (s.load > 8) s.over += DT; }
    }
  }
  console.log(`${mood.padEnd(24)}${states.map((s) => `${s.peak.toFixed(1)}/${s.over.toFixed(1)}`.padStart(11)).join('')}`);
}
process.exit(0);
