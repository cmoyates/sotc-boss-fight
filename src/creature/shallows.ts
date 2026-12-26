import { Vector3 } from 'three';
import type { PlayerView } from '../contracts';
import { type Foot, type Gait, sides } from './gait';
import { angle, clamp } from './ik';

// With the knees here, the east lip of the fallen bell looks through the gap
// between the gate hills. The southeast turn puts the left hand beside the eye.
export const shallows = new Vector3(5, 0, 34);
export const finalHeading = 0.64;
const halfStance = 6.4;

function distance(a: Vector3, b: Vector3) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function place(out: Vector3, centre: Vector3, yaw: number, side: number) {
  return out.set(centre.x + halfStance * side * Math.cos(yaw), 0, centre.z - halfStance * side * Math.sin(yaw));
}

// The island and the fallen face split the lake. Pick the shortest open
// passage once, so the injured walker never dithers between opposite banks.
function passage(gait: Gait) {
  const bends = [[-112, -24], [-112, 32], [-57, -28], [-54, 16], [-39, 8],
    [-38, -48], [19, -48], [17, -15], [21, 5], [25, 48], [-52, 50]];
  const points = [gait.centre.clone(), ...bends.map(([x, z]) => new Vector3(x, 0, z)), shallows];
  const costs = points.map(() => Infinity), previous = points.map(() => -1);
  costs[0] = 0;
  const pending = new Set(points.keys());
  while (pending.size) {
    let index = -1;
    for (const candidate of pending) if (index < 0 || costs[candidate] < costs[index]) index = candidate;
    if (index === points.length - 1 || !Number.isFinite(costs[index])) break;
    pending.delete(index);
    const a = points[index];
    for (const next of pending) {
      const b = points[next], length = distance(a, b);
      if (costs[index] + length >= costs[next]) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const blocked = gait.obstacles.some(({ x, z, radius }) => {
        const along = clamp(((x - a.x) * dx + (z - a.z) * dz) / Math.max(0.01, length ** 2));
        return along > 0 && Math.hypot(x - a.x - dx * along, z - a.z - dz * along) < radius + 14;
      });
      if (blocked) continue;
      costs[next] = costs[index] + length;
      previous[next] = index;
    }
  }
  const path: Vector3[] = [];
  for (let index = points.length - 1; index > 0; index = previous[index]) path.unshift(points[index]);
  return path;
}

export function inValley(gait: Gait) {
  const { world } = gait;
  const depth = world.waterHeight(shallows.x, shallows.z) - world.terrainHeight(shallows.x, shallows.z);
  return depth > 0 && depth < 1.2 && !Number.isFinite(world.waterHeight(27, 65));
}

export class LastWalk {
  private readonly path: Vector3[];
  private readonly anchor = new Vector3();
  private readonly print = new Vector3();
  private readonly stride: number;
  private readonly avoid = new Vector3();
  time = 0;
  arrived = false;
  private player?: Vector3;

  constructor(private gait: Gait) {
    this.path = passage(gait);
    this.stride = clamp(distance(gait.centre, shallows) / 10, 4.4, 12.5);
  }

  update(dt: number, player: PlayerView) {
    this.time += dt;
    this.player = player.support?.frame || player.position.y > this.gait.centre.y + 8 ? undefined : player.position;
    if (this.gait.active || this.arrived) return;
    this.arrived = this.time >= 20 && sides.every(side => {
      const foot = this.gait.feet[side];
      return Math.abs(angle(foot.yaw - finalHeading)) < 0.01 &&
        distance(foot.position, place(this.print, shallows, finalHeading, foot.sign)) < 0.1;
    });
  }

  blocked(print: Vector3) {
    return !!this.player && distance(this.player, print) < 8.3;
  }

  crossesPlayer(from: Vector3, to: Vector3) {
    if (!this.player) return false;
    const dx = to.x - from.x, dz = to.z - from.z;
    const phase = clamp(((this.player.x - from.x) * dx + (this.player.z - from.z) * dz) /
      Math.max(0.01, dx * dx + dz * dz));
    return this.blocked(this.print.lerpVectors(from, to, phase));
  }

  // Advance from the last planted ankle rather than chasing the spring-lagged
  // pelvis. On arrival rotate about the landing, then close the trailing foot.
  plan(out: Vector3, foot: Foot, other: Foot, heading: number) {
    const centre = place(this.anchor, other.position, other.yaw, -other.sign);
    if (this.path.length > 1 && distance(centre, this.path[0]) < 5) this.path.shift();
    const goal = this.path[0];
    const remaining = distance(centre, goal);
    const turning = remaining < 0.1 && goal === shallows;
    const desired = turning ? finalHeading : Math.atan2(goal.x - centre.x, goal.z - centre.z);
    const difference = angle(desired - heading);
    const yaw = heading + clamp(difference, -0.51, 0.51);
    const stride = this.stride * (foot.side === 'L' ? 0.86 : 1);
    if (!turning && Math.abs(difference) <= 0.52)
      centre.lerp(goal, Math.min(1, stride / remaining));
    place(out, centre, yaw, foot.sign);
    if (this.player && this.blocked(out)) {
      if (turning) return null;
      this.avoid.subVectors(out, this.player).setY(0);
      if (this.avoid.lengthSq() < 0.01) this.avoid.set(foot.sign * Math.cos(yaw), 0, -foot.sign * Math.sin(yaw));
      out.copy(this.player).add(this.avoid.setLength(8.4));
    }
    if (distance(out, foot.position) < 0.1 && Math.abs(angle(foot.yaw - yaw)) < 0.01) return null;
    return yaw;
  }
}
