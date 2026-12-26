import type { InputFrame } from '../contracts';

export function createEmptyInputFrame(): InputFrame {
  return {
    moveX: 0,
    moveY: 0,
    lookX: 0,
    lookY: 0,
    jump: false,
    grip: false,
    slide: false,
    sprint: false,
    focus: false,
    interact: false,
  };
}

export function copyInputFrame(from: Readonly<InputFrame>, to: InputFrame): InputFrame {
  to.moveX = from.moveX;
  to.moveY = from.moveY;
  to.lookX = from.lookX;
  to.lookY = from.lookY;
  to.jump = from.jump;
  to.grip = from.grip;
  to.slide = from.slide;
  to.sprint = from.sprint;
  to.focus = from.focus;
  to.interact = from.interact;
  return to;
}

export function cloneInputFrame(frame: Readonly<InputFrame>): InputFrame {
  return copyInputFrame(frame, createEmptyInputFrame());
}

/** Records a sequence of fixed-step InputFrames for deterministic replay and testing. */
export class InputRecorder {
  private readonly frames: InputFrame[] = [];
  private active = false;

  get recording(): boolean {
    return this.active;
  }

  get length(): number {
    return this.frames.length;
  }

  start(clearExisting = true): void {
    if (clearExisting) this.frames.length = 0;
    this.active = true;
  }

  stop(): InputFrame[] {
    this.active = false;
    return this.getFrames();
  }

  push(frame: Readonly<InputFrame>): void {
    if (!this.active) return;
    this.frames.push(cloneInputFrame(frame));
  }

  getFrames(): InputFrame[] {
    return this.frames.map(cloneInputFrame);
  }

  toJSON(): string {
    return JSON.stringify(this.frames);
  }

  clear(): void {
    this.frames.length = 0;
  }
}

export interface InputReplayerOptions {
  loop?: boolean;
}

/** Replays a recorded InputFrame array one fixed step at a time. */
export class InputReplayer {
  private readonly frames: InputFrame[];
  private cursor = 0;
  private readonly loop: boolean;

  constructor(frames: ReadonlyArray<Readonly<InputFrame>>, options: InputReplayerOptions = {}) {
    this.frames = frames.map(cloneInputFrame);
    this.loop = options.loop ?? false;
  }

  static fromJSON(json: string, options?: InputReplayerOptions): InputReplayer {
    const parsed = JSON.parse(json) as InputFrame[];
    return new InputReplayer(Array.isArray(parsed) ? parsed : [], options);
  }

  get index(): number {
    return this.cursor;
  }

  get length(): number {
    return this.frames.length;
  }

  get done(): boolean {
    return !this.loop && this.cursor >= this.frames.length;
  }

  reset(): void {
    this.cursor = 0;
  }

  next(out: InputFrame = createEmptyInputFrame()): InputFrame {
    if (this.frames.length === 0) {
      return copyInputFrame(EMPTY_FRAME, out);
    }
    if (this.cursor >= this.frames.length) {
      if (!this.loop) return copyInputFrame(EMPTY_FRAME, out);
      this.cursor = 0;
    }
    const frame = this.frames[this.cursor]!;
    this.cursor++;
    return copyInputFrame(frame, out);
  }
}

const EMPTY_FRAME = createEmptyInputFrame();
