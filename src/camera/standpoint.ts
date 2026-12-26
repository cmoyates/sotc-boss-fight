import { Vector3 } from 'three';
import type { PhysicsWorld, SurfaceHit } from '../contracts';
import { clamp, shortestAngleDelta, smoothstep, wrapAngle } from './spring';

const YAW_OFFSETS = [0, 0.32, -0.32, 0.66, -0.66, 1.05, -1.05, 1.5, -1.5, 2.05, -2.05, 2.65, -2.65];
const PITCH_OFFSETS = [0, -0.36, 0.36];
/** Seconds between surveys. The creature is slow enough that eight a second is plenty. */
const SURVEY_INTERVAL = 0.12;
/** Below this share of the wanted distance the view counts as blocked. */
const OPEN = 0.82;

/**
 * Where to stand while the Ringer is on the creature. The body turns and swings its limbs, so a view that was open a moment ago can end up looking through a leg.
 * A few times a second this looks along a fan of directions around the climber and picks one that is open, on the outside of the wall, and close to where the camera already is.
 * It only proposes a slow turn. The rig applies it when nobody is touching the stick.
 */
export class Standpoint {
  /** Turning speed the rig should apply now, in radians per second. */
  yawRate = 0;
  pitchRate = 0;
  /** 0 when the present view is open, 1 when the Ringer cannot be seen at all. */
  blocked = 0;
  private goalYaw = 0;
  private goalPitch = 0;
  private active = false;
  private clock = 0;
  private readonly direction = new Vector3();
  private readonly eye = new Vector3();
  private readonly back = new Vector3();
  private readonly hit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };

  reset(): void { this.yawRate = this.pitchRate = this.blocked = this.clock = 0; this.active = false; }

  /** How far the camera could stand along `direction`, as a share of `distance`; nothing when the climber could not be seen from there. */
  private openness(world: PhysicsWorld, pivot: Vector3, direction: Vector3, distance: number): number {
    const clear = world.raycast(pivot, direction, distance + 0.3, this.hit) ? Math.max(0, this.hit.distance - 0.3) : distance;
    if (clear < 1) return 0;
    // Faces are one-sided: from inside a limb the way out looks open. Looking back from the camera shows the truth.
    this.eye.copy(pivot).addScaledVector(direction, clear); this.back.copy(direction).multiplyScalar(-1);
    if (world.raycast(this.eye, this.back, clear - 0.3, this.hit)) return 0;
    return clear / distance;
  }

  /** `outward` points away from the wall, or away from the creature's middle when the Ringer stands on it. */
  update(dt: number, world: PhysicsWorld, pivot: Vector3, yaw: number, pitch: number, distance: number, outward: Vector3, onWall: boolean): void {
    this.clock -= dt;
    if (this.clock <= 0) {
      this.clock = SURVEY_INTERVAL;
      this.survey(world, pivot, yaw, pitch, distance, outward, onWall);
    }
    // A turn that starts and stops gently: the speed follows the angle left to go, and changes of speed are limited.
    const urgency = 0.5 + 1.7 * this.blocked * this.blocked;
    const wantedYaw = this.active ? clamp(shortestAngleDelta(yaw, this.goalYaw) * 1.7, -urgency, urgency) : 0;
    const wantedPitch = this.active ? clamp((this.goalPitch - pitch) * 1.5, -urgency * 0.6, urgency * 0.6) : 0;
    const change = (3 + 5 * this.blocked) * dt;
    this.yawRate += clamp(wantedYaw - this.yawRate, -change, change);
    this.pitchRate += clamp(wantedPitch - this.pitchRate, -change, change);
  }

  private look(yaw: number, pitch: number): Vector3 {
    const level = Math.cos(pitch);
    return this.direction.set(Math.sin(yaw) * level, -Math.sin(pitch), Math.cos(yaw) * level);
  }

  private score(world: PhysicsWorld, pivot: Vector3, yaw: number, pitch: number, distance: number, outward: Vector3, onWall: boolean): number {
    const facing = this.look(yaw, pitch).dot(outward), open = facing < -0.2 && onWall ? 0 : this.openness(world, pivot, this.direction, distance);
    // From straight behind, the climber's own back hides the route. A view from the side of the wall shows both, so everything past forty degrees counts the same.
    return 3 * smoothstep(0.15, 0.95, open) + (onWall ? 0.9 : 0.35) * smoothstep(-0.3, 0.72, facing);
  }

  private survey(world: PhysicsWorld, pivot: Vector3, yaw: number, pitch: number, distance: number, outward: Vector3, onWall: boolean): void {
    const facing = this.look(yaw, pitch).dot(outward), open = onWall && facing < -0.2 ? 0 : this.openness(world, pivot, this.direction, distance);
    this.blocked = 1 - smoothstep(0.2, OPEN, open);
    const settled = Math.abs(shortestAngleDelta(yaw, this.goalYaw)) < 0.06 && Math.abs(pitch - this.goalPitch) < 0.06;
    if (open > OPEN && (!onWall || facing > 0.12)) { if (settled || !this.active) { this.active = false; return; } }
    let best = -Infinity, bestYaw = yaw, bestPitch = pitch;
    // The goal of the last survey stays in the running with a small lead, so two equal views do not take turns.
    if (this.active) {
      best = this.score(world, pivot, this.goalYaw, this.goalPitch, distance, outward, onWall) - 0.55 * Math.abs(shortestAngleDelta(yaw, this.goalYaw)) + 0.45;
      bestYaw = this.goalYaw; bestPitch = this.goalPitch;
    }
    for (const yawOffset of YAW_OFFSETS) for (const pitchOffset of PITCH_OFFSETS) {
      const candidateYaw = wrapAngle(yaw + yawOffset), candidatePitch = clamp(clamp(pitch, -0.5, 0.35) + pitchOffset, -0.75, 0.6);
      const score = this.score(world, pivot, candidateYaw, candidatePitch, distance, outward, onWall) - 0.55 * Math.abs(yawOffset) - 0.6 * Math.abs(pitchOffset);
      if (score > best) { best = score; bestYaw = candidateYaw; bestPitch = candidatePitch; }
    }
    this.goalYaw = bestYaw; this.goalPitch = bestPitch; this.active = true;
  }
}
