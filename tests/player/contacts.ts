/**
 * Do hands and feet stay put on the real creature? Climbs it from many places with every input a player would give (up, sideways,
 * down, diagonally, resting), while it stands, walks and shakes, draws at uneven frame rates and measures the drawn contacts.
 *
 *   bun tests/player/contacts.ts [--starts 30] [--seconds 10] [--workers 3] [--only standing,walking] [--fine] [--worst 12]
 *   --fine measures gaps against the drawn meshes instead of the collision meshes
 */
import { Matrix4, Vector3 } from 'three';
import type { InputFrame, MovingFrame, PhysicsWorld } from '../../src/contracts';
import { loadSculpt, surfaceArrays } from '../../src/core/tmsh';
import { BONE_BY_NAME, STAYS } from '../../src/creature/anatomy';
import { Collider, World, makeHit } from '../../src/physics/world';
import { PlayerAnimator } from '../../src/player/animator';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';
import { stage } from './climbReal';
import { ContactMeter, report, type Hold, type MeterRow } from './contactMeter';

const DT = 1 / 120;
const option = (name: string, fallback: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? ''; };
const REGIONS = [/^(foot|toes)[LR]$/, /^(shin|plate_shin)/, /^thigh/, /^pelvis$/, /^spine/, /^(chest|plate_back)/, /^clav/, /^(upperArm|forearm|plate_forearm)/, /^(neck|head|yoke)/];
/** What the thumb does, one after the other. */
const PROGRAMME: [number, number, number][] = [[1.6, 0, 1], [1.2, 1, 0], [0.7, 0, 0], [1.2, -0.7, 0.7], [1.2, 0, -1], [0.8, 0.7, -0.6], [1.3, -1, 0.1], [0.6, 0, 0], [1.4, 0.3, 1]];
export interface ContactResult { holds: Hold[]; rows: Record<string, MeterRow>; where: string[] }

const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export async function measure({ starts = 30, seconds = 10, walking = false, fine = false, share = [0, 1] as [number, number] } = {}): Promise<ContactResult> {
  const { world, events, creature } = await stage(), rig = creature.debug.rig;
  let surfaces: PhysicsWorld = world;
  if (fine) {
    const drawnWorld = new World(); drawnWorld.terrain = world.terrain;
    const parts = await loadSculpt(new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href), index = await Bun.file(new URL('../../public/assets/creature/index.json', import.meta.url)).json() as { parts: Record<string, { bone: string; breakable: boolean }> };
    for (const joint of rig.ordered) { const geometry = parts.get(joint.spec.name); if (geometry) drawnWorld.add(new Collider(geometry, { frame: joint.frame, ...surfaceArrays(geometry) })); }
    for (const [name, info] of Object.entries(index.parts)) { const geometry = parts.get(name); if (info.breakable && geometry) drawnWorld.add(new Collider(geometry, { frame: rig.bones[info.bone]!.frame, ...surfaceArrays(geometry) })); }
    surfaces = drawnWorld;
  }
  const player = new PlayerController(world, events, createParams()), animator = new PlayerAnimator(player, world, events);
  Object.assign(player.params, { staminaMoss: 1e5, staminaStone: 1e5 });
  player.stays = STAYS.map((stay) => ({ name: stay.name, frame: rig.bones[stay.bone]!.frame, localPosition: new Vector3(...stay.pos).sub(new Vector3(...BONE_BY_NAME[stay.bone]!.head)), localDirection: new Vector3(...stay.dir).normalize(), length: stay.length, progress: 0 }));
  const drawn = (frame: MovingFrame): Matrix4 => rig.bones[frame.id]!.mesh.matrixWorld;
  const meter = new ContactMeter(player, animator, surfaces, drawn), hit = makeHit(), where: string[] = [];
  const next = random(4711), a = new Vector3(), b = new Vector3(), c = new Vector3(), point = new Vector3(), normal = new Vector3(), centre = new Vector3(), outward = new Vector3();
  const input: InputFrame = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: true, slide: false, sprint: false, focus: false, interact: false };
  let yaw = 0, spare = 0;
  /** One rendered frame at an uneven rate, as in play. */
  const frame = (span: number, each: () => void) => {
    spare += span; let stepped = false;
    while (spare >= DT) { spare -= DT; if (walking) creature.step(DT); world.refreshMovers(); if (fine) (surfaces as World).refreshMovers(); each(); player.step(DT, input, yaw); stepped = true; }
    if (!stepped && !walking) return;
    creature.render(spare / DT, span); animator.update(spare / DT, span); meter.sample(span);
  };
  const face = () => {
    if (player.mode !== 'climb') return; player.normalWorld(outward); if (Math.hypot(outward.x, outward.z) < 0.35) return;
    let turn = Math.atan2(outward.x, outward.z) - yaw; turn -= Math.PI * 2 * Math.round(turn / (Math.PI * 2)); yaw += turn * (1 - Math.exp(-2.5 * DT));
  };
  for (let index = 0, tries = 0; index < starts && tries < 20000; tries++) {
    // --- one start in eight hangs from below or stands at a stay
    const pattern = REGIONS[index % REGIONS.length]!, colliders = world.movers.filter((m) => m.geometry.name.endsWith('#c') && pattern.test(m.geometry.name.replace('#c', '')));
    const collider = colliders[Math.floor(next() * colliders.length)]!, position = collider.geometry.attributes.position!, order = collider.geometry.index!, face3 = Math.floor(next() * (order.count / 3)) * 3, under = index % 4 === 3;
    a.fromBufferAttribute(position, order.getX(face3)); b.fromBufferAttribute(position, order.getX(face3 + 1)); c.fromBufferAttribute(position, order.getX(face3 + 2));
    point.copy(a).add(b).add(c).divideScalar(3).applyMatrix4(collider.frame!.matrix); normal.crossVectors(b.sub(a), c.sub(a)).normalize().transformDirection(collider.frame!.matrix);
    if (under ? normal.y > -0.6 : normal.y < -0.45 || normal.y > 0.6) continue; if (point.y < (under ? 3 : 1.2)) continue;
    centre.copy(point).addScaledVector(normal, 0.55); const near = world.sphereContacts(centre, 0, 0.5); if (near.count && near.hits[0]!.distance < 0.4) continue;
    if (!world.closestSurface(centre, 0.7, hit) || hit.grip < 0.3) continue;
    const mine = index++ % share[1] === share[0];
    yaw = Math.atan2(normal.x, normal.z); if (!mine) continue;
    player.teleport(centre.copy(point).addScaledVector(normal, 0.5).add(new Vector3(0, -0.95, 0)), yaw); player.facing.copy(normal).multiplyScalar(-1).setY(0).normalize(); animator.reset(); player.stamina = 1;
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
    player.teleport(centre.copy(point).addScaledVector(normal, 0.8).add(new Vector3(0.6, -0.4, 0)), yaw); animator.reset(); player.stamina = 1; const before = meter.holds.length; input.moveX = 0; input.moveY = 1; stay.progress = 0;
    for (let k = 0; k < 480; k++) frame([1 / 60, 1 / 55, 1 / 72][k % 3]!, () => { if (player.stamina < 0.3) player.stamina = 1; }); stay.progress = 1;
    meter.end(); for (let i = before; i < meter.holds.length; i++) where.push(`stay ${stay.name}`);
  }
  return { holds: meter.holds, rows: meter.rows, where };
}

/** Runs the measurement in several processes and adds the results up. */
export async function survey({ starts, seconds, walking, workers = 3, fine = false }: { starts: number; seconds: number; walking: boolean; workers?: number; fine?: boolean }): Promise<ContactResult> {
  const outputs = await Promise.all(Array.from({ length: workers }, async (_, i) => {
    const child = Bun.spawn(['bun', import.meta.path, '--worker', `${i}/${workers}`, '--starts', String(starts), '--seconds', String(seconds), ...(walking ? ['--walk'] : []), ...(fine ? ['--fine'] : [])], { stdout: 'pipe', stderr: 'inherit' });
    return JSON.parse((await new Response(child.stdout).text()).trim().split('\n').pop()!) as ContactResult;
  }));
  const rows: Record<string, MeterRow> = {};
  for (const output of outputs) for (const [mode, row] of Object.entries(output.rows)) { const sum = rows[mode]; if (!sum) { rows[mode] = row; continue; } for (const key of Object.keys(row) as (keyof MeterRow)[]) if (key === 'strain') sum.strain.push(...row.strain); else sum[key] += row[key]; }
  return { holds: outputs.flatMap((o) => o.holds), where: outputs.flatMap((o) => o.where), rows };
}

if (import.meta.main) {
  const starts = Number(option('starts', '36')), seconds = Number(option('seconds', '10')), fine = process.argv.includes('--fine');
  if (process.argv.includes('--worker')) { console.log(JSON.stringify(await measure({ starts, seconds, fine, walking: process.argv.includes('--walk'), share: option('worker', '0/1').split('/').map(Number) as [number, number] }))); process.exit(0); }
  for (const name of option('only', 'standing,walking').split(',')) {
    const began = performance.now(), result = await survey({ starts, seconds, fine, walking: name === 'walking', workers: Number(option('workers', '3')) });
    console.log(`\n=== ${name}${fine ? ', gaps against the drawn mesh' : ''} (${((performance.now() - began) / 1000).toFixed(0)} s)\n${report(result.holds, result.rows)}`);
    const worst = result.holds.map((hold, i) => ({ ...hold, where: result.where[i] })).sort((x, y) => y.total - x.total).slice(0, Number(option('worst', '6')));
    for (const w of worst) console.log(`  ${w.limb} ${w.mode} on ${w.frame} held ${w.seconds.toFixed(2)} s, moved ${(w.total * 1000).toFixed(0)} mm, gap ${(w.gap * 1000).toFixed(0)}, sunk ${(w.sunk * 1000).toFixed(0)} (${w.where})`);
  }
}
