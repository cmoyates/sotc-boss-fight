/**
 * Do hands and feet stay put on the real creature? Climbs it from many places with every input a player would give (up, sideways,
 * down, diagonally, resting), while it stands, walks and shakes, draws at uneven frame rates and measures the drawn contacts.
 *
 *   bun tests/player/contacts.ts [--starts 30] [--seconds 10] [--workers 3] [--only standing,walking,shaking] [--worst 12]
 */
import { Matrix4, Vector3 } from 'three';
import type { InputFrame, MovingFrame } from '../../src/contracts';
import { BONE_BY_NAME, STAYS } from '../../src/creature/anatomy';
import { makeHit } from '../../src/physics/world';
import { PlayerAnimator } from '../../src/player/animator';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';
import { BONE_INDEX } from '../../src/player/skeleton';
import { stage } from './climbReal';
import { ContactMeter, report, type Creep, type Hold, type Jump, type MeterRow } from './contactMeter';

const DT = 1 / 120;
const option = (name: string, fallback: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? ''; };
const REGIONS = [/^(foot|toes)[LR]$/, /^(shin|plate_shin)/, /^thigh/, /^pelvis$/, /^spine/, /^(chest|plate_back)/, /^clav/, /^(upperArm|forearm|plate_forearm)/, /^(neck|head|yoke)/];
/** What the thumb does, one after the other. */
const PROGRAMME: [number, number, number][] = [[1.6, 0, 1], [1.2, 1, 0], [0.7, 0, 0], [1.2, -0.7, 0.7], [1.2, 0, -1], [0.8, 0.7, -0.6], [1.3, -1, 0.1], [0.6, 0, 0], [1.4, 0.3, 1]];
export interface ContactResult { creeps: Creep[]; jumps: Jump[]; holds: Hold[]; rows: Record<string, MeterRow>; where: string[]; /** Farthest the place the body is fixed to ever was from the body, metres. */ anchorAway: number }

const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export async function measure({ starts = 30, seconds = 10, walking = false, shaking = false, share = [0, 1] as [number, number] } = {}): Promise<ContactResult> {
  const { world, events, creature } = await stage(), rig = creature.debug.rig;
  const player = new PlayerController(world, events, createParams()), animator = new PlayerAnimator(player, world, events);
  Object.assign(player.params, { staminaMoss: 1e5, staminaStone: 1e5 });
  player.stays = STAYS.map((stay) => ({ name: stay.name, frame: rig.bones[stay.bone]!.frame, localPosition: new Vector3(...stay.pos).sub(new Vector3(...BONE_BY_NAME[stay.bone]!.head)), localDirection: new Vector3(...stay.dir).normalize(), length: stay.length, progress: 0 }));
  const drawn = (frame: MovingFrame): Matrix4 => rig.bones[frame.id]!.mesh.matrixWorld;
  const meter = new ContactMeter(player, animator, world, drawn); meter.parts = Object.values(rig.bones).filter((joint) => joint.mesh).map((joint) => joint.frame); const hit = makeHit(), where: string[] = [];
  const next = random(4711), a = new Vector3(), b = new Vector3(), c = new Vector3(), point = new Vector3(), normal = new Vector3(), centre = new Vector3(), outward = new Vector3();
  const input: InputFrame = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: true, slide: false, sprint: false, focus: false, interact: false };
  let yaw = 0, spare = 0, played = 0, anchorAway = 0;
  /** One rendered frame at an uneven rate, as in play. */
  const frame = (span: number, each: () => void) => {
    spare += span; let stepped = false;
    while (spare >= DT) { spare -= DT; played += DT;
      if (shaking) creature.force(played % 5 < 2.5 ? 'shake' : 'patrol');
      if (walking || shaking) creature.step(DT); world.refreshMovers(); each(); player.step(DT, input, yaw); stepped = true; if (player.mode === 'climb' || player.mode === 'hang') anchorAway = Math.max(anchorAway, player.anchorWorld(a).distanceTo(player.position)); }
    if (!stepped && !walking && !shaking) return;
    creature.render(spare / DT, span); animator.update(spare / DT, span); meter.sample(span);
  };
  const face = () => {
    if (player.mode !== 'climb') return; player.normalWorld(outward); if (Math.hypot(outward.x, outward.z) < 0.35) return;
    let turn = Math.atan2(outward.x, outward.z) - yaw; turn -= Math.PI * 2 * Math.round(turn / (Math.PI * 2)); yaw += turn * (1 - Math.exp(-2.5 * DT));
  };
  for (let index = 0, tries = 0; index < starts && tries < 20000; tries++) {
    // --- one start in eight hangs from below or stands at a stay
    const pattern = REGIONS[index % REGIONS.length]!, colliders = world.movers.filter((m) => pattern.test(m.geometry.name));
    const collider = colliders[Math.floor(next() * colliders.length)]!, position = collider.geometry.attributes.position!, order = collider.geometry.index!, face3 = Math.floor(next() * (order.count / 3)) * 3, under = index % 4 === 3;
    a.fromBufferAttribute(position, order.getX(face3)); b.fromBufferAttribute(position, order.getX(face3 + 1)); c.fromBufferAttribute(position, order.getX(face3 + 2));
    point.copy(a).add(b).add(c).divideScalar(3).applyMatrix4(collider.frame!.matrix); normal.crossVectors(b.sub(a), c.sub(a)).normalize().transformDirection(collider.frame!.matrix);
    if (under ? normal.y > -0.6 : normal.y < -0.45 || normal.y > 0.6) continue; if (point.y < (under ? 3 : 1.2)) continue;
    centre.copy(point).addScaledVector(normal, 0.55); const near = world.sphereContacts(centre, 0, 0.5); if (near.count && near.hits[0]!.distance < 0.4) continue;
    if (!world.closestSurface(centre, 0.7, hit) || hit.grip < 0.3) continue;
    // a climber who starts with head or hips inside the rock says nothing about how the player gets about
    if ([-0.95, 0, 0.65].some((up) => world.closestSurface(a.copy(centre).setY(centre.y + up), 0.5, hit) && hit.distance < 0.05)) continue;
    const mine = index++ % share[1] === share[0];
    yaw = Math.atan2(normal.x, normal.z); if (!mine) continue;
    player.teleport(centre.copy(point).addScaledVector(normal, 0.5).add(new Vector3(0, -0.95, 0)), yaw); player.facing.copy(normal).multiplyScalar(-1).setY(0).normalize(); animator.reset(); meter.cut(); player.stamina = 1;
    const before = meter.holds.length, offset = index % PROGRAMME.length; let time = 0, fallen = 0, k = 0;
    while (time < seconds && fallen < 0.8) {
      const span = [1 / 60, 1 / 61, 1 / 55, 1 / 72, 1 / 60, 1 / 38][k++ % 6]!; time += span;
      frame(span, () => { let t = time % PROGRAMME.reduce((sum, [d]) => sum + d, 0); for (let i = 0; i < PROGRAMME.length; i++) { const [d, x, y] = PROGRAMME[(i + offset) % PROGRAMME.length]!; if (t < d) { input.moveX = x; input.moveY = y; break; } t -= d; } face(); });
      fallen = player.mode === 'air' || player.mode === 'tumble' ? fallen + span : 0;
    }
    meter.end(); for (let i = before; i < meter.holds.length; i++) where.push(`start ${index} on ${collider.frame!.id}`);
  }
  // --- every stay, drawn from start to end
  for (const stay of player.stays) {
    if (share[0] !== 0) break;
    point.copy(stay.localPosition).applyMatrix4(stay.frame!.matrix); normal.copy(stay.localDirection).transformDirection(stay.frame!.matrix); yaw = Math.atan2(normal.x, normal.z);
    player.teleport(centre.copy(point).addScaledVector(normal, 0.8).add(new Vector3(0.6, -0.4, 0)), yaw); animator.reset(); meter.cut(); player.stamina = 1; const before = meter.holds.length; input.moveX = 0; input.moveY = 1; stay.progress = 0;
    for (let k = 0; k < 480; k++) frame([1 / 60, 1 / 55, 1 / 72][k % 3]!, () => { if (player.stamina < 0.3) player.stamina = 1; }); stay.progress = 1;
    meter.end(); for (let i = before; i < meter.holds.length; i++) where.push(`stay ${stay.name}`);
  }
  return { creeps: meter.creeps, jumps: meter.jumps, holds: meter.holds, rows: meter.rows, where, anchorAway };
}

/**
 * Draws one simulated step very slowly: the simulation is frozen, alpha goes from 0 to 1 while the walking creature's part turns, and
 * every planted hand and foot is compared with where it was on the rock at alpha 0. Catches anything smoothed or solved out of order.
 */
export async function scrub(): Promise<{ holds: number; worst: number; rockMoved: number; draws: number; keyWorst: number; /** Farthest a wrist was from the shaft once the hands had it. */ emptyHanded: number }> {
  const { world, events, creature } = await stage(), rig = creature.debug.rig, player = new PlayerController(world, events, createParams()), animator = new PlayerAnimator(player, world, events);
  Object.assign(player.params, { staminaMoss: 1e5, staminaStone: 1e5 });
  const input: InputFrame = { moveX: 0, moveY: 1, lookX: 0, lookY: 0, jump: false, grip: true, slide: false, sprint: false, focus: false, interact: false };
  const hit = makeHit(), from = new Vector3(), inward = new Vector3(), toRock = new Matrix4(), first = [new Vector3(), new Vector3(), new Vector3(), new Vector3()], now = new Vector3(), rock = new Vector3(), moved = new Vector3();
  let holds = 0, worst = 0, rockMoved = 0, draws = 0;
  for (const [bone, side] of [['shinL', 1], ['shinR', -1], ['forearmL', 1], ['thighL', 1], ['forearmR', -1]] as const) {
    from.set(0, 0, 0).applyMatrix4(rig.bones[bone]!.frame.matrix); from.x += side * 9; from.y -= 2; inward.set(-side, 0, 0);
    if (!world.raycast(from, inward, 14, hit) || hit.grip < 0.2) continue;
    const yaw = Math.atan2(hit.normal.x, hit.normal.z);
    player.teleport(now.copy(hit.point).addScaledVector(hit.normal, 0.5).add(new Vector3(0, -0.95, 0)), yaw); player.facing.copy(hit.normal).multiplyScalar(-1).setY(0).normalize(); animator.reset(); player.stamina = 1;
    for (let round = 0; round < 12; round++) {
      for (let i = 0; i < 30; i++) { creature.step(DT); world.refreshMovers(); player.step(DT, input, yaw); creature.render(1, DT); animator.update(1, DT); }
      if (player.mode !== 'climb' || !player.frame) continue;
      const kept = [false, false, false, false], bones = [BONE_INDEX.handL, BONE_INDEX.handR, BONE_INDEX.toeL, BONE_INDEX.toeR];
      for (let i = 0; i <= 40; i++) {
        creature.render(i / 40, 1e-7); animator.update(i / 40, 1e-7);
        bones.forEach((index, limb) => {
          const contact = (limb < 2 ? animator.hands[limb]! : animator.feet[limb - 2]!); if (!contact.planted || !contact.contact.frame) { kept[limb] = false; return; }
          now.copy(animator.rig.position[index]!).applyMatrix4(toRock.copy(rig.bones[contact.contact.frame.id]!.mesh.matrixWorld).invert());
          if (i === 0) { first[limb]!.copy(now); kept[limb] = true; holds++; } else if (kept[limb]) worst = Math.max(worst, now.distanceTo(first[limb]!));
        });
        moved.copy(player.anchorLocal).applyMatrix4(rig.bones[player.frame.id]!.mesh.matrixWorld); if (i === 0) rock.copy(moved); else rockMoved = Math.max(rockMoved, moved.distanceTo(rock));
      }
    }
  }
  // --- the key hooked over a stay: ring and shaft belong to the rock as it is drawn, like the feet beside them
  let keyWorst = 0, emptyHanded = 0; player.stays = STAYS.map((stay) => ({ name: stay.name, frame: rig.bones[stay.bone]!.frame, localPosition: new Vector3(...stay.pos).sub(new Vector3(...BONE_BY_NAME[stay.bone]!.head)), localDirection: new Vector3(...stay.dir).normalize(), length: stay.length, progress: 0 }));
  for (const stay of player.stays) {
    inward.copy(stay.localDirection).transformDirection(stay.frame!.matrix); const yaw = Math.atan2(inward.x, inward.z); input.moveY = 0;
    player.teleport(now.copy(stay.localPosition).applyMatrix4(stay.frame!.matrix).addScaledVector(inward, 0.8).add(moved.set(0.6, -0.4, 0)), yaw); animator.reset(); player.stamina = 1;
    for (let i = 0; i < 240; i++) { creature.step(DT); world.refreshMovers(); player.step(DT, input, yaw); player.stamina = 1; creature.render(1, DT); animator.update(1, DT);
      if (player.mode !== 'draw' || player.modeTime < 0.3) continue; inward.set(0, 1, 0).applyQuaternion(animator.keyRotation);
      for (const hand of [BONE_INDEX.handL, BONE_INDEX.handR]) { now.copy(animator.rig.position[hand]!).sub(animator.keyPosition); emptyHanded = Math.max(emptyHanded, now.addScaledVector(inward, -now.dot(inward)).length()); }
    }
    if (player.mode !== 'draw') continue; draws++;
    for (let i = 0; i <= 40; i++) {
      creature.render(i / 40, 1e-7); animator.update(i / 40, 1e-7); now.set(0.07, 0.57, 0).applyQuaternion(animator.keyRotation).add(animator.keyPosition).applyMatrix4(toRock.copy(rig.bones[stay.frame!.id]!.mesh.matrixWorld).invert());
      if (i === 0) rock.copy(now); else keyWorst = Math.max(keyWorst, now.distanceTo(rock));
    }
  }
  return { holds, worst, rockMoved, draws, keyWorst, emptyHanded };
}

/** Runs the measurement in several processes and adds the results up. */
export async function survey({ starts, seconds, walking = false, shaking = false, workers = 3 }: { starts: number; seconds: number; walking?: boolean; shaking?: boolean; workers?: number }): Promise<ContactResult> {
  const outputs = await Promise.all(Array.from({ length: workers }, async (_, i) => {
    const child = Bun.spawn(['bun', import.meta.path, '--worker', `${i}/${workers}`, '--starts', String(starts), '--seconds', String(seconds), ...(walking ? ['--walk'] : []), ...(shaking ? ['--shake'] : [])], { stdout: 'pipe', stderr: 'inherit' });
    return JSON.parse((await new Response(child.stdout).text()).trim().split('\n').pop()!) as ContactResult;
  }));
  const rows: Record<string, MeterRow> = {};
  for (const output of outputs) for (const [mode, row] of Object.entries(output.rows)) { const sum = rows[mode]; if (!sum) { rows[mode] = row; continue; } for (const key of Object.keys(row) as (keyof MeterRow)[]) { if (key === 'stretch') for (const value of row.stretch) sum.stretch.push(value); else sum[key] += row[key]; } }
  return { creeps: outputs.flatMap((o) => o.creeps), jumps: outputs.flatMap((o) => o.jumps), holds: outputs.flatMap((o) => o.holds), where: outputs.flatMap((o) => o.where), rows, anchorAway: Math.max(...outputs.map((o) => o.anchorAway)) };
}

if (import.meta.main) {
  const starts = Number(option('starts', '36')), seconds = Number(option('seconds', '10'));
  if (process.argv.includes('--worker')) { console.log(JSON.stringify(await measure({ starts, seconds, walking: process.argv.includes('--walk'), shaking: process.argv.includes('--shake'), share: option('worker', '0/1').split('/').map(Number) as [number, number] }))); process.exit(0); }
  for (const name of option('only', 'standing,walking,shaking').split(',')) {
    const began = performance.now(), result = await survey({ starts, seconds, walking: name === 'walking', shaking: name === 'shaking', workers: Number(option('workers', '3')) });
    console.log(`\n=== ${name} (${((performance.now() - began) / 1000).toFixed(0)} s)\n${report(result.holds, result.rows)}`);
    const creeps = result.creeps.sort((x, y) => y.metres - x.metres), seconds2 = Object.values(result.rows).reduce((sum, row) => sum + row.compared, 0) / 57; console.log(`${creeps.length} creeping movements longer than 0.12 s in ${seconds2.toFixed(0)} s:`);
    for (const c of creeps.slice(0, Number(option('worst', '6')))) console.log(`  ${c.limb} ${c.mode} (${c.since.toFixed(2)} s in) on ${c.frame}, ${c.state}: ${(c.metres * 1000).toFixed(0)} mm in ${c.seconds.toFixed(2)} s`);
    const jumps = result.jumps.sort((x, y) => y.metres - x.metres), kinds: Record<string, number> = {};
    for (const j of jumps) { const kind = `${j.joint.replace(/[LR]$/, '')} ${j.change} ${j.since < 0.05 ? 'at once' : j.since < 0.4 ? 'soon' : 'later'} ${j.state}`; kinds[kind] = (kinds[kind] ?? 0) + 1; }
    console.log(`${jumps.length} joints jumped by more than 7 cm in one frame: ${Object.entries(kinds).sort((x, y) => y[1] - x[1]).slice(0, 16).map(([kind, n]) => `${n} ${kind}`).join('; ')}`);
    for (const j of jumps.slice(0, Number(option('worst', '6')))) console.log(`  ${j.joint} ${j.change} (${j.since.toFixed(2)} s in) on ${j.frame} at ${j.start.toFixed(2)}, ${j.state}: ${(j.metres * 1000).toFixed(0)} mm`);
    const worst = result.holds.map((hold, i) => ({ ...hold, where: result.where[i] })).sort((x, y) => y.total - x.total).slice(0, Number(option('worst', '6')));
    for (const w of worst) console.log(`  ${w.limb} ${w.mode} on ${w.frame} held ${w.seconds.toFixed(2)} s, moved ${(w.total * 1000).toFixed(0)} mm, gap ${(w.gap * 1000).toFixed(0)}, sunk ${(w.sunk * 1000).toFixed(0)} (${w.where})`);
  }
}
