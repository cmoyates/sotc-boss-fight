/** Small animals as lofts and sheets. +Z is forward, +Y up, +X left, the convention of the simulation. Metres. */
import { BufferAttribute, InstancedBufferGeometry, Sphere, Vector3 } from 'three';

/** `aPart`: part id, then 0..1 along and across a sheet, then its side (+1 left, -1 right). */
export const BirdPart = { body: 0, wing: 1, tail: 2, leg: 3 } as const;
export const InsectPart = { body: 0, foreWing: 1, hindWing: 2 } as const;
export const FishPart = { body: 0, fin: 1 } as const;

type Station = [z: number, halfWidth: number, halfHeight: number, centreY: number];

class MeshBuilder {
  readonly positions: number[] = []; readonly parts: number[] = []; readonly indices: number[] = [];

  /** Closed tube through elliptical stations, given front to back, resampled smoothly. */
  loft(part: number, stations: Station[], rows: number, sides: number): void {
    const start = this.positions.length / 3, last = stations.length - 1;
    for (let j = 0; j <= rows; j++) {
      const at = (j / rows) * last, i = Math.min(last - 1, Math.floor(at)), t = at - i;
      const [z, width, height, y] = [0, 1, 2, 3].map((k) => {
        const a = stations[Math.max(0, i - 1)]![k]!, b = stations[i]![k]!, c = stations[i + 1]![k]!, d = stations[Math.min(last, i + 2)]![k]!;
        return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      }) as Station;
      for (let k = 0; k < sides; k++) { const angle = (k / sides) * Math.PI * 2; this.positions.push(Math.sin(angle) * Math.max(width, 4e-4), y + Math.cos(angle) * Math.max(height, 4e-4), z); this.parts.push(part, j / rows, k / sides, 0); }
    }
    for (let j = 0; j < rows; j++) for (let k = 0; k < sides; k++) {
      const a = start + j * sides + k, b = start + j * sides + ((k + 1) % sides); this.indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }

  /** Thin sheet, front face up, on one side of the body. `at` maps along 0..1 (root to tip) and across 0..1 (leading to trailing edge). */
  sheet(part: number, side: number, rows: number, columns: number, at: (along: number, across: number) => [number, number, number]): void {
    const start = this.positions.length / 3;
    for (let j = 0; j <= rows; j++) for (let k = 0; k <= columns; k++) { const [x, y, z] = at(j / rows, k / columns); this.positions.push(x * side, y, z); this.parts.push(part, j / rows, k / columns, side); }
    for (let j = 0; j < rows; j++) for (let k = 0; k < columns; k++) {
      const a = start + j * (columns + 1) + k, b = a + columns + 1;
      if (side > 0) this.indices.push(a, b, a + 1, a + 1, b, b + 1); else this.indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  /** Tapered round limb from a to b. */
  limb(part: number, side: number, a: Vector3, b: Vector3, radiusA: number, radiusB: number, sides = 6): void {
    const start = this.positions.length / 3, axis = b.clone().sub(a).normalize(), u = new Vector3(axis.y, -axis.x, 0.3).cross(axis).normalize(), v = axis.clone().cross(u);
    for (const [end, radius] of [[a, radiusA], [b, radiusB]] as const) for (let k = 0; k < sides; k++) {
      const angle = (k / sides) * Math.PI * 2, p = end.clone().addScaledVector(u, Math.cos(angle) * radius).addScaledVector(v, Math.sin(angle) * radius); this.positions.push(p.x, p.y, p.z); this.parts.push(part, end === a ? 0 : 1, 0, side);
    }
    for (let k = 0; k < sides; k++) { const p = start + k, q = start + ((k + 1) % sides); this.indices.push(p, q, p + sides, q, q + sides, p + sides); }
  }

  build(): InstancedBufferGeometry {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3)); geometry.setAttribute('aPart', new BufferAttribute(new Float32Array(this.parts), 4)); geometry.setIndex(this.indices);
    geometry.computeVertexNormals(); geometry.boundingSphere = new Sphere(new Vector3(), 1e6); geometry.instanceCount = 0;
    return geometry;
  }
}

/** Piecewise linear lookup in rows of [x, value, value ...], smoothed at the knots. */
function profile(rows: number[][], x: number): number[] {
  let i = 0; while (i < rows.length - 2 && x > rows[i + 1]![0]!) i++;
  const a = rows[i]!, b = rows[i + 1]!, t = Math.min(1, Math.max(0, (x - a[0]!) / (b[0]! - a[0]!))), s = t + (t * t * (3 - 2 * t) - t) * 0.35;
  return a.slice(1).map((value, k) => value + (b[k + 1]! - value) * s);
}

/** Outline of a long, wrist-bent sea-bird's wing: distance from the shoulder, leading edge, trailing edge. */
const WING = [[0, 0.08, -0.105], [0.1, 0.108, -0.09], [0.2, 0.135, -0.07], [0.29, 0.15, -0.03], [0.38, 0.132, -0.028], [0.48, 0.09, -0.056], [0.58, 0.02, -0.098], [0.65, -0.062, -0.14], [0.7, -0.142, -0.168]];
export const WING_ROOT = 0.032;

export function birdGeometry(): InstancedBufferGeometry {
  const mesh = new MeshBuilder();
  mesh.loft(BirdPart.body, [
    [0.318, 0.001, 0.001, 0.036], [0.300, 0.0045, 0.006, 0.040], [0.268, 0.0075, 0.0105, 0.045], [0.238, 0.013, 0.016, 0.050], [0.218, 0.027, 0.029, 0.054], [0.190, 0.0355, 0.0385, 0.057],
    [0.160, 0.0355, 0.0395, 0.052], [0.128, 0.036, 0.042, 0.036], [0.090, 0.052, 0.056, 0.016], [0.045, 0.067, 0.069, 0.003], [-0.005, 0.071, 0.070, 0.000], [-0.06, 0.063, 0.060, 0.004],
    [-0.115, 0.046, 0.043, 0.010], [-0.165, 0.028, 0.025, 0.016], [-0.205, 0.013, 0.011, 0.020], [-0.225, 0.004, 0.003, 0.021],
  ], 34, 16);
  for (const side of [1, -1]) {
    mesh.sheet(BirdPart.wing, side, 22, 6, (along, across) => {
      const span = along * 0.7, [leading, trailing] = profile(WING, span) as [number, number];
      return [WING_ROOT + span, 0.016 * (1 - (across * 1.7 - 0.6) ** 2) * (1 - along * 0.8), leading + (trailing - leading) * across];
    });
    // Legs with a splayed foot: shank, then three toes.
    const hip = new Vector3(0.026 * side, -0.045, -0.018), ankle = new Vector3(0.028 * side, -0.163, 0.0);
    mesh.limb(BirdPart.leg, side, hip, ankle, 0.0085, 0.0042);
    for (const spread of [-0.5, 0, 0.5]) mesh.limb(BirdPart.leg, side, ankle, new Vector3(ankle.x + Math.sin(spread) * 0.045, -0.169, 0.045 * Math.cos(spread)), 0.0042, 0.002, 4);
  }
  // Tail: a shallow fork, one sheet over both sides.
  for (const side of [1, -1]) mesh.sheet(BirdPart.tail, side, 4, 5, (along, across) => { const length = 0.17 + 0.045 * along; return [along * (0.026 + 0.05 * across), 0.018 - 0.006 * along * along, -0.15 - across * length]; });
  return mesh.build();
}

/** Unit-length body and four wings; the shader gives each species its proportions. */
export function insectGeometry(): InstancedBufferGeometry {
  const mesh = new MeshBuilder();
  mesh.loft(InsectPart.body, [[0.5, 0.2, 0.2, 0], [0.44, 0.75, 0.75, 0], [0.32, 0.8, 0.8, 0], [0.22, 1, 1, 0], [0.05, 0.95, 0.95, 0], [-0.15, 0.6, 0.6, 0], [-0.35, 0.5, 0.5, 0], [-0.5, 0.15, 0.15, 0]], 14, 7);
  for (const side of [1, -1]) for (const part of [InsectPart.foreWing, InsectPart.hindWing]) mesh.sheet(part, side, 4, 3, (along, across) => [along, 0, 0.5 - across]);
  return mesh.build();
}

/** Unit length, nose at +0.5. */
export function fishGeometry(): InstancedBufferGeometry {
  const mesh = new MeshBuilder();
  mesh.loft(FishPart.body, [[0.5, 0.006, 0.006, 0], [0.46, 0.028, 0.035, 0], [0.36, 0.052, 0.078, 0], [0.2, 0.062, 0.104, 0.004], [0.02, 0.054, 0.1, 0.004], [-0.16, 0.034, 0.066, 0.002], [-0.3, 0.016, 0.032, 0], [-0.37, 0.007, 0.024, 0]], 20, 12);
  const fin = (rows: number, columns: number, at: (along: number, across: number) => [number, number, number]) => mesh.sheet(FishPart.fin, 1, rows, columns, at);
  fin(5, 4, (along, across) => { const y = along * 2 - 1; return [0, y * (0.024 + across * 0.12), -0.35 - across * (0.09 + 0.085 * Math.abs(y))]; });
  fin(2, 4, (along, across) => [0, 0.09 + along * 0.075 * Math.sin(Math.PI * Math.min(1, across + 0.18)), 0.12 - across * 0.24 - along * 0.05]);
  fin(2, 3, (along, across) => [0.05 + along * 0.09, -0.045 - along * 0.05, 0.24 - across * 0.07 - along * 0.08]);
  mesh.sheet(FishPart.fin, -1, 2, 3, (along, across) => [0.05 + along * 0.09, -0.045 - along * 0.05, 0.24 - across * 0.07 - along * 0.08]);
  return mesh.build();
}
