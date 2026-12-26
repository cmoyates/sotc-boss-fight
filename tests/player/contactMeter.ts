/**
 * Measures whether hands and feet stay where they are put. It looks only at what is drawn: the bones of the rendered rig against
 * the rendered matrix of the rock they touch, at rendered frames. Used headless by contacts.ts and in the browser by scenarios.
 */
import { Matrix4, Vector3 } from 'three';
import type { MovingFrame, PhysicsWorld, SurfaceHit } from '../../src/contracts';
import type { PlayerAnimator } from '../../src/player/animator';
import type { PlayerController } from '../../src/player/controller';
import { BONE_INDEX, FOREARM, SHIN, THIGH, UPPER_ARM } from '../../src/player/skeleton';

export const LIMBS = ['handL', 'handR', 'footL', 'footR'] as const;
/** Two points on the skin of each limb, so that turning on the spot is seen as well: palm and finger roots, ball and toe tip. */
const POINTS: Record<(typeof LIMBS)[number], { bone: number; at: Vector3 }[]> = {
  handL: [{ bone: BONE_INDEX.handL, at: new Vector3(-0.022, -0.045, 0) }, { bone: BONE_INDEX.handL, at: new Vector3(-0.02, -0.088, 0) }],
  handR: [{ bone: BONE_INDEX.handR, at: new Vector3(0.022, -0.045, 0) }, { bone: BONE_INDEX.handR, at: new Vector3(0.02, -0.088, 0) }],
  footL: [{ bone: BONE_INDEX.toeL, at: new Vector3(0, -0.02, 0) }, { bone: BONE_INDEX.toeL, at: new Vector3(0, -0.018, 0.05) }],
  footR: [{ bone: BONE_INDEX.toeR, at: new Vector3(0, -0.02, 0) }, { bone: BONE_INDEX.toeR, at: new Vector3(0, -0.018, 0.05) }],
};
/** Seconds after which a grab is over and climbing has begun. */
const SETTLED = 0.4;
export interface Hold {
  limb: string; mode: string; frame: string; start: number; seconds: number;
  /** Farthest either point got from where it was planted, and the greatest move between two frames, metres. */
  total: number; step: number;
  /** Distance of the palm or sole from the surface: greatest outside, greatest inside, metres. */
  gap: number; sunk: number;
}
export interface MeterRow { frames: number; /** Frames later than SETTLED after the start of the mode; shares of limbs in the air refer to these. */ settled: number; planted: number; handsUp: number; feetUp: number; bothHandsUp: number; bothFeetUp: number; sliding: number; contactFrames: number; stretch: number[] }
interface Track { active: boolean; hold: Hold; first: Vector3[]; last: Vector3[]; before: Vector3[]; seen: boolean; frame: MovingFrame | null }

export class ContactMeter {
  readonly holds: Hold[] = [];
  readonly rows: Record<string, MeterRow> = {};
  time = 0;
  private readonly tracks: Record<string, Track> = Object.fromEntries(LIMBS.map((name) => [name, { active: false, hold: null as unknown as Hold, first: [new Vector3(), new Vector3()], last: [new Vector3(), new Vector3()], before: [new Vector3(), new Vector3()], seen: false, frame: null }]));
  private readonly hit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };
  private readonly inverse = new Matrix4(); private readonly points = [new Vector3(), new Vector3()]; private readonly probe = new Vector3(); private readonly local = new Vector3();

  /**
   * `drawn` is the matrix a frame is drawn with. `surfaces` answers for the gap; it lives in the simulated pose, so points are carried
   * over through the frame.
   */
  constructor(readonly body: PlayerController, readonly animator: PlayerAnimator, readonly surfaces: PhysicsWorld, readonly drawn: (frame: MovingFrame) => Matrix4) {}

  /** After every rendered frame. */
  sample(dt: number): void {
    this.time += dt;
    const { mode } = this.body, kind = mode === 'hang' && this.body.ledge ? 'ledge' : mode;
    if (mode !== 'climb' && mode !== 'hang' && mode !== 'draw' && mode !== 'vault') { for (const name of LIMBS) this.finish(name); for (const name of LIMBS) this.tracks[name]!.seen = false; return; }
    const row = (this.rows[kind] ??= { frames: 0, settled: 0, planted: 0, handsUp: 0, feetUp: 0, bothHandsUp: 0, bothFeetUp: 0, sliding: 0, contactFrames: 0, stretch: [] }); row.frames++;
    let hands = 0, feet = 0;
    LIMBS.forEach((name, i) => {
      const isHand = i < 2, limb = isHand ? this.animator.hands[i]! : this.animator.feet[i - 2]!, track = this.tracks[name]!, frame = limb.contact.frame;
      if (mode === 'draw' && isHand) { this.finish(name); hands++; return; } // on the key, not on the rock
      const planted = this.isPlanted(limb, isHand, kind);
      POINTS[name].forEach(({ bone, at }, k) => this.points[k]!.copy(at).applyQuaternion(this.animator.rig.rotation[bone]!).add(this.animator.rig.position[bone]!));
      if (frame) { this.inverse.copy(this.drawn(frame)).invert(); for (const p of this.points) p.applyMatrix4(this.inverse); }
      const gap = this.gapAt(this.points[0]!, frame);
      // Whatever the animator believes: close to the rock and moving along it is sliding.
      if (track.seen && track.frame === frame && Math.abs(gap) < 0.02) { row.contactFrames++; if (this.along(this.points[0]!, track.before[0]!, frame) / dt > 0.12) row.sliding++; }
      track.before[0]!.copy(this.points[0]!); track.before[1]!.copy(this.points[1]!); track.seen = true; const sameFrame = track.frame === frame; track.frame = frame;
      if (!planted) { this.finish(name); return; }
      if (isHand) hands++; else feet++; row.planted++;
      if (!track.active || !sameFrame || limb.contact.local.distanceTo(this.held[name]!) > 1e-4) {
        this.finish(name); track.active = true; this.held[name]!.copy(limb.contact.local);
        track.hold = { limb: name, mode: kind, frame: frame?.id ?? 'world', start: this.time, seconds: 0, total: 0, step: 0, gap: 0, sunk: 0 };
        this.points.forEach((p, k) => { track.first[k]!.copy(p); track.last[k]!.copy(p); });
      }
      const { hold } = track; hold.seconds += dt;
      this.points.forEach((p, k) => { hold.total = Math.max(hold.total, p.distanceTo(track.first[k]!)); hold.step = Math.max(hold.step, p.distanceTo(track.last[k]!)); track.last[k]!.copy(p); });
      hold.gap = Math.max(hold.gap, gap); hold.sunk = Math.max(hold.sunk, -gap);
      // A hold that does not move is worth nothing if the arm is drawn out to it like rubber.
      const letter = name.at(-1) as 'L', upper = this.at(isHand ? `upperArm${letter}` : `thigh${letter}`), middle = this.at(isHand ? `forearm${letter}` : `shin${letter}`), end = this.at(isHand ? `hand${letter}` : `foot${letter}`);
      row.stretch.push(Math.abs(middle.distanceTo(end) - (isHand ? FOREARM : SHIN)) + Math.abs(upper.distanceTo(middle) - (isHand ? UPPER_ARM : THIGH)));
    });
    if (this.body.modeTime < SETTLED && mode !== 'vault') return;
    row.settled++; if (hands < 2) row.handsUp++; if (feet < 2) row.feetUp++; if (hands === 0) row.bothHandsUp++; if (feet === 0) row.bothFeetUp++;
  }
  /** Way between two points along the surface found last: peeling off and pressing on are not sliding. */
  private along(now: Vector3, before: Vector3, frame: MovingFrame | null): number {
    this.local.copy(this.hit.normal); if (frame) this.local.transformDirection(this.inverse.copy(frame.matrix).invert());
    this.probe.copy(now).sub(before); return this.probe.addScaledVector(this.local, -this.probe.dot(this.local)).length();
  }
  private at(bone: keyof typeof BONE_INDEX): Vector3 { return this.animator.rig.position[BONE_INDEX[bone]]!; }
  end(): void { for (const name of LIMBS) this.finish(name); }
  private readonly held: Record<string, Vector3> = Object.fromEntries(LIMBS.map((name) => [name, new Vector3(1e9, 0, 0)]));

  private isPlanted(limb: PlayerAnimator['hands'][number], isHand: boolean, kind: string): boolean {
    void isHand; void kind; return limb.planted;
  }
  /** Signed distance to the surface of a point given in the space of `frame`. */
  private gapAt(point: Vector3, frame: MovingFrame | null): number {
    this.probe.copy(point); if (frame) this.probe.applyMatrix4(frame.matrix);
    return this.surfaces.closestSurface(this.probe, 0.4, this.hit) ? this.hit.distance : 0.4;
  }
  private finish(name: string): void {
    const track = this.tracks[name]!; if (!track.active) return;
    track.active = false; if (track.hold.seconds > 0.03) this.holds.push(track.hold);
  }
}

const quantile = (values: number[], q: number) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0; };
/** Table in millimetres. */
export function report(holds: Hold[], rows: Record<string, MeterRow>): string {
  const mm = (v: number) => (v * 1000).toFixed(v < 0.01 ? 1 : 0).padStart(5), percent = (a: number, b: number) => `${((a / Math.max(1, b)) * 100).toFixed(0)}%`.padStart(4), lines: string[] = [];
  lines.push('mode   limbs  holds | total per hold: median   95%   max | per frame: 95%   max | gap: median  95%   max | sunk: 95%   max | holds > 1 cm');
  for (const mode of Object.keys(rows)) for (const kind of ['hand', 'foot']) {
    const list = holds.filter((h) => h.mode === mode && h.limb.startsWith(kind)); if (!list.length) continue;
    const of = (key: 'total' | 'step' | 'gap' | 'sunk', q: number) => mm(quantile(list.map((h) => h[key]), q));
    lines.push(`${mode.padEnd(6)} ${kind}  ${String(list.length).padStart(6)} | ${' '.repeat(16)}${of('total', 0.5)} ${of('total', 0.95)} ${of('total', 1)} | ${' '.repeat(10)}${of('step', 0.95)} ${of('step', 1)} | ${' '.repeat(6)}${of('gap', 0.5)} ${of('gap', 0.95)} ${of('gap', 1)} | ${' '.repeat(5)}${of('sunk', 0.95)} ${of('sunk', 1)} | ${percent(list.filter((h) => h.total > 0.01).length, list.length)}`);
  }
  for (const [mode, row] of Object.entries(rows)) lines.push(`${mode.padEnd(6)} ${row.frames} frames, ${(row.planted / row.frames).toFixed(2)} limbs planted; a hand in the air ${percent(row.handsUp, row.settled)}, both ${percent(row.bothHandsUp, row.settled)}; a foot ${percent(row.feetUp, row.settled)}, both ${percent(row.bothFeetUp, row.settled)}; sliding on the rock in ${percent(row.sliding, row.contactFrames)} of contact frames; bones stretched by ${mm(quantile(row.stretch, 0.99))} mm at 99%, ${mm(quantile(row.stretch, 1))} at most`);
  return lines.join('\n');
}
