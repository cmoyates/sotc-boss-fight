/** Who makes room for whom. Everything here is dB, 0 or below when read, positive when written down as a depth. */
export type DuckTarget = 'music' | 'world' | 'creature' | 'player' | 'inside';
export interface DuckShape {
  depth: Partial<Record<DuckTarget, number>>;
  /** Seconds. The dip is complete when the sound that causes it arrives. */
  attack: number;
  hold: number;
  release: number;
}

/**
 * The moments that own the mix. The score's own part in the first notice and in a drawn stay is not here: the director
 * cuts the stems for those, and the cue that follows uses the same input, so ducking music would only duck the cue.
 */
export const DUCKS = {
  toll: { depth: { music: 4, world: 6, creature: 5, player: 2, inside: 3 }, attack: 0.15, hold: 1.2, release: 3 },
  firstNotice: { depth: { world: 14, creature: 7, player: 5, inside: 6 }, attack: 0.1, hold: 1.6, release: 4 },
  stayDrawn: { depth: { world: 12, player: 4, inside: 8 }, attack: 0.05, hold: 3.5, release: 5 },
  heave: { depth: { music: 3, world: 4, inside: 4 }, attack: 0.12, hold: 0.55, release: 0.8 },
  gasp: { depth: { music: 2, world: 4, inside: 3 }, attack: 0.04, hold: 0.38, release: 0.65 },
  lament: { depth: { music: 12, world: 5, player: 4, inside: 6 }, attack: 0.4, hold: 6.5, release: 3.5 },
  cry: { depth: { music: 4, world: 5, player: 2 }, attack: 0.1, hold: 1.4, release: 2.5 },
  collapse: { depth: { music: 4, world: 6, player: 2 }, attack: 0.1, hold: 3, release: 6 },
  human: { depth: { music: 8, world: 9, player: 4 }, attack: 0.05, hold: 2.5, release: 7 },
} satisfies Record<string, DuckShape>;
export type DuckName = keyof typeof DUCKS;

interface Dip { shape: DuckShape; at: number; amount: number }

/** Overlapping dips do not add up: the deepest wins. */
export class Ducking {
  private dips: Dip[] = [];

  /** `at` is when the sound reaches the listener, `amount` 0..1 scales the depth. */
  trigger(shape: DuckShape, at: number, amount = 1): void {
    this.dips.push({ shape, at, amount });
  }

  /** dB for one bus at one moment. */
  value(target: DuckTarget, now: number): number {
    let lowest = 0;
    for (const { shape, at, amount } of this.dips) {
      const depth = (shape.depth[target] ?? 0) * amount;
      const t = now - at;
      const reached = t < -shape.attack ? 0 : t < 0 ? 1 + t / shape.attack : t < shape.hold ? 1 : 1 - (t - shape.hold) / shape.release;
      lowest = Math.min(lowest, -depth * Math.max(0, reached));
    }
    return lowest;
  }

  forget(now: number): void {
    this.dips = this.dips.filter(({ shape, at }) => now < at + shape.hold + shape.release);
  }
}
