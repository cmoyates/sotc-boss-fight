/**
 * Develops a linear Cycles render as the game develops its own frame: the same bloom, exposure, vignette, AgX and grade as FINAL in
 * src/render/pipeline.ts (without its sharpening and grain, which only hide what a game's frame lacks). What is left between the two
 * pictures is the scene and its light.
 *
 *   bun tools/reference/develop.ts .tmp/reference/meadow [reference.exr] [reference.png]
 */
import { join } from 'node:path';

const [folder, from = 'reference.exr', to = 'reference.png'] = process.argv.slice(2);
if (!folder) throw new Error('usage: bun tools/reference/develop.ts <view folder> [render.exr] [picture.png]');
// A newer frame of the game (frame.ts) brings its own exposure and grade: both pictures are always developed alike.
const newer = Bun.file(join(folder, 'frame.json')), scene = { ...await Bun.file(join(folder, 'scene.json')).json(), ...(await newer.exists() ? (({ exposure, grade }) => ({ exposure, grade }))(await newer.json()) : {}) }, source = join(folder, from);
/** Saturation, toe, warmth of the highlights, and the pull of the open eye: uGrade in pipeline.ts. The default is the open afternoon. */
const [saturation, toe, warmth, pull] = (scene.grade ?? [1.17, 1.18, 1, 0]) as [number, number, number, number];
const probe = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', source]).stdout.toString().trim().split(',').map(Number), [width, height] = probe as [number, number], count = width * height;
const read = Bun.spawn(['ffmpeg', '-loglevel', 'error', '-i', source, '-f', 'rawvideo', '-pix_fmt', 'gbrapf32le', '-'], { stdout: 'pipe' }), planes = new Float32Array(await new Response(read.stdout).arrayBuffer());
if (planes.length !== count * 4) throw new Error(`${source}: expected ${count * 4} values, got ${planes.length}`);
// Green, blue, red, alpha: the decoder's own layout, because any conversion would clip the light at 1.
const light = [planes.subarray(count * 2), planes.subarray(0, count), planes.subarray(count, count * 2)] as const;

// Bloom: a chain of halved pictures, each blended with the blurred one below it.
const bloomOf = (plane: Float32Array) => {
  const levels: { data: Float32Array; w: number; h: number }[] = []; let data = plane, w = width, h = height;
  for (let n = 0; n < 6; n++) { const nw = w >> 1, nh = h >> 1, next = new Float32Array(nw * nh); for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) { const i = (y * 2) * w + x * 2; next[y * nw + x] = (data[i]! + data[i + 1]! + data[i + w]! + data[i + w + 1]!) / 4; } if (n === 0) for (let i = 0; i < next.length; i++) next[i] = next[i]! / (1 + next[i]! * 0.108); levels.push({ data: next, w: nw, h: nh }); data = next; w = nw; h = nh; }
  const sample = (level: { data: Float32Array; w: number; h: number }, u: number, v: number) => { const x = Math.min(level.w - 1.001, Math.max(0, u * level.w - 0.5)), y = Math.min(level.h - 1.001, Math.max(0, v * level.h - 0.5)), i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, k = j * level.w + i; return (level.data[k]! * (1 - f) + level.data[k + 1]! * f) * (1 - g) + (level.data[k + level.w]! * (1 - f) + level.data[k + level.w + 1]! * f) * g; };
  for (let n = levels.length - 2; n >= 0; n--) { const level = levels[n]!, below = levels[n + 1]!, du = 0.75 / below.w, dv = 0.75 / below.h; for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) { const u = (x + 0.5) / level.w, v = (y + 0.5) / level.h, wide = (sample(below, u - du, v - dv) + sample(below, u + du, v - dv) + sample(below, u - du, v + dv) + sample(below, u + du, v + dv)) / 4, i = y * level.w + x; level.data[i] = level.data[i]! * 0.4 + wide * 0.6; } }
  return (x: number, y: number) => sample(levels[0]!, (x + 0.5) / width, (y + 0.5) / height);
};
const bloom = light.map(bloomOf), smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const curve = (x: number) => { const t = Math.min(1, Math.max(0, (Math.log2(Math.max(x, 1e-10)) + 12.47393) / 16.5)), t2 = t * t, t4 = t2 * t2; return 15.5 * t4 * t2 - 40.14 * t4 * t + 31.96 * t4 - 6.868 * t2 * t + 0.4298 * t2 + 0.1191 * t - 0.00232; };
const mix = (a: number, b: number, t: number) => a + (b - a) * t, out = new Uint16Array(count * 3), shadows = [-0.003, -0.001, 0.009], highlights = [mix(-0.012, 0.030, warmth), 0, mix(0.012, -0.052, warmth)], eyelight = [-0.070, 0.008, 0.020], ember = [0.033, 0.018, -0.014];
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = y * width + x, u = ((x + 0.5) / width - 0.5) * 1.05, v = ((y + 0.5) / height - 0.5) * 0.95, gain = scene.exposure * (1 - 0.42 * smooth(0.12, 0.62, u * u + v * v)), [r, g, b] = light.map((plane, k) => (plane[i]! * 0.945 + bloom[k]!(x, y) * 0.055) * gain) as [number, number, number];
  let c = [curve(0.842479062253094 * r + 0.0784335999999992 * g + 0.0792237451477643 * b), curve(0.0423282422610123 * r + 0.878468636469772 * g + 0.0791661274605434 * b), curve(0.0423756549057051 * r + 0.0784336 * g + 0.879142973793104 * b)];
  // The game keeps its reserved red apart from the rest of the grade.
  const vermilion = smooth(1.75, 3.5, r / (Math.max(g, b) + 0.01)); c = c.map((value) => Math.max(value, 0) ** toe * 1.045);
  const l = c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722, dark = 1 - smooth(0.03, 0.52, l), bright = smooth(0.35, 0.9, l);
  c = c.map((value, k) => { const w = l + (value - l) * mix(saturation, 1.29, vermilion), shift = highlights[k]! * bright + eyelight[k]! * pull; return Math.max(0, w + mix(shadows[k]! * dark + w * shift, ember[k]! * (1 - warmth), vermilion)); });
  out[i * 3] = 65535 * Math.min(1, Math.max(0, 1.19687900512017 * c[0]! - 0.0980208811401368 * c[1]! - 0.0990297440797205 * c[2]!)); out[i * 3 + 1] = 65535 * Math.min(1, Math.max(0, -0.0528968517574562 * c[0]! + 1.15190312990417 * c[1]! - 0.0989611768448433 * c[2]!)); out[i * 3 + 2] = 65535 * Math.min(1, Math.max(0, -0.0529716355144438 * c[0]! - 0.0980434501171241 * c[1]! + 1.15107367264116 * c[2]!));
}
const written = Bun.spawnSync(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${width}x${height}`, '-i', '-', '-pix_fmt', 'rgb24', '-update', '1', '-frames:v', '1', join(folder, to)], { stdin: new Uint8Array(out.buffer), stderr: 'inherit' });
if (written.exitCode) throw new Error('ffmpeg could not write the picture'); console.log(`${to} ${width}x${height}`);
