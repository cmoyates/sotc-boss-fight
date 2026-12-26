/**
 * Bakes the scanned plants, stones and driftwood in art/sources/models (see tools/polyhaven.ts) into what the game loads.
 *   bun tools/plants.ts [atlas trees small stones place]      everything, or only the named steps
 */
import { encodeToKTX2 } from 'ktx2-encoder';

const SIZE = 2048;
const python = (script: string, ...names: string[]) => Bun.$`.venv/bin/python tools/plants/${script}.py ${names}`;

const steps: Record<string, () => Promise<unknown>> = {
  atlas: async () => {
    await python('atlas');
    const raw = new Uint8Array(await Bun.file('.tmp/plants/atlas.rgba').arrayBuffer());
    const file = await encodeToKTX2(raw, {
      isUASTC: false, qualityLevel: 255, compressionLevel: 2, generateMipmap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false,
      imageDecoder: async (data: Uint8Array) => ({ data, width: SIZE, height: SIZE }),
    });
    await Bun.write('public/assets/plants/atlas.ktx2', file); console.log(`atlas ${(file.length / 1e6).toFixed(2)} MB`);
  },
  trees: async () => {
    await Promise.all([python('trees', 'tree_a', 'tree_b'), python('trees', 'tree_c', 'dead_tree'), python('trees', 'bush_a', 'bush_b', 'bush_c')]);
    await python('trees', 'colliders');
  },
  small: () => python('small'),
  stones: () => python('stones'),
  place: () => python('place'),
};
const wanted = process.argv.slice(2);
for (const [name, run] of Object.entries(steps)) if (!wanted.length || wanted.includes(name)) await run();
