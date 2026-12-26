/**
 * Stills without a GPU: `bun tests/destruction/render.ts` writes PNGs to .tmp/destruction/. Orthographic, z-buffered,
 * smooth normals, one sun. Enough to judge shapes, stacking and collapse timing.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Matrix4, Vector3 } from 'three';
import { Destruction, pieceShapes, type PieceBatch } from '../../src/world/destruction';
import { STEP, gridWorld, hills, turned, wall, worldOf } from './scene';

class Picture {
  readonly colour: Float32Array; readonly depth: Float32Array;
  constructor(readonly width: number, readonly height: number) { this.colour = new Float32Array(width * height * 3).fill(0.62); this.depth = new Float32Array(width * height).fill(-Infinity); }
  save(path: string): void {
    const raw = Buffer.alloc((this.width * 3 + 1) * this.height);
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width * 3; x++) raw[y * (this.width * 3 + 1) + 1 + x] = Math.max(0, Math.min(255, this.colour[y * this.width * 3 + x]! ** (1 / 2.2) * 255));
    const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4); return out; };
    const header = Buffer.alloc(13); header.writeUInt32BE(this.width); header.writeUInt32BE(this.height, 4); header[8] = 8; header[9] = 2;
    writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  }
}
interface View { left: number; top: number; width: number; height: number; centre: Vector3; scale: number; yaw: number; pitch: number }
const sun = new Vector3(-0.5, 0.65, 0.57).normalize();

function draw(picture: Picture, view: View, positions: ArrayLike<number>, normals: ArrayLike<number> | null, index: ArrayLike<number>, matrix: Matrix4, tint: [number, number, number], surface?: ArrayLike<number>): void {
  const right = new Vector3(Math.cos(view.yaw), 0, -Math.sin(view.yaw)), back = new Vector3(Math.sin(view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(view.yaw) * Math.cos(view.pitch)), up = new Vector3().crossVectors(back, right);
  const normalMatrix = matrix.clone().invert().transpose(), p = [new Vector3(), new Vector3(), new Vector3()], n = new Vector3(), s = new Float64Array(9), light = new Float64Array(3);
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) p[k]!.fromArray(positions as number[], index[t + k]! * 3).applyMatrix4(matrix).sub(view.centre);
    const face = p[1]!.clone().sub(p[0]!).cross(p[2]!.clone().sub(p[0]!)).normalize();
    for (let k = 0; k < 3; k++) {
      if (normals) { n.fromArray(normals as number[], index[t + k]! * 3); const e = normalMatrix.elements; n.set(e[0]! * n.x + e[4]! * n.y + e[8]! * n.z, e[1]! * n.x + e[5]! * n.y + e[9]! * n.z, e[2]! * n.x + e[6]! * n.y + e[10]! * n.z).normalize(); } else n.copy(face);
      s[k * 3] = view.left + view.width / 2 + p[k]!.dot(right) * view.scale; s[k * 3 + 1] = view.top + view.height / 2 - p[k]!.dot(up) * view.scale; s[k * 3 + 2] = p[k]!.dot(back);
      light[k] = (Math.max(0, n.dot(sun)) * 1.0 + 0.16 + 0.14 * n.y) * (surface ? (surface[index[t + k]! * 4]! / 255) * (0.6 + 0.8 * surface[index[t + k]! * 4 + 1]! / 255) : 1);
    }
    const area = (s[3]! - s[0]!) * (s[7]! - s[1]!) - (s[6]! - s[0]!) * (s[4]! - s[1]!);
    if (area >= 0) continue; // screen y points down, so front faces are negative
    const x0 = Math.max(view.left, Math.ceil(Math.min(s[0]!, s[3]!, s[6]!))), x1 = Math.min(view.left + view.width - 1, Math.max(s[0]!, s[3]!, s[6]!));
    const y0 = Math.max(view.top, Math.ceil(Math.min(s[1]!, s[4]!, s[7]!))), y1 = Math.min(view.top + view.height - 1, Math.max(s[1]!, s[4]!, s[7]!));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const b = ((x - s[0]!) * (s[7]! - s[1]!) - (s[6]! - s[0]!) * (y - s[1]!)) / area, c = ((s[3]! - s[0]!) * (y - s[1]!) - (x - s[0]!) * (s[4]! - s[1]!)) / area, a = 1 - b - c;
      if (a < 0 || b < 0 || c < 0) continue;
      const z = a * s[2]! + b * s[5]! + c * s[8]!, at = y * picture.width + x;
      if (z <= picture.depth[at]!) continue;
      picture.depth[at] = z; const l = a * light[0]! + b * light[1]! + c * light[2]!;
      for (let e = 0; e < 3; e++) picture.colour[at * 3 + e] = tint[e]! * l;
    }
  }
}
const drawBatches = (picture: Picture, view: View, batches: readonly PieceBatch[]) => {
  const m = new Matrix4();
  for (const batch of batches) for (let i = 0; i < batch.count; i++) {
    const g = batch.geometry; m.fromArray(batch.matrices, i * 16);
    draw(picture, view, g.attributes.position!.array, g.attributes.normal!.array, g.index!.array, m, batch.geometryKey.startsWith('clod') ? [0.3, 0.2, 0.12] : [0.68, 0.63, 0.54], g.attributes.surface!.array);
  }
};
function drawGround(picture: Picture, view: View, height: (x: number, z: number) => number, half: number, cell: number): void {
  const n = Math.round((half * 2) / cell) + 1, positions: number[] = [], index: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * cell - half, z = j * cell - half; positions.push(x, height(x, z), z); if (i + 1 < n && j + 1 < n) { const a = j * n + i; index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); } }
  draw(picture, view, positions, null, index, new Matrix4(), [0.42, 0.4, 0.2]);
}

const folder = '.tmp/destruction'; mkdirSync(folder, { recursive: true });
const jobs: Record<string, () => void> = {
  pieces() {
    const picture = new Picture(1200, 900);
    pieceShapes().forEach((shape, i) => {
      const view: View = { left: (i % 4) * 300, top: Math.floor(i / 4) * 300, width: 300, height: 300, centre: new Vector3(), scale: 205, yaw: 0.6, pitch: 0.45 };
      draw(picture, view, shape.geometry.attributes.position!.array, shape.geometry.attributes.normal!.array, shape.geometry.index!.array, new Matrix4().makeRotationFromQuaternion(turned(0.3, 1, 0.2, i)), shape.key.startsWith('clod') ? [0.36, 0.25, 0.15] : [0.75, 0.7, 0.6], shape.geometry.attributes.surface!.array);
    });
    picture.save(`${folder}/pieces.png`);
  },
  pillar() {
    const picture = new Picture(1500, 900), destruction = new Destruction(worldOf()), pillar = destruction.addPillar('p', { base: new Vector3(), toward: { x: 1, z: 0 } }), at = new Vector3(0, 25, 0);
    pillar.hit(at, new Vector3(pillar.impulseToTopple(at) * 1.15, 0, 0));
    let panel = 0; const angles = [0.0, 0.35, 0.8, 1.25];
    for (let k = 0; k < 4000 && panel < 6; k++) {
      const due = panel < 4 ? pillar.hinge.angle >= angles[panel]! : panel === 4 ? pillar.state === 'broken' && k % 30 === 0 : destruction.bodies.stats.awake === 0;
      if (due) { const view: View = { left: (panel % 3) * 500, top: Math.floor(panel / 3) * 450, width: 500, height: 450, centre: new Vector3(15, 12, 0), scale: 12, yaw: 0.35, pitch: 0.25 }; drawGround(picture, view, () => 0, 40, 4); drawBatches(picture, view, destruction.writeMatrices(1)); panel++; }
      destruction.step(STEP);
    }
    picture.save(`${folder}/pillar.png`);
  },
  tower() {
    const world = worldOf(), picture = new Picture(1500, 1300), destruction = new Destruction(world), stump = wall(world, 0, 12, 0, 8, 24, 8);
    const tower = destruction.addTower('t', { base: new Vector3(0, 24, 0) }); tower.hit(new Vector3(4.2, 29, 0.5), new Vector3(-6e5, 0, 0));
    const times = [0, 0.6, 1.5, 2.2, 3.2, 12]; let panel = 0;
    for (let k = 0; panel < 6; k++) {
      if (k * STEP >= times[panel]!) { const view: View = { left: (panel % 3) * 500, top: Math.floor(panel / 3) * 650, width: 500, height: 650, centre: new Vector3(0, 17, 0), scale: 16, yaw: 0.7, pitch: 0.2 }; drawGround(picture, view, () => 0, 40, 4); draw(picture, view, stump.geometry.attributes.position!.array, null, stump.geometry.index!.array, new Matrix4(), [0.55, 0.5, 0.42]); drawBatches(picture, view, destruction.writeMatrices(1)); panel++; }
      destruction.step(STEP);
    }
    picture.save(`${folder}/tower.png`);
  },
  ground() {
    const world = gridWorld(hills), picture = new Picture(1500, 1000), destruction = new Destruction(world), foot = new Vector3(0, hills(0, 0), 0);
    destruction.footstep(foot, 0.4, 1); destruction.emitters.plateBreak(null, new Vector3(11, 9, 2), turned(1, 0, 0.3, 1.2), 4, 5, 0.6, new Vector3(1, 0, 0));
    const times = [0.05, 0.3, 0.7, 1.4, 2.2, 6]; let panel = 0;
    for (let k = 0; panel < 6; k++) {
      if (k * STEP >= times[panel]!) { const view: View = { left: (panel % 3) * 500, top: Math.floor(panel / 3) * 500, width: 500, height: 500, centre: new Vector3(4, 3, 0), scale: 20, yaw: 0.2, pitch: 0.5 }; drawGround(picture, view, hills, 30, 0.5); drawBatches(picture, view, destruction.writeMatrices(1)); panel++; }
      destruction.step(STEP);
    }
    picture.save(`${folder}/ground.png`);
  },
};
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(jobs)) jobs[name]!();
