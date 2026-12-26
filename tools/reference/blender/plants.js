/** Grass and moss as real leaves. Shapes are Z up and lean along +X; `blade` holds (along the leaf, across it, seed head or not). */

/** Mulberry32. */
export function random(seed) {
  let state = seed >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const shape = () => {
  const positions = [], index = [], blade = [];
  /** A ribbon through `spine`, folded a little along its middle. */
  const strip = (spine, side, width, part, from = 0, to = 1) => {
    const base = positions.length / 3, last = spine.length - 1;
    spine.forEach((p, i) => {
      const along = i / last, half = 0.5 * width * (part ? Math.sin(Math.PI * Math.min(0.97, along + 0.12)) : (1 - along ** 2.2) * Math.min(1, 0.6 + along * 3)), fold = half * 0.35;
      for (const s of [-1, 1]) { positions.push(p[0] + side[0] * half * s, p[1] + side[1] * half * s, p[2] + side[2] * half * s + (part ? 0 : fold)); blade.push(from + (to - from) * along, s * 0.5 + 0.5, part, 1); }
      if (i < last) { const a = base + i * 2; index.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    });
  };
  return { strip, done: () => ({ positions: new Float32Array(positions), index: new Int32Array(index), blade: new Float32Array(blade) }) };
};

/** One tuft, about `height` tall. Most leaves arch over with the wind; a few stiff stalks carry seed heads. */
export function grassTuft(next, { blades, spread, width, heads, height = 1, segments = 6, splay = 0.55 }) {
  const { strip, done } = shape();
  for (let n = 0; n < blades; n++) {
    const turn = next() * 2 * Math.PI, out = Math.sqrt(next()) * spread, stalk = next() < heads, tall = height * (stalk ? 0.82 + 0.3 * next() : 0.42 + 0.5 * next()), root = [Math.cos(turn) * out, Math.sin(turn) * out, -0.02], heading = turn + (next() - 0.5) * 1.6, lean = (stalk ? 0.12 : 0.16 + splay * next()) * tall, wind = (stalk ? 0.16 : 0.24) * tall * (0.5 + next()), droop = stalk ? 0.03 : 0.1 + 0.34 * next();
    const at = (t) => [root[0] + Math.cos(heading) * lean * t ** 1.6 + wind * t * t, root[1] + Math.sin(heading) * lean * t ** 1.6, root[2] + tall * (t - droop * t ** 3)], spine = Array.from({ length: segments + 1 }, (_, i) => at(i / segments)), twist = heading + Math.PI / 2 + (next() - 0.5) * 1.4, side = [Math.cos(twist), Math.sin(twist), 0];
    strip(spine, side, width * (stalk ? 0.45 : 0.7 + 0.7 * next()), 0);
    if (!stalk) continue;
    // A loose panicle: grains on alternating sides of the last fifth of the stalk.
    const grains = segments > 4 ? 13 : 5; for (let k = 0; k < grains; k++) { const t = 0.8 + 0.2 * (k / (grains - 1)), p = at(t), around = k * 2.4 + next(), long = height * (0.018 + 0.014 * next()) * (segments > 4 ? 1 : 1.9), reach = 0.4; const q = [p[0] + Math.cos(around) * long * reach + long * 0.25, p[1] + Math.sin(around) * long * reach, p[2] + long * 0.85]; strip([p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], q], [Math.cos(around + 1.57), Math.sin(around + 1.57), 0], width * 0.62, 1, 0.85, 1); }
  }
  return done();
}

/** A pinch of moss some three centimetres wide: upright shoots with short leaves. */
export function mossSprig(next) {
  const { strip, done } = shape();
  for (let n = 0; n < 9; n++) {
    const turn = next() * 2 * Math.PI, out = Math.sqrt(next()) * 0.017, tall = 0.012 + 0.016 * next(), root = [Math.cos(turn) * out, Math.sin(turn) * out, -0.004], lean = 0.006 * next();
    for (let k = 0; k < 6; k++) { const around = k * 2.1 + next(), t = 0.25 + 0.75 * (k / 5), p = [root[0] + Math.cos(turn) * lean * t, root[1] + Math.sin(turn) * lean * t, root[2] + tall * t], long = 0.0075 * (1.15 - 0.6 * t); strip([p, [p[0] + Math.cos(around) * long * 0.6, p[1] + Math.sin(around) * long * 0.6, p[2] + long * 0.55], [p[0] + Math.cos(around) * long, p[1] + Math.sin(around) * long, p[2] + long * 0.75]], [-Math.sin(around), Math.cos(around), 0], 0.0032, 0, t * 0.6, Math.min(1, t * 0.6 + 0.4)); }
  }
  return done();
}
