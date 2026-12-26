/** Ways debris enters the world. All sizes in metres, speeds in m/s. */
import { Quaternion, Vector3 } from 'three';
import type { EventBus, MovingFrame } from '../../contracts';
import type { DebrisBodies } from './bodies';
import type { Random } from './random';
import { CHUNK, CHUNK_VARIANTS, CLOD, CLOD_VARIANTS, SLAB } from './shapes';

const position = new Vector3(), velocity = new Vector3(), spin = new Vector3(), offset = new Vector3(), size = new Vector3();
const side = new Vector3(), across = new Vector3(), rotation = new Quaternion(), UP = new Vector3(0, 1, 0);

/** Speed at which a falling plate shatters. A 1.3 m drop is enough. */
export const PLATE_BREAK_SPEED = 5;
/** Largest number of loose pieces one footstep throws. */
const HEAVE_PIECES = 54;

export class DebrisEmitters {
  constructor(private readonly bodies: DebrisBodies, private readonly random: Random, private readonly events: EventBus | null) {}

  private randomTurn(out: Quaternion): Quaternion {
    const r = this.random;
    return out.set(r.signed(), r.signed(), r.signed(), r.signed() + 0.01).normalize();
  }

  /**
   * Stone chips and gravel off a moving part. They start with the part's own velocity at that point plus a small spray
   * along `normal`. Returns how many were made.
   */
  shedChips(frame: MovingFrame | null, at: Vector3, normal: Vector3, count: number, spread = 0.6, largest = 0.35, spray = 1.8): number {
    const r = this.random, bodies = this.bodies; let made = 0;
    for (let i = 0; i < count; i++) {
      // Mostly gravel, a few fist- to head-sized pieces.
      const scale = Math.max(0.05, largest * r.next() ** 2.2);
      offset.set(r.signed(), r.signed(), r.signed()).multiplyScalar(spread);
      offset.addScaledVector(normal, Math.max(0, -offset.dot(normal)) + scale * 0.6);
      position.copy(at).add(offset);
      const id = bodies.spawn(CHUNK + r.integer(CHUNK_VARIANTS), position, this.randomTurn(rotation), scale, scale * r.range(0.45, 0.95), scale * r.range(0.6, 1));
      if (id < 0) break;
      if (frame) frame.velocityAt(position, velocity); else velocity.set(0, 0, 0);
      const push = spray * r.range(0.3, 1);
      velocity.addScaledVector(normal, push);
      velocity.x += r.signed() * push * 0.6; velocity.y += r.signed() * push * 0.6; velocity.z += r.signed() * push * 0.6;
      bodies.setVelocity(id, velocity, spin.set(r.signed(), r.signed(), r.signed()).multiplyScalar(9));
      bodies.setExpendable(id, r.range(14, 30)); bodies.setGhost(id, 0.12);
      made++;
    }
    return made;
  }

  /**
   * Ground thrown up round a 7 x 13 m foot. Pieces start on the outline of the sole and hop outward; loose debris
   * nearby is shoved too. `yaw` turns the long side from +Z. impact 1 is an ordinary step.
   */
  groundHeave(at: Vector3, yaw: number, impact: number, halfWidth = 3.5, halfLength = 6.5): number {
    const r = this.random, bodies = this.bodies, world = bodies.world, cos = Math.cos(yaw), sin = Math.sin(yaw);
    const count = Math.round(HEAVE_PIECES * Math.min(1.3, impact)); let made = 0;
    if (impact > 0.15) bodies.blast(at, 8 + 5 * impact, 5 * impact, 0.8);
    for (let i = 0; i < count; i++) {
      // Even spacing with jitter keeps the ring closed. The outline is a superellipse, close to a rounded rectangle.
      const angle = ((i + r.next() * 0.9) / count) * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
      const reach = (Math.abs(c) ** 4 + Math.abs(s) ** 4) ** -0.25;
      const lx = c * reach * (halfWidth + r.range(0.05, 0.5)), lz = s * reach * (halfLength + r.range(0.05, 0.5));
      const x = at.x + lx * cos + lz * sin, z = at.z - lx * sin + lz * cos;
      const ground = world.terrainMaterial(x, z), hard = ground === 'rock' || ground === 'paving' || ground === 'stone', sand = ground === 'sand';
      const clod = !hard && r.next() < (sand ? 0.35 : 0.68);
      const scale = clod ? r.range(0.12, 0.5) : 0.07 + 0.42 * r.next() ** 2;
      const height = world.terrainHeight(x, z);
      if (height === -Infinity) continue;
      position.set(x, height + scale * 0.55, z);
      const id = bodies.spawn(clod ? CLOD + r.integer(CLOD_VARIANTS) : CHUNK + r.integer(CHUNK_VARIANTS), position, this.randomTurn(rotation), scale, scale * r.range(0.5, 0.9), scale * r.range(0.6, 1), clod ? 1450 : 2300);
      if (id < 0) break;
      // Outward from the nearest edge: normal of the superellipse.
      let nx = Math.sign(c) * Math.abs(c) ** 3 / halfWidth, nz = Math.sign(s) * Math.abs(s) ** 3 / halfLength;
      const length = Math.hypot(nx, nz); nx /= length; nz /= length;
      const lively = Math.sqrt(impact) * (1 - scale * 0.7), out = r.range(1.6, 4.6) * lively;
      velocity.set((nx * cos + nz * sin) * out + r.signed() * 0.4, r.range(2.4, 6.4) * lively, (-nx * sin + nz * cos) * out + r.signed() * 0.4);
      bodies.setVelocity(id, velocity, spin.set(r.signed(), r.signed(), r.signed()).multiplyScalar(6));
      if (clod) bodies.setMaterial(id, 0.9, 0.02, 0.18);
      bodies.setExpendable(id, clod ? r.range(5, 10) : r.range(8, 16));
      made++;
    }
    return made;
  }

  /**
   * A slab comes loose from a moving part. `turn` maps slab axes (X width, Y thickness, Z height) to the world.
   * It keeps the part's velocity and spin, tumbles, and breaks once on a hard hit. Returns the body id.
   */
  plateBreak(frame: MovingFrame | null, at: Vector3, turn: Quaternion, width: number, height: number, thickness: number, kick?: Vector3): number {
    const bodies = this.bodies, id = bodies.spawn(SLAB, at, turn, width, thickness, height);
    if (id < 0) return -1;
    if (frame) { frame.velocityAt(at, velocity); spin.copy(frame.angularVelocity); } else { velocity.set(0, 0, 0); spin.set(0, 0, 0); }
    if (kick) velocity.add(kick);
    const r = this.random;
    spin.x += r.signed() * 0.5; spin.y += r.signed() * 0.3; spin.z += r.signed() * 0.5;
    bodies.setVelocity(id, velocity, spin); bodies.setExpendable(id, 90);
    bodies.setBreakSpeed(id, PLATE_BREAK_SPEED); bodies.setGhost(id, 0.5);
    this.events?.emit('creature/plateBreak', { position: at.clone(), size: Math.max(width, height) });
    side.set(0, 1, 0).applyQuaternion(turn);
    this.shedChips(frame, at, side, 10, Math.max(width, height) * 0.4);
    return id;
  }

  /** Replace a body by 3-6 fitted pieces that carry on its motion. The pieces do not break again. */
  shatter(id: number, wanted = 3 + this.random.integer(4)): number {
    const bodies = this.bodies, r = this.random, cells = CELLS;
    bodies.getSize(id, size); bodies.getPosition(id, position); bodies.getQuaternion(id, rotation);
    bodies.getVelocity(id, velocity); bodies.getAngularVelocity(id, spin);
    const density = bodies.mass(id) / (size.x * size.y * size.z);
    bodies.release(id);
    // Guillotine cuts across the two long sides, always through the biggest cell.
    let count = 1; cells[0]!.set(0, 0, 1, 1);
    while (count < wanted) {
      let biggest = 0;
      for (let i = 1; i < count; i++) if (cells[i]!.area() > cells[biggest]!.area()) biggest = i;
      const cell = cells[biggest]!, part = cells[count++]!, ratio = r.range(0.36, 0.64);
      if (cell.width * size.x > cell.height * size.z) { part.set(cell.x + cell.width * ratio, cell.y, cell.width * (1 - ratio), cell.height); cell.width *= ratio; }
      else { part.set(cell.x, cell.y + cell.height * ratio, cell.width, cell.height * (1 - ratio)); cell.height *= ratio; }
    }
    let made = 0;
    for (let i = 0; i < count; i++) {
      const cell = cells[i]!;
      offset.set((cell.x + cell.width / 2 - 0.5) * size.x, 0, (cell.y + cell.height / 2 - 0.5) * size.z).applyQuaternion(rotation);
      side.copy(position).add(offset);
      const piece = bodies.spawn(CHUNK + r.integer(CHUNK_VARIANTS), side, rotation, cell.width * size.x, size.y, cell.height * size.z, density);
      if (piece < 0) break;
      across.crossVectors(spin, offset).add(velocity).addScaledVector(offset.normalize(), r.range(0.3, 1.2));
      bodies.setVelocity(piece, across, spin); bodies.setExpendable(piece, 60 + r.next() * 30);
      made++;
    }
    this.shedChips(null, position, UP, 8, Math.max(size.x, size.z) * 0.35, 0.3, 3);
    this.events?.emit('world/structureBreak', { position: position.clone(), size: Math.max(size.x, size.z) });
    return made;
  }
}

class Cell {
  x = 0; y = 0; width = 1; height = 1;
  set(x: number, y: number, width: number, height: number): void { this.x = x; this.y = y; this.width = width; this.height = height; }
  area(): number { return this.width * this.height; }
}
const CELLS = Array.from({ length: 8 }, () => new Cell());
