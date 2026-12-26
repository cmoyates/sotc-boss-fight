/**
 * Moving over sculpted surfaces while holding on. The climber is a ball rolling over the outside of everything nearby: creases,
 * cracks and small relief narrower than the ball simply do not exist for it, and an overhanging lip is followed out, round and
 * up instead of being a wall. Pure queries: it never changes the climber, so the same code can also look ahead.
 */
import { Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld, SurfaceHit } from '../contracts';
import { copyHit, makeHit } from '../physics/world';
import { WORLD_UP, clamp } from './math';

/** Radius of the ball: a hand simply reaches past any relief smaller than this. */
export const BALL = 0.4;
const LOOK_STEP = 0.07;

const binormal = new Vector3(), heading = new Vector3(), probe = new Vector3(), contactNormal = new Vector3();
const lookCentre = new Vector3(), lookNormal = new Vector3(), lookStart = new Vector3(), lookDirection = new Vector3();
const aside = new Vector3(), along = new Vector3(), slickNormal = new Vector3(), reachPoint = new Vector3(), AXIS_X = new Vector3(1, 0, 0);
const near = makeHit(), lookHold = makeHit(), sight = makeHit();

export class Crawler {
  /** The hold found by the last successful query. */
  readonly hold = makeHit();
  /** Direction from the hold to the ball after the last step: the exact local normal. */
  readonly normal = new Vector3(0, 1, 0);
  /** World direction really travelled in the last step. */
  readonly heading = new Vector3();

  constructor(readonly world: PhysicsWorld, readonly minimumGrip: number) {}

  /**
   * Nearest or deepest surface around a point. The climber was outside a moment ago, and the sign of a distance is unreliable at
   * sharp edges, so with `outside` anything claiming to have swallowed the point is read as being in front of it.
   */
  nearest(point: Vector3, reach: number, out: SurfaceHit, outside: boolean): boolean {
    const contacts = this.world.sphereContacts(point, 0, reach);
    let best: SurfaceHit | null = null, least = Infinity;
    for (let i = 0; i < contacts.count; i++) {
      const hit = contacts.hits[i]!;
      if (outside && hit.distance < 0 && hit.frame !== null) { hit.distance = -hit.distance; hit.normal.negate(); }
      if (hit.distance < least) { least = hit.distance; best = hit; }
    }
    if (!best) return false;
    copyHit(best, out);
    return true;
  }

  /** Something to hold on to within arm's reach of the ball, preferring the closest (and staying near `prefer` in corners or across slick bands). */
  findHold(centre: Vector3, out: SurfaceHit, prefer?: Vector3): boolean {
    const contacts = this.world.sphereContacts(centre, 0, BALL + 0.3);
    let best: SurfaceHit | null = null, least = Infinity, nearestDist = Infinity;
    for (let i = 0; i < contacts.count; i++) {
      const hit = contacts.hits[i]!;
      if (hit.distance < 0 && hit.frame !== null) { hit.distance = -hit.distance; hit.normal.negate(); }
      if (hit.distance < nearestDist) { nearestDist = hit.distance; copyHit(hit, near); }
      if (hit.grip <= this.minimumGrip) continue;
      const score = hit.distance + (prefer ? 0.25 * hit.point.distanceTo(prefer) : 0);
      if (score < least) { least = score; best = hit; }
    }
    if (best) { copyHit(best, out); return true; }
    if (nearestDist > BALL + 0.3) return false;
    aside.copy(Math.abs(near.normal.y) < 0.8 ? WORLD_UP : AXIS_X); aside.addScaledVector(near.normal, -aside.dot(near.normal)).normalize();
    along.crossVectors(aside, near.normal); slickNormal.copy(near.normal);
    let found = false; least = Infinity;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      reachPoint.copy(centre).addScaledVector(slickNormal, -0.15).addScaledVector(aside, Math.cos(angle) * 0.48).addScaledVector(along, Math.sin(angle) * 0.48);
      if (!this.nearest(reachPoint, 0.6, near, false) || near.grip <= this.minimumGrip) continue;
      const distance = near.point.distanceTo(centre);
      if (distance >= 0.95) continue;
      const score = distance + (prefer ? 0.25 * near.point.distanceTo(prefer) : 0);
      if (score < least) { least = score; found = true; copyHit(near, out); }
    }
    return found;
  }

  /** Moves a ball that may start inside something out to a free place touching the surface. */
  settle(centre: Vector3, outside = false): void {
    for (let i = 0; i < 8; i++) {
      if (!this.nearest(centre, BALL + 0.4, near, outside)) return;
      const missing = BALL - near.distance;
      if (Math.abs(missing) < 0.004) return;
      centre.addScaledVector(near.normal, clamp(missing, -0.4, 1));
    }
  }

  /**
   * Rolls the ball a short distance. `direction` is where the climber wants to go on the smooth surface with normal `smooth`; the
   * path stays in the plane of those two and follows the contour in it. Returns false when boxed in.
   */
  roll(centre: Vector3, smooth: Vector3, direction: Vector3, distance: number): boolean {
    binormal.crossVectors(smooth, direction);
    if (binormal.lengthSq() < 1e-6) return false;
    binormal.normalize();
    contactNormal.copy(smooth);
    if (this.nearest(centre, BALL + 0.35, near, true)) contactNormal.copy(near.normal);
    for (let attempt = 0; attempt < 5; attempt++) {
      heading.crossVectors(binormal, contactNormal);
      // Touching something exactly sideways says nothing about the way ahead.
      const clear = heading.length();
      if (clear < 0.25) heading.lerp(direction, 1 - clear / 0.25);
      if (heading.lengthSq() < 1e-6) heading.copy(direction);
      heading.normalize();
      probe.copy(centre).addScaledVector(heading, distance);
      if (!this.nearest(probe, BALL + 0.6, near, true)) return false;
      const missing = BALL - near.distance;
      if (missing > 0.0005) {
        // Pushed back by what is ahead: worth it only if some of the step survives.
        probe.addScaledVector(near.normal, missing);
        const kept = (probe.x - centre.x) * heading.x + (probe.y - centre.y) * heading.y + (probe.z - centre.z) * heading.z;
        if (kept < distance * 0.35) { contactNormal.copy(near.normal); continue; }
      } else probe.addScaledVector(near.normal, Math.max(missing, -distance * 1.5));
      this.heading.copy(probe).sub(centre).normalize();
      centre.copy(probe); this.normal.copy(near.normal); copyHit(near, this.hold);
      return true;
    }
    return false;
  }

  /**
   * Rolls an imaginary ball ahead and returns how far it gets along `goal`. With `goal` = up this answers "does this way lead
   * anywhere?". With a shorter `leg` it turns towards the goal after that distance. The place it reached is left in `reached`.
   */
  lookAhead(centre: Vector3, smooth: Vector3, direction: Vector3, goal: Vector3, metres: number, leg = metres): number {
    lookCentre.copy(centre); lookNormal.copy(smooth); lookDirection.copy(direction); lookStart.copy(centre);
    let best = 0; this.travelled = 0;
    const turnAt = leg < metres ? Math.ceil((metres - leg) / LOOK_STEP) : -1;
    this.reached.copy(centre); this.reachedNormal.copy(smooth);
    for (let i = Math.ceil(metres / LOOK_STEP); i > 0; i--) {
      if (!this.roll(lookCentre, lookNormal, lookDirection, LOOK_STEP) || (this.hold.grip <= this.minimumGrip && !this.findHold(lookCentre, lookHold))) break;
      const gain = probe.copy(lookCentre).sub(lookStart).dot(goal);
      this.travelled = Math.max(this.travelled, lookCentre.distanceTo(lookStart));
      if (gain > best) { best = gain; this.reached.copy(lookCentre); this.reachedNormal.copy(this.normal); }
      // The body turns with the surface, and the wanted direction with the body.
      lookNormal.lerp(this.normal, 0.22).normalize();
      if (i === turnAt) { lookDirection.copy(goal); if (Math.abs(goal.dot(lookNormal)) > 0.97) lookDirection.copy(this.heading); }
      lookDirection.addScaledVector(lookNormal, -lookDirection.dot(lookNormal));
      if (lookDirection.lengthSq() < 0.01) lookDirection.copy(this.heading); lookDirection.normalize();
    }
    return best;
  }
  /** Furthest the last look ahead got from where it began, in any direction. */
  travelled = 0;
  readonly reached = new Vector3(); readonly reachedNormal = new Vector3();

  /**
   * A free ball position with a hold within `reach` that can be got to in one long stretch, `turn` (-3 to 3) sideways steps off the way to `goal`.
   * Returns how far it gets along `goal`, or 0 when there is none.
   */
  longReach(centre: Vector3, smooth: Vector3, goal: Vector3, side: Vector3, reach: number, frame: MovingFrame | null, turn: number): number {
    let best = 0.3, found = false;
    {
      const angle = turn * 0.42;
      for (let far = 0.5; far <= reach; far += 0.2) {
        for (let out = -0.25; out < 0.8; out += 0.25) {
          lookCentre.copy(centre).addScaledVector(goal, Math.cos(angle) * far).addScaledVector(side, Math.sin(angle) * far).addScaledVector(smooth, out);
          this.settle(lookCentre);
          if (!this.nearest(lookCentre, BALL + 0.1, near, false) || near.distance < BALL * 0.85 || near.grip <= this.minimumGrip) continue;
          if (near.normal.y < -0.55 || (near.frame !== frame && near.frame === null)) continue;
          lookDirection.copy(lookCentre).sub(centre); const length = lookDirection.length();
          if (length > reach + 0.35 || length < 0.2) continue;
          const gain = lookDirection.dot(goal) - Math.abs(turn) * 0.04;
          if (gain <= best) continue;
          // The way there has to be open, if not straight then swinging out a little.
          lookStart.copy(centre).addScaledVector(smooth, 0.35); lookDirection.copy(lookCentre).addScaledVector(near.normal, 0.2).sub(lookStart);
          const span = lookDirection.length();
          if (this.world.raycast(lookStart, lookDirection.divideScalar(span), span, sight)) continue;
          best = gain; found = true; this.reached.copy(lookCentre); this.reachedNormal.copy(near.normal); copyHit(near, this.hold);
        }
      }
    }
    return found ? best : 0;
  }
}
