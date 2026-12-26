/**
 * Puts the game's frame and the path-traced reference of one view beside each other, and writes the pictures that are kept in git.
 *
 *   bun tools/reference/sheet.ts .tmp/reference/meadow progress/reference
 *
 * Writes `<view>-game.jpg`, `<view>-reference.jpg` and `<view>-sheet.jpg`: both frames whole, then details of the same places.
 */
import { mkdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const [folder, target] = process.argv.slice(2);
if (!folder || !target) throw new Error('usage: bun tools/reference/sheet.ts <view folder> <output folder>');
const view = basename(folder), game = join(folder, 'game.png'), reference = join(folder, 'reference.png'); mkdirSync(target, { recursive: true });
/** Centres of the details worth comparing, as fractions of the frame. */
const DETAILS: Record<string, [number, number][]> = {
  spawn: [[0.45, 0.52], [0.8, 0.45], [0.16, 0.84]], meadow: [[0.3, 0.6], [0.62, 0.45], [0.72, 0.84]], under: [[0.42, 0.7], [0.5, 0.25], [0.75, 0.8]],
  shoulder: [[0.45, 0.55], [0.2, 0.7], [0.75, 0.6]], lake: [[0.35, 0.6], [0.6, 0.75], [0.6, 0.4]], eye: [[0.5, 0.35], [0.5, 0.7], [0.2, 0.8]],
};

const run = async (inputs: string[], graph: string, output: string, quality: number) => {
  const process = Bun.spawn(['ffmpeg', '-loglevel', 'error', '-y', ...inputs.flatMap((input) => ['-i', input]), '-filter_complex', graph, '-map', '[out]', '-frames:v', '1', '-update', '1', '-q:v', String(quality), '-pix_fmt', 'yuvj444p', output], { stderr: 'inherit' });
  if (await process.exited) throw new Error(`ffmpeg could not write ${output}`);
};
/** The best quality that stays under the limit for files in the repository. */
const save = async (inputs: string[], graph: string, output: string) => {
  let quality = 2; for (; quality < 16; quality++) { await run(inputs, graph, output, quality); if (statSync(output).size < 1_450_000) break; }
  console.log(`${output} ${(statSync(output).size / 1e6).toFixed(2)} MB, quality ${quality}`);
};

const crop = (input: number, [x, y]: [number, number], label: string) => `[${input}:v]scale=2560:-2:flags=lanczos,crop=632:474:'min(max(${x}*iw-316,0),iw-632)':'min(max(${y}*ih-237,0),ih-474)',setsar=1[${label}]`;
const details = DETAILS[view] ?? [[0.3, 0.5], [0.5, 0.5], [0.7, 0.5]], gap = 'pad=iw+8:ih+8:4:4:color=0x181818';
const graph = [
  `[0:v]scale=1912:-2:flags=lanczos,setsar=1,${gap}[a]`, `[1:v]scale=1912:-2:flags=lanczos,setsar=1,${gap}[b]`, '[a][b]hstack[whole]',
  ...details.flatMap((at, i) => [crop(0, at, `g${i}`), crop(1, at, `r${i}`)]), ...details.flatMap((_, i) => [`[g${i}]${gap}[gp${i}]`, `[r${i}]${gap}[rp${i}]`]),
  `${details.map((_, i) => `[gp${i}]`).join('')}${details.map((_, i) => `[rp${i}]`).join('')}hstack=inputs=${details.length * 2}[close]`, '[whole][close]vstack[out]',
].join(';');
await Promise.all([
  save([game], '[0:v]null[out]', join(target, `${view}-game.jpg`)), save([reference], '[0:v]format=rgb24[out]', join(target, `${view}-reference.jpg`)), save([game, reference], graph, join(target, `${view}-sheet.jpg`)),
]);
