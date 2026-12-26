/** Small seeded generator: debris must replay identically, so Math.random is never used. */
export class Random {
  private state: number;
  constructor(seed = 1) { this.state = seed >>> 0; }
  reseed(seed: number): void { this.state = seed >>> 0; }
  /** 0..1 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(low: number, high: number): number { return low + (high - low) * this.next(); }
  /** -1..1 */
  signed(): number { return this.next() * 2 - 1; }
  integer(count: number): number { return Math.min(count - 1, Math.floor(this.next() * count)); }
}
