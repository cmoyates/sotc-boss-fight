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
export interface MeterRow { frames: number; /** Frames later than SETTLED after the start of the mode; shares of limbs in the air refer to these. */ settled: number; planted: number; handsUp: number; feetUp: number; bothHandsUp: number; bothFeetUp: number; sliding: number; contactFrames: number; stretch: number[]; /** Of all frames with the mode a frame old: none of the four limbs is still against anything. */ noneStill: number; compared: number; /** Frames with the chest, hips or head, and with a knee, deeper in the rock than BURIED. */ bodyBuried: number; kneeBuried: number }
/** A limb creeping: too slow for a step, too fast for a hold, whatever the animator calls it. */
export interface Creep { limb: string; mode: string; since: number; frame: string; start: number; seconds: number; metres: number; state: string }
/** A joint that is suddenly somewhere else: farther from where its own motion was taking it than a body can manage in one frame. */
export interface Jump { joint: string; change: string; since: number; frame: string; start: number; metres: number; state: string }
const JOINTS = ['handL', 'handR', 'forearmL', 'forearmR', 'shinL', 'shinR', 'toeL', 'toeR', 'head', 'spine3', 'hips'] as const;
/** Metres in one frame. A fast reach gains about three centimetres a frame. */
const JUMP = 0.07;
interface Track { active: boolean; hold: Hold; first: Vector3[]; last: Vector3[]; before: Vector3[]; seen: boolean; frame: MovingFrame | null }

export class ContactMeter {
  readonly holds: Hold[] = [];
  readonly rows: Record<string, MeterRow> = {};
  readonly creeps: Creep[] = [];
  /** Everything a limb might be following. Set it to have creeping measured. */
  parts: MovingFrame[] = [];
  time = 0;
  private readonly tracks: Record<string, Track> = Object.fromEntries(LIMBS.map((name) => [name, { active: false, hold: null as unknown as Hold, first: [new Vector3(), new Vector3()], last: [new Vector3(), new Vector3()], before: [new Vector3(), new Vector3()], seen: false, frame: null }]));
  private readonly hit: SurfaceHit = { point: new Vector3(), normal: new Vector3(), distance: 0, material: 'stone', grip: 0, frame: null };
  private readonly inverse = new Matrix4(); private readonly points = [new Vector3(), new Vector3()]; private readonly probe = new Vector3(); private readonly local = new Vector3();

  /**
   * `drawn` is the matrix a frame is drawn with. `surfaces` answers for the gap; it lives in the simulated pose, so points are carried
   * over through the frame.
   */
  constructor(readonly body: PlayerController, readonly animator: PlayerAnimator, readonly surfaces: PhysicsWorld, readonly drawn: (frame: MovingFrame) => Matrix4) {}

  private creepFresh = true; private readonly was: Vector3[][] = LIMBS.map(() => []); private readonly wasWorld = LIMBS.map(() => new Vector3()); private readonly runs = LIMBS.map(() => ({ seconds: 0, metres: 0, state: '' }));
  /** Asks nobody what is planted: compares each limb's bone with whichever part of the creature it follows best. */
  private creep(dt: number): void {
    const { mode, modeTime } = this.body; if ((mode !== 'climb' && mode !== 'hang') || !this.parts.length) { this.flushCreeps(); return; }
    this.creepMode = mode === 'hang' && this.body.ledge ? 'ledge' : mode; this.creepSince = modeTime;
    const kind = mode === 'hang' && this.body.ledge ? 'ledge' : mode, least = LIMBS.map((name, i) => (this.creepFresh ? NaN : this.at(i < 2 ? name as 'handL' : i === 2 ? 'toeL' : 'toeR').distanceTo(this.wasWorld[i]!)));
    // Only what it touches, what is nearest and what carries the body can be followed; any other part that keeps pace does so by chance.
    const followed = LIMBS.map((name, i) => {
      const contact = (i < 2 ? this.animator.hands[i]! : this.animator.feet[i - 2]!).contact.frame, around = this.body.frame; this.local.copy(this.wasPlace(i, name)); if (around) this.local.applyMatrix4(this.inverse.copy(this.drawn(around)).invert());
      this.gapAt(this.local, around); return [contact, this.hit.frame, around];
    });
    this.parts.forEach((part, p) => {
      this.inverse.copy(this.drawn(part)).invert();
      LIMBS.forEach((name, i) => { this.probe.copy(this.at(i < 2 ? name as 'handL' : i === 2 ? 'toeL' : 'toeR')).applyMatrix4(this.inverse); const before = (this.was[i]![p] ??= new Vector3()); if (!this.creepFresh && followed[i]!.includes(part)) least[i] = Math.min(least[i]!, this.probe.distanceTo(before)); before.copy(this.probe); });
    });
    LIMBS.forEach((name, i) => this.wasWorld[i]!.copy(this.at(i < 2 ? name as 'handL' : i === 2 ? 'toeL' : 'toeR')));
    if (this.creepFresh) { this.creepFresh = false; for (const run of this.runs) run.seconds = run.metres = 0; return; }
    let still = 0;
    LIMBS.forEach((name, i) => {
      const speed = least[i]! / dt, run = this.runs[i]!, limb = i < 2 ? this.animator.hands[i]! : this.animator.feet[i - 2]!;
      if (speed < 0.01) still++;
      if (speed >= 0.01 && speed < 0.35) { run.seconds += dt; run.metres += least[i]!; run.state = limb.planted ? 'planted' : limb.stepping ? 'moving' : 'free'; return; }
      this.endCreep(i);
    });
    const row = this.rows[kind]; if (row) { row.compared++; if (!still) row.noneStill++; }
  }

  private creepMode = ''; private creepSince = 0;
  private wasPlace(i: number, name: (typeof LIMBS)[number]): Vector3 { return this.at(i < 2 ? name as 'handL' : i === 2 ? 'toeL' : 'toeR'); }
  private endCreep(i: number): void {
    const run = this.runs[i]!; if (run.seconds > 0.12) this.creeps.push({ limb: LIMBS[i]!, mode: this.creepMode, since: this.creepSince, frame: this.body.frame?.id ?? 'world', start: this.time, seconds: run.seconds, metres: run.metres, state: run.state });
    run.seconds = run.metres = 0;
  }
  private flushCreeps(): void { for (let i = 0; i < 4; i++) this.endCreep(i); this.creepFresh = true; }

  readonly jumps: Jump[] = [];
  private readonly places = JOINTS.map(() => [] as { at: Vector3; way: Vector3 }[]); private jumpFrames = 0; private modeNow = ''; private modeBefore = '';
  /** Forget where the joints were: the body has been put somewhere else on purpose. */
  cut(): void { this.jumpFrames = 0; }
  /** Every joint's path, seen from whichever part of the creature makes it smoothest, compared with going on as in the frame before. */
  private jump(dt: number): void {
    const { mode, modeTime } = this.body; if (mode !== this.modeNow) { this.modeBefore = this.modeNow; this.modeNow = mode; }
    const least = JOINTS.map(() => Infinity), frames: (MovingFrame | null)[] = [null, ...this.parts];
    frames.forEach((part, p) => {
      if (part) this.inverse.copy(this.drawn(part)).invert(); else this.inverse.identity();
      JOINTS.forEach((name, i) => {
        const place = (this.places[i]![p] ??= { at: new Vector3(), way: new Vector3() }); this.probe.copy(this.at(name)).applyMatrix4(this.inverse); this.local.copy(this.probe).sub(place.at).divideScalar(dt);
        least[i] = Math.min(least[i]!, this.local.distanceTo(place.way) * Math.min(dt, 1 / 60)); place.at.copy(this.probe); place.way.copy(this.local);
      });
    });
    if (++this.jumpFrames < 3) return;
    JOINTS.forEach((name, i) => {
      if (least[i]! < JUMP) return;
      const limb = /[LR]$/.test(name) ? (i < 4 ? this.animator.hands : this.animator.feet)[name.endsWith('L') ? 0 : 1] : null;
      this.jumps.push({ joint: name, change: `${this.modeBefore}>${mode}`, since: modeTime, frame: this.body.frame?.id ?? 'world', start: this.time, metres: least[i]!, state: !limb ? '' : limb.planted ? 'planted' : limb.stepping ? 'moving' : 'free' });
    });
  }

  /** After every rendered frame. */
  sample(dt: number): void {
    this.time += dt; this.creep(dt); this.jump(dt);
    const { mode } = this.body, kind = mode === 'hang' && this.body.ledge ? 'ledge' : mode;
    if (mode !== 'climb' && mode !== 'hang' && mode !== 'draw' && mode !== 'vault') { for (const name of LIMBS) this.finish(name); for (const name of LIMBS) this.tracks[name]!.seen = false; return; }
    const row = (this.rows[kind] ??= { frames: 0, settled: 0, planted: 0, handsUp: 0, feetUp: 0, bothHandsUp: 0, bothFeetUp: 0, sliding: 0, contactFrames: 0, stretch: [], noneStill: 0, compared: 0, bodyBuried: 0, kneeBuried: 0 }); row.frames++;
    const around = this.body.frame, inside = (names: readonly (keyof typeof BONE_INDEX)[]) => names.some((name) => { this.local.copy(this.at(name)); if (around) this.local.applyMatrix4(this.inverse.copy(this.drawn(around)).invert()); return this.gapAt(this.local, around, 1.5) < -BURIED; });
    if (inside(['spine3', 'hips', 'head'])) row.bodyBuried++; if (inside(['shinL', 'shinR'])) row.kneeBuried++;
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
      // A hold that is itself shifted while the limb stays planted is a slide, not a new hold.
      if (!track.active || !sameFrame) {
        this.finish(name); track.active = true;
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
  end(): void { this.flushCreeps(); for (const name of LIMBS) this.finish(name); }

  private isPlanted(limb: PlayerAnimator['hands'][number], isHand: boolean, kind: string): boolean {
    void isHand; void kind; return limb.planted;
  }
  /** Signed distance to the surface of a point given in the space of `frame`. */
  private gapAt(point: Vector3, frame: MovingFrame | null, radius = 0.4): number {
    this.probe.copy(point); if (frame) this.probe.applyMatrix4(frame.matrix);
    return this.surfaces.closestSurface(this.probe, radius, this.hit) ? this.hit.distance : ((this.hit.frame = null), radius);
  }
  private finish(name: string): void {
    const track = this.tracks[name]!; if (!track.active) return;
    track.active = false; if (track.hold.seconds > 0.03) this.holds.push(track.hold);
  }
}

/** This far inside, a joint is no longer covered by cloth and rough stone. */
const BURIED = 0.1;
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
  for (const [mode, row] of Object.entries(rows)) lines.push(`${mode.padEnd(6)} ${row.frames} frames, ${(row.planted / row.frames).toFixed(2)} limbs planted; a hand in the air ${percent(row.handsUp, row.settled)}, both ${percent(row.bothHandsUp, row.settled)}; a foot ${percent(row.feetUp, row.settled)}, both ${percent(row.bothFeetUp, row.settled)}; sliding on the rock in ${percent(row.sliding, row.contactFrames)} of contact frames; nothing still ${percent(row.noneStill, row.compared)}; in the rock: body ${percent(row.bodyBuried, row.frames)}, a knee ${percent(row.kneeBuried, row.frames)}; bones stretched by ${mm(quantile(row.stretch, 0.99))} mm at 99%, ${mm(quantile(row.stretch, 1))} at most`);
  return lines.join('\n');
}
