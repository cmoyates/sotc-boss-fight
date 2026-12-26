/** The practice field: one of everything the player has to be good at. Yaw 0 looks towards -Z. */
import {
  BoxGeometry, CylinderGeometry, BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Matrix4, Mesh, MeshStandardMaterial, Object3D, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SurfaceMaterial } from '../../contracts';
import { Collider, Frame, World, type TerrainSource } from '../../physics/world';
import type { Stay } from '../../player';
import { interpolateRigid, lerp, smoothstep } from '../../player/math';

export const courseSettings = { slopeDegrees: 27, moverSpeed: 1, limbSpeed: 1, limbSwing: 0.55, frozen: false };

export interface Station { name: string; position: Vector3; yaw: number }
const unit = new Vector3(1, 1, 1);
const at = (x: number, y: number, z: number, axis = new Vector3(0, 1, 0), angle = 0) => new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(axis, angle), unit);

/** World-space grid with metre and five-metre lines, so speed and scale are readable on any surface. */
export function gridMaterial(colour: string, line = 0.16): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: colour, roughness: 0.95, vertexColors: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGridPosition; varying vec3 vGridNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGridPosition = position; vGridNormal = normal;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vGridPosition; varying vec3 vGridNormal;
      float gridLine(vec2 p, float size, float width) { vec2 q = abs(fract(p / size - 0.5) - 0.5) * size; vec2 w = fwidth(p) + width; vec2 l = 1.0 - smoothstep(w * 0.5, w * 1.2, q); return max(l.x, l.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 gridN = abs(vGridNormal); vec2 gridP = gridN.y > gridN.x && gridN.y > gridN.z ? vGridPosition.xz : gridN.x > gridN.z ? vGridPosition.zy : vGridPosition.xy;
      float gridFade = exp(-length(vViewPosition) * 0.018);
      diffuseColor.rgb *= 1.0 - ${line.toFixed(3)} * (0.6 * gridLine(gridP, 1.0, 0.012) * gridFade + gridLine(gridP, 5.0, 0.03));`);
  };
  return material;
}

function terrain(): TerrainSource {
  const height = (x: number, z: number) => {
    // Hill with an adjustable run-out, then three rollers.
    const slope = Math.tan((courseSettings.slopeDegrees * Math.PI) / 180), top = 26, run = top / slope;
    const lane = smoothstep(34, 46, x) * (1 - smoothstep(74, 86, x));
    const blend = (d: number) => { const t = Math.min(run, Math.max(0, d)); return top - t * slope; };
    let hill = z > 10 ? top : (blend(10 - z - 3) + blend(10 - z) + blend(10 - z + 3)) / 3;
    const past = -z - run + 4; if (past > 0) hill += 1.5 * smoothstep(0, 8, past) * (1 - smoothstep(60, 70, past)) * (0.5 - 0.5 * Math.cos((past - 6) * 0.34));
    // Half-pipe running down to the north with gentle rollers in its floor.
    const px = x + 62, inside = Math.abs(px) < 13 ? 1 : 0, u = Math.min(1, Math.abs(px) / 11), wall = 7.2 * (1 - Math.sqrt(Math.max(0, 1 - u * u * 0.985)));
    const along = smoothstep(30, -110, z), pipeLane = smoothstep(-90, -78, x) * (1 - smoothstep(-46, -40, x));
    const deck = lerp(15, 0, along) + 7.2, floor = lerp(15, 0, along) + 0.55 * Math.sin(z * 0.22) * smoothstep(20, 0, z);
    const pipe = inside && u < 1 ? Math.min(deck, floor + wall) : deck;
    return hill * lane + pipe * pipeLane * smoothstep(46, 34, z) * smoothstep(-140, -128, z);
  };
  const water = (x: number, z: number) => (x > 10 && x < 30 && z > 30 && z < 60 ? lerp(-0.02, 0.0, 0) : -Infinity);
  return { height: (x, z) => height(x, z) - pond(x, z), material: (x) => (x > 34 ? 'grass' : x < -40 ? 'rock' : 'earth'), water };
}
const pond = (x: number, z: number) => 0.85 * smoothstep(10, 16, x) * (1 - smoothstep(24, 30, x)) * smoothstep(30, 37, z) * (1 - smoothstep(53, 60, z));

/** Rough, swollen, twisted capsule with moss: stands in for a creature's limb. */
export function limbGeometry(length: number, radius: number): { geometry: BufferGeometry; moss: Float32Array } {
  const raw = new IcosahedronGeometry(1, 40); raw.deleteAttribute('uv'); raw.deleteAttribute('normal');
  const geometry = mergeVertices(raw), position = geometry.attributes.position!, moss = new Float32Array(position.count), colour = new Float32Array(position.count * 3);
  const noise = (x: number, y: number, z: number) => Math.sin(x * 2.1 + Math.sin(y * 1.3) * 1.7) * Math.cos(z * 1.9 + Math.sin(x * 0.7 + y) * 1.4);
  const stone = new Color('#a9a08c'), green = new Color('#6f7a33'), crack = new Color('#5f594e'), tint = new Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), flat = Math.sign(y) * Math.abs(y) ** 0.62;
    const px = x * radius, py = flat * length * 0.5, pz = z * radius;
    const swell = 1 + 0.16 * Math.sin(py * 0.9 + 0.6) + 0.1 * noise(px, py, pz) + 0.035 * noise(px * 4, py * 4, pz * 4);
    const ledge = 0.05 * Math.max(0, Math.sin(py * 3.1 + noise(px, py * 0.3, pz) * 1.5));
    position.setXYZ(i, px * (swell + ledge) + 0.35 * Math.sin(py * 0.5), py, pz * (swell + ledge));
    const patch = smoothstep(0.02, 0.35, noise(px * 0.8 + 3, py * 0.8, pz * 0.8 + 1)); moss[i] = lerp(0.45, 1, patch);
    tint.copy(stone).lerp(crack, 0.5 - 0.5 * noise(px * 4, py * 4, pz * 4)).lerp(green, patch * 0.9); colour.set([tint.r, tint.g, tint.b], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colour, 3)); geometry.computeVertexNormals();
  return { geometry, moss };
}

interface Mover { frame: Frame; mesh: Mesh; at(time: number): Matrix4 }

export class Course {
  readonly world = new World();
  readonly root = new Object3D();
  readonly movers: Mover[] = [];
  readonly stations: Station[] = [];
  readonly stays: Stay[] = [];
  readonly spikes: Mesh[] = [];
  private ground!: Mesh; private time = 0;

  constructor() {
    this.world.terrain = terrain();
    this.buildGround(); this.buildStatics(); this.buildMovers();
  }
  private station(name: string, x: number, y: number, z: number, yaw = 0): void { this.stations.push({ name, position: new Vector3(x, y, z), yaw }); }

  private buildGround(): void {
    const geometry = new PlaneGeometry(260, 260, 520, 520).rotateX(-Math.PI / 2);
    this.ground = new Mesh(geometry, gridMaterial('#b9a77c', 0.3)); this.ground.receiveShadow = true; this.root.add(this.ground);
    this.reshapeGround();
    const water = new Mesh(new PlaneGeometry(22, 32).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#5d7f86', transparent: true, opacity: 0.6, roughness: 0.15 }));
    water.position.set(20, -0.02, 45); this.root.add(water);
  }
  /** Call after changing the slope setting. */
  reshapeGround(): void {
    const position = this.ground.geometry.attributes.position!;
    for (let i = 0; i < position.count; i++) position.setY(i, this.world.terrainHeight(position.getX(i), position.getZ(i)));
    position.needsUpdate = true; this.ground.geometry.computeVertexNormals();
  }

  private block(w: number, h: number, d: number, x: number, y: number, z: number, material: SurfaceMaterial = 'stone', colour = '#9d9482', turn = 0, tilt = 0): void {
    const geometry = new BoxGeometry(w, h, d);
    geometry.applyMatrix4(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt)), unit));
    this.world.add(new Collider(geometry, { material }));
    const mesh = new Mesh(geometry, this.gridFor(colour)); mesh.castShadow = mesh.receiveShadow = true; this.root.add(mesh);
  }
  private readonly gridCache = new Map<string, MeshStandardMaterial>();
  private gridFor(colour: string): MeshStandardMaterial { let m = this.gridCache.get(colour); if (!m) this.gridCache.set(colour, (m = gridMaterial(colour, 0.22))); return m; }

  private buildStatics(): void {
    this.station('field', 0, 0, 20);
    // Stairs up and down
    for (let i = 0; i < 14; i++) { this.block(4, 0.18 * (i + 1), 0.32, -10, 0.09 * (i + 1), -4 - i * 0.32); this.block(4, 0.18 * (14 - i), 0.32, -10, 0.09 * (14 - i), -13.5 - i * 0.32); }
    this.block(4, 2.52, 5.1, -10, 1.26, -10.97); this.station('stairs', -10, 0, 1);
    // Rubble
    let seed = 5; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 90; i++) { const s = 0.18 + random() * 0.5; this.block(s * (1 + random()), s, s * (1 + random()), -21 + random() * 6, s * 0.25, -2 - random() * 16, 'rock', '#8b867b', random() * 3, random() * 0.5 - 0.25); }
    this.station('rubble', -18, 0, 2);
    // Ledges
    [0.5, 0.8, 1.1, 1.6, 2.1, 2.7, 3.4, 4].forEach((h, i) => this.block(2.6, h, 4, 4 + i * 3.2, h / 2, -8)); this.station('ledges', 10.4, 0, 2); this.station('ledge-tall', 20, 0, 0);
    // Vault walls in a row
    for (let i = 0; i < 4; i++) this.block(5, 0.75 + i * 0.13, 0.35, -2, (0.75 + i * 0.13) / 2, -18 - i * 8); this.station('vaults', -2, 0, -8);
    // Scramble wall and wall-jump corridor
    this.block(8, 5.2, 0.8, 12, 2.6, -24, 'stone', '#8f8a86'); this.block(1, 7, 7, 20, 3.5, -26, 'stone', '#8f8a86'); this.block(1, 7, 7, 23.4, 3.5, -26, 'stone', '#8f8a86'); this.station('wall', 12, 0, -10); this.station('chimney', 21.7, 0, -21);
    // Gap jumps
    [0, 6.2, 13.4, 21.8].forEach((z, i) => this.block(3, 2, 3, -28, 1, -6 - z, 'stone', i % 2 ? '#a2977f' : '#93896f')); this.block(3, 1, 3, -28, 0.5, -2.5); this.station('gaps', -28, 2.1, -6);
    // Drops
    [3, 8, 20].forEach((h, i) => { this.block(3, h, 3, -8 - i * 6, h / 2, 24); this.station(`drop-${h}`, -8 - i * 6, h + 0.05, 23.4); });
    // Climbing wall with overhang and holds
    this.block(8, 9, 2, 0, 4.5, -58, 'moss', '#7a8242'); this.block(8, 1, 5, 0, 9.5, -56.5, 'root', '#6b5a45'); this.station('climb-wall', 0, 0, -55.6); this.station('ceiling', 0, 7.2, -55.4);
    this.station('hill', 60, 26, 14); this.station('hill-slow', 60, 26, 9); this.station('pipe', -62, 15.6, 24); this.station('pond', 20, 0, 63);
  }

  private mover(id: string, geometry: BufferGeometry, options: { material?: SurfaceMaterial; grip?: number; vertexGrip?: Float32Array; colour?: string; vertexColours?: boolean }, path: (time: number) => Matrix4): Mover {
    const frame = new Frame(id); frame.reset(path(0));
    const collider = new Collider(geometry, { frame, material: options.material ?? 'stone', grip: options.grip, vertexGrip: options.vertexGrip });
    this.world.add(collider);
    const material = options.vertexColours ? new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }) : this.gridFor(options.colour ?? '#8c93a0');
    const mesh = new Mesh(geometry, material); mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; this.root.add(mesh);
    const mover = { frame, mesh, at: path }; this.movers.push(mover); return mover;
  }
  private buildMovers(): void {
    const Y = new Vector3(0, 1, 0), X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);
    this.mover('disc', new BoxGeometry(12, 0.6, 12), { colour: '#9aa0ac' }, (t) => at(0, 0.6, 60, Y, t * 0.7)); this.station('disc', 3, 0.9, 60);
    this.mover('shuttle', new BoxGeometry(5, 0.6, 5), { colour: '#9aa0ac' }, (t) => at(-16 + 7 * Math.sin(t * 1.1), 1.4 + Math.sin(t * 0.8), 60)); this.station('shuttle', -16, 1.8, 60);
    this.mover('plank', new BoxGeometry(6, 0.5, 14), { material: 'root', colour: '#7b6a52' }, (t) => at(-34, 9, 60, X, t * 0.4)); this.station('plank', -34, 9.25, 60.4);
    const { geometry, moss } = limbGeometry(16, 1.7);
    this.mover('limb', geometry, { vertexGrip: moss, vertexColours: true }, (t) => {
      const swing = courseSettings.limbSwing, s = t * courseSettings.limbSpeed;
      return at(0, 17, 100, Z, swing * Math.sin(s * 1.15)).multiply(at(0, 0, 0, X, 0.5 * swing * Math.sin(s * 0.83 + 1))).multiply(at(0, 0, 0, Y, 0.4 * Math.sin(s * 0.5))).multiply(at(0, -8, 0));
    }); this.station('limb', 0, 0, 103.5);
    // A leaning back with a stay in it
    const back = this.mover('back', new BoxGeometry(8, 9, 2), { material: 'moss', colour: '#7a8242' }, (t) => at(24, 4, 100, X, -0.22 + 0.05 * Math.sin(t * 0.9))); this.station('stay', 24, 0, 103.6);
    const stay: Stay = { name: 'knee', frame: back.frame, localPosition: new Vector3(0, -0.6, 1), localDirection: new Vector3(0, 0, 1), length: 1.5, progress: 0 };
    this.stays.push(stay);
    const spike = new Mesh(new CylinderGeometry(0.25, 0.2, 2.3, 14).rotateX(Math.PI / 2), /* as thick and as long outside as the creature's */ new MeshStandardMaterial({ color: '#a8763c', metalness: 0.7, roughness: 0.4 })); spike.castShadow = true; back.mesh.add(spike); this.spikes.push(spike);
  }

  step(dt: number): void {
    if (courseSettings.frozen) dt = 1e-9;
    this.time += dt * courseSettings.moverSpeed;
    for (const mover of this.movers) mover.frame.advance(mover.at(this.time), Math.max(dt, 1 / 120));
    this.world.refreshMovers();
  }
  render(alpha: number): void {
    for (const { frame, mesh } of this.movers) { interpolateRigid(frame.previousMatrix, frame.matrix, alpha, mesh.matrix); mesh.matrixWorldNeedsUpdate = true; }
    this.stays.forEach((stay, i) => this.spikes[i]!.position.copy(stay.localPosition).addScaledVector(stay.localDirection, 0.12 + stay.length * stay.progress));
  }
}
