/**
 * Fetches the scanned source materials listed in tools/polyhaven.json from Poly Haven (CC0) into art/sources/, which is
 * not committed. Files that are already there and intact are left alone, so it can be run again at any time.
 *   bun tools/polyhaven.ts --plan     only list what would be fetched, and how much
 *   bun tools/polyhaven.ts            fetch, verify and rewrite docs/CREDITS.md
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import manifest from './polyhaven.json';

interface RemoteFile { url: string; md5: string; size: number; include?: Record<string, RemoteFile> }
interface Wanted { asset: string; path: string; file: RemoteFile }
type Listing = Record<string, Record<string, Record<string, RemoteFile>>>;

const SOURCES = 'art/sources', BUDGET = 4e9, planOnly = process.argv.includes('--plan');
/** Colour and masks survive JPEG; directions and heights do not. */
const MAPS: [map: string, format: string][] = [['Diffuse', 'jpg'], ['Rough', 'jpg'], ['AO', 'jpg'], ['Metal', 'jpg'], ['nor_gl', 'png'], ['Displacement', 'png']];

const read = async <T>(path: string): Promise<T> => {
  const response = await fetch(`https://api.polyhaven.com/${path}`, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json() as Promise<T>;
};
const intact = async (path: string, file: RemoteFile) => existsSync(path) && Bun.file(path).size === file.size && new Bun.CryptoHasher('md5').update(await Bun.file(path).arrayBuffer()).digest('hex') === file.md5;
/** Runs `work` over all items, a few at a time. */
async function pool<T>(items: T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]; await Promise.all(Array.from({ length: width }, async () => { for (let item = queue.shift(); item; item = queue.shift()) await work(item); }));
}

const wanted: Wanted[] = [], credits: { name: string; id: string; authors: string; use: string }[] = [];
await pool([...Object.entries(manifest.textures).map((entry) => ['textures', ...entry] as const), ...Object.entries(manifest.models).map((entry) => ['models', ...entry] as const), ...Object.entries(manifest.hdris).map((entry) => ['hdris', ...entry] as const)], 6, async ([kind, asset, { size, use }]) => {
  const [listing, info] = await Promise.all([read<Listing>(`files/${asset}`), read<{ name: string; authors: Record<string, string> }>(`info/${asset}`)]);
  const add = (name: string, file: RemoteFile) => {
    const inside = normalize(name); if (isAbsolute(inside) || inside.startsWith('..')) throw new Error(`${asset}: unexpected path ${name}`);
    wanted.push({ asset, path: join(SOURCES, kind, asset, inside), file });
  };
  if (kind === 'textures') for (const [map, format] of MAPS) { const file = listing[map]?.[size]?.[format]; if (file) add(file.url.split('/').at(-1)!, file); }
  else if (kind === 'hdris') { const file = listing.hdri?.[size]?.hdr; if (!file) throw new Error(`${asset}: no HDR at ${size}`); add(file.url.split('/').at(-1)!, file); }
  else {
    const model = listing.gltf?.[size]?.gltf; if (!model) throw new Error(`${asset}: no glTF at ${size}`);
    add(model.url.split('/').at(-1)!, model); for (const [name, file] of Object.entries(model.include ?? {})) add(name, file);
  }
  credits.push({ name: info.name, id: asset, authors: Object.keys(info.authors).join(', '), use });
});

const total = wanted.reduce((sum, { file }) => sum + file.size, 0);
console.log(`${credits.length} assets, ${wanted.length} files, ${(total / 1e9).toFixed(2)} GB`);
if (planOnly) { for (const { id } of credits) console.log(id.padEnd(28), `${(wanted.filter((w) => w.asset === id).reduce((sum, { file }) => sum + file.size, 0) / 1e6).toFixed(0)} MB`); process.exit(); }
if (total > BUDGET) throw new Error(`More than ${BUDGET / 1e9} GB: choose fewer or smaller files.`);

let fetched = 0; const failed: string[] = [];
await pool(wanted, 6, async ({ path, file }) => {
  if (await intact(path, file)) return;
  const response = await fetch(file.url, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
  mkdirSync(dirname(path), { recursive: true }); await Bun.write(`${path}.part`, response);
  if (response.ok && (await intact(`${path}.part`, file))) { renameSync(`${path}.part`, path); fetched++; } else failed.push(path);
});
console.log(`${fetched} fetched, ${wanted.length - fetched - failed.length} already there, ${failed.length} failed`, failed.join(' '));

const rows = credits.sort((a, b) => a.id.localeCompare(b.id)).map(({ name, id, authors, use }) => `| [${name}](https://polyhaven.com/a/${id}) | ${authors} | ${use} |`);
await Bun.write('docs/CREDITS.md', `# Credits

Scanned source materials from [Poly Haven](https://polyhaven.com), released as CC0. They are cut, blended, recoloured and
baked for the game; the originals are fetched with \`bun tools/polyhaven.ts\` and are not part of this repository.

| Source | By | Meant for |
|---|---|---|
${rows.join('\n')}
`);
if (failed.length) process.exit(1);
