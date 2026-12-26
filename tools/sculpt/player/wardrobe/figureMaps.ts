/** Run after figure.py, from the repository root. */
import { encodeToKTX2 } from 'ktx2-encoder';

for (const map of ['relief', 'colour']) {
  const raw = new Uint8Array(await Bun.file(`.tmp/wardrobe/figure-${map}.rgba`).arrayBuffer());
  if (raw.length !== 2048 * 2048 * 4) throw new Error('Expected a 2048 square atlas');
  const file = await encodeToKTX2(raw, {
    ...(map === 'colour' ? { isUASTC: false, qualityLevel: 255, compressionLevel: 2 }
      : { isUASTC: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 3 }),
    generateMipmap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false,
    imageDecoder: async (data: Uint8Array) => ({ data, width: 2048, height: 2048 }),
  });
  await Bun.write(`public/assets/player/figure-${map}.ktx2`, file);
  console.log(map, file.length);
}
