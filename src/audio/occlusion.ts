/** What stands between an ear and a sound. Rays are cast rarely and the answer is eased, so nothing ever switches. */
import { Vector3 } from 'three';
import type { PhysicsWorld, SurfaceHit } from '../contracts';
import { approach } from './propagation';

interface Point { x: number; y: number; z: number }

/** Seconds between looks, and how long the ear takes to believe one. */
const PROBE_INTERVAL = 0.1;
const EASING = 0.2;
/** A frame in which many sounds begin must not pay for all of them at once. */
const RAYS_PER_FRAME = 8;

export interface SourceShape {
  /** Bone that makes the sound: its own surface does not hide it. */
  part?: string;
  /** Hits this close to the source are the source. Metres. */
  clearance: number;
  /** Metres above the given position at which the sound really leaves. */
  lift: number;
}

/** The bell hangs six metres below its bone, and the open chest around it was built to let it out: only limbs, hips and hills hide it. */
const BELL: SourceShape = { part: 'bell', clearance: 10, lift: -6 };

/** `large`: made by the creature or its surroundings, metres across. Otherwise a hand's breadth. */
export function shapeOf(large: boolean, part?: string): SourceShape {
  if (part === 'bell') return BELL;
  // Things on the ground are heard from a little above it, or every ripple of the meadow would hide them.
  const onGround = !part || part.startsWith('foot');
  return { part, clearance: large || part ? 4 : 0.6, lift: onGround ? (large || part ? 2.4 : 0.4) : 0 };
}

/** The state of one sound: how blocked it is, 0..1. */
export class Muffle {
  amount = 0;
  private target = 0;
  private nextLook = -1;
  private lastUpdate = -1;

  update(field: OcclusionField, source: Point, shape: SourceShape, now: number): number {
    const first = this.nextLook < 0;
    if (now >= this.nextLook && (first || field.mayLook())) {
      this.target = field.blocked(source, shape) ? 1 : 0;
      this.nextLook = now + PROBE_INTERVAL;
    }
    this.amount = first ? this.target : approach(this.amount, this.target, Math.max(0, now - this.lastUpdate), EASING);
    this.lastUpdate = now;
    return this.amount * field.strength;
  }
}

export class OcclusionField {
  world: PhysicsWorld | null = null;
  readonly ear: Point = { x: 0, y: 0, z: 0 };
  /** The part of the creature the player holds never muffles anything: it is what they hear through. */
  held: string | null = null;
  /** 1 in the open. Less while the listener is in contact, because stone carries sound around corners. */
  strength = 1;
  private raysLeft = RAYS_PER_FRAME;
  private readonly origin = new Vector3();
  private readonly direction = new Vector3();
  private readonly hit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };

  beginFrame(): void {
    this.raysLeft = RAYS_PER_FRAME;
  }
  mayLook(): boolean {
    return this.raysLeft > 0;
  }

  blocked(source: Point, { part, clearance, lift }: SourceShape): boolean {
    const { world, origin, direction, hit, ear } = this;
    if (!world) return false;
    this.raysLeft--;
    origin.set(ear.x, ear.y, ear.z);
    direction.set(source.x - ear.x, source.y + lift - ear.y, source.z - ear.z);
    let left = direction.length() - clearance;
    if (left <= 0) return false;
    direction.normalize();
    for (let step = 0; step < 4; step++) {
      if (!world.raycast(origin, direction, left, hit)) return false;
      const id = hit.frame?.id;
      if (!id || (id !== this.held && id !== part)) return true;
      const passed = hit.distance + 0.2;
      origin.addScaledVector(direction, passed);
      left -= passed;
      if (left <= 0) return false;
    }
    return false;
  }
}
