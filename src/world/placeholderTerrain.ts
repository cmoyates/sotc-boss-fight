import type { StageData } from './stage';

/** Stand-in valley used only until the baked terrain is present. Same formats, plausible shape. */
export function placeholderTerrain(): StageData {
  const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const bump = (x: number, z: number) => Math.sin(x * 0.031 + 1.3) * Math.cos(z * 0.027) + 0.5 * Math.sin(x * 0.071 + z * 0.053) + 0.22 * Math.sin(x * 0.17 - z * 0.13);
  const height = (x: number, z: number): number => {
    const lake = Math.hypot((x + 25) / 110, (z + 15) / 75);
    let h = -0.7 + 1.8 * smooth(0.85, 1.25, lake) + bump(x, z) * 1.5 * smooth(1, 1.7, lake) + 5 * smooth(1, 2.4, lake);
    h += 18 * smooth(120, 215, z) + 55 * smooth(-165, -215, x) + 45 * smooth(190, 330, x) + 40 * smooth(-250, -340, z) * smooth(30, 110, Math.abs(x - 45));
    const r = Math.hypot(x, z);
    return h + smooth(330, 2600, r) * (260 + 210 * Math.sin(x * 0.0017 + 1) * Math.cos(z * 0.0014) + 90 * Math.sin(x * 0.006 + z * 0.004)) * (1 - 0.85 * smooth(900, 200, Math.abs(x + z * 0.22)) * smooth(0, -900, z));
  };
  const make = (size: number, extent: number) => { const data = new Float32Array(size * size); for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) data[j * size + i] = height(((i / (size - 1)) * 2 - 1) * extent, ((j / (size - 1)) * 2 - 1) * extent); return data; };
  const coreSize = 769, coreHeights = make(coreSize, 384), splat = new Uint8Array(coreSize * coreSize * 4);
  for (let j = 0; j < coreSize; j++) for (let i = 0; i < coreSize; i++) {
    const h = coreHeights[j * coreSize + i]!, k = (j * coreSize + i) * 4, right = coreHeights[j * coreSize + Math.min(coreSize - 1, i + 1)]!, down = coreHeights[Math.min(coreSize - 1, j + 1) * coreSize + i]!;
    const slope = Math.hypot(right - h, down - h); const rock = smooth(0.6, 1.1, slope);
    splat[k] = 255 * (1 - rock) * smooth(0.3, 1.6, h) * (0.55 + 0.45 * smooth(-0.6, 0.6, bump(i * 0.7, j * 0.7))); splat[k + 1] = 255 * rock; splat[k + 3] = 255 * smooth(0.9, 0.3, h);
  }
  return {
    fields: { coreHeights, coreSize, coreExtent: 384, farHeights: make(1025, 6144), farSize: 1025, farExtent: 6144, splat },
    source: { height, material: (x, z) => (height(x, z) < 0 ? 'water' : 'grass'), water: (x, z) => (height(x, z) < 0 ? 0 : -Infinity) },
    placements: [],
  };
}
