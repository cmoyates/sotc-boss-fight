/**
 * The valley's surfaces from Poly Haven scans (CC0), graded to the game's palette: a scan gives the variation and the relief, the
 * game gives the colour. Sculpted stone uses its own space, so detail sticks to a moving limb.
 */
import { Graph } from './nodes.js';

/** Each scan's file name and the mean of its colour (linear), so that it can be graded to any target. */
const SCANS = {
  worn_rock_natural_01: { size: '8k', mean: [0.392, 0.275, 0.143] }, rock_pitted_mossy: { size: '8k', mean: [0.551, 0.339, 0.186] },
  marble_cliff_03: { mean: [0.338, 0.217, 0.113] }, marble_cliff_05: { mean: [0.295, 0.268, 0.229] }, mossy_rock: { mean: [0.155, 0.151, 0.098] },
  grass_path_2: { mean: [0.274, 0.224, 0.129] }, rocky_trail: { mean: [0.292, 0.22, 0.148] }, dry_ground_rocks: { mean: [0.302, 0.174, 0.078] },
  mud_cracked_dry_03: { mean: [0.627, 0.4, 0.222] }, damp_sand: { mean: [0.202, 0.114, 0.04] }, river_small_rocks: { mean: [0.19, 0.152, 0.105] },
  rough_linen: { mean: [0.284, 0.414, 0.617] }, hessian_230: { mean: [0.264, 0.191, 0.101] }, brown_leather: { colour: 'albedo', mean: [0.082, 0.027, 0.005] },
  rusty_metal_04: { mean: [0.102, 0.068, 0.049] }, bark_willow: { mean: [0.055, 0.037, 0.024] }, tree_bark_03: { mean: [0.277, 0.248, 0.144] },
};

export function createMaterials({ textures, eye }) {
  const file = (name, map) => { const { size = '4k', colour = 'diff' } = SCANS[name]; return `${textures}/${name}/${name}_${map === 'colour' ? colour : map}_${map === 'disp' ? size + '.png' : size + '.jpg'}`; };
  /** A scan laid over `position` with one tile every `tile` metres. */
  const scan = (g, name, position, tile, box = 0.3) => {
    const at = g.vec('MULTIPLY', position, [1 / tile, 1 / tile, 1 / tile]);
    return {
      height: g.sub(g.image(file(name, 'disp'), at, { raw: true, box }), 0.5),
      /** Mean `target`; `hue` keeps some of the scan's own colour, `contrast` its light and dark. */
      colour: (target, { hue = 0.35, contrast = 1 } = {}) => {
        const ratio = g.vec('DIVIDE', g.image(file(name, 'colour'), at, { box }), SCANS[name].mean), grey = g.luminance(ratio), flat = g.tint(g.combine(grey, grey, grey), ratio, hue);
        return g.scale(contrast === 1 ? flat : g.node('ShaderNodeGamma', {}, { 0: flat, 1: contrast }).outputs[0], target);
      },
    };
  };
  const sculpted = (g) => { const node = g.attribute('surface'), [ao, cavity, moss] = g.split(node.outputs.get('Color')); return { ao, cavity, moss, edge: g.range(0.56, 0.87, cavity), crevice: g.range(0.46, 0.13, cavity) }; };
  const facingUp = (g) => g.split(g.geometry('Normal'))[2], altitude = (g) => g.split(g.geometry('Position'))[2];
  /** Stone, roots and metal near the lake are dark and shiny up to the wave line. */
  const shore = (g, wobble) => g.smooth(1.15, 0.15, g.add(altitude(g), g.mul(g.sub(wobble, 0.5), 0.8)));

  /** Lays moss over a finished surface: cushions with their own relief, taller than what they grow on. */
  const mossOver = (g, p, surface, { moss, crevice }, base) => {
    const large = g.noise(p, 0.45, { detail: 5 }), fine = g.noise(p, 3.1, { detail: 6, roughness: 0.62 }), cushions = g.not(g.cells(p, 7.5, { feature: 'SMOOTH_F1', smoothness: 0.35 })), sprigs = g.noise(p, 85, { detail: 3, roughness: 0.7 });
    const reach = g.sum(moss, g.mul(g.sub(fine, 0.5), 0.75), g.mul(g.sub(large, 0.5), 0.4), g.mul(crevice, 0.12)), cover = g.smooth(0.47, 0.56, reach), thick = g.smooth(0.47, 0.85, reach);
    const lush = g.smooth(0.35, 0.7, g.sum(g.mul(large, 0.6), g.mul(fine, 0.4), g.mul(g.sub(cushions, 0.5), 0.2))), dead = g.smooth(0.6, 0.72, g.noise(p, 1.3, { detail: 5 }));
    let colour = g.tint([0.2, 0.185, 0.05], [0.09, 0.12, 0.024], lush); colour = g.tint(colour, [0.16, 0.115, 0.05], g.mul(dead, 0.7)); colour = g.scale(colour, g.range(0.25, 0.75, sprigs, 0.35, 1.5)); colour = g.scale(colour, g.range(0.1, 0.75, cushions, 0.55, 1.15));
    const relief = g.sum(g.mul(thick, 0.035), g.mul(cushions, g.mul(thick, 0.045)), g.mul(sprigs, 0.011));
    return { colour: g.tint(surface.colour, colour, cover), height: g.mix(surface.height, g.add(g.mul(surface.height, 0.3), relief), cover), roughness: g.mix(surface.roughness, 0.95, cover), cover };
  };
  const finish = (g, { colour, height, roughness }, extra = {}) => { g.surface(g.principled({ 'Base Color': colour, Roughness: roughness, Normal: g.bump(height, 1), 'Specular IOR Level': 0.35, 'Diffuse Roughness': 0.6, ...extra })); };

  /** Bone limestone: warm cream against cold grey, rain streaks, soot in the recesses, bleached and chipped edges, lichen. */
  const limestone = (name, { dark = 0 } = {}) => {
    const { material, g } = Graph.material(name), p = g.local(), marks = sculpted(g), { ao, edge, crevice } = marks, broad = g.noise(p, 0.16, { detail: 4 }), medium = g.noise(p, 1.4, { detail: 5, roughness: 0.6 }), grit = g.noise(p, 28, { detail: 4, roughness: 0.65 });
    const warm = scan(g, 'worn_rock_natural_01', p, 3.8), cool = scan(g, 'marble_cliff_05', g.vec('ADD', p, [1.7, 0.4, 2.9]), 5.2), pits = scan(g, 'rock_pitted_mossy', g.vec('ADD', p, [0.3, 1.1, 0.7]), 1.45), choice = g.smooth(0.42, 0.6, g.sum(g.mul(broad, 0.75), g.mul(medium, 0.25)));
    const cream = dark ? [0.25, 0.235, 0.21] : [0.52, 0.452, 0.35], grey = dark ? [0.165, 0.163, 0.158] : [0.375, 0.362, 0.335];
    let colour = g.tint(warm.colour(cream, { contrast: 1.15, hue: 0.4 }), cool.colour(grey, { contrast: 1.3 }), choice); colour = g.scale(colour, g.tint([1, 1, 1], pits.colour([1, 1, 1], { hue: 0.2, contrast: 1.2 }), 0.75));
    const [x, y, z] = g.split(p), run = g.noise(g.combine(g.mul(x, 1.9), g.mul(y, 1.9), g.mul(z, 0.09)), 1, { detail: 5, roughness: 0.6 }), wall = g.not(g.math('ABSOLUTE', facingUp(g)));
    colour = g.tint(colour, g.scale(colour, [0.36, 0.34, 0.31]), g.mul(g.smooth(0.5, 0.72, run), g.mul(wall, 0.8)));
    // Dust and soot gather where rain and wind do not reach.
    colour = g.tint(colour, [0.085, 0.068, 0.048], g.sat(g.sub(g.add(g.mul(crevice, 0.85), g.mul(g.not(ao), g.range(0.35, 0.65, medium, 0.15, 0.6))), g.mul(grit, 0.2))));
    const chipped = g.mul(edge, g.smooth(0.38, 0.6, g.sum(g.mul(medium, 0.6), g.mul(grit, 0.4)))); colour = g.tint(colour, dark ? [0.36, 0.34, 0.31] : [0.66, 0.6, 0.49], g.mul(chipped, 0.8));
    const spots = g.cells(g.vec('ADD', p, g.combine(g.mul(medium, 0.5), g.mul(grit, 0.06), 0)), 5.5), colony = g.smooth(0.5, 0.66, g.noise(p, 0.8, { detail: 3 })), crust = g.mul(g.smooth(0.34, 0.25, spots), g.mul(colony, g.not(crevice)));
    colour = g.tint(colour, g.tint(g.tint([0.47, 0.48, 0.4], [0.42, 0.27, 0.06], g.smooth(0.55, 0.6, g.noise(p, 1.9))), [0.12, 0.125, 0.11], g.smooth(0.12, 0.05, spots)), g.mul(crust, 0.75));
    const height = g.sum(g.mul(g.mix(warm.height, cool.height, choice), 0.22), g.mul(pits.height, 0.085), g.mul(grit, 0.004), g.mul(chipped, -0.012), g.mul(crust, 0.003));
    const wet = shore(g, medium), done = mossOver(g, p, { colour, height, roughness: g.mix(0.88, 0.7, chipped) }, marks); finish(g, { colour: g.scale(done.colour, g.mix(1, 0.4, wet)), height: done.height, roughness: g.mix(done.roughness, 0.25, wet) }); return material;
  };

  const bronze = () => {
    const { material, g } = Graph.material('bronze'), p = g.local(), marks = sculpted(g), { ao, edge, crevice } = marks, flakes = scan(g, 'rusty_metal_04', p, 1.3), fine = g.noise(p, 5, { detail: 6, roughness: 0.65 }), broad = g.noise(p, 0.5), grit = g.noise(p, 45, { detail: 3 });
    const [x, y, z] = g.split(p), run = g.noise(g.combine(g.mul(x, 4), g.mul(y, 4), g.mul(z, 0.25)), 1, { detail: 4 }), age = g.sum(g.mul(fine, 0.4), g.mul(broad, 0.35), g.mul(run, 0.35), g.mul(crevice, 0.5), g.mul(flakes.height, 0.25)), patina = g.sat(g.sub(g.smooth(0.39, 0.54, age), g.mul(edge, 0.9)));
    const metal = g.tint([0.36, 0.235, 0.125], [0.13, 0.083, 0.05], g.smooth(0.35, 0.65, fine)), verdigris = g.scale(g.tint([0.105, 0.215, 0.18], [0.27, 0.4, 0.335], g.smooth(0.35, 0.68, g.sum(g.mul(grit, 0.5), g.mul(fine, 0.5)))), g.range(0, 1, ao, 0.45, 1.05)), stained = g.scale(verdigris, g.tint([1, 1, 1], [0.3, 0.36, 0.42], g.smooth(0.45, 0.68, g.add(g.mul(run, 0.6), g.mul(broad, 0.4))))), dirty = g.tint(stained, [0.05, 0.036, 0.024], g.sat(g.add(g.mul(crevice, 0.8), g.mul(g.smooth(0.56, 0.7, run), 0.45))));
    const height = g.sum(g.mul(patina, 0.003), g.mul(g.mul(grit, patina), 0.0035), g.mul(g.cells(p, 13, { feature: 'SMOOTH_F1', smoothness: 0.5 }), 0.004), g.mul(g.noise(p, 3, { detail: 9, roughness: 0.72 }), 0.012), g.mul(flakes.height, 0.012)), done = mossOver(g, p, { colour: g.tint(metal, dirty, patina), height, roughness: g.mix(g.range(0.3, 0.7, fine, 0.24, 0.48), 0.88, patina) }, marks);
    finish(g, done, { Metallic: g.mul(g.not(patina), g.not(done.cover)), 'Specular IOR Level': 0.5 }); return material;
  };

  const fibrous = (name, { bark, tile, dark, light, stretch }) => {
    const { material, g } = Graph.material(name), p = g.local(), marks = sculpted(g), { ao, edge, crevice } = marks, layer = scan(g, bark, g.vec('MULTIPLY', p, stretch), tile), fine = g.noise(g.vec('MULTIPLY', p, [9, 9, 0.9]), 1, { detail: 5 }), broad = g.noise(p, 0.7);
    let colour = g.tint(layer.colour(dark, { contrast: 0.9 }), layer.colour(light, { contrast: 0.9 }), g.sat(g.sum(g.mul(edge, 0.6), g.mul(broad, 0.7), -0.1))); colour = g.scale(colour, g.range(0.2, 0.8, fine, 0.7, 1.3)); colour = g.tint(colour, [0.03, 0.022, 0.016], g.sat(g.add(g.mul(crevice, 0.8), g.mul(g.not(ao), 0.5))));
    finish(g, mossOver(g, p, { colour, height: g.sum(g.mul(layer.height, 0.05), g.mul(fine, 0.008)), roughness: 0.86 }, marks)); return material;
  };

  /** Stone that has not seen the light until now: ochre, sharp and dry. */
  const fresh = () => {
    const { material, g } = Graph.material('fresh stone'), p = g.local(), { ao, crevice } = sculpted(g), face = scan(g, 'marble_cliff_03', p, 3.1), pits = scan(g, 'rock_pitted_mossy', p, 1.1), grain = g.noise(p, 60, { detail: 3 });
    let colour = g.scale(g.tint(face.colour([0.64, 0.45, 0.27], { hue: 0.5, contrast: 0.7 }), pits.colour([0.72, 0.56, 0.37], { hue: 0.4, contrast: 0.7 }), 0.5), g.range(0, 1, ao, 0.6, 1)); colour = g.scale(colour, g.range(0.2, 0.8, grain, 0.85, 1.15)); colour = g.tint(colour, [0.27, 0.165, 0.09], g.mul(crevice, 0.65));
    finish(g, { colour, height: g.sum(g.mul(face.height, 0.12), g.mul(pits.height, 0.05), g.mul(grain, 0.003)), roughness: 0.94 }); return material;
  };

  const ground = () => {
    const { material, g } = Graph.material('ground'), world = g.geometry('Position'), [rock, sand, cover] = g.split(g.attribute('masks').outputs.get('Color')), wet = g.attribute('masks').outputs.get('Alpha'), [stony, cracked, bed] = g.split(g.attribute('more').outputs.get('Color')), dryness = g.attribute('more').outputs.get('Alpha'), turf = g.attribute('turf').outputs.get('Color');
    const flat = (name, tile, target, options) => { const layer = scan(g, name, world, tile, 0); return { height: layer.height, colour: layer.colour(target, { hue: 0.6, ...options }) }; };
    const path = flat('grass_path_2', 2.6, [0.142, 0.107, 0.07]), trail = flat('rocky_trail', 2.4, [0.165, 0.129, 0.09]), stones = flat('dry_ground_rocks', 2.9, [0.16, 0.117, 0.076]), mud = flat('mud_cracked_dry_03', 2.2, [0.195, 0.148, 0.1]), beach = flat('damp_sand', 2.1, [0.31, 0.245, 0.16]), pebbles = flat('river_small_rocks', 2.3, [0.2, 0.175, 0.135]);
    const over = (a, b, factor) => ({ colour: g.tint(a.colour, b.colour, factor), height: g.mix(a.height, b.height, factor) });
    const broad = g.noise(world, 0.05, { detail: 5 }), fine = g.noise(world, 11, { detail: 5, roughness: 0.65 }), away = g.vec('DISTANCE', world, eye);
    let soil = over(over(over(over(over(path, trail, g.smooth(0.25, 0.75, stony)), stones, dryness), mud, cracked), beach, sand), pebbles, bed); let colour = g.scale(soil.colour, g.range(0.3, 0.7, broad, 0.78, 1.18));
    // Under the meadow the earth is litter; past the last real blades it takes the meadow's own colour.
    const litter = g.scale(g.scale(turf, g.range(0.3, 0.7, fine, 0.35, 0.95)), g.range(60, 380, away, 1, 2.7)); // blades with the sun behind them glow; a flat colour has to say so colour = g.tint(colour, litter, g.mul(g.smooth(0.05, 0.5, cover), g.range(40, 260, away, 0.5, 0.96)));
    const beds = scan(g, 'marble_cliff_03', world, 31), blocks = scan(g, 'marble_cliff_05', world, 7.5), mass = scan(g, 'marble_cliff_03', world, 340), steep = g.not(facingUp(g)), scree = g.noise(world, 0.3, { detail: 6, roughness: 0.65 });
    let stone = g.tint(beds.colour([0.305, 0.268, 0.215], { hue: 0.4 }), mass.colour([0.33, 0.29, 0.23], { hue: 0.4 }), g.range(150, 900, away, 0.15, 0.8)); stone = g.scale(stone, g.tint([1, 1, 1], blocks.colour([1, 1, 1], { hue: 0.2 }), g.range(60, 500, away, 0.6, 0.15)));
    stone = g.tint(stone, [0.215, 0.185, 0.135], g.mul(g.smooth(0.45, 0.62, scree), g.smooth(0.55, 0.2, steep))); colour = g.tint(colour, stone, rock);
    // Under water the light has a way down and a way back up, and the silt in it gives a little of its own.
    const [deepRed, deepGreen, deepBlue] = [1.7, 0.6, 0.66].map((rate) => g.math('EXPONENT', g.mul(g.min(altitude(g), 0), rate)));
    const height = g.mix(g.sum(g.mul(soil.height, 0.02), g.mul(fine, 0.012)), g.sum(g.mul(beds.height, 0.9), g.mul(blocks.height, 0.35), g.mul(fine, 0.02)), rock), damp = g.sat(wet), shine = g.mul(g.smooth(0.86, 1, damp), g.smooth(0.09, 0.02, altitude(g)));
    colour = g.scale(colour, g.mix(1, 0.36, damp)); colour = g.vec('ADD', g.vec('MULTIPLY', colour, g.combine(deepRed, deepGreen, deepBlue)), g.vec('MULTIPLY', [0.016, 0.066, 0.06], g.combine(g.not(deepRed), g.not(deepGreen), g.not(deepBlue))));
    g.surface(g.principled({ 'Base Color': colour, Roughness: g.mix(g.mix(0.93, 0.78, damp), 0.12, g.mul(shine, g.smooth(-0.1, 0, altitude(g)))), Normal: g.bump(height, 1, g.mix(0.9, 0.25, shine)), 'Specular IOR Level': g.mix(0.22, 0.5, shine), 'Diffuse Roughness': 0.7 })); return material;
  };

  /** The lake's surface. Colour with depth is in the ground's material, so light needs no caustics to reach the bed. */
  const water = () => {
    const { material, g } = Graph.material('water'), p = g.geometry('Position'), away = g.vec('DISTANCE', p, eye), gusts = g.smooth(0.4, 0.62, g.noise(p, 0.035, { detail: 3 })), swell = g.noise(g.vec('MULTIPLY', p, [1, 1.7, 1]), 0.9, { detail: 3, distortion: 0.3 }), ripples = g.noise(g.vec('MULTIPLY', p, [1, 1.5, 1]), 5.5, { detail: 3 });
    const height = g.mul(g.add(g.mul(swell, 0.016), g.mul(ripples, 0.0028)), g.mix(0.25, 1, gusts)), normal = g.bump(height, 1), mirror = g.node('ShaderNodeBsdfGlossy', {}, { Color: [1, 1, 1], Roughness: g.range(5, 220, away, 0.01, 0.07), Normal: normal }).outputs[0], fresnel = g.node('ShaderNodeFresnel', {}, { IOR: 1.333, Normal: normal }).outputs[0];
    g.surface(g.blend(g.node('ShaderNodeBsdfTransparent').outputs[0], mirror, g.mul(fresnel, g.not(g.ray('Is Shadow Ray'))))); return material;
  };

  /** Leaves, blades and sprigs: light passes through. The colour comes with each instance. */
  const plant = (name, { gloss = 0.45, through = 0.5, root = 0.35, tip = 1.25, head } = {}) => {
    const { material, g } = Graph.material(name), tone = g.attribute('tint', 'INSTANCER').outputs.get('Color'), [along, , part] = g.split(g.attribute('blade').outputs.get('Color')), single = g.geometry('Random Per Island');
    let colour = g.scale(tone, g.range(0, 1, along, root, tip)); colour = g.scale(colour, g.range(0, 1, single, 0.68, 1.32)); if (head) colour = g.tint(colour, g.scale(g.tint(tone, head, 0.6), g.range(0, 1, single, 0.8, 1.2)), part);
    const front = g.principled({ 'Base Color': colour, Roughness: gloss, 'Specular IOR Level': 0.35 }), back = g.node('ShaderNodeBsdfTranslucent', {}, { Color: g.scale(colour, [1.15, 1.1, 0.8]) }).outputs[0];
    g.surface(g.blend(front, back, through)); return material;
  };
  const pebble = () => { const { material, g } = Graph.material('loose stone'), tone = g.attribute('tint', 'INSTANCER').outputs.get('Color'), p = g.local(), layer = scan(g, 'marble_cliff_05', p, 0.4), grit = g.noise(p, 40); g.surface(g.principled({ 'Base Color': g.scale(layer.colour([0.3, 0.265, 0.215], { hue: 0.3 }), tone), Roughness: 0.88, Normal: g.bump(g.sum(g.mul(layer.height, 0.012), g.mul(grit, 0.0015)), 1) })); return material; };

  // ---- The Ringer --------------------------------------------------------------------------------------------------------------
  /** Woven cloth. `position` is in the cloth's own space, so that the threads follow it. */
  const woven = (name, { scanName = 'rough_linen', tile = 0.32, colour: target, dirt = [0.2, 0.155, 0.1], soil = 0.35, sheen = 0.25, through = 0, uv = false, keep = 0.06, shaded = true, folds = 0.012 }) => {
    const { material, g } = Graph.material(name), p = uv ? g.uv() : g.attribute('rest').outputs.get('Vector'), layer = scan(g, scanName, p, tile, uv ? 0 : 0.2), broad = g.noise(p, 7, { detail: 5, roughness: 0.6 }), wear = g.noise(p, 30, { detail: 4 }), creases = g.noise(p, 16, { detail: 3, distortion: 1.4 });
    // Gathers hang from the shoulders and open towards the hem; on the figure they run with the limb.
    const [across, down] = uv ? g.split(p) : [null, null], hang = uv ? g.noise(g.combine(g.mul(across, 17), g.mul(down, 2.1), 0), 1, { detail: 2, distortion: 0.5 }) : g.noise(g.vec('MULTIPLY', p, [15, 15, 5]), 1, { detail: 2, distortion: 0.9 }), gathers = uv ? g.mul(hang, g.range(0, 0.35, down, 0.3, 1)) : hang;
    const threads = uv ? g.uv() : p, warp = g.math('SINE', g.mul(g.split(threads)[0], 2 * Math.PI * 520)), weft = g.math('SINE', g.mul(g.split(threads)[uv ? 1 : 2], 2 * Math.PI * 520)), weave = g.mul(warp, weft);
    let colour = g.scale(layer.colour(target, { hue: keep, contrast: 0.7 }), g.range(0.3, 0.7, broad, 0.72, 1.2)); colour = g.tint(colour, dirt, g.mul(g.smooth(0.55, 0.78, g.sum(g.mul(broad, 0.6), g.mul(wear, 0.4))), soil)); colour = g.scale(colour, g.range(-1, 1, weave, 0.86, 1.08));
    if (shaded) { const kept = g.luminance(g.attribute('Color').outputs.get('Color')); colour = g.scale(colour, g.range(0, 0.12, kept, 0.55, 1.05)); }
    const height = g.sum(g.mul(layer.height, 0.0011), g.mul(weave, 0.00016), g.mul(creases, 0.007), g.mul(gathers, folds)), normal = g.bump(height, 1), body = g.principled({ 'Base Color': colour, Roughness: 0.92, Normal: normal, 'Specular IOR Level': 0.2, 'Diffuse Roughness': 0.8, 'Sheen Weight': sheen, 'Sheen Roughness': 0.45, 'Sheen Tint': target.map((v) => Math.min(1, v * 1.4 + 0.25)) });
    g.surface(through ? g.blend(body, g.node('ShaderNodeBsdfTranslucent', {}, { Color: g.scale(colour, [1.1, 0.8, 0.7]), Normal: normal }).outputs[0], through) : body); return material;
  };
  const leather = (name, target) => { const { material, g } = Graph.material(name), p = g.attribute('rest').outputs.get('Vector'), layer = scan(g, 'brown_leather', p, 0.3, 0.3), scuffs = g.noise(p, 22, { detail: 6, roughness: 0.7 }), [, , up] = g.split(p); let colour = layer.colour(target, { hue: 0.3, contrast: 0.8 }); colour = g.tint(colour, [0.24, 0.185, 0.125], g.mul(g.smooth(0.48, 0.66, scuffs), g.range(0, 0.3, up, 0.75, 0.25))); g.surface(g.principled({ 'Base Color': colour, Roughness: g.range(0.3, 0.7, scuffs, 0.42, 0.75), Normal: g.bump(g.sum(g.mul(layer.height, 0.0018), g.mul(scuffs, 0.0025)), 1) })); return material; };
  const skin = () => { const { material, g } = Graph.material('skin'), p = g.attribute('rest').outputs.get('Vector'), blotches = g.noise(p, 40, { detail: 5 }), pores = g.noise(p, 600); g.surface(g.principled({ 'Base Color': g.tint([0.34, 0.185, 0.12], [0.42, 0.25, 0.17], g.smooth(0.35, 0.65, blotches)), Roughness: 0.5, 'Subsurface Weight': 0.12, 'Subsurface Radius': [1, 0.35, 0.2], 'Subsurface Scale': 0.004, Normal: g.bump(g.add(g.mul(pores, 0.0002), g.mul(blotches, 0.001)), 1) })); return material; };
  const plain = (name, inputs) => { const { material, g } = Graph.material(name); g.surface(g.principled(inputs)); return material; };
  const hook = () => { const { material, g } = Graph.material('hook'), p = g.attribute('rest').outputs.get('Vector'), wear = g.noise(p, 35, { detail: 6, roughness: 0.65 }), scratches = g.noise(g.vec('MULTIPLY', p, [260, 260, 30]), 1, { detail: 2 }), kept = g.luminance(g.attribute('Color').outputs.get('Color')), rubbed = g.sat(g.add(g.smooth(0.05, 0.15, kept), g.mul(g.sub(wear, 0.5), 1.4))); g.surface(g.principled({ 'Base Color': g.tint([0.06, 0.05, 0.036], [0.52, 0.33, 0.14], rubbed), Metallic: g.mix(0.6, 1, rubbed), Roughness: g.sum(g.mix(0.62, 0.27, rubbed), g.mul(g.sub(scratches, 0.5), 0.2)), Normal: g.bump(g.sum(g.mul(wear, 0.0022), g.mul(scratches, 0.0003)), 1) })); return material; };

  const VERMILION = [0.7, 0.078, 0.022];
  const make = {
    limestone: () => limestone('limestone'), bronze, root: () => fibrous('root', { bark: 'bark_willow', tile: 1.6, dark: [0.075, 0.056, 0.042], light: [0.2, 0.155, 0.11], stretch: [1, 1, 1] }), wood: () => fibrous('wood', { bark: 'tree_bark_03', tile: 1.5, dark: [0.11, 0.083, 0.06], light: [0.3, 0.25, 0.19], stretch: [1, 1, 0.5] }), fresh, rock: () => limestone('dark rock', { dark: 1 }), ground, water,
    grass: () => plant('grass', { head: [0.31, 0.255, 0.155] }), turf: () => plant('turf', { root: 0.5, tip: 1.15 }), sprig: () => plant('moss sprig', { gloss: 0.7, through: 0.35, root: 0.4, tip: 1.5 }), pebble,
    tunic: () => woven('tunic', { colour: [0.07, 0.071, 0.078], scanName: 'hessian_230', tile: 0.3, keep: 0.1, soil: 0.5 }), wrap: () => woven('wrap', { colour: [0.4, 0.335, 0.235], scanName: 'hessian_230', tile: 0.22, keep: 0.25 }), sash: () => woven('sash', { colour: [0.4, 0.034, 0.014] }), hood: () => woven('hood', { colour: VERMILION, soil: 0.18, sheen: 0.35 }),
    bone: () => plain('bone', { 'Base Color': [0.72, 0.64, 0.5], Roughness: 0.5, 'Subsurface Weight': 0.15, 'Subsurface Scale': 0.004 }), slit: () => plain('slit', { 'Base Color': [0.004, 0.004, 0.005], Roughness: 0.6 }), boot: () => leather('boot', [0.085, 0.052, 0.03]), trouser: () => woven('trouser', { colour: [0.105, 0.074, 0.05], tile: 0.4, soil: 0.45 }), skin, sole: () => leather('sole', [0.035, 0.024, 0.017]), hook,
    mantle: () => woven('mantle', { colour: VERMILION, tile: 0.36, uv: true, through: 0.3, soil: 0.16, sheen: 0.35, shaded: false, folds: 0.085 }), ribbon: () => woven('ribbon', { colour: [0.7, 0.075, 0.021], tile: 0.4, uv: true, through: 0.4, soil: 0.1, shaded: false }),
    rope: () => plain('rope', { 'Base Color': [0.2, 0.145, 0.09], Roughness: 0.9 }), bird: () => plain('bird', { 'Base Color': [0.34, 0.3, 0.24], Roughness: 0.7 }), hare: () => plain('hare', { 'Base Color': [0.2, 0.145, 0.09], Roughness: 0.9, 'Sheen Weight': 0.4 }),
    fish: () => plain('fish', { 'Base Color': [0.16, 0.17, 0.16], Roughness: 0.3, Metallic: 0.3 }),
    /** Moss that hangs from the creature in long beards. */
    beard: () => { const { material, g } = Graph.material('beard moss'), single = g.geometry('Random Per Island'), colour = g.tint([0.17, 0.155, 0.055], [0.085, 0.1, 0.03], single); g.surface(g.blend(g.principled({ 'Base Color': colour, Roughness: 0.8 }), g.node('ShaderNodeBsdfTranslucent', {}, { Color: g.scale(colour, [1.3, 1.25, 0.8]) }).outputs[0], 0.4)); return material; },
    leaf: () => { const { material, g } = Graph.material('leaf'), single = g.geometry('Random Per Island'), colour = g.tint(g.tint([0.085, 0.1, 0.03], [0.21, 0.16, 0.05], single), [0.04, 0.052, 0.018], g.smooth(0.5, 0.2, single)); g.surface(g.blend(g.principled({ 'Base Color': colour, Roughness: 0.5 }), g.node('ShaderNodeBsdfTranslucent', {}, { Color: g.scale(colour, [1.5, 1.4, 0.7]) }).outputs[0], 0.45)); return material; },
  };
  const built = new Map();
  return (name) => { if (!built.has(name)) { if (!make[name]) throw new Error(`no material ${name}`); built.set(name, make[name]()); } return built.get(name); };
}
