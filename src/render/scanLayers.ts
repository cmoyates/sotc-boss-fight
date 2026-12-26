/**
 * The scanned surfaces, in the order of their layers in the two texture arrays. `metres` is the real width of one tile.
 * `flatten` is how much of the scan's own large light and dark patches is taken out, so that repeats do not show.
 */
export const SCAN_LAYERS = [
  { name: 'rock_pitted_mossy', metres: 1.0, flatten: 0.6 },
  { name: 'worn_rock_natural_01', metres: 2.0, flatten: 0.6 },
  { name: 'mossy_rock', metres: 3.0, flatten: 0.3 },
  { name: 'marble_cliff_05', metres: 5.0, flatten: 0.6 },
  { name: 'rusty_metal_04', metres: 2.0, flatten: 0.4 },
  { name: 'bark_willow', metres: 1.5, flatten: 0.6 },
  { name: 'dry_ground_rocks', metres: 4.0, flatten: 0.7 },
  { name: 'rocky_trail', metres: 2.0, flatten: 0.7 },
  { name: 'damp_sand', metres: 2.0, flatten: 0.8 },
  { name: 'mud_cracked_dry_03', metres: 2.0, flatten: 0.6 },
  { name: 'marble_cliff_03', metres: 5.7, flatten: 0.4 },
  { name: 'marble_cliff_04', metres: 12.7, flatten: 0.4 },
  { name: 'moss_mat', metres: 1.0, flatten: 0.7 }, // laid by tools/scans.py from the sprigs of moss_01
] as const;
export type ScanName = (typeof SCAN_LAYERS)[number]['name'];
export const SCAN_SIZE = 2048;
export const scanLayer = (name: ScanName): number => SCAN_LAYERS.findIndex((layer) => layer.name === name);
