import { Vector3, type Matrix4, type Vector4 } from 'three';

/** Ripples look this far beside the point they lie on, as a share of the picture. */
const BESIDE = 0.06, ABOVE = 0.09;
/** Closer than this to the water, it may fill the picture down to its lower edge. */
const NEAR = 14;

/**
 * Where in the picture still water can show. The mirror image is only drawn there: from the meadow the lake is a thin strip,
 * and most of what an image of the whole valley would hold is never looked at.
 */
export class MirrorWindow {
  private readonly points: number[] = [];
  private readonly at = new Vector3();
  constructor(isWater: (x: number, z: number) => boolean, area: { x: number; z: number; half: number }, private readonly step = 6) {
    for (let x = area.x - area.half; x <= area.x + area.half; x += step) for (let z = area.z - area.half; z <= area.z + area.half; z += step) if (isWater(x, z)) this.points.push(x, z);
  }

  /** Writes left, bottom, right, top as shares of the picture. False when no water is in view. `mirrored` is the mirror camera's view projection. */
  fit(mirrored: Matrix4, eye: Vector3, plane: number, out: Vector4): boolean {
    const e = mirrored.elements, { points, step } = this, reach = step * 0.75;
    // How far one metre across or upwards moves a point in clip space, whichever way it lies.
    const across = Math.hypot(e[0]!, e[4]!, e[8]!) * reach, upwards = Math.hypot(e[1]!, e[5]!, e[9]!) * reach;
    let left = 1, bottom = 1, right = -1, top = -1, near = false;
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i]!, z = points[i + 1]!; if (!near && this.at.set(x, plane, z).distanceTo(eye) < NEAR) near = true;
      const w = e[3]! * x + e[7]! * plane + e[11]! * z + e[15]!; if (w < 1) continue;
      const u = (e[0]! * x + e[4]! * plane + e[8]! * z + e[12]!) / w, v = (e[1]! * x + e[5]! * plane + e[9]! * z + e[13]!) / w;
      left = Math.min(left, u - across / w); right = Math.max(right, u + across / w); bottom = Math.min(bottom, v - upwards / w); top = Math.max(top, v + upwards / w);
    }
    if (near) { left = bottom = -1; right = 1; top = Math.max(top, -0.4); }
    if (left >= right || left > 1 || right < -1 || bottom > 1 || top < -1) return false;
    out.set(Math.max(0, left * 0.5 + 0.5 - BESIDE), Math.max(0, bottom * 0.5 + 0.5 - ABOVE), Math.min(1, right * 0.5 + 0.5 + BESIDE), Math.min(1, top * 0.5 + 0.5 + ABOVE));
    return true;
  }
}
