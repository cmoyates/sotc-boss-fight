/**
 * Turns one exported view into what Blender needs: Z up, a ground mesh refined for this camera with real displacement from the scans,
 * grass, moss and stones as instance points, and the game's own sky as an environment map.
 *
 *   bun tools/reference/prepare.ts .tmp/reference/meadow art/sources
 *
 * Reads the output of export.ts, writes `<view>/build/`. The second argument is the folder filled by tools/polyhaven.ts.
 */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflate, parseSculpt } from '../../src/core/tmsh';
import { createNoise, createRandom, type Vec3 } from './noise';

const [folder, sources] = process.argv.slice(2);
if (!folder || !sources) throw new Error('usage: bun tools/reference/prepare.ts <exported view> <scan folder>');
const target = join(folder, 'build'); mkdirSync(target, { recursive: true });
const scene = await Bun.file(join(folder, 'scene.json')).json();
const floats = async (name: string) => new Float32Array(await Bun.file(join(folder, name)).arrayBuffer());
const bytes = async (name: string) => new Uint8Array(await Bun.file(join(folder, name)).arrayBuffer());
const write = (name: string, data: ArrayBufferView) => Bun.write(join(target, name), new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const { valueNoise, fbm } = createNoise();
const manifest: Record<string, any> = {};

/** A scan's height map, 0..1 around 0.5, tiled. */
const scan = async (name: string) => {
  const file = readdirSync(join(sources, 'textures', name)).find((entry) => entry.includes('_disp_'))!, size = 2048;
  const run = Bun.spawn(['ffmpeg', '-loglevel', 'error', '-i', join(sources, 'textures', name, file), '-vf', `scale=${size}:${size}:flags=area,format=gray16le`, '-f', 'rawvideo', '-'], { stdout: 'pipe' });
  const data = new Uint16Array(await new Response(run.stdout).arrayBuffer()); let low = 65535, high = 0; for (let i = 0; i < data.length; i += 7) { low = Math.min(low, data[i]!); high = Math.max(high, data[i]!); }
  const scale = 1 / Math.max(1, high - low);
  return (u: number, v: number) => {
    // Blender's image rows run upwards, the file's downwards.
    const x = (u - Math.floor(u)) * size - 0.5, y = (1 - (v - Math.floor(v))) * size - 0.5, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = (i + size) % size, b = (i + 1) % size, c = ((j + size) % size) * size, d = ((j + 1) % size) * size;
    return (mix(mix(data[c + a]!, data[c + b]!, f), mix(data[d + a]!, data[d + b]!, f), g) - low) * scale - 0.5;
  };
};

// ---- Ground ------------------------------------------------------------------------------------------------------------------
const { coreSize, coreExtent, farSize, farExtent } = scene.terrain;
const [core, far, splat] = await Promise.all([floats('terrain-core.f32'), floats('terrain-far.f32'), bytes('terrain-splat.u8')]);
const cubic = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
const grid = (data: Float32Array, size: number, extent: number) => {
  const spacing = (2 * extent) / (size - 1);
  return (x: number, z: number) => {
    const u = clamp(x / spacing + (size - 1) / 2, 1, size - 3), v = clamp(z / spacing + (size - 1) / 2, 1, size - 3), i = Math.floor(u), j = Math.floor(v), t = u - i, k = j * size + i;
    const row = (n: number) => cubic(data[n - 1]!, data[n]!, data[n + 1]!, data[n + 2]!, t); return cubic(row(k - size), row(k), row(k + size), row(k + 2 * size), v - j);
  };
};
const near = grid(core, coreSize, coreExtent), distant = grid(far, farSize, farExtent);
const height = (x: number, z: number) => { const edge = Math.max(Math.abs(x), Math.abs(z)); if (edge <= 374) return near(x, z); if (edge >= 382) return distant(x, z); return mix(near(x, z), distant(x, z), smooth(374, 382, edge)); };
const splatAt = (x: number, z: number, channel: number) => {
  if (Math.max(Math.abs(x), Math.abs(z)) > coreExtent - 1) return channel === 0 ? 0.3 : 0;
  const u = clamp(x * 2 + 768, 0, coreSize - 1.001), v = clamp(z * 2 + 768, 0, coreSize - 1.001), i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, at = (a: number, b: number) => splat[(b * coreSize + a) * 4 + channel]! / 255;
  return mix(mix(at(i, j), at(i + 1, j), f), mix(at(i, j + 1), at(i + 1, j + 1), f), g);
};
const slopeAt = (x: number, z: number, e: number): [number, number] => [(height(x + e, z) - height(x - e, z)) / (2 * e), (height(x, z + e) - height(x, z - e)) / (2 * e)];

/** The game's meadow colour, so that the reference has straw, silver and green in the same places. */
const STRAW = [0.262, 0.216, 0.132], SILVER = [0.205, 0.216, 0.158], GREEN = [0.088, 0.122, 0.046], RUSSET = [0.235, 0.135, 0.062];
const meadowColour = (x: number, z: number): Vec3 => {
  const broad = fbm(x * 0.011, z * 0.011), medium = fbm(x * 0.047 + 31, z * 0.047 + 31), fine = valueNoise(x * 0.32, z * 0.32);
  const dry = smooth(0.32, 0.66, broad + 0.22 * (medium - 0.5)), green = smooth(0.54, 0.78, medium + 0.18 * (1 - broad)) * 0.72, russet = smooth(0.66, 0.84, fine * 0.45 + broad * 0.62) * 0.38, tone = 0.86 + 0.28 * fine;
  return [0, 1, 2].map((k) => mix(mix(mix(SILVER[k]!, STRAW[k]!, dry), GREEN[k]!, green), RUSSET[k]!, russet) * tone) as Vec3;
};

/** Everything the ground shader and the scatter need to know about one spot. */
interface Lie { rock: number; sand: number; cover: number; wet: number; stony: number; cracked: number; paving: number; bed: number }
const lieOf = (x: number, z: number, y: number, slope: [number, number]): Lie => {
  const inside = Math.max(Math.abs(x), Math.abs(z)) < coreExtent - 1, grade = Math.hypot(...slope), broad = fbm(x * 0.017 + 5, z * 0.017), medium = fbm(x * 0.11, z * 0.11 + 9);
  const bare = inside ? Math.max(splatAt(x, z, 1) * 0.9 + 0.35 * smooth(0.5, 1, grade) * splatAt(x, z, 1), smooth(0.8, 1.25, grade)) : smooth(0.34, 0.95, grade + (medium - 0.5) * 0.4), rock = smooth(0.30, 0.62, bare + (medium - 0.5) * 0.45) * smooth(0.02, 0.1, bare);
  const cover = inside ? splatAt(x, z, 0) : clamp(0.55 - 0.45 * grade) * (1 - smooth(430, 820, y)), bed = smooth(-0.02, -0.22, y) * smooth(250, 160, Math.hypot(x + 25, z + 15));
  const sand = smooth(0.3, 0.7, splatAt(x, z, 3) + (medium - 0.5) * 0.35), wet = smooth(0.34, 0.03, y + (medium - 0.5) * 0.16) * smooth(250, 160, Math.hypot(x + 25, z + 15));
  return { rock, sand, cover, wet, bed, paving: splatAt(x, z, 2), stony: clamp(0.1 + 1.7 * (medium - 0.35) + rock), cracked: smooth(0.52, 0.66, broad * 0.4 + medium * 0.6) * smooth(0.3, 0.08, grade) * (1 - rock) };
};

const matrix = scene.camera.matrix as number[], eye: Vec3 = [matrix[12]!, matrix[13]!, matrix[14]!], forward: Vec3 = [-matrix[8]!, -matrix[9]!, -matrix[10]!];
const heading = Math.atan2(forward[0], -forward[2]), halfAcross = Math.atan(Math.tan((scene.camera.fov * Math.PI) / 360) * scene.camera.aspect / Math.max(0.3, Math.hypot(forward[0], forward[2])));
const bearing = (x: number, z: number) => { let a = Math.atan2(x - eye[0], -(z - eye[2])) - heading; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

const layers = Object.fromEntries(await Promise.all(['grass_path_2', 'rocky_trail', 'dry_ground_rocks', 'mud_cracked_dry_03', 'damp_sand', 'river_small_rocks', 'marble_cliff_03', 'marble_cliff_05'].map(async (name) => [name, await scan(name)] as const)));
/** Metres one tile covers and metres between its lowest and highest point. materials.js uses the same tiles. */
export const GROUND_TILES = { grass_path_2: [2.6, 0.05], rocky_trail: [2.4, 0.075], dry_ground_rocks: [2.9, 0.06], mud_cracked_dry_03: [2.2, 0.045], damp_sand: [2.1, 0.02], river_small_rocks: [2.3, 0.07] } as const;
const relief = (name: keyof typeof GROUND_TILES, x: number, z: number) => { const [tile, depth] = GROUND_TILES[name]; return layers[name]!(x / tile, -z / tile) * depth; };

/** Height of the loose ground over the game's smooth terrain. */
const groundRelief = (x: number, z: number, lie: Lie) => {
  const soil = mix(relief('grass_path_2', x, z), relief('rocky_trail', x, z), smooth(0.25, 0.75, lie.stony)), dry = mix(soil, relief('dry_ground_rocks', x, z), smooth(0.35, 0.65, fbm(x * 0.07 + 3, z * 0.07)));
  return mix(mix(mix(dry, relief('mud_cracked_dry_03', x, z), lie.cracked), relief('damp_sand', x, z), lie.sand), relief('river_small_rocks', x, z), lie.bed) + (fbm(x * 0.9, z * 0.9) - 0.5) * 0.09 * (1 - lie.sand * 0.6) + 0.022;
};
/** Beds of rock pushed out along the slope's own normal. */
const CLIFF = [{ tile: 340, depth: 26, scan: 'marble_cliff_03', from: 350, to: 1100 }, { tile: 97, depth: 3.5, scan: 'marble_cliff_05', from: 180, to: 600 }, { tile: 31, depth: 2.2, scan: 'marble_cliff_03', from: 0, to: 0 }, { tile: 7.5, depth: 0.5, scan: 'marble_cliff_05', from: 0, to: 0 }];
const cliffRelief = (x: number, y: number, z: number, nx: number, nz: number, away: number) => {
  const wx = Math.abs(nx) ** 4, wz = Math.abs(nz) ** 4, sum = wx + wz + 1e-9; let push = 0;
  for (const { tile, depth, scan: name, from, to } of CLIFF) { const layer = layers[name]!, share = to ? 0.25 + 0.75 * smooth(from, to, away) : 1; push += ((layer(z / tile, y / tile) * wx + layer(x / tile, y / tile) * wz) / sum) * depth * share; }
  return push;
};

const buildGround = async () => {
  const angles: number[] = [], inner = halfAcross + 0.12, fine = Number(process.env.FINE ?? 0.0011), coarse = 0.012;
  for (let a = -Math.PI; a < Math.PI;) { angles.push(a); const outside = Math.max(0, Math.abs(a) - inner); a += Math.min(coarse, fine + outside * 0.06); }
  const columns = angles.length, rows = Number(process.env.ROWS ?? 1500), samples = 2600, nearest = 0.25, farthest = 8200, radius = Array.from({ length: samples }, (_, i) => nearest * (farthest / nearest) ** (i / (samples - 1)));
  const cumulative = new Float32Array(columns * samples);
  for (let c = 0; c < columns; c++) {
    const a = heading + angles[c]!, sx = Math.sin(a), sz = -Math.cos(a); let before = height(eye[0] + sx * nearest, eye[2] + sz * nearest), total = 0;
    for (let i = 1; i < samples; i++) { const r = radius[i]!, h = height(eye[0] + sx * r, eye[2] + sz * r), run = (r - radius[i - 1]!) * clamp(Math.abs(eye[1] - h) / r, 0.06, 1); total += Math.hypot(run, h - before) / r + 0.00012; cumulative[c * samples + i] = total; before = h; }
    for (let i = 1; i < samples; i++) cumulative[c * samples + i]! /= total;
  }
  // Close by, every direction has its rows at the same distances: a ridge far behind must not shear the sand in front of it.
  const near = radius.findIndex((r) => r > 45), shared = new Float64Array(near + 1);
  for (let c = 0; c < columns; c++) for (let i = 0; i <= near; i++) shared[i]! += cumulative[c * samples + i]! / columns;
  for (let c = 0; c < columns; c++) {
    const from = c * samples, split = cumulative[from + near]!, stretch = (1 - shared[near]!) / (1 - split);
    for (let i = 0; i < samples; i++) cumulative[from + i] = i <= near ? shared[i]! : shared[near]! + (cumulative[from + i]! - split) * stretch;
  }
  const count = columns * rows, positions = new Float32Array(count * 3), masks = new Float32Array(count * 4), more = new Float32Array(count * 4), colours = new Float32Array(count * 4), blurred = new Float32Array(samples);
  for (let c = 0; c < columns; c++) {
    // Neighbouring columns must agree on where their rows lie, or the quads shear at every ridge.
    blurred.fill(0); const reach = 7; for (let k = -reach; k <= reach; k++) { const from = ((c + k + columns) % columns) * samples; for (let i = 0; i < samples; i++) blurred[i]! += cumulative[from + i]! / (2 * reach + 1); }
    const a = heading + angles[c]!, sx = Math.sin(a), sz = -Math.cos(a); let i = 1;
    for (let r = 0; r < rows; r++) {
      const wanted = r / (rows - 1); while (i < samples - 1 && blurred[i]! < wanted) i++;
      const t = clamp((wanted - blurred[i - 1]!) / Math.max(1e-9, blurred[i]! - blurred[i - 1]!)), away = mix(radius[i - 1]!, radius[i]!, t); let x = eye[0] + sx * away, z = eye[2] + sz * away, y = height(x, z);
      const reachSlope = Math.max(0.35, away * 0.004), slope = slopeAt(x, z, reachSlope), lie = lieOf(x, z, y, slope), length = Math.hypot(slope[0], 1, slope[1]), nx = -slope[0] / length, ny = 1 / length, nz = -slope[1] / length, k = c * rows + r, colour = meadowColour(x, z);
      const loose = (1 - lie.rock) * smooth(140, 40, away); if (loose > 0) y += groundRelief(x, z, lie) * loose;
      if (lie.rock > 0.01) { const flat = Math.hypot(nx, nz), push = cliffRelief(x, y + x * 0.1 - z * 0.06, z, nx, nz, away) * lie.rock * smooth(0.25, 0.7, flat); x += nx * push; y += ny * push * 0.5; z += nz * push; }
      positions[k * 3] = x; positions[k * 3 + 1] = -z; positions[k * 3 + 2] = y;
      masks.set([lie.rock, lie.sand, lie.cover, lie.wet], k * 4); more.set([lie.stony, lie.cracked, lie.bed, smooth(0.35, 0.65, fbm(x * 0.07 + 3, z * 0.07))], k * 4); colours.set([...colour, 1], k * 4);
    }
  }
  const faces = new Int32Array(columns * (rows - 1) * 4); let f = 0;
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows - 1; r++) { const a = c * rows + r, b = ((c + 1) % columns) * rows + r; faces[f++] = a; faces[f++] = b; faces[f++] = b + 1; faces[f++] = a + 1; }
  await Promise.all([write('ground.position.f32', positions), write('ground.index.i32', faces), write('ground.masks.f32', masks), write('ground.more.f32', more), write('ground.colour.f32', colours)]);
  manifest.ground = { vertices: count, quads: faces.length / 4 }; console.log(`ground ${columns} x ${rows}`);
};

// ---- Instances -----------------------------------------------------------------------------------------------------------------
class Scatter {
  readonly rows: number[] = [];
  /** Position and up are the game's; yaw turns about up; lean tips the top towards the wind. */
  add(position: Vec3, up: Vec3, yaw: number, scale: number, kind: number, colour: Vec3, stretch = 1): void { this.rows.push(position[0], -position[2], position[1], ...eulerFor([up[0], -up[2], up[1]], yaw), scale, scale, scale * stretch, kind, ...colour); }
  async save(name: string): Promise<void> { manifest.scatter ??= {}; manifest.scatter[name] = this.rows.length / 13; await write(`${name}.scatter.f32`, new Float32Array(this.rows)); console.log(`${name} ${this.rows.length / 13}`); }
}
/** XYZ Euler angles of the turn that carries Z to `up` after a spin of `yaw`. */
function eulerFor(up: Vec3, yaw: number): Vec3 {
  const l = Math.hypot(...up), z: Vec3 = [up[0] / l, up[1] / l, up[2] / l], c = Math.cos(yaw), s = Math.sin(yaw), d = c * z[0] + s * z[1]; let x: Vec3 = [c - z[0] * d, s - z[1] * d, -z[2] * d]; const m = Math.hypot(...x) || 1; x = [x[0] / m, x[1] / m, x[2] / m];
  const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return [Math.atan2(y[2], z[2]), Math.asin(clamp(-x[2], -1, 1)), Math.atan2(x[1], x[0])];
}
const WIND: [number, number] = [0.64, 0.77], ringer = scene.ringer.position as Vec3, random = createRandom(20261226);

const buildMeadow = async () => {
  const tall = new Scatter(), low = new Scatter(), stones = new Scatter(), calm = scene.wind.strength < 0.2, { area, size } = scene.trample, trample = size ? await floats('trample.f32').catch(() => null) : null;
  const pressedAt = (x: number, z: number) => { if (!trample) return 0; const u = Math.floor(((x - area[0]) / (2 * area[2]) + 0.5) * size), v = Math.floor(((z - area[1]) / (2 * area[2]) + 0.5) * size); return u < 0 || v < 0 || u >= size || v >= size ? 0 : clamp(trample[(v * size + u) * 4 + 2]!); };
  /** Annuli: how many tufts per square metre, and how much bigger each one is drawn so that the mass stays the same. */
  const RINGS = [{ from: 0, to: 14, density: 34, grow: 1 }, { from: 14, to: 45, density: 17, grow: 1.12 }, { from: 45, to: 120, density: 5.5, grow: 1.45 }, { from: 120, to: 330, density: 1.3, grow: 2.1 }];
  const seen = halfAcross + 0.1;
  for (const { from, to, density, grow } of RINGS) {
    const tries = Math.round(Math.PI * (to * to - from * from) * density);
    for (let i = 0; i < tries; i++) {
      const away = Math.sqrt(mix(from * from, to * to, random())), turn = random() * 2 * Math.PI, x = eye[0] + Math.sin(turn) * away, z = eye[2] - Math.cos(turn) * away; if (away > 9 && Math.abs(bearing(x, z)) > seen) continue;
      if (Math.max(Math.abs(x), Math.abs(z)) > coreExtent - 2) continue; let cover = splatAt(x, z, 0); if (cover < 0.02) continue;
      // Where the meadow thins it breaks into tufts with earth between them, as in the game.
      const thin = smooth(0.012, 0.05, cover) * smooth(0.6, 0.16, cover), ragged = valueNoise(x * 1.15 + 40, z * 1.15 + 40) * 0.55 + valueNoise(x * 3.1, z * 3.1) * 0.45; cover = clamp(cover + thin * (ragged - 0.5) * 0.95); if (random() > smooth(0.03, 0.35, cover)) continue;
      const y = height(x, z); if (y < 0.03) continue; const slope = slopeAt(x, z, 0.5), clump = valueNoise(x * 0.55, z * 0.55), clump2 = valueNoise(x * 0.13 + 9, z * 0.13 + 9); let size = cover * 1.02 * (0.62 + 0.42 * random() + 0.5 * clump * clump2 + 0.12 * clump2) + 0.06;
      const pressed = pressedAt(x, z); size *= 1 - 0.45 * pressed; const sx = ringer[0] - eye[0], sz = ringer[2] - eye[2], sight = Math.hypot(sx, sz), along = clamp(((x - eye[0]) * sx + (z - eye[2]) * sz) / (sight * sight)), beside = Math.hypot(x - eye[0] - sx * along, z - eye[2] - sz * along);
      if (sight < 14 && beside < 1.6 && along < 0.95) { const line = mix(eye[1] - 0.12, ringer[1] + 0.55, along) - y; size = Math.min(size, mix(Math.max(line * 0.75, 0.05), 3, smooth(0.6, 1.7, beside))); }
      if (away < 1.1 || size < 0.05) continue;
      const gust = 0.55 + 0.45 * valueNoise(x * 0.06 - 3, z * 0.06), lean = calm ? 0.05 : 0.16 + 0.34 * gust, up: Vec3 = [-slope[0] * 0.35 + WIND[0] * lean, 1, -slope[1] * 0.35 + WIND[1] * lean], colour = meadowColour(x, z), dry = thin * smooth(0.25, 0.75, random() * 0.5 + clump * 0.6);
      const tint: Vec3 = [mix(colour[0], 0.335, dry), mix(colour[1], 0.272, dry), mix(colour[2], 0.165, dry)], tone = 0.78 + 0.44 * random();
      // Each tuft model leans along its own +X; most of them follow the wind.
      const yaw = calm ? random() * 6.283 : Math.atan2(-WIND[1], WIND[0]) + (random() - 0.5) * 2.2;
      tall.add([x, y - 0.03, z], up, yaw, size * grow ** 0.35, Math.floor(random() * 10) + (from < 45 ? 0 : 10), [tint[0] * tone * 0.9, tint[1] * tone * 1.04, tint[2] * tone], 1);
    }
  }
  // Short living grass at the foot of the tall, and on ground too poor for it; loose stones where there is no turf.
  const rough = 26;
  for (let i = 0; i < rough * rough * Math.PI * 26; i++) {
    const away = Math.sqrt(random()) * rough, turn = random() * 2 * Math.PI, x = eye[0] + Math.sin(turn) * away, z = eye[2] - Math.cos(turn) * away; if (away < 0.7 || (away > 5 && Math.abs(bearing(x, z)) > seen)) continue;
    if (random() > smooth(rough, rough * 0.35, away)) continue; const y = height(x, z), slope = slopeAt(x, z, 0.5), lie = lieOf(x, z, y, slope); if (y < 0.02 && !lie.bed) continue; const ground = y + groundRelief(x, z, lie) * (1 - lie.rock), up: Vec3 = [-slope[0], 1, -slope[1]], patch = fbm(x * 0.5 + 70, z * 0.5);
    if (random() < 0.32 * smooth(0.46, 0.7, patch + 0.35 * lie.cover) * (1 - lie.sand) * (1 - lie.rock)) { const tone = 0.7 + 0.6 * random(), dry = random(); low.add([x, ground - 0.01, z], [up[0] + WIND[0] * 0.15, 1, up[2] + WIND[1] * 0.15], random() * 6.283, 0.45 + 0.75 * random() * (0.5 + lie.cover), Math.floor(random() * 5), [mix(0.12, 0.26, dry) * tone, mix(0.14, 0.22, dry) * tone, mix(0.05, 0.11, dry) * tone]); }
    else if (random() < 1.3 * smooth(0.3, 0.7, lie.stony * 0.6 + fbm(x * 0.8, z * 0.8) * 0.6) * (1 - smooth(0.1, 0.5, lie.cover)) * (1 - 0.8 * lie.sand)) { const pale = 0.75 + 0.5 * random(); stones.add([x, ground - 0.004, z], up, random() * 6.283, 0.12 + 1.1 * random() ** 5, Math.floor(random() * 5), [pale, pale, pale]); }
  }
  await Promise.all([tall.save('tall'), low.save('low'), stones.save('stones')]);
};

/** Moss sprigs and grass on every mossy face near the lens: on the creature, the dead hand, the ruins. */
const buildMoss = async () => {
  const sprigs = new Scatter(), blades = new Scatter(), litter = new Scatter();
  for (const { geometry, group, matrices } of scene.objects as { geometry: string; group: string; matrices: number[][] }[]) {
    if (group === 'tree') continue; const position = await floats(`${geometry}.position.f32`), surface = await bytes(`${geometry}.surface.u8`), index = new Uint32Array(await Bun.file(join(folder, `${geometry}.index.u32`)).arrayBuffer());
    for (const m of matrices) {
      // Skip whole objects out of reach, judged by a few of their points.
      let nearest = Infinity; const at = (i: number): Vec3 => { const x = position[i * 3]!, y = position[i * 3 + 1]!, z = position[i * 3 + 2]!; return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!]; };
      for (let i = 0; i < position.length / 3; i += 97) nearest = Math.min(nearest, Math.hypot(...at(i).map((v, k) => v - eye[k]!) as Vec3)); if (nearest > 70) continue;
      for (let i = 0; i < index.length; i += 3) {
        const ia = index[i]!, ib = index[i + 1]!, ic = index[i + 2]!, moss = (surface[ia * 4 + 2]! + surface[ib * 4 + 2]! + surface[ic * 4 + 2]!) / 765, open = surface[ia * 4]! / 255, a = at(ia), away = Math.hypot(a[0] - eye[0], a[1] - eye[1], a[2] - eye[2]);
        if (away > 70 || (away > 4 && Math.abs(bearing(a[0], a[2])) > seenAcross(a, away))) continue; const b = at(ib), c = at(ic), u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], twice = Math.hypot(...n); if (twice < 1e-8) continue;
        const up: Vec3 = [n[0] / twice, n[1] / twice, n[2] / twice], area = twice / 2, place = (): Vec3 => { let s = random(), t = random(); if (s + t > 1) { s = 1 - s; t = 1 - t; } return [a[0] + u[0] * s + v[0] * t, a[1] + u[1] * s + v[1] * t, a[2] + u[2] * s + v[2] * t]; };
        const chance = (expected: number) => { let left = expected, n = 0; while (left > random()) { left -= 1; n++; } return n; };
        if (moss > 0.42) {
          // A few centimetres of cushion near the lens, coarser and larger clumps further off.
          const thick = clamp((moss - 0.4) * 4), density = away < 6 ? 1500 : away < 12 ? 520 : away < 26 ? 130 : 30, grow = away < 6 ? 1 : away < 12 ? 1.6 : away < 26 ? 2.8 : 5;
          for (let k = chance(area * density * thick * Number(process.env.MOSS ?? 1)); k > 0; k--) { const p = place(), hue = fbm(p[0] * 1.1 + p[1], p[2] * 1.1), tone = 0.7 + 0.6 * random(), lush = clamp(hue * 1.6 - 0.3 + 0.3 * (random() - 0.5)); sprigs.add(p, [up[0] + (random() - 0.5) * 0.9, up[1] + 0.35 + (random() - 0.5) * 0.4, up[2] + (random() - 0.5) * 0.9], random() * 6.283, grow * (0.55 + 0.8 * random()), Math.floor(random() * 10), [mix(0.33, 0.13, lush) * tone, mix(0.285, 0.18, lush) * tone, mix(0.07, 0.028, lush) * tone]); }
          if (up[1] > 0.35) for (let k = chance(area * (away < 30 ? 26 : 9) * thick * up[1] * smooth(0.38, 0.62, fbm(a[0] * 0.7 + 11, a[2] * 0.7)) * (0.25 + open)); k > 0; k--) { const p = place(), dry = random(), tone = 0.7 + 0.6 * random(); blades.add([p[0], p[1] - 0.01, p[2]], [up[0] * 0.4 + WIND[0] * 0.25, 1, up[2] * 0.4 + WIND[1] * 0.25], random() * 6.283, (0.5 + 0.9 * random()) * (away < 30 ? 1 : 1.5), Math.floor(random() * 5), [mix(0.10, 0.27, dry) * tone, mix(0.13, 0.225, dry) * tone, mix(0.04, 0.12, dry) * tone]); }
        } else if (up[1] > 0.75 && away < 22 && moss < 0.3) for (let k = chance(area * 9 * smooth(0.5, 0.75, fbm(a[0] * 1.3, a[2] * 1.3 + 4))); k > 0; k--) { const pale = 0.8 + 0.4 * random(); litter.add(place(), up, random() * 6.283, 0.08 + 0.6 * random() ** 6, Math.floor(random() * 5), [pale, pale, pale]); }
      }
    }
  }
  // The grass that the game itself grows on the creature's ledges.
  for (const { name, matrix: m } of scene.tufts as { name: string; matrix: number[] }[]) {
    const [root, normal, tall] = await Promise.all([floats(`${name}.root.f32`), floats(`${name}.normal.f32`), floats(`${name}.height.f32`)]);
    for (let i = 0; i < tall.length; i++) {
      const x = root[i * 4]!, y = root[i * 4 + 1]!, z = root[i * 4 + 2]!, p: Vec3 = [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!], away = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]); if (away > 160 || (away > 6 && Math.abs(bearing(p[0], p[2])) > seenAcross(p, away))) continue;
      const a = normal[i * 3]!, b = normal[i * 3 + 1]!, c = normal[i * 3 + 2]!, up: Vec3 = [m[0]! * a + m[4]! * b + m[8]! * c, m[1]! * a + m[5]! * b + m[9]! * c, m[2]! * a + m[6]! * b + m[10]! * c], dry = random(), tone = 0.75 + 0.5 * random();
      blades.add([p[0], p[1] - 0.02, p[2]], [up[0] * 0.5 + WIND[0] * 0.22, up[1] * 0.5 + 0.6, up[2] * 0.5 + WIND[1] * 0.22], random() * 6.283, (tall[i]! / 0.2) * (0.35 + 0.4 * random()), Math.floor(random() * 5), [mix(0.2, 0.42, dry) * tone, mix(0.22, 0.345, dry) * tone, mix(0.07, 0.18, dry) * tone]);
    }
  }
  await Promise.all([sprigs.save('moss'), blades.save('blades'), litter.save('litter')]);
};
/** Half the visible angle, opened up for things far above or below the horizon. */
const seenAcross = (p: Vec3, away: number) => halfAcross + 0.12 + 0.8 * Math.max(0, Math.abs((p[1] - eye[1]) / away) - 0.35);

// ---- Sculpted parts and the Ringer ------------------------------------------------------------------------------------------------
/** Material slots in the order that materials.js builds them, from the game's surface ids. */
const SLOTS: Record<number, number> = { 6: 0, 8: 1, 9: 2, 10: 3, 11: 4, 3: 5 };
const turnUp = (data: Float32Array) => { const out = new Float32Array(data.length); for (let i = 0; i < data.length; i += 3) { out[i] = data[i]!; out[i + 1] = -data[i + 2]!; out[i + 2] = data[i + 1]!; } return out; };
/** The id most corners of a face agree on. */
const slotPerFace = (index: Uint32Array, idOf: (vertex: number) => number) => Int32Array.from({ length: index.length / 3 }, (_, f) => { const a = idOf(index[f * 3]!), b = idOf(index[f * 3 + 1]!), c = idOf(index[f * 3 + 2]!); return b === c ? b : a; });
const indexOf = async (name: string) => new Uint32Array(await Bun.file(join(folder, `${name}.index.u32`)).arrayBuffer());
const buildParts = async () => {
  await Promise.all([...new Set((scene.objects as { geometry: string }[]).map((object) => object.geometry))].map(async (name) => {
    const surface = await bytes(`${name}.surface.u8`), index = await indexOf(name), graded = new Float32Array(surface.length); for (let i = 0; i < surface.length; i++) graded[i] = surface[i]! / 255;
    await Promise.all([write(`${name}.position.f32`, turnUp(await floats(`${name}.position.f32`))), write(`${name}.index.i32`, index), write(`${name}.surface.f32`, graded), write(`${name}.slot.i32`, slotPerFace(index, (v) => SLOTS[surface[v * 4 + 3]!] ?? 0))]);
  })); console.log('parts');
};
const buildRinger = async () => {
  // The exported colours have the material folded in; the sculpt still knows which vertex is cloth, leather or skin.
  const sculpt = parseSculpt(await inflate(await Bun.file('public/assets/player/ringer.tmsh.gz').arrayBuffer())), body = ['body', 'forearms', 'bandages', 'hands', 'boots', 'head', 'trim'].flatMap((name) => { const data = sculpt.get(name)!.attributes.surface!.array as Uint8Array; return Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3]! >> 4); });
  for (const { name, kind } of scene.ringer.parts as { name: string; kind: string }[]) {
    const colour = await floats(`${name}.color.f32`), index = await indexOf(name), rgba = new Float32Array((colour.length / 3) * 4).fill(1); for (let i = 0; i < colour.length / 3; i++) rgba.set(colour.subarray(i * 3, i * 3 + 3), i * 4);
    const local = turnUp(await floats(`${name}.local.f32`)), local4 = new Float32Array((local.length / 3) * 4).fill(1); for (let i = 0; i < local.length / 3; i++) local4.set(local.subarray(i * 3, i * 3 + 3), i * 4);
    if (kind === 'body' && body.length !== colour.length / 3) throw new Error(`the sculpt has ${body.length} vertices, the figure ${colour.length / 3}`);
    await Promise.all([write(`${name}.position.f32`, turnUp(await floats(`${name}.position.f32`))), write(`${name}.index.i32`, index), write(`${name}.colour.f32`, rgba), write(`${name}.local.f32`, local4), write(`${name}.slot.i32`, slotPerFace(index, (v) => (kind === 'body' ? body[v]! : 0)))]);
    const uv = Bun.file(join(folder, `${name}.uv.f32`)); if (await uv.exists()) { const each = new Float32Array(await uv.arrayBuffer()), corners = new Float32Array(index.length * 2); index.forEach((v, i) => { corners[i * 2] = each[v * 2]!; corners[i * 2 + 1] = each[v * 2 + 1]!; }); await write(`${name}.uv.f32`, corners); }
  }
  console.log('ringer');
};

// ---- Shapes made in vertex shaders -------------------------------------------------------------------------------------------------
const buildShapes = async () => {
  manifest.shapes = [];
  for (const name of scene.shapes as string[]) {
    const data = await floats(`shape-${name}.bin`), corners = data.length / 18, map = new Map<string, number>(), positions: number[] = [], colours: number[] = [], surface: number[] = [], locals: number[] = [], normals: number[] = [], index: number[] = [], uvs: number[] = [];
    for (let t = 0; t + 2 < corners; t += 3) {
      const at = [0, 1, 2].map((k) => { const o = (t + k) * 18; return [data[o]!, data[o + 1]!, data[o + 2]!] as Vec3; }) as [Vec3, Vec3, Vec3]; if (at[0][1] < -900 || !at.every((p) => p.every(Number.isFinite))) continue;
      const u = at[1].map((v, k) => v - at[0][k]!) as Vec3, v = at[2].map((w, k) => w - at[0][k]!) as Vec3; if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) < 1e-9) continue;
      for (let k = 0; k < 3; k++) {
        const o = (t + k) * 18, key = `${data[o]},${data[o + 1]},${data[o + 2]},${data[o + 9]}`; let i = map.get(key);
        if (i === undefined) { i = positions.length / 3; map.set(key, i); positions.push(data[o]!, -data[o + 2]!, data[o + 1]!); normals.push(data[o + 3]!, -data[o + 5]!, data[o + 4]!); colours.push(data[o + 6]!, data[o + 7]!, data[o + 8]!, 1); surface.push(data[o + 11]!, data[o + 12]!, data[o + 13]!, data[o + 14]!); locals.push(data[o + 15]!, data[o + 16]!, data[o + 17]!, 1); }
        index.push(i); uvs.push(data[o + 9]!, data[o + 10]!);
      }
    }
    if (!index.length) continue; await Promise.all([write(`shape-${name}.position.f32`, new Float32Array(positions)), write(`shape-${name}.normal.f32`, new Float32Array(normals)), write(`shape-${name}.index.i32`, new Int32Array(index)), write(`shape-${name}.uv.f32`, new Float32Array(uvs)), write(`shape-${name}.colour.f32`, new Float32Array(colours)), write(`shape-${name}.surface.f32`, new Float32Array(surface)), write(`shape-${name}.local.f32`, new Float32Array(locals))]);
    manifest.shapes.push({ name, kind: name.replace(/-\d+$/, ''), triangles: index.length / 3 }); console.log(`${name} ${index.length / 3} triangles`);
  }
};

// ---- Sky -------------------------------------------------------------------------------------------------------------------------
/** Radiance file from a function of the direction (the game's axes). */
const panorama = async (name: string, width: number, light: (d: Vec3) => Vec3) => {
  const height = width / 2, data = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const lift = (0.5 - (j + 0.5) / height) * Math.PI, turn = -((i + 0.5) / width - 0.5) * 2 * Math.PI, c = Math.cos(lift), [r, g, b] = light([Math.cos(turn) * c, Math.sin(lift), -Math.sin(turn) * c]), top = Math.max(r, g, b), o = (j * width + i) * 4;
    if (top > 1e-9) { const exponent = Math.ceil(Math.log2(top) + 1e-9), scale = 256 / 2 ** exponent; data[o] = Math.min(255, r * scale); data[o + 1] = Math.min(255, g * scale); data[o + 2] = Math.min(255, b * scale); data[o + 3] = exponent + 128; }
  }
  const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`), file = new Uint8Array(header.length + data.length); file.set(header); file.set(data, header.length); await write(name, file);
};
const domeReader = (data: Float32Array, width: number, height: number) => (d: Vec3): Vec3 => {
  const e = Math.asin(clamp(d[1], -1, 1)) / (Math.PI / 2), u = Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5, v = 0.1 + (e < 0 ? -0.1 : 0.9) * Math.sqrt(Math.abs(e)), x = u * width - 0.5, y = clamp(v * height - 0.5, 0, height - 1.001), i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
  const at = (a: number, b: number, k: number) => data[(b * width + ((a + width) % width)) * 4 + k]!; return [0, 1, 2].map((k) => mix(mix(at(i, j, k), at(i + 1, j, k), f), mix(at(i, j + 1, k), at(i + 1, j + 1, k), f), g)) as Vec3;
};
const buildSky = async () => {
  const { width, height, clearWidth, clearHeight } = scene.sky, dome = domeReader(await floats('sky.f32'), width, height), clear = domeReader(await floats('sky-clear.f32'), clearWidth, clearHeight), sun = scene.sun.direction as Vec3, colour = scene.sun.color as Vec3;
  const toward = (d: Vec3) => clamp(d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]);
  await panorama('sky.hdr', 6144, (d) => { const s = toward(d), glow = 0.1 * s ** 900 + 0.02 * s ** 60; return dome(d).map((v, k) => v + colour[k]! * glow) as Vec3; });
  // What distance fades into: the cloudless air a little above the horizon, warmer towards the sun. As hazeColor() in glsl.ts.
  await panorama('haze.hdr', 1024, (d) => { const flat: Vec3 = [d[0], Math.max(d[1], 0) * 0.6 + 0.045, d[2]], l = Math.hypot(...flat), s = toward(d), glow = 0.018 * s ** 6 + 0.03 * s ** 40; return clear([flat[0] / l, flat[1] / l, flat[2] / l]).map((v, k) => v + colour[k]! * glow) as Vec3; });
  const shade = await bytes('cloud-shadow.u8'), side = scene.cloudShadow.width; await Bun.write(join(target, 'cloud-shadow.pgm'), new Uint8Array([...new TextEncoder().encode(`P5\n${side} ${side}\n255\n`), ...shade]));
  await Bun.spawn(['ffmpeg', '-loglevel', 'error', '-y', '-i', join(target, 'cloud-shadow.pgm'), join(target, 'cloud-shadow.png')]).exited; console.log('sky');
};

const only = process.env.ONLY?.split(','), wanted = (name: string) => !only || only.includes(name), previous = await Bun.file(join(target, 'manifest.json')).json().catch(() => ({})); Object.assign(manifest, previous);
if (wanted('ground')) await buildGround();
if (wanted('meadow')) await buildMeadow();
if (wanted('moss')) await buildMoss();
if (wanted('parts')) await buildParts();
if (wanted('ringer')) await buildRinger();
if (wanted('shapes')) await buildShapes();
if (wanted('sky')) await buildSky();
// Steps may run side by side: keep what another one has written meanwhile.
const latest = await Bun.file(join(target, 'manifest.json')).json().catch(() => ({})), scatter = { ...latest.scatter, ...manifest.scatter }; Object.assign(manifest, { ...latest, ...manifest, scatter }); await Bun.write(join(target, 'manifest.json'), JSON.stringify(manifest, null, 1));
