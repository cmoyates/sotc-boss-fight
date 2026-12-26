/** Musical time on the audio clock. Bar and beat numbers count from `origin`. */
export class Transport {
  constructor(readonly bpm: number, readonly beatsPerBar: number, readonly origin = 0) {}

  get beatSeconds() { return 60 / this.bpm; }
  get barSeconds() { return this.beatSeconds * this.beatsPerBar; }

  barAt(time: number): number {
    return Math.floor((time - this.origin) / this.barSeconds + 1e-6);
  }
  timeOfBar(bar: number): number {
    return this.origin + bar * this.barSeconds;
  }
  /** First beat, bar, or the very moment itself, that is not earlier than `time`. */
  quantise(time: number, unit: 'beat' | 'bar' | 'none'): number {
    if (unit === 'none') return time;
    const length = unit === 'beat' ? this.beatSeconds : this.barSeconds;
    return this.origin + Math.ceil((time - this.origin) / length - 1e-6) * length;
  }
}
