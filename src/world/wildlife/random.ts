/** Small seeded generator (mulberry32). Everything alive draws from one of these so that a replay is identical. */
export class Random {
  private state: number;
  constructor(seed: number) { this.state = seed >>> 0; }
  /** 0 <= value < 1 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(low: number, high: number): number { return low + (high - low) * this.next(); }
  /** Integer in low..high inclusive. */
  integer(low: number, high: number): number { return low + Math.floor(this.next() * (high - low + 1)); }
  chance(probability: number): boolean { return this.next() < probability; }
  sign(): number { return this.next() < 0.5 ? -1 : 1; }
}
