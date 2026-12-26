import { BoxGeometry, BufferGeometry, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { InputFrame, SurfaceMaterial } from '../../src/contracts';
import { createEventBus } from '../../src/core/events';
import { Collider, Frame, World, type TerrainSource } from '../../src/physics/world';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';

export const DT = 1 / 120;
export const idle = (): InputFrame => ({
  moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, grip: false, slide: false, sprint: false, focus: false, interact: false,
});
export const press = (partial: Partial<InputFrame>): InputFrame => ({ ...idle(), ...partial });
export const flatTerrain = (height = 0, material: SurfaceMaterial = 'grass'): TerrainSource => ({
  height: () => height, material: () => material, water: () => -Infinity,
});
export const slopeTerrain = (degrees: number): TerrainSource => ({
  // descends towards -Z (forward at yaw 0), flat behind z = 0
  height: (_x, z) => (z < 0 ? z * Math.tan((degrees * Math.PI) / 180) : 0), material: () => 'grass', water: () => -Infinity,
});
export const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0): BufferGeometry => new BoxGeometry(w, h, d).translate(x, y, z);

/** A rough, rounded capsule-like limb along Y, welded so normals are continuous. */
export function limbGeometry(length = 10, radius = 1.3): BufferGeometry {
  const raw = new IcosahedronGeometry(1, 14); raw.deleteAttribute('uv'); raw.deleteAttribute('normal');
  const geometry = mergeVertices(raw), position = geometry.attributes.position!;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const bump = 1 + 0.05 * Math.sin(x * 9 + y * 21) + 0.04 * Math.sin(z * 11 - y * 17);
    position.setXYZ(i, x * radius * bump, y * length * 0.5, z * radius * bump);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class Rehearsal {
  readonly world = new World();
  readonly events = createEventBus();
  readonly colliderClass = Collider;
  readonly player = new PlayerController(this.world, this.events, createParams());
  readonly frames: { frame: Frame; at: (time: number) => Matrix4 }[] = [];
  time = 0;
  constructor(terrain: TerrainSource | null = flatTerrain()) { this.world.terrain = terrain; }
  mover(id: string, geometry: BufferGeometry, grip: number, at: (time: number) => Matrix4): Frame {
    const frame = new Frame(id);
    frame.reset(at(0));
    this.world.add(new Collider(geometry, { frame, material: grip > 0.9 ? 'moss' : 'stone', grip }));
    this.frames.push({ frame, at });
    return frame;
  }
  step(input: InputFrame, yaw = 0): void {
    this.time += DT;
    for (const { frame, at } of this.frames) frame.advance(at(this.time), DT);
    this.world.refreshMovers();
    this.player.step(DT, input, yaw);
  }
  run(seconds: number, input: InputFrame | ((time: number) => InputFrame), yaw = 0, each?: () => void): void {
    const steps = Math.round(seconds / DT);
    for (let i = 0; i < steps; i++) { this.step(typeof input === 'function' ? input(i * DT) : input, yaw); each?.(); }
  }
}
export const pose = (position: Vector3, axis: Vector3, angle: number) =>
  new Matrix4().compose(position, new Quaternion().setFromAxisAngle(axis, angle), new Vector3(1, 1, 1));
