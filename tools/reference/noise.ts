/** The noise of src/render/glsl.ts on the CPU, so that patterns made here fall where the game's shaders put them. */
export type Vec3 = [number, number, number];

const fract = (x: number) => x - Math.floor(x);
const hash = (x: number, y: number) => {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a; const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d; return fract((a + b) * c);
};

export function createNoise() {
  const valueNoise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1); return (a + (b - a) * f) * (1 - g) + (c + (d - c) * f) * g;
  };
  const fbm = (x: number, y: number) => {
    let sum = 0, share = 0.5;
    for (let i = 0; i < 4; i++) { sum += share * valueNoise(x, y); [x, y] = [1.6 * x - 1.2 * y + 7.1, 1.2 * x + 1.6 * y + 7.1]; share *= 0.5; }
    return sum / 0.9375;
  };
  return { valueNoise, fbm };
}

/** Mulberry32: small, fast and the same on every run. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
