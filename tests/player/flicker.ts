/** Modes the player is in for less than 0.15 s while climbing about on the walking creature: each is a twitch on screen. bun tests/player/flicker.ts */
import { Vector3 } from 'three';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';
import { stage } from './climbReal';

const DT = 1 / 120, { world, events, creature } = await stage(), short: Record<string, number> = {};
const names = ['footL', 'shinR', 'thighL', 'pelvis', 'spine2', 'chest', 'clavL', 'upperArmR', 'yoke', 'forearmL'], at = new Vector3(), normal = new Vector3();
let seed = 11, changes = 0, seconds = 0;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let run = 0; run < 30; run++) {
  const player = new PlayerController(world, events, createParams()), bone = (creature.debug.rig.bones as any)[names[run % names.length]!];
  const angle = random() * Math.PI * 2, log: [string, number][] = [];
  at.setFromMatrixPosition(bone.frame.matrix).add(new Vector3(Math.sin(angle) * 4, 1, Math.cos(angle) * 4)); player.teleport(at, angle);
  let yaw = angle, side = 0;
  for (let i = 0; i < 20 / DT; i++) {
    creature.step(DT); world.refreshMovers();
    if (i % 180 === 0) side = random() * 1.6 - 0.8;
    const held = player.mode === 'climb' || player.mode === 'hang', wait = held && player.shaken > 0.3 ? 0 : 1;
    if (player.mode === 'climb') {
      player.normalWorld(normal);
      if (Math.hypot(normal.x, normal.z) > 0.3) { let turn = Math.atan2(normal.x, normal.z) - yaw; turn -= Math.PI * 2 * Math.round(turn / (Math.PI * 2)); yaw += turn * (1 - Math.exp(-2.5 * DT)); }
    }
    if (player.stamina < 0.1) player.stamina = 1;
    player.step(DT, { moveX: side * wait, moveY: wait, lookX: 0, lookY: 0, jump: false, grip: true, slide: false, sprint: false, focus: false, interact: false }, yaw);
    seconds += DT; if (log.at(-1)?.[0] !== player.mode) log.push([player.mode, i * DT]);
    if (player.position.y < 0.5 && i > 240) break;
  }
  for (let i = 1; i < log.length - 1; i++) {
    changes++; if (log[i + 1]![1] - log[i]![1] >= 0.15) continue;
    const key = [log[i - 1]![0], log[i]![0], log[i + 1]![0]].join(' > '); short[key] = (short[key] ?? 0) + 1;
  }
}
const total = Object.values(short).reduce((a, b) => a + b, 0);
console.log(`${seconds.toFixed(0)} s, ${changes} changes of mode, ${total} shorter than 0.15 s (one every ${(seconds / Math.max(1, total)).toFixed(1)} s)`);
console.log(Object.entries(short).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n}x ${k}`).join('\n'));
process.exit(0);
