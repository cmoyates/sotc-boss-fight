/**
 * Keeps the frame rate by giving up resolution, never the other way round. It only looks at how long frames really take on
 * screen, steps down quickly when the picture stutters, and tries the next step up again after a long calm stretch.
 */
const STEPS = [1, 0.88, 0.77, 0.67], SLOW = 1 / 52, WINDOW = 45;

export class AdaptiveResolution {
  scale = 1;
  private index = 0; private sum = 0; private count = 0; private calm = 0; private patience = 25; private skip = 90;

  /** Real seconds since the last frame. True when the scale has changed. */
  update(seconds: number): boolean {
    if (this.skip > 0) { this.skip--; return false; }
    if (seconds > 0.25) { this.skip = 30; return false; } // a hidden tab or a breakpoint says nothing about speed
    this.sum += seconds;
    if (++this.count < WINDOW) return false;
    const mean = this.sum / this.count; this.sum = this.count = 0;
    if (mean > SLOW) {
      this.calm = 0;
      if (this.index === STEPS.length - 1) return false;
      // Having to come back down means the step up was a mistake: wait longer before trying it again.
      this.patience = Math.min(240, this.patience * 1.8); return this.set(this.index + 1);
    }
    this.calm += mean * WINDOW;
    return this.index > 0 && this.calm > this.patience ? this.set(this.index - 1) : false;
  }
  private set(index: number): boolean { this.index = index; this.scale = STEPS[index]!; this.calm = 0; this.skip = 30; return true; }
}
