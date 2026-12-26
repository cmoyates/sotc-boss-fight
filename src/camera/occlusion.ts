import { Vector3 } from 'three';
import type { PhysicsWorld, SurfaceHit } from '../contracts';
import { clamp, DEG2RAD } from './spring';

export type ProbeStatus = 'clear' | 'predictive' | 'static' | 'moving';

export interface ProbeDebug {
  origin: Vector3;
  end: Vector3;
  status: ProbeStatus;
  distance: number;
}

export interface OcclusionResult {
  /** Safe unobstructed distance along the sightline (considering static & terrain). */
  safeStaticDistance: number;
  /** The same for the line from the climber to the lens alone: what is nearer than the lens here hides the climber. */
  coveredFrom: number;
  /** Safe distance if moving colliders also constrain the sightline. */
  safeMovingDistance: number;
  /** Suggested yaw nudge (radians) to slide around a nearby obstacle. */
  nudgeYaw: number;
  /** Suggested pitch nudge (radians) to slide over a nearby low obstacle. */
  nudgePitch: number;
  /** Frame IDs of moving creature parts currently sweeping between pivot and camera. */
  occludingFrameIds: string[];
  /** True if predictive whiskers sense an obstacle ahead of camera motion. */
  predictiveWarning: boolean;
}

const makeHit = (): SurfaceHit => ({
  point: new Vector3(),
  normal: new Vector3(0, 1, 0),
  distance: Infinity,
  material: 'stone',
  grip: 0.45,
  frame: null,
});

const RING_COUNT = 8;
const PREDICT_COUNT = 3;
const TOTAL_PROBES = 1 + RING_COUNT + PREDICT_COUNT;

const RING_COS: number[] = [];
const RING_SIN: number[] = [];
for (let i = 0; i < RING_COUNT; i++) {
  const a = (i / RING_COUNT) * Math.PI * 2;
  RING_COS.push(Math.cos(a));
  RING_SIN.push(Math.sin(a));
}

// Candidate angular offsets (yawDeg, pitchDeg) for obstacle sliding probes.
const SLIDE_CANDIDATES: ReadonlyArray<[number, number]> = [
  [-12 * DEG2RAD, 0],
  [12 * DEG2RAD, 0],
  [-24 * DEG2RAD, 4 * DEG2RAD],
  [24 * DEG2RAD, 4 * DEG2RAD],
  [0, 11 * DEG2RAD],
  [0, 20 * DEG2RAD],
];

/** A limb between the camera and the climber never brings the camera nearer than this, in metres. */
const LIMB_DISTANCE = 3;

/**
 * Multi-whisker sphere-like occlusion solver and penetration-free projection against PhysicsWorld.
 * Handles terrain, static ruins, and fast-moving creature colliders without per-frame allocation.
 */
export class OcclusionSolver {
  /** Camera clearance sphere radius (larger than near clip plane 0.14 m). */
  readonly clearRadius = 0.34;
  /** Margin kept between camera sphere and raycast hit surface. */
  readonly surfaceMargin = 0.28;
  /** Hard minimum camera distance from pivot. */
  readonly minDistance = 0.55;

  readonly probes: ProbeDebug[] = Array.from({ length: TOTAL_PROBES }, () => ({
    origin: new Vector3(),
    end: new Vector3(),
    status: 'clear' as ProbeStatus,
    distance: 0,
  }));

  readonly result: OcclusionResult = {
    safeStaticDistance: 5,
    coveredFrom: Infinity,
    safeMovingDistance: 5,
    nudgeYaw: 0,
    nudgePitch: 0,
    occludingFrameIds: [],
    predictiveWarning: false,
  };

  // Pre-allocated scratch math objects (zero GC pressure in hot loop)
  private readonly hit = makeHit();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly probeOrigin = new Vector3();
  private readonly probeTarget = new Vector3();
  private readonly probeDir = new Vector3();
  private readonly candDir = new Vector3();
  private readonly worldUp = new Vector3(0, 1, 0);
  private readonly fallbackAxis = new Vector3(1, 0, 0);
  private readonly lateralVel = new Vector3();
  private readonly pushAccum = new Vector3();

  /**
   * Cast center + ring whiskers + velocity-predictive whiskers from `pivot` toward `desiredPos`.
   */
  solveWhiskers(
    world: PhysicsWorld,
    pivot: Vector3,
    desiredPos: Vector3,
    cameraVelocity: Vector3,
    minDist = this.minDistance,
  ): OcclusionResult {
    const res = this.result;
    res.occludingFrameIds.length = 0;
    res.predictiveWarning = false;
    res.coveredFrom = Infinity;

    this.dir.copy(desiredPos).sub(pivot);
    const desiredDist = this.dir.length();
    if (desiredDist < 1e-4) {
      res.safeStaticDistance = minDist;
      res.safeMovingDistance = minDist;
      res.nudgeYaw = 0;
      res.nudgePitch = 0;
      return res;
    }
    this.dir.multiplyScalar(1 / desiredDist);

    // Build orthonormal basis around the sightline
    if (Math.abs(this.dir.dot(this.worldUp)) > 0.98) {
      this.right.crossVectors(this.fallbackAxis, this.dir).normalize();
    } else {
      this.right.crossVectors(this.worldUp, this.dir).normalize();
    }
    this.up.crossVectors(this.dir, this.right).normalize();

    let safeStatic = desiredDist;
    let safeMoving = desiredDist;
    let probeIdx = 0;

    const recordFrameId = (id: string) => {
      if (!res.occludingFrameIds.includes(id)) res.occludingFrameIds.push(id);
    };

    const castWhisker = (
      originOffsetR: number,
      originOffsetU: number,
      targetOffsetR: number,
      targetOffsetU: number,
      predictive: boolean,
      extraLen = 0,
    ) => {
      const p = this.probes[probeIdx++]!;
      this.probeOrigin
        .copy(pivot)
        .addScaledVector(this.right, originOffsetR)
        .addScaledVector(this.up, originOffsetU);
      this.probeTarget
        .copy(pivot)
        .addScaledVector(this.dir, desiredDist + extraLen)
        .addScaledVector(this.right, targetOffsetR)
        .addScaledVector(this.up, targetOffsetU);

      this.probeDir.copy(this.probeTarget).sub(this.probeOrigin);
      const len = this.probeDir.length();
      if (len < 1e-4) {
        p.origin.copy(this.probeOrigin);
        p.end.copy(this.probeTarget);
        p.status = 'clear';
        p.distance = desiredDist;
        return;
      }
      this.probeDir.multiplyScalar(1 / len);

      const hitFound = world.raycast(this.probeOrigin, this.probeDir, len, this.hit);
      p.origin.copy(this.probeOrigin);

      if (!hitFound) {
        p.end.copy(this.probeTarget);
        p.status = 'clear';
        p.distance = desiredDist;
        return;
      }

      p.end.copy(this.hit.point);
      const hitAlongSightline = Math.max(minDist, this.hit.distance - this.surfaceMargin);
      p.distance = hitAlongSightline;

      if (this.hit.frame) {
        p.status = 'moving';
        // Ignore hits extremely close to pivot (the player's own climbing contact surface right behind their torso).
        if (this.hit.distance > 0.35) {
          recordFrameId(this.hit.frame.id);
          // The picture opens a window through a limb in the way, so there is no need to crowd the climber for it.
          if (!predictive && hitAlongSightline < safeMoving) {
            safeMoving = Math.max(hitAlongSightline, Math.min(desiredDist, LIMB_DISTANCE));
          }
        }
      } else {
        p.status = predictive ? 'predictive' : 'static';
        if (predictive) {
          res.predictiveWarning = true;
          // Predictive lead whiskers pre-bias static safe distance smoothly so pull-in starts early.
          const leadDist = Math.min(desiredDist, hitAlongSightline + 0.35);
          if (leadDist < safeStatic) safeStatic = leadDist;
        } else if (hitAlongSightline < safeStatic) {
          safeStatic = hitAlongSightline;
        }
      }
    };

    // 1. Center sightline whisker
    castWhisker(0, 0, 0, 0, false, this.surfaceMargin);
    if (this.probes[0]!.status === 'static') res.coveredFrom = safeStatic;

    // 2. Sphere-like peripheral ring (tighter near pivot, full camera clearance radius at camera end)
    const pivotR = this.clearRadius * 0.42;
    const camR = this.clearRadius;
    for (let i = 0; i < RING_COUNT; i++) {
      const c = RING_COS[i]!;
      const s = RING_SIN[i]!;
      castWhisker(c * pivotR, s * pivotR, c * camR, s * camR, false, this.surfaceMargin * 0.5);
    }

    // 3. Velocity-predictive lead whiskers ahead of coming camera motion
    const velProj = cameraVelocity.dot(this.dir);
    this.lateralVel.copy(cameraVelocity).addScaledVector(this.dir, -velProj);
    const latSpeed = this.lateralVel.length();
    const leadR = clamp(this.lateralVel.dot(this.right) * 0.18, -1.25, 1.25);
    const leadU = clamp(this.lateralVel.dot(this.up) * 0.18, -0.95, 0.95);

    if (latSpeed > 0.25) {
      castWhisker(0, 0, leadR, leadU, true, 0.2);
      castWhisker(0, 0, leadR * 0.55 + camR * 0.5, leadU * 0.55 + camR * 0.4, true, 0.15);
      castWhisker(0, 0, leadR * 0.55 - camR * 0.5, leadU * 0.55 + camR * 0.4, true, 0.15);
    } else {
      // Gentle symmetric look-around anticipation when mostly stationary
      castWhisker(0, 0, camR * 1.45, 0, true, 0);
      castWhisker(0, 0, -camR * 1.45, 0, true, 0);
      castWhisker(0, 0, 0, camR * 1.45, true, 0);
    }

    res.safeStaticDistance = clamp(safeStatic, minDist, desiredDist);
    res.safeMovingDistance = clamp(safeMoving, minDist, desiredDist);

    // 4. Obstacle sliding: if static occlusion cuts significantly into desired distance, probe nearby angles.
    res.nudgeYaw = 0;
    res.nudgePitch = 0;
    if (res.safeStaticDistance < desiredDist * 0.78) {
      let bestScore = res.safeStaticDistance;
      let bestYaw = 0;
      let bestPitch = 0;

      for (let i = 0; i < SLIDE_CANDIDATES.length; i++) {
        const [dYaw, dPitch] = SLIDE_CANDIDATES[i]!;
        // Rotate sightline slightly around worldUp (yaw) and right (pitch)
        const cy = Math.cos(dYaw);
        const sy = Math.sin(dYaw);
        const rx = this.dir.x * cy + this.dir.z * sy;
        const rz = -this.dir.x * sy + this.dir.z * cy;
        const ry = this.dir.y;

        const cp = Math.cos(dPitch);
        const sp = Math.sin(dPitch);
        this.candDir
          .set(rx, ry, rz)
          .multiplyScalar(cp)
          .addScaledVector(this.up, sp)
          .normalize();

        const probeDist = desiredDist + this.surfaceMargin;
        const hitFound = world.raycast(pivot, this.candDir, probeDist, this.hit);
        const clearDist = hitFound && !this.hit.frame
          ? Math.max(minDist, this.hit.distance - this.surfaceMargin)
          : desiredDist;

        // Require meaningful clearance improvement (at least +0.75 m) before nudging angle.
        if (clearDist > bestScore + 0.75) {
          bestScore = clearDist;
          bestYaw = dYaw;
          bestPitch = dPitch;
        }
      }

      if (bestScore > res.safeStaticDistance + 0.75) {
        // Scale nudge proportionally to how much clearance it gains.
        const gain = clamp((bestScore - res.safeStaticDistance) / Math.max(1.0, desiredDist * 0.5), 0, 1);
        res.nudgeYaw = bestYaw * gain * 0.85;
        res.nudgePitch = bestPitch * gain * 0.85;
      }
    }

    return res;
  }

  /** Whether a part of the creature stands between the lens and `point`. What lies within arm's length of the point is what the climber holds on to. */
  covered(world: PhysicsWorld, lens: Vector3, point: Vector3): boolean {
    this.probeDir.copy(point).sub(lens); const reach = this.probeDir.length() - 0.5; if (reach < 0.1) return false;
    return world.raycast(lens, this.probeDir.normalize(), reach, this.hit) && this.hit.frame !== null;
  }

  /** How far from `pivot` the open air begins again behind the wall or hill that hides it from `lens`. Infinity if the lens is in the stone itself. */
  openBehindWall(world: PhysicsWorld, lens: Vector3, pivot: Vector3): number {
    this.probeDir.copy(pivot).sub(lens); const reach = this.probeDir.length(); this.probeDir.normalize(); let gone = 0;
    for (let k = 0; k < 4 && gone < reach; k++) {
      this.probeOrigin.copy(lens).addScaledVector(this.probeDir, gone);
      if (!world.raycast(this.probeOrigin, this.probeDir, reach - gone, this.hit)) return Infinity; // faces are one-sided: from within there is nothing to meet
      gone += this.hit.distance; if (!this.hit.frame) return reach - gone; gone += 0.04;
    }
    return Infinity;
  }

  private readonly enters: number[] = [];
  private readonly leaves: number[] = [];

  /** Distances along `direction` at which a ray goes into the creature. Faces are one-sided, so the same walked backwards gives where it comes out. */
  private crossings(world: PhysicsWorld, from: Vector3, direction: Vector3, length: number, found: number[]): void {
    found.length = 0; let gone = 0;
    for (let k = 0; k < 6 && gone < length; k++) {
      this.probeOrigin.copy(from).addScaledVector(direction, gone);
      if (!world.raycast(this.probeOrigin, direction, length - gone, this.hit)) return;
      gone += this.hit.distance; if (this.hit.frame) found.push(gone); gone += 0.04;
    }
  }

  /**
   * The distance nearest to `wanted` at which the lens stands in the open: in front of a limb that is in the way or beyond it, where the
   * picture opens a window, but never inside. Only the creature counts here. `farthest` is as far as walls and ground leave room.
   */
  openDistance(world: PhysicsWorld, pivot: Vector3, direction: Vector3, wanted: number, farthest: number): number {
    this.crossings(world, pivot, direction, farthest, this.enters);
    this.probeTarget.copy(pivot).addScaledVector(direction, farthest); this.candDir.copy(direction).multiplyScalar(-1);
    this.crossings(world, this.probeTarget, this.candDir, farthest, this.leaves);
    for (let i = 0; i < this.leaves.length; i++) this.leaves[i] = farthest - this.leaves[i]!;
    if (this.enters.length + this.leaves.length === 0) return wanted;
    let best = wanted, cost = Infinity;
    const consider = (distance: number) => {
      if (distance < 1.1 || distance > farthest) return;
      let depth = 0; for (const at of this.enters) if (at < distance) depth++; for (const at of this.leaves) if (at < distance) depth--;
      if (depth > 0) return;
      // Nearer than two metres the climber fills the picture; past the wanted distance they grow small. Either is better than stone.
      const price = Math.abs(distance - wanted) + (distance < 2.2 ? 2.5 * (2.2 - distance) : 0); if (price < cost) { cost = price; best = distance; }
    };
    consider(wanted);
    if (cost > 0) {
      for (const at of this.enters) consider(at - 0.4);
      for (const at of this.leaves) consider(at + 0.5);
    }
    return best;
  }

  /**
   * Final hard penetration guarantee: iteratively projects `pos` out of every intersecting static collider and the terrain,
   * and with `limbs` out of the moving creature as well. Returns true if any depenetration occurred.
   */
  resolvePenetration(
    world: PhysicsWorld,
    pos: Vector3,
    pivot: Vector3,
    limbs = true,
    radius = this.clearRadius,
  ): boolean {
    let adjusted = false;
    const minGroundClearance = radius + 0.06;

    for (let iter = 0; iter < 6; iter++) {
      let iterMoved = false;

      // 1. Terrain floor clearance
      const groundY = Math.max(world.terrainHeight(pos.x, pos.z), world.waterHeight(pos.x, pos.z));
      if (Number.isFinite(groundY) && pos.y < groundY + minGroundClearance) {
        pos.y = groundY + minGroundClearance;
        adjusted = true;
        iterMoved = true;
      }

      // 2. Sphere contacts against all static meshes, moving creature parts, and terrain
      const contacts = world.sphereContacts(pos, radius, 0.06);
      if (contacts.count > 0) {
        this.pushAccum.set(0, 0, 0);
        let deepest = 0;
        for (let i = 0; i < contacts.count; i++) {
          const hit = contacts.hits[i]!;
          if (hit.distance < 0 && (limbs || !hit.frame)) {
            const pen = -hit.distance + 0.015;
            this.pushAccum.addScaledVector(hit.normal, pen);
            if (pen > deepest) deepest = pen;
          }
        }
        if (deepest > 1e-4) {
          const pushLen = this.pushAccum.length();
          if (pushLen > 1e-5) {
            // Cap single iteration push so opposing walls average cleanly rather than oscillating.
            const step = Math.min(pushLen, Math.max(deepest * 1.05, radius * 1.5));
            pos.addScaledVector(this.pushAccum, step / pushLen);
            adjusted = true;
            iterMoved = true;
          }
        }
      }

      if (!iterMoved) break;
    }

    // One last terrain clamp in case a downward normal pushed us slightly below ground
    const finalGroundY = Math.max(world.terrainHeight(pos.x, pos.z), world.waterHeight(pos.x, pos.z));
    if (Number.isFinite(finalGroundY) && pos.y < finalGroundY + minGroundClearance) {
      pos.y = finalGroundY + minGroundClearance;
      adjusted = true;
    }

    // Still enclosed, for instance between two closing limbs: take the farthest free spot on the way in to the climber, not a leap to their shoulder.
    if (this.deepest(world, pos, radius * 0.85, limbs) < -0.02) {
      this.probeOrigin.copy(pos);
      for (let k = 1; k <= 14; k++) {
        pos.lerpVectors(this.probeOrigin, pivot, k / 16);
        const g = Math.max(world.terrainHeight(pos.x, pos.z), world.waterHeight(pos.x, pos.z));
        if (Number.isFinite(g) && pos.y < g + minGroundClearance) pos.y = g + minGroundClearance;
        if (this.deepest(world, pos, radius * 0.85, limbs) >= -0.01) break;
      }
      adjusted = true;
    }

    return adjusted;
  }

  private deepest(world: PhysicsWorld, pos: Vector3, radius: number, limbs: boolean): number {
    const contacts = world.sphereContacts(pos, radius, 0.01); let deepest = 0;
    for (let i = 0; i < contacts.count; i++) { const hit = contacts.hits[i]!; if (limbs || !hit.frame) deepest = Math.min(deepest, hit.distance); }
    return deepest;
  }
}
