/**
 * Bakes the scans in art/sources/textures (see tools/polyhaven.ts) into the KTX2 files the game loads.
 *   bun tools/scans.ts [name…]      all layers of src/render/scanLayers.ts, or only the named ones
 */
import { encodeToKTX2 } from 'ktx2-encoder';
import { SCAN_LAYERS, SCAN_SIZE } from '../src/render/scanLayers';

const RAW = '.tmp/scan/raw', OUT = 'public/assets/scans', WIDTH = 4;

async function bake(name: string): Promise<void> {
  const layer = SCAN_LAYERS.find((candidate) => candidate.name === name); if (!layer) throw new Error(`no layer called ${name}`);
  await Bun.$`.venv/bin/python tools/scans.py ${name} ${SCAN_SIZE} ${layer.flatten} ${RAW}/${name}`;
  for (const map of ['colour', 'relief']) {
    const raw = new Uint8Array(await Bun.file(`${RAW}/${name}-${map}.rgba`).arrayBuffer());
    const file = await encodeToKTX2(raw, {
      // Colour stands a third of the size well; directions do not. Every file of a kind must be of one encoding, because an array has one format.
      ...(map === 'colour' ? { isUASTC: false, qualityLevel: 255, compressionLevel: 2 } : { isUASTC: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 5 }),
      generateMipmap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false,
      imageDecoder: async (data: Uint8Array) => ({ data, width: SCAN_SIZE, height: SCAN_SIZE }),
    });
    await Bun.write(`${OUT}/${name}-${map}.ktx2`, file); console.log(`${name} ${map}: ${(file.length / 1e6).toFixed(2)} MB`);
  }
}

const only = process.argv[2] === '--one' ? process.argv[3] : undefined;
if (only) await bake(only);
else { // The encoder is one thread of WebAssembly, so every layer gets a process of its own.
  const queue: string[] = process.argv.length > 2 ? process.argv.slice(2) : SCAN_LAYERS.map((layer) => layer.name);
  await Promise.all(Array.from({ length: WIDTH }, async () => { for (let name = queue.shift(); name; name = queue.shift()) await Bun.$`bun tools/scans.ts --one ${name}`; }));
}
