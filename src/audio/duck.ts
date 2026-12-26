interface Dip { at: number; depth: number; attack: number; hold: number; release: number }

/** Everything makes room for the bell. Overlapping dips do not add up: the deepest wins. Values are dB, 0 or below. */
export class DuckEnvelope {
  private dips: Dip[] = [];

  trigger(at: number, depth: number, attack = 0.12, hold = 0.7, release = 5): void {
    this.dips.push({ at, depth, attack, hold, release });
  }

  value(now: number): number {
    let lowest = 0;
    this.dips = this.dips.filter((dip) => now < dip.at + dip.hold + dip.release);
    for (const dip of this.dips) {
      const t = now - dip.at;
      const amount = t < -dip.attack ? 0 : t < 0 ? 1 + t / dip.attack : t < dip.hold ? 1 : 1 - (t - dip.hold) / dip.release;
      lowest = Math.min(lowest, -dip.depth * Math.max(0, amount));
    }
    return lowest;
  }
}
