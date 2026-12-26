/**
 * How well can the real creature be climbed? Drops a climber on random points of the sculpted collision meshes, holds grip and
 * forward the way a player would, and reports the share that gets somewhere.
 *
 *   bun tests/player/climbReal.ts [--samples 300] [--walk] [--only shin,foot] [--workers 6] [--verbose] [--shaken]
 */
import { Group, Vector3 } from 'three';
import type { InputFrame, PlayerView } from '../../src/contracts';
import { createEventBus } from '../../src/core/events';
import { loadSculpt, surfaceArrays } from '../../src/core/tmsh';
import { createCreature } from '../../src/creature';
import { Collider, World, makeHit } from '../../src/physics/world';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';

const DT = 1 / 120;
const option = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1] ?? '';
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const PARTS: Record<string, RegExp> = {
  foot: /^(foot|toes)[LR]$/, shin: /^(shin|plate_shin)/, thigh: /^thigh/, pelvis: /^pelvis$/, spine: /^spine/, chest: /^(chest|plate_back)/,
  shoulder: /^clav/, arm: /^(upperArm|forearm|plate_forearm)/, neck: /^(neck|head|yoke)/,
};
interface Result {
  part: string; bone: string; point: number[]; normal: number[]; material: string; outcome: string; input: string;
  gained: number; frozen: number; end: number[]; endMode: string; seconds: number;
}

/** The creature with its real collision meshes, standing where the patrol starts, on flat ground. */
export async function stage() {
  const world = new World();
  world.terrain = { height: () => 0, water: () => -Infinity, material: () => 'grass' };
  const events = createEventBus();
  const far: PlayerView = {
    mode: 'ground', position: new Vector3(500, 0, 500), renderPosition: new Vector3(), velocity: new Vector3(), relativeVelocity: new Vector3(),
    headPosition: new Vector3(500, 1.7, 500), facing: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), support: null, object: new Group(),
    heightAboveGround: 0, modeTime: 0, stamina: 1, strain: 0,
  };
  const creature = createCreature({ world, events, scene: new Group(), player: () => far });
  const parts = await loadSculpt(process.env.TENOR_MESH ? `file://${process.env.TENOR_MESH}` : new URL('../../public/assets/creature/tenor.tmsh.gz', import.meta.url).href);
  creature.attachParts(parts);
  const index = await Bun.file(new URL('../../public/assets/creature/index.json', import.meta.url)).json() as {
    parts: Record<string, { bone: string; breakable: boolean }>;
  };
  for (const [name, info] of Object.entries(index.parts)) {
    const geometry = parts.get(name);
    if (!info.breakable || !geometry) continue;
    world.add(new Collider(geometry, { frame: creature.debug.rig.bones[info.bone]!.frame, material: 'stone', ...surfaceArrays(geometry) }));
  }
  for (let i = 0; i < 60; i++) creature.step(DT);
  world.refreshMovers();
  return { world, events, creature };
}

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function work(worker: number, workers: number): Promise<Result[]> {
  const { world, events, creature } = await stage();
  const samples = Number(option('samples', '300')), walking = flag('walk'), only = option('only', '');
  const groups = Object.entries(PARTS).filter(([name]) => !only || only.split(',').includes(name));
  const perGroup = Math.ceil(samples / groups.length), results: Result[] = [];
  const hit = makeHit(), point = new Vector3(), normal = new Vector3(), centre = new Vector3();
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const player = new PlayerController(world, events, createParams());
  if (!flag('shaken')) Object.assign(player.params, { shakeFrom: 1e6, shakeFull: 2e6, handLooseAcceleration: 1e9 }); // geometry only
  const onCreature = () => player.hasSupport && player.frame !== null;
  // Every worker draws the same list and takes its share, so the points do not depend on the number of workers.
  const chosen: { group: string; local: Vector3; normal: Vector3; material: string; collider: Collider }[] = [];
  for (const [group, pattern] of groups) {
    const colliders = world.movers.filter((m) => pattern.test(m.geometry.name));
    const next = random(977 + group.length * 31 + group.charCodeAt(0));
    let found = 0;
    for (let tries = 0; tries < 4000 && found < perGroup; tries++) {
      const collider = colliders[Math.floor(next() * colliders.length)]!;
      const position = collider.geometry.attributes.position!, order = collider.geometry.index!;
      const face = Math.floor(next() * (order.count / 3)), u = next(), v = next() * (1 - u);
      a.fromBufferAttribute(position, order.getX(face * 3));
      b.fromBufferAttribute(position, order.getX(face * 3 + 1));
      c.fromBufferAttribute(position, order.getX(face * 3 + 2));
      const local = a.clone().addScaledVector(b.clone().sub(a), u).addScaledVector(c.clone().sub(a), v);
      const frame = collider.frame!;
      point.copy(local).applyMatrix4(frame.matrix);
      normal.crossVectors(b.sub(a), c.sub(a)).normalize().transformDirection(frame.matrix);
      if (normal.y < -0.45 || normal.y > 0.6 || point.y < 0.9) continue;
      centre.copy(point).addScaledVector(normal, 0.55);
      const near = world.sphereContacts(centre, 0, 0.5);
      if (near.count && near.hits[0]!.distance < 0.4) continue; // buried, or no room for a person
      if (!world.closestSurface(centre, 0.7, hit) || hit.grip < 0.3) continue;
      found++;
      chosen.push({ group, local, normal: normal.clone(), material: hit.material, collider });
    }
  }
  chosen.forEach((start, i) => { if (i % workers === worker) results.push(climb(start)); });
  return results;

  function climb(start: (typeof chosen)[number]): Result {
    let best: Result | null = null;
    for (const [name, moveX] of [['up', 0], ['up-left', -0.75], ['up-right', 0.75]] as const) {
      const attempt = run(start, name, moveX), frozen = Math.max(best?.frozen ?? 0, attempt.frozen);
      if (!best || attempt.outcome === 'ok' || attempt.gained > best.gained) best = attempt;
      best.frozen = frozen;
      if (attempt.outcome === 'ok') break;
    }
    return best!;
  }

  function run(start: (typeof chosen)[number], name: string, moveX: number): Result {
    const { local, normal: n, collider } = start, frame = collider.frame!, outward = n.clone(), mark = new Vector3(1e9, 0, 0);
    let yaw = Math.atan2(outward.x, outward.z);
    player.teleport(centre.copy(local).applyMatrix4(frame.matrix).addScaledVector(n, 0.5).add(new Vector3(0, -0.95, 0)), yaw);
    player.up.set(0, 1, 0); player.facing.copy(n).multiplyScalar(-1).setY(0).normalize();
    const input: InputFrame = {
      moveX, moveY: moveX ? 0.75 : 1, lookX: 0, lookY: 0, jump: false, grip: true, slide: false, sprint: false, focus: false, interact: false,
    };
    let gained = 0, frozen = 0, still = 0, airborne = 0, outcome = 'slow', seconds = 0, markFrame = '';
    const here = new Vector3(), anchor = new Vector3();
    for (let i = 0; i < 14 / DT; i++) {
      seconds = i * DT;
      if (walking) creature.step(DT);
      world.refreshMovers();
      player.step(DT, input, yaw);
      const mode = player.mode;
      if (mode === 'climb') { // the camera swings round behind the climber
        player.normalWorld(outward);
        if (Math.hypot(outward.x, outward.z) > 0.35) {
          let turn = Math.atan2(outward.x, outward.z) - yaw; turn -= Math.PI * 2 * Math.round(turn / (Math.PI * 2));
          yaw += turn * (1 - Math.exp(-2.5 * DT));
        }
      }
      anchor.copy(local).applyMatrix4(frame.matrix); here.copy(player.position).addScaledVector(player.up, 0.95);
      gained = Math.max(gained, here.y - anchor.y);
      if (gained >= 4) { outcome = 'ok'; break; }
      if (seconds < 0.3 && mode === 'ground') continue; // started with the feet on the ground
      if (mode === 'ground' && onCreature() && player.modeTime > 0.1 && gained > -0.5) { outcome = 'ok'; break; }
      airborne = mode === 'air' || mode === 'tumble' ? airborne + DT : 0;
      if (airborne > 0.8 || (mode === 'ground' && !onCreature())) { outcome = player.stamina <= 0.02 ? 'tired' : 'fell'; break; }
      if (player.frame) here.applyMatrix4(player.frame.inverse);
      const host = player.frame?.id ?? '';
      if (host !== markFrame || here.distanceTo(mark) > 0.12) { mark.copy(here); markFrame = host; still = 0; } else still += DT;
      frozen = Math.max(frozen, still);
    }
    if (outcome === 'slow' && frozen > 1.5) outcome = 'stuck';
    const held = player.anchorWorld(new Vector3()); if (player.frame) held.applyMatrix4(player.frame.inverse);
    const short = (v: Vector3) => v.toArray().map((x) => +x.toFixed(2));
    return {
      part: start.group, bone: frame.id, point: short(local), normal: short(n), material: start.material, outcome, input: name,
      gained: +gained.toFixed(2), frozen: +frozen.toFixed(2), end: [...short(held), ...short(player.normalWorld(new Vector3()))],
      endMode: `${player.mode}@${player.frame?.id ?? 'none'}`, seconds: +seconds.toFixed(1),
    };
  }
}

if (import.meta.main) {
  if (flag('worker')) {
    const [index, count] = option('worker', '0/1').split('/').map(Number);
    console.log(JSON.stringify(await work(index!, count!)));
    process.exit(0);
  }
  const workers = Number(option('workers', '6')), began = performance.now();
  const outputs = await Promise.all(Array.from({ length: workers }, async (_, i) => {
    const child = Bun.spawn(['bun', import.meta.path, ...process.argv.slice(2), '--worker', `${i}/${workers}`], { stdout: 'pipe', stderr: 'inherit' });
    return JSON.parse((await new Response(child.stdout).text()).trim().split('\n').pop()!) as Result[];
  }));
  const all = outputs.flat();
  const row = (name: string, list: Result[]) => {
    const share = (test: (r: Result) => boolean) => `${((list.filter(test).length / Math.max(1, list.length)) * 100).toFixed(0)}%`.padStart(5);
    const ended = (outcome: string) => `${outcome}${share((r) => r.outcome === outcome)}`;
    console.log(name.padEnd(9), String(list.length).padStart(4), ended('ok'), ` up alone${share((r) => r.outcome === 'ok' && r.input === 'up')} `,
      ['stuck', 'fell', 'slow', 'tired'].map(ended).join('  '), ` froze>1.5s${share((r) => r.frozen > 1.5)}`);
  };
  for (const name of Object.keys(PARTS)) { const list = all.filter((r) => r.part === name); if (list.length) row(name, list); }
  row('moss', all.filter((r) => r.material === 'moss')); row('stone', all.filter((r) => r.material !== 'moss')); row('all', all);
  const bad = all.filter((r) => r.outcome !== 'ok' || r.frozen > 1.5).sort((x, y) => x.gained - y.gained);
  for (const r of flag('verbose') ? bad : bad.slice(0, 12)) {
    console.log(r.outcome.padEnd(6), r.bone, r.material, 'from', r.point.join(','), 'n', r.normal.join(','), '->', r.endMode, r.end.join(','), `gained ${r.gained} frozen ${r.frozen} t ${r.seconds}`);
  }
  console.log(`${((performance.now() - began) / 1000).toFixed(0)} s`);
}
