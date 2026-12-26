/**
 * Piece geometry and the matching collision shapes.
 *
 * Every shape is centred on its centre of mass with its principal axes along X, Y and Z, so the inertia tensor stays
 * diagonal under any per-axis scale. Physics sees only contact points, face planes and second moments.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { Random } from './random';

export const MAX_POINTS = 14;
export const MAX_PLANES = 16;
const STONE = 6, EARTH = 1;

type Vec = [number, number, number];
/** Convex polyhedron. Loops run counter-clockwise seen from outside. */
interface Polyhedron { vertices: Vec[]; faces: number[][] }

export interface PieceShape {
  readonly key: string;
  readonly geometry: BufferGeometry;
  /** Full size of the unscaled piece along its own axes. scale = wanted size / extent. */
  readonly extent: Vec;
  readonly volume: number;
  /** Mean of x2, y2, z2 over the volume. */
  readonly moments: Vec;
  /** xyz triples, at most MAX_POINTS. */
  readonly points: Float64Array;
  /** nx, ny, nz, d with n.x <= d inside; at most MAX_PLANES. */
  readonly planes: Float64Array;
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec, s = 1): Vec => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mean = (list: Vec[]): Vec => {
  const m: Vec = [0, 0, 0];
  for (const p of list) { m[0] += p[0] / list.length; m[1] += p[1] / list.length; m[2] += p[2] / list.length; }
  return m;
};

// ------------------------------------------------------------------ polyhedra

function boxPolyhedron(hx: number, hy: number, hz: number): Polyhedron {
  const vertices: Vec[] = [];
  for (let i = 0; i < 8; i++) vertices.push([i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? hz : -hz]);
  return { vertices, faces: [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]] };
}

function faceNormal(p: Polyhedron, loop: number[]): Vec {
  // Newell's method: stable for slightly non-planar loops.
  const n: Vec = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const a = p.vertices[loop[i]!]!, b = p.vertices[loop[(i + 1) % loop.length]!]!;
    n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return unit(n);
}

/** Keeps the part with n.x <= d. */
function cut(p: Polyhedron, n: Vec, d: number): Polyhedron {
  const vertices: Vec[] = [], lookup = new Map<string, number>();
  const put = (v: Vec): number => {
    const key = v.map((x) => Math.round(x * 1e5)).join();
    let id = lookup.get(key);
    if (id === undefined) { id = vertices.length; vertices.push(v); lookup.set(key, id); }
    return id;
  };
  const faces: number[][] = [], rim = new Set<number>();
  for (const loop of p.faces) {
    const out: number[] = [];
    for (let i = 0; i < loop.length; i++) {
      const a = p.vertices[loop[i]!]!, b = p.vertices[loop[(i + 1) % loop.length]!]!;
      const da = dot(a, n) - d, db = dot(b, n) - d;
      if (da <= 0) { const id = put(a); if (out[out.length - 1] !== id) out.push(id); if (da > -1e-9) rim.add(id); }
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const id = put(add(a, sub(b, a), da / (da - db)));
        if (out[out.length - 1] !== id) out.push(id);
        rim.add(id);
      }
    }
    if (out[0] === out[out.length - 1]) out.pop();
    if (out.length >= 3) faces.push(out);
  }
  if (rim.size >= 3) {
    const ids = [...rim], centre = mean(ids.map((i) => vertices[i]!));
    const u = unit(sub(vertices[ids[0]!]!, centre)), v = cross(n, u);
    const angle = (i: number) => { const r = sub(vertices[i]!, centre); return Math.atan2(dot(r, v), dot(r, u)); };
    faces.push(ids.sort((a, b) => angle(a) - angle(b)));
  }
  return { vertices, faces };
}

function solidMoments(p: Polyhedron): { volume: number; centre: Vec; second: number[][] } {
  let volume = 0; const centre: Vec = [0, 0, 0];
  const second = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const loop of p.faces) for (let i = 1; i + 1 < loop.length; i++) {
    const t = [p.vertices[loop[0]!]!, p.vertices[loop[i]!]!, p.vertices[loop[i + 1]!]!];
    const det = dot(t[0]!, cross(t[1]!, t[2]!));
    volume += det / 6;
    for (let r = 0; r < 3; r++) {
      const sr = t[0]![r]! + t[1]![r]! + t[2]![r]!;
      centre[r]! += (det / 24) * sr;
      for (let c = 0; c < 3; c++) {
        const sc = t[0]![c]! + t[1]![c]! + t[2]![c]!;
        second[r]![c]! += (det / 120) * (sr * sc + t[0]![r]! * t[0]![c]! + t[1]![r]! * t[1]![c]! + t[2]![r]! * t[2]![c]!);
      }
    }
  }
  for (let r = 0; r < 3; r++) centre[r]! /= volume;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) second[r]![c] = second[r]![c]! / volume - centre[r]! * centre[c]!;
  return { volume, centre, second };
}

/** Jacobi eigenvectors of a symmetric 3x3, returned as rows of a proper rotation. */
function principalAxes(input: number[][]): Vec[] {
  const m = input.map((row) => [...row]), axes: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
    if (Math.abs(m[p]![q]!) < 1e-14) continue;
    const theta = 0.5 * Math.atan2(2 * m[p]![q]!, m[q]![q]! - m[p]![p]!), c = Math.cos(theta), s = Math.sin(theta);
    for (let k = 0; k < 3; k++) { const a = m[k]![p]!, b = m[k]![q]!; m[k]![p] = c * a - s * b; m[k]![q] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = m[p]![k]!, b = m[q]![k]!; m[p]![k] = c * a - s * b; m[q]![k] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = axes[p]![k]!, b = axes[q]![k]!; axes[p]![k] = c * a - s * b; axes[q]![k] = s * a + c * b; }
  }
  const [x, y] = axes as Vec[];
  return [unit(x!), unit(y!), unit(cross(x!, y!))];
}

// ------------------------------------------------------------------ worn render mesh

interface MeshBuild { positions: number[]; normals: number[]; surface: number[]; indices: number[] }
const byte = (x: number): number => Math.max(0, Math.min(255, Math.round(x * 255)));

function finish(build: MeshBuild): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(build.positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(build.normals), 3));
  geometry.setAttribute('surface', new BufferAttribute(new Uint8Array(build.surface), 4, true));
  geometry.setIndex(new BufferAttribute(new Uint16Array(build.indices), 1));
  geometry.computeBoundingSphere(); geometry.computeBoundingBox();
  return geometry;
}

interface Finish { bevel: number; wear: number; material: number; /** Faces that were old outer surface and may carry moss. */ mossyFaces: number }

/**
 * Chamfers every edge. Vertices keep the normal of their face, so the chamfer shades as a rounded, worn edge; the
 * middle of each edge is bitten back by a random amount, which reads as chips. Also returns rounded corner points.
 */
function wornMesh(p: Polyhedron, look: Finish, random: Random): { geometry: BufferGeometry; corners: Vec[] } {
  const build: MeshBuild = { positions: [], normals: [], surface: [], indices: [] };
  const put = (v: Vec, n: Vec, ao: number, cavity: number, moss: number): number => {
    build.positions.push(...v); build.normals.push(...unit(n));
    build.surface.push(byte(ao), byte(cavity), byte(moss), look.material);
    return build.positions.length / 3 - 1;
  };
  const normals = p.faces.map((loop) => faceNormal(p, loop));
  const cornerId = new Map<string, number>(), middleId = new Map<string, number>(), owner = new Map<string, number>();
  const cornerAt = new Map<string, Vec>();
  p.faces.forEach((loop, f) => {
    const n = normals[f]!, count = loop.length, at = (i: number) => p.vertices[loop[(i + count) % count]!]!;
    const inward = loop.map((_, i) => cross(n, unit(sub(at(i + 1), at(i)))));
    const centre = mean(loop.map((_, i) => at(i)));
    const reach = Math.min(...inward.map((m, i) => dot(m, sub(centre, at(i)))));
    const bevel = Math.min(look.bevel, reach * 0.4);
    const mossy = f < look.mossyFaces;
    const moss = () => (mossy ? random.range(0.25, 0.7) : 0);
    const ring: number[] = [];
    for (let i = 0; i < count; i++) {
      const before = inward[(i + count - 1) % count]!, after = inward[i]!;
      const corner = add(at(i), add(before, after), bevel / (1 + dot(before, after)));
      const tilt = add(n, unit(sub(corner, centre)), 0.22);
      const id = put(corner, tilt, 1, 0.78, moss());
      cornerId.set(`${f}:${loop[i]}`, id); cornerAt.set(`${f}:${loop[i]}`, corner);
      ring.push(id);
      const bite = bevel * look.wear * random.next();
      const next = at(i + 1), middle = add(add(at(i), sub(next, at(i)), random.range(0.38, 0.62)), after, bevel + bite);
      const middleVertex = put(middle, add(n, after, -0.22), 0.97, 0.72 - 0.25 * (bite / look.bevel), moss());
      middleId.set(`${loop[i]}>${loop[(i + 1) % count]}`, middleVertex);
      owner.set(`${loop[i]}>${loop[(i + 1) % count]}`, f);
      ring.push(middleVertex);
    }
    // A slightly sunken centre breaks the perfect plane under grazing light.
    const hub = put(add(centre, n, -look.bevel * random.range(0.05, 0.45)), n, 0.9, 0.44, moss());
    for (let i = 0; i < ring.length; i++) build.indices.push(hub, ring[i]!, ring[(i + 1) % ring.length]!);
  });
  const around = new Map<number, Map<number, number>>();
  for (const [edge, f] of owner) {
    const [a, b] = edge.split('>').map(Number) as [number, number], g = owner.get(`${b}>${a}`);
    if (g === undefined) throw new Error('open polyhedron');
    if (!around.has(a)) around.set(a, new Map());
    around.get(a)!.set(g, f);
    if (a > b) continue;
    const fa = cornerId.get(`${f}:${a}`)!, fb = cornerId.get(`${f}:${b}`)!, fm = middleId.get(edge)!;
    const ga = cornerId.get(`${g}:${a}`)!, gb = cornerId.get(`${g}:${b}`)!, gm = middleId.get(`${b}>${a}`)!;
    build.indices.push(fm, fa, ga, fm, ga, gm, fb, fm, gm, fb, gm, gb);
  }
  const corners: Vec[] = [];
  for (const [vertex, next] of around) {
    const start = next.keys().next().value!, loop = [start];
    for (let f = next.get(start)!; f !== start; f = next.get(f)!) loop.push(f);
    const ids = loop.map((f) => cornerId.get(`${f}:${vertex}`)!);
    for (let i = 1; i + 1 < ids.length; i++) build.indices.push(ids[0]!, ids[i]!, ids[i + 1]!);
    corners.push(mean(loop.map((f) => cornerAt.get(`${f}:${vertex}`)!)));
  }
  return { geometry: finish(build), corners };
}

/** Farthest-point subset, so few points still span the hull. */
function pickSpread(points: Vec[], limit: number): Vec[] {
  if (points.length <= limit) return points;
  const far = (p: Vec) => Math.hypot(...p);
  const chosen = [points.reduce((a, b) => (far(b) > far(a) ? b : a))];
  while (chosen.length < limit) {
    let best = points[0]!, bestGap = -1;
    for (const p of points) {
      const gap = Math.min(...chosen.map((c) => Math.hypot(...sub(c, p))));
      if (gap > bestGap) { bestGap = gap; best = p; }
    }
    chosen.push(best);
  }
  return chosen;
}

function makeShape(key: string, source: Polyhedron, look: Finish, random: Random, align: boolean): PieceShape {
  const moments = solidMoments(source);
  const axes: Vec[] = align ? principalAxes(moments.second) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const local = (v: Vec): Vec => { const r = sub(v, moments.centre); return [dot(axes[0]!, r), dot(axes[1]!, r), dot(axes[2]!, r)]; };
  const p: Polyhedron = { vertices: source.vertices.map(local), faces: source.faces };
  const { geometry, corners } = wornMesh(p, look, random);
  const second = axes.map((a) => {
    let sum = 0;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) sum += a[r]! * a[c]! * moments.second[r]![c]!;
    return sum;
  }) as Vec;
  const box = geometry.boundingBox!;
  const planes = p.faces.flatMap((loop) => { const n = faceNormal(p, loop); return [...n, dot(n, p.vertices[loop[0]!]!)]; });
  return {
    key, geometry, volume: moments.volume, moments: second,
    extent: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
    points: new Float64Array(pickSpread(corners, MAX_POINTS).flat()), planes: new Float64Array(planes),
  };
}

function fracturedShape(key: string, seed: number, look: Finish): PieceShape {
  for (let attempt = 0; attempt < 400; attempt++) {
    const random = new Random(seed * 7919 + attempt * 104729);
    let p = boxPolyhedron(0.5, random.range(0.3, 0.46), random.range(0.26, 0.42));
    const cuts = 4 + random.integer(4);
    for (let i = 0; i < cuts; i++) {
      const n = unit([random.signed(), random.signed(), random.signed()]);
      const support = Math.max(...p.vertices.map((v) => dot(v, n)));
      p = cut(p, n, support * random.range(0.6, 0.86));
    }
    const edges = p.faces.reduce((sum, loop) => sum + loop.length, 0) / 2;
    let shortest = Infinity;
    for (const loop of p.faces) loop.forEach((v, i) => {
      shortest = Math.min(shortest, Math.hypot(...sub(p.vertices[v]!, p.vertices[loop[(i + 1) % loop.length]!]!)));
    });
    // Short edges give sliver bevels; the triangle count is 8E + 2F - 4.
    if (shortest < 0.085 || 8 * edges + 2 * p.faces.length - 4 >= 300 || p.faces.length > MAX_PLANES || p.vertices.length < 8) continue;
    return makeShape(key, p, look, random, true);
  }
  throw new Error(`no chunk for seed ${seed}`);
}

/** Column drum: a lathe with worn rims. Axis along Y, diameter 1, height 0.85. */
function drumShape(random: Random): PieceShape {
  const sides = 24, radius = 0.5, half = 0.425, build: MeshBuild = { positions: [], normals: [], surface: [], indices: [] };
  const rings: [number, number, number, number, number, number][] = [ // radius, y, radial normal, y normal, AO, cavity
    [radius - 0.05, half, 0.2, 1, 0.98, 0.7], [radius - 0.012, half - 0.014, 0.7, 0.7, 1, 0.85], [radius, half - 0.05, 1, 0.12, 1, 0.68],
    [radius, -half + 0.05, 1, -0.12, 1, 0.68], [radius - 0.012, -half + 0.014, 0.7, -0.7, 1, 0.85], [radius - 0.05, -half, 0.2, -1, 0.98, 0.7],
  ];
  const put = (x: number, y: number, z: number, n: Vec, ao: number, cavity: number) => {
    build.positions.push(x, y, z); build.normals.push(...unit(n)); build.surface.push(byte(ao), byte(cavity), 0, STONE);
    return build.positions.length / 3 - 1;
  };
  for (const [r, y, nr, ny, ao, cavity] of rings) for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
    const chip = Math.max(0, random.next() - 0.72) * 0.09, rr = r - chip;
    put(c * rr, y - Math.sign(y) * chip * 0.5, s * rr, [c * nr, ny, s * nr], ao, cavity - chip * 4);
  }
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) {
    const a = k * sides + i, b = k * sides + ((i + 1) % sides), c = a + sides, d = b + sides;
    build.indices.push(a, b, c, b, d, c);
  }
  const top = put(0, half - 0.012, 0, [0, 1, 0], 0.92, 0.45), bottom = put(0, -half + 0.012, 0, [0, -1, 0], 0.92, 0.45);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides, last = (rings.length - 1) * sides;
    build.indices.push(top, j, i, bottom, last + i, last + j);
  }
  const points: number[] = [], planes: number[] = [0, 1, 0, half, 0, -1, 0, half];
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
    for (const y of [half - 0.015, -half + 0.015]) points.push(c * (radius - 0.008), y, s * (radius - 0.008));
  }
  for (let i = 0; i < 14; i++) { const angle = (i / 14) * Math.PI * 2; planes.push(Math.cos(angle), 0, Math.sin(angle), radius); }
  return {
    key: 'drum', geometry: finish(build), extent: [1, 0.85, 1], volume: Math.PI * radius * radius * half * 2,
    moments: [radius * radius / 4, (half * half) / 3, radius * radius / 4], points: new Float64Array(points), planes: new Float64Array(planes),
  };
}

export const CHUNK_VARIANTS = 6, CLOD_VARIANTS = 2;
/** Shape indices, also the order of the render batches. */
export const CHUNK = 0, CLOD = CHUNK_VARIANTS, SLAB = CLOD + CLOD_VARIANTS, BLOCK = SLAB + 1, DRUM = BLOCK + 1;

let library: readonly PieceShape[] | null = null;
/** Built once and shared. About 10 ms. */
export function pieceShapes(): readonly PieceShape[] {
  if (library) return library;
  const shapes: PieceShape[] = [];
  for (let i = 0; i < CHUNK_VARIANTS; i++)
    shapes.push(fracturedShape(`chunk${i}`, i + 1, { bevel: 0.032, wear: 0.9, material: STONE, mossyFaces: i % 3 === 0 ? 1 : 0 }));
  for (let i = 0; i < CLOD_VARIANTS; i++)
    shapes.push(fracturedShape(`clod${i}`, i + 41, { bevel: 0.075, wear: 0.7, material: EARTH, mossyFaces: 1 }));
  shapes.push(makeShape('slab', boxPolyhedron(0.5, 0.09, 0.375), { bevel: 0.022, wear: 1.4, material: STONE, mossyFaces: 0 }, new Random(91), false));
  shapes.push(makeShape('block', boxPolyhedron(0.5, 0.36, 0.25), { bevel: 0.024, wear: 1.2, material: STONE, mossyFaces: 0 }, new Random(92), false));
  shapes.push(drumShape(new Random(93)));
  return (library = shapes);
}
