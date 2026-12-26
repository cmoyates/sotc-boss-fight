import type { CaptureContext } from '../capture';
/**
 * Looks for pockets in the creature: spaces that a person fits into but that no lens can look into. Someone who slips into one is lost to the camera.
 * Every cell of a grid around the resting body is tried; cells that touch are one pocket.
 *   STEP=0.4  ROOM=0.3 (half of the width a body needs)  SHUT=0.93 (share of all directions in which stone stands within twelve metres)
 *   WRITE=public/assets/creature/hollows.json STEP=0.2 ROOM=0.22 SHUT=0.86 makes what the game fills them with: smooth lumps that can be touched but are never seen.
 *   Only pockets between 0.03 and LARGEST=6 cubic metres within one bone of limbs and trunk count. The room around the bell stays open; so do neck and head, whose parts slide over each other.
 */
interface Cell { i: number; j: number; k: number; shut: number; frame: string; local: number[] }
export default async ({ page }: CaptureContext) => {
  const step = Number(process.env.STEP ?? 0.4), least = Number(process.env.SHUT ?? 0.93), room = Number(process.env.ROOM ?? 0.3), wide = Math.ceil(19 / step);
  await page.evaluate(() => { const { game } = (window as any).__toll; game.paused = true; const { rig } = game.creature.debug; for (const hollow of rig.hollows) hollow.enabled = false;
    // Bones have no turn at rest: every one is only moved to its head.
    for (const joint of rig.ordered) { joint.matrix.makeTranslation(...(joint.spec.head as [number, number, number])); joint.frame.reset(joint.matrix); } rig.world.refreshMovers(); });
  const cells = new Map<string, Cell>();
  for (let i = -wide; i <= wide; i++) {
    const slice: Cell[] = await page.evaluate(({ i, step, least, room }) => {
      const { game } = (window as any).__toll, { physics } = game.stage, V = game.player.view.position.constructor, at = new V(), ray = new V(), local = new V();
      const hit = { point: new V(), normal: new V(), distance: 0, material: 'stone', grip: 0, frame: null as any }, high = Math.ceil(66 / step), deep = Math.ceil(17 / step), slice: Cell[] = [];
      for (let j = 1; j <= high; j++) for (let k = -deep; k <= deep; k++) {
        at.set(i * step, j * step, k * step);
        if (!physics.closestSurface(at, 1.6, hit) || !hit.frame || hit.distance < room) continue;
        const near = hit.frame; let shut = 0;
        for (let n = 0; n < 60 && n - shut <= 60 * (1 - least); n++) { const up = 1 - (2 * ((n * 23) % 60) + 1) / 60, flat = Math.sqrt(1 - up * up), a = n * 2.39996; ray.set(Math.cos(a) * flat, up, Math.sin(a) * flat); if (physics.raycast(at, ray, 12, hit)) shut++; }
        if (shut / 60 < least) continue; local.copy(at).applyMatrix4(near.inverse); slice.push({ i, j, k, shut: shut / 60, frame: near.id, local: local.toArray().map((n: number) => +n.toFixed(3)) });
      }
      return slice;
    }, { i, step, least, room });
    for (const cell of slice) cells.set(`${cell.i},${cell.j},${cell.k}`, cell);
  }
  const pockets: { cells: Cell[]; cubic: number; owner: string; share: number; line: string }[] = [], seen = new Set<string>();
  for (const [key, first] of cells) {
    if (seen.has(key)) continue; seen.add(key); const stack = [first], members: Cell[] = [], frames: Record<string, number> = {};
    while (stack.length) {
      const c = stack.pop()!; members.push(c); frames[c.frame] = (frames[c.frame] ?? 0) + 1;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) { const next = `${c.i + a},${c.j + b},${c.k + d}`; if (cells.has(next) && !seen.has(next)) { seen.add(next); stack.push(cells.get(next)!); } }
    }
    const span = (pick: (c: Cell) => number) => { const values = members.map(pick); return `${(Math.min(...values) * step).toFixed(1)}..${(Math.max(...values) * step).toFixed(1)}`; }, cubic = members.length * step ** 3;
    const [owner, most] = Object.entries(frames).sort((a, b) => b[1] - a[1])[0]!;
    pockets.push({ cells: members, cubic, owner, share: most / members.length, line: `${cubic.toFixed(2).padStart(7)} m3  shut ${(members.reduce((sum, c) => sum + c.shut, 0) / members.length).toFixed(2)}  x ${span((c) => c.i)}  y ${span((c) => c.j)}  z ${span((c) => c.k)}  ${Object.entries(frames).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, n]) => `${name}:${n}`).join(' ')}` });
  }
  pockets.sort((a, b) => b.cubic - a.cubic);
  console.log(`${pockets.length} pockets, ${pockets.reduce((sum, p) => sum + p.cubic, 0).toFixed(0)} cubic metres`);
  for (const pocket of pockets.slice(0, Number(process.env.SHOW ?? 40))) console.log(pocket.line);
  if (!process.env.WRITE) return;
  const byBone = new Map<string, number[][]>(), largest = Number(process.env.LARGEST ?? 6);
  for (const pocket of pockets) if (pocket.cubic >= 0.03 && pocket.cubic <= largest && /^(thigh|shin|foot|upperArm|forearm|pelvis|spine|clav)/.test(pocket.owner) && pocket.share > 0.95) for (const cell of pocket.cells) if (cell.frame === pocket.owner) byBone.set(cell.frame, [...(byBone.get(cell.frame) ?? []), cell.local]);
  const fillers = Object.fromEntries([...byBone].map(([bone, centres]) => [bone, lump(centres, room - 0.03, 0.2)]));
  await Bun.write(process.env.WRITE, JSON.stringify(fillers));
  for (const [bone, { positions, indices }] of Object.entries(fillers)) {
    let volume = 0; const at = (n: number, axis: number) => positions[indices[n]! * 3 + axis]!;
    for (let n = 0; n < indices.length; n += 3) volume += (at(n, 0) * (at(n + 1, 1) * at(n + 2, 2) - at(n + 1, 2) * at(n + 2, 1)) + at(n, 1) * (at(n + 1, 2) * at(n + 2, 0) - at(n + 1, 0) * at(n + 2, 2)) + at(n, 2) * (at(n + 1, 0) * at(n + 2, 1) - at(n + 1, 1) * at(n + 2, 0))) / 6;
    console.log(`${bone}: ${indices.length / 3} triangles around ${volume.toFixed(2)} m3`);
  }
};

/** The skin of balls of one radius melted together, by surface nets. */
function lump(centres: number[][], radius: number, step: number): { positions: number[]; indices: number[] } {
  const low = [0, 1, 2].map((axis) => Math.min(...centres.map((c) => c[axis]!)) - radius - 2 * step), size = [0, 1, 2].map((axis) => Math.ceil((Math.max(...centres.map((c) => c[axis]!)) + radius + 2 * step - low[axis]!) / step) + 1) as [number, number, number];
  const sum = new Float64Array(size[0] * size[1] * size[2]), index = (i: number, j: number, k: number) => (i * size[1] + j) * size[2] + k, sharp = 14, span = Math.ceil((radius + 2 * step) / step);
  for (const c of centres) {
    const [a, b, d] = c.map((n, axis) => Math.round((n - low[axis]!) / step)) as [number, number, number];
    for (let i = Math.max(0, a - span); i <= Math.min(size[0] - 1, a + span); i++) for (let j = Math.max(0, b - span); j <= Math.min(size[1] - 1, b + span); j++) for (let k = Math.max(0, d - span); k <= Math.min(size[2] - 1, d + span); k++)
      sum[index(i, j, k)]! += Math.exp(-sharp * Math.hypot(low[0]! + i * step - c[0]!, low[1]! + j * step - c[1]!, low[2]! + k * step - c[2]!));
  }
  // Many balls close together swell past their radius; the share of a ball inside a full grid of them is taken off again.
  const field = Array.from(sum, (value) => -Math.log(value + 1e-9) / sharp - radius + 0.12), positions: number[] = [], indices: number[] = [], corner = new Map<number, number>();
  for (let i = 0; i < size[0] - 1; i++) for (let j = 0; j < size[1] - 1; j++) for (let k = 0; k < size[2] - 1; k++) {
    const at = [0, 0, 0]; let crossed = 0;
    for (let e = 0; e < 8; e++) for (const bit of [1, 2, 4]) { if (e & bit) continue; const f = e | bit, u = field[index(i + (e & 1), j + ((e >> 1) & 1), k + (e >> 2))]!, v = field[index(i + (f & 1), j + ((f >> 1) & 1), k + (f >> 2))]!; if (u < 0 === v < 0) continue; const t = u / (u - v); crossed++; [0, 1, 2].forEach((axis) => { const from = (e >> axis) & 1, to = (f >> axis) & 1; at[axis]! += from + (to - from) * t; }); }
    if (crossed) { corner.set(index(i, j, k), positions.length / 3); positions.push(...[i, j, k].map((n, axis) => +(low[axis]! + (n + at[axis]! / crossed) * step).toFixed(2))); }
  }
  for (let i = 1; i < size[0] - 1; i++) for (let j = 1; j < size[1] - 1; j++) for (let k = 1; k < size[2] - 1; k++) for (let axis = 0; axis < 3; axis++) {
    const here = [i, j, k], next = [...here]; next[axis]!++; const u = field[index(i, j, k)]! < 0, v = field[index(next[0]!, next[1]!, next[2]!)]! < 0; if (u === v) continue;
    const b = (axis + 1) % 3, c = (axis + 2) % 3, around = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([db, dc]) => { const cell = [...here]; cell[b]! -= db!; cell[c]! -= dc!; return corner.get(index(cell[0]!, cell[1]!, cell[2]!))!; }) as [number, number, number, number];
    const [p, q, r, s] = u ? around : [around[0], around[3], around[2], around[1]]; indices.push(p, q, r, p, r, s);
  }
  return { positions, indices };
}
