/** Shuffle-bag choice: every variant is heard before any repeats, and never the same one twice in a row. */
export class VariantPicker {
  private readonly bags = new Map<string, number[]>();
  private readonly last = new Map<string, number>();

  constructor(private readonly random: () => number = Math.random) {}

  next(group: string, count: number): number {
    if (count <= 1) return 0;
    let bag = this.bags.get(group);
    if (!bag) this.bags.set(group, (bag = []));
    if (!bag.length) {
      for (let i = 0; i < count; i++) bag.push(i);
      for (let i = count - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
      // The bag is drawn from its end: keep the previous pick away from there.
      if (bag[count - 1] === this.last.get(group)) [bag[0], bag[count - 1]] = [bag[count - 1]!, bag[0]!];
    }
    const pick = bag.pop()!;
    this.last.set(group, pick);
    return pick;
  }

  /** Uniform in [-spread, spread]. */
  jitter(spread: number): number {
    return (this.random() * 2 - 1) * spread;
  }

  between(low: number, high: number): number {
    return low + this.random() * (high - low);
  }
}
