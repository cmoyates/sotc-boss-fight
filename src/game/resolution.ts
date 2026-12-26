/**
 * Keeps the frame rate by giving up resolution, never the other way round. It only looks at how long frames really take on
 * screen, steps down quickly when the picture stutters, and tries the next step up again after a long calm stretch. The
 * steps are small because the picture is resolved over several frames, which hides one of them almost completely.
 */
const STEPS = [1, 0.92, 0.84, 0.76, 0.68], WINDOW = 60;
/** The frame time to hold, with the little a clock wanders, and the one from which a single small step is not enough. */
const SLOW = 1 / 58.5, VERY_SLOW = 1 / 50;
/** The longest frames of a window are left out: something was loaded or thrown away, and fewer pixels would not have helped. */
const HITCHES = 2;

export class AdaptiveResolution {
  scale = 1;
  private index = 0; private readonly window = new Float64Array(WINDOW); private count = 0;
  private calm = 0; private patience = 25; private skip = 90;

  /** Real seconds since the last frame. True when the scale has changed. */
  update(seconds: number): boolean {
    if (this.skip > 0) { this.skip--; return false; }
    if (seconds > 0.25) { this.skip = 30; this.count = 0; return false; } // a hidden tab or a breakpoint says nothing about speed
    this.window[this.count++] = seconds;
    if (this.count < WINDOW) return false;
    this.count = 0; this.window.sort();
    let sum = 0; for (let i = 0; i < WINDOW - HITCHES; i++) sum += this.window[i]!;
    const mean = sum / (WINDOW - HITCHES);
    if (mean > SLOW) {
      this.calm = 0;
      if (this.index === STEPS.length - 1) return false;
      // Having to come back down means the step up was a mistake: wait longer before trying it again.
      this.patience = Math.min(240, this.patience * 1.8); return this.set(Math.min(STEPS.length - 1, this.index + (mean > VERY_SLOW ? 2 : 1)));
    }
    this.calm += mean * WINDOW;
    return this.index > 0 && this.calm > this.patience ? this.set(this.index - 1) : false;
  }
  private set(index: number): boolean { this.index = index; this.scale = STEPS[index]!; this.calm = 0; this.skip = 30; return true; }
}
