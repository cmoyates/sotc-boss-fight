import type { InputFrame } from '../contracts';
import type { SettingsStore } from '../ui/settings';
import { createSettings } from '../ui/settings';
import {
  DEFAULT_LOOK_STICK_CONFIG,
  DEFAULT_MOVE_STICK_CONFIG,
  LookStickProcessor,
  shapeMoveStick,
  type LookStickConfig,
  type MoveStickConfig,
  type StickOutput,
} from './curves';
import { copyInputFrame, createEmptyInputFrame, type InputRecorder, type InputReplayer } from './recorder';

export type InputDevice = 'gamepad' | 'keyboard';

export type MenuNavAction = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back';

export interface GamepadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: ReadonlyArray<number>;
  readonly buttons: ReadonlyArray<{ readonly pressed: boolean; readonly value: number }>;
  readonly vibrationActuator?: {
    playEffect?(
      type: 'dual-rumble',
      params: { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number },
    ): Promise<string> | void;
    pulse?(value: number, duration: number): Promise<boolean> | void;
    reset?(): Promise<string> | void;
  } | null;
}

export interface CreateInputOptions {
  settings?: SettingsStore;
  moveConfig?: Partial<MoveStickConfig>;
  lookConfig?: Partial<LookStickConfig>;
  /** Override gamepad source for deterministic tests. */
  getGamepads?: () => ReadonlyArray<GamepadLike | null>;
  /** Mouse radians per CSS pixel at sensitivity 1.0. */
  mouseSensitivity?: number;
  /** Walk modifier multiplier for Alt key (0..1). */
  walkScale?: number;
  /** Disable automatic pointer-lock request on canvas click (e.g. in embedded UI). */
  autoPointerLock?: boolean;
}

export interface InputSystem {
  /** Sample one fixed step of intent. Edge events are never lost between calls. */
  step(dt: number, out?: InputFrame): InputFrame;
  /** Poll discrete navigation events for the pause menu (works for controller & keyboard). */
  pollMenuNav(dt: number): MenuNavAction[];
  /** Last active input device ('gamepad' or 'keyboard'). */
  readonly device: InputDevice;
  /** Subscribe to device changes (returns unsubscribe). */
  onDeviceChange(cb: (device: InputDevice) => void): () => void;
  /** Subscribe to pause button presses (Options / Esc). */
  onPause(cb: () => void): () => void;
  /** Subscribe to photo-camera toggle presses (hidden key P). */
  onPhotoToggle(cb: () => void): () => void;
  /** Return the currently active connected gamepad, if any. */
  getActiveGamepad(): GamepadLike | null;
  /** Request pointer lock on the canvas (raw unadjustedMovement when available). */
  requestPointerLock(): void;
  /** Release pointer lock if active. */
  exitPointerLock(): void;
  readonly pointerLocked: boolean;
  /** Attach an InputRecorder to capture every emitted InputFrame. */
  setRecorder(recorder: InputRecorder | null): void;
  /** Attach an InputReplayer to drive step() from recorded frames. */
  setReplayer(replayer: InputReplayer | null): void;
  /** Inject synthetic key or pointer events cleanly (useful for lab/tests). */
  setPaused(paused: boolean): void;
  /** Current raw keyboard states for photo-mode auxiliary keys (e.g. Q/E roll, [/] FOV). */
  isKeyDown(code: string): boolean;
  dispose(): void;
}

// Standard Gamepad API button indices (DualSense standard mapping)
const BTN_CROSS = 0;
const BTN_CIRCLE = 1;
const BTN_SQUARE = 2;
const BTN_R1 = 5;
const BTN_L2 = 6;
const BTN_R2 = 7;
const BTN_OPTIONS = 9;
const BTN_L3 = 10;
const BTN_DPAD_UP = 12;
const BTN_DPAD_DOWN = 13;
const BTN_DPAD_LEFT = 14;
const BTN_DPAD_RIGHT = 15;

// Trigger Schmitt hysteresis: crisp early grab (0.22), deliberate release (0.10) to avoid accidental drops.
const TRIGGER_ON_THRESHOLD = 0.22;
const TRIGGER_OFF_THRESHOLD = 0.1;
const FULL_STICK_SPRINT_THRESHOLD = 0.95;
const FULL_STICK_SPRINT_RELEASE = 0.7;
const FULL_STICK_SPRINT_TIME = 0.4;

function defaultGetGamepads(): ReadonlyArray<GamepadLike | null> {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  return navigator.getGamepads() as unknown as ReadonlyArray<GamepadLike | null>;
}

export function createInput(canvas: HTMLCanvasElement | null, options: CreateInputOptions = {}): InputSystem {
  const settings = options.settings ?? createSettings({ persist: false });
  const moveConfig: MoveStickConfig = { ...DEFAULT_MOVE_STICK_CONFIG, ...options.moveConfig };
  const lookProcessor = new LookStickProcessor(options.lookConfig);
  const getGamepads = options.getGamepads ?? defaultGetGamepads;
  const mouseRadPerPx = options.mouseSensitivity ?? 0.0024;
  const walkScale = options.walkScale ?? 0.42;
  const autoPointerLock = options.autoPointerLock ?? true;

  const frame = createEmptyInputFrame();
  const moveOut: StickOutput = { x: 0, y: 0, magnitude: 0, rawMagnitude: 0 };
  const lookOut: StickOutput = { x: 0, y: 0, magnitude: 0, rawMagnitude: 0 };

  let currentDevice: InputDevice = 'keyboard';
  let activeGamepadIndex = -1;
  let paused = false;
  let pointerLocked = false;
  let pointerDragging = false;
  let lastDragX = 0;
  let lastDragY = 0;

  // Keyboard & mouse held state + last-key SOCD priority for crisp WASD direction changes
  const keysDown = new Set<string>();
  const mouseDown = new Set<number>();
  let lastHorizKey: 'KeyA' | 'KeyD' | null = null;
  let lastVertKey: 'KeyW' | 'KeyS' | null = null;

  // Hysteresis state for analog triggers (L2 focus, R2 grip)
  let r2Engaged = false;
  let l2Engaged = false;

  // Accumulated mouse delta between fixed steps (never lost)
  let accumMouseX = 0;
  let accumMouseY = 0;

  // Latched edge presses between fixed steps (never lost even on sub-step taps)
  let latchJump = false;
  let latchSlide = false;
  let latchInteract = false;
  let latchSprintToggle = false;
  let latchGripToggle = false;

  // Toggle states when settings use 'toggle' mode
  let sprintToggled = false;
  let gripToggled = false;

  // Sustained full-stick auto-sprint timer
  let fullStickTimer = 0;
  let autoSprintActive = false;

  // Previous gamepad button states for edge detection
  let prevPadCross = false;
  let prevPadCircle = false;
  let prevPadSquare = false;
  let prevPadL3 = false;
  let prevPadGrip = false;
  let prevPadOptions = false;
  let prevPadDpadUp = false;
  let prevPadDpadDown = false;
  let prevPadDpadLeft = false;
  let prevPadDpadRight = false;

  // Menu navigation repeat timers (controller & keyboard)
  const navQueue: MenuNavAction[] = [];
  let stickNavDirY = 0;
  let stickNavDirX = 0;
  let stickNavTimer = 0;

  const deviceListeners = new Set<(d: InputDevice) => void>();
  const pauseListeners = new Set<() => void>();
  const photoListeners = new Set<() => void>();

  let recorder: InputRecorder | null = null;
  let replayer: InputReplayer | null = null;

  const setDevice = (next: InputDevice) => {
    if (next === currentDevice) return;
    currentDevice = next;
    for (const cb of deviceListeners) cb(next);
  };

  const emitPause = () => {
    for (const cb of pauseListeners) cb();
  };

  const emitPhotoToggle = () => {
    for (const cb of photoListeners) cb();
  };

  const selectGamepad = (): GamepadLike | null => {
    const pads = getGamepads();
    let fallback: GamepadLike | null = null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      if (p.index === activeGamepadIndex) return p;
      // Prefer DualSense / Sony Wireless Controller if multiple gamepads are attached.
      const id = (p.id ?? '').toLowerCase();
      if (id.includes('dualsense') || id.includes('054c') || id.includes('wireless controller')) {
        activeGamepadIndex = p.index;
        return p;
      }
      if (!fallback) fallback = p;
    }
    if (fallback) activeGamepadIndex = fallback.index;
    return fallback;
  };

  const btnPressed = (pad: GamepadLike, index: number): boolean => {
    const b = pad.buttons[index];
    return !!b && (b.pressed || b.value > 0.5);
  };

  const btnTriggerHysteresis = (pad: GamepadLike, index: number, wasEngaged: boolean): boolean => {
    const b = pad.buttons[index];
    if (!b) return false;
    const v = b.value;
    if (wasEngaged) return b.pressed || v > TRIGGER_OFF_THRESHOLD;
    return b.pressed || v >= TRIGGER_ON_THRESHOLD;
  };

  const requestPointerLock = () => {
    if (!canvas || typeof canvas.requestPointerLock !== 'function') return;
    try {
      // Request raw unadjusted mouse movement when supported (Chromium/Edge/modern browsers).
      const result = (canvas.requestPointerLock as (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void)({
        unadjustedMovement: true,
      });
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          try {
            canvas.requestPointerLock();
          } catch {
            // Pointer lock may be rejected outside a user gesture.
          }
        });
      }
    } catch {
      try {
        canvas.requestPointerLock();
      } catch {
        // Ignore.
      }
    }
  };

  const exitPointerLock = () => {
    if (typeof document !== 'undefined' && document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore.
      }
    }
  };

  // DOM listeners (only bound when running in a browser environment)
  const hasWindow = typeof window !== 'undefined' && typeof document !== 'undefined';

  const onKeyDown = (e: KeyboardEvent) => {
    setDevice('keyboard');
    const firstPress = !keysDown.has(e.code);
    keysDown.add(e.code);
    if (e.code === 'KeyA' || e.code === 'KeyD') lastHorizKey = e.code;
    if (e.code === 'KeyW' || e.code === 'KeyS') lastVertKey = e.code;

    if (firstPress) {
      if (e.code === 'Escape') {
        emitPause();
        return;
      }
      if (e.code === 'KeyP') {
        emitPhotoToggle();
        return;
      }
    }

    if (paused) {
      if (e.code === 'ArrowUp' || e.code === 'KeyW') { navQueue.push('up'); e.preventDefault(); }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { navQueue.push('down'); e.preventDefault(); }
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') { navQueue.push('left'); e.preventDefault(); }
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') { navQueue.push('right'); e.preventDefault(); }
      else if (firstPress && (e.code === 'Enter' || e.code === 'Space')) { navQueue.push('confirm'); e.preventDefault(); }
      else if (firstPress && e.code === 'Backspace') { navQueue.push('back'); e.preventDefault(); }
      return;
    }

    if (firstPress) {
      if (e.code === 'Space') latchJump = true;
      if (e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyC') latchSlide = true;
      if (e.code === 'KeyE') latchInteract = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') latchSprintToggle = true;
      if (e.code === 'KeyF') latchGripToggle = true;
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keysDown.delete(e.code);
  };

  const onMouseDown = (e: MouseEvent) => {
    if (paused) return;
    setDevice('keyboard');
    const firstPress = !mouseDown.has(e.button);
    mouseDown.add(e.button);
    if (firstPress && e.button === 0) {
      latchGripToggle = true;
      if (autoPointerLock && canvas && e.target === canvas && !pointerLocked) {
        requestPointerLock();
      }
    }
    if (!pointerLocked && canvas && e.target === canvas && e.button === 0) {
      pointerDragging = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    mouseDown.delete(e.button);
    if (e.button === 0) pointerDragging = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (paused) return;
    let dx = 0;
    let dy = 0;
    if (pointerLocked) {
      dx = e.movementX || 0;
      dy = e.movementY || 0;
    } else if (pointerDragging) {
      dx = e.clientX - lastDragX;
      dy = e.clientY - lastDragY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
    } else {
      return;
    }
    if (dx !== 0 || dy !== 0) {
      setDevice('keyboard');
      // Clamp absurd single-event pointer-lock jumps seen on some browsers when locking.
      const clampedX = Math.max(-240, Math.min(240, dx));
      const clampedY = Math.max(-240, Math.min(240, dy));
      accumMouseX += clampedX;
      accumMouseY += clampedY;
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    if (canvas && e.target === canvas) e.preventDefault();
  };

  const onPointerLockChange = () => {
    pointerLocked = typeof document !== 'undefined' && document.pointerLockElement === canvas;
  };

  const onBlur = () => {
    keysDown.clear();
    mouseDown.clear();
    pointerDragging = false;
    accumMouseX = 0;
    accumMouseY = 0;
  };

  if (hasWindow) {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('blur', onBlur);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    canvas?.addEventListener('contextmenu', onContextMenu);
  }

  /** Poll gamepad edge transitions needed for pause & menu nav even while paused. */
  const pollGamepadEdges = (pad: GamepadLike | null, dt: number) => {
    if (!pad) {
      prevPadCross = prevPadCircle = prevPadSquare = prevPadL3 = prevPadGrip = prevPadOptions = false;
      prevPadDpadUp = prevPadDpadDown = prevPadDpadLeft = prevPadDpadRight = false;
      return;
    }

    const opt = btnPressed(pad, BTN_OPTIONS);
    if (opt && !prevPadOptions) {
      setDevice('gamepad');
      emitPause();
    }
    prevPadOptions = opt;

    if (!paused) return;

    const up = btnPressed(pad, BTN_DPAD_UP);
    const down = btnPressed(pad, BTN_DPAD_DOWN);
    const left = btnPressed(pad, BTN_DPAD_LEFT);
    const right = btnPressed(pad, BTN_DPAD_RIGHT);
    const cross = btnPressed(pad, BTN_CROSS);
    const circle = btnPressed(pad, BTN_CIRCLE);

    if (up && !prevPadDpadUp) { setDevice('gamepad'); navQueue.push('up'); }
    if (down && !prevPadDpadDown) { setDevice('gamepad'); navQueue.push('down'); }
    if (left && !prevPadDpadLeft) { setDevice('gamepad'); navQueue.push('left'); }
    if (right && !prevPadDpadRight) { setDevice('gamepad'); navQueue.push('right'); }
    if (cross && !prevPadCross) { setDevice('gamepad'); navQueue.push('confirm'); }
    if (circle && !prevPadCircle) { setDevice('gamepad'); navQueue.push('back'); }

    prevPadDpadUp = up;
    prevPadDpadDown = down;
    prevPadDpadLeft = left;
    prevPadDpadRight = right;
    prevPadCross = cross;
    prevPadCircle = circle;

    // Left stick menu navigation with clean repeat delay
    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const dirY = ly < -0.55 ? -1 : ly > 0.55 ? 1 : 0;
    const dirX = lx < -0.55 ? -1 : lx > 0.55 ? 1 : 0;

    if (dirY !== stickNavDirY || dirX !== stickNavDirX) {
      stickNavDirY = dirY;
      stickNavDirX = dirX;
      stickNavTimer = 0.32;
      if (dirY !== 0) { setDevice('gamepad'); navQueue.push(dirY < 0 ? 'up' : 'down'); }
      else if (dirX !== 0) { setDevice('gamepad'); navQueue.push(dirX < 0 ? 'left' : 'right'); }
    } else if (dirY !== 0 || dirX !== 0) {
      stickNavTimer -= dt;
      if (stickNavTimer <= 0) {
        stickNavTimer = 0.14;
        if (dirY !== 0) navQueue.push(dirY < 0 ? 'up' : 'down');
        else if (dirX !== 0) navQueue.push(dirX < 0 ? 'left' : 'right');
      }
    }
  };

  return {
    get device(): InputDevice {
      return currentDevice;
    },

    get pointerLocked(): boolean {
      return pointerLocked;
    },

    getActiveGamepad(): GamepadLike | null {
      return selectGamepad();
    },

    onDeviceChange(cb: (device: InputDevice) => void): () => void {
      deviceListeners.add(cb);
      return () => { deviceListeners.delete(cb); };
    },

    onPause(cb: () => void): () => void {
      pauseListeners.add(cb);
      return () => { pauseListeners.delete(cb); };
    },

    onPhotoToggle(cb: () => void): () => void {
      photoListeners.add(cb);
      return () => { photoListeners.delete(cb); };
    },

    requestPointerLock,
    exitPointerLock,

    setRecorder(r: InputRecorder | null): void {
      recorder = r;
    },

    setReplayer(r: InputReplayer | null): void {
      replayer = r;
    },

    setPaused(next: boolean): void {
      paused = next;
      if (paused) {
        accumMouseX = 0;
        accumMouseY = 0;
        latchJump = latchSlide = latchInteract = latchSprintToggle = latchGripToggle = false;
        exitPointerLock();
      }
    },

    isKeyDown(code: string): boolean {
      return keysDown.has(code);
    },

    pollMenuNav(dt: number): MenuNavAction[] {
      const pad = selectGamepad();
      pollGamepadEdges(pad, dt);
      if (navQueue.length === 0) return [];
      const out = navQueue.slice();
      navQueue.length = 0;
      return out;
    },

    step(dt: number, out: InputFrame = frame): InputFrame {
      const pad = selectGamepad();
      pollGamepadEdges(pad, dt);

      if (replayer) {
        replayer.next(out);
        recorder?.push(out);
        return out;
      }

      if (paused) {
        copyInputFrame(EMPTY_INPUT, out);
        return out;
      }

      const cfg = settings.get();

      // --- 1. Gamepad (DualSense first) ---
      let padMoveX = 0;
      let padMoveY = 0;
      let padLookX = 0;
      let padLookY = 0;
      let padJump = false;
      let padGripHeld = false;
      let padSlide = false;
      let padSprintHeld = false;
      let padFocus = false;
      let padInteract = false;

      if (pad) {
        const rawLX = pad.axes[0] ?? 0;
        const rawLY = -(pad.axes[1] ?? 0); // Up on stick is -1 in Gamepad API -> +1 forward
        const rawRX = pad.axes[2] ?? 0;
        const rawRY = -(pad.axes[3] ?? 0); // Up on stick is -1 -> +1 look up

        shapeMoveStick(rawLX, rawLY, moveOut, moveConfig);
        lookProcessor.sample(rawRX, rawRY, dt, { sensitivity: cfg.sensitivity, invertY: cfg.invertY }, lookOut);

        padMoveX = moveOut.x;
        padMoveY = moveOut.y;
        padLookX = lookOut.x;
        padLookY = lookOut.y;

        const cross = btnPressed(pad, BTN_CROSS);
        const circle = btnPressed(pad, BTN_CIRCLE);
        const square = btnPressed(pad, BTN_SQUARE);
        const l3 = btnPressed(pad, BTN_L3);
        r2Engaged = btnTriggerHysteresis(pad, BTN_R2, r2Engaged);
        l2Engaged = btnTriggerHysteresis(pad, BTN_L2, l2Engaged);
        const gripNow = r2Engaged || btnPressed(pad, BTN_R1);
        const focusNow = l2Engaged;

        if (cross && !prevPadCross) latchJump = true;
        if (circle && !prevPadCircle) latchSlide = true;
        if (square && !prevPadSquare) latchInteract = true;
        if (l3 && !prevPadL3) latchSprintToggle = true;
        if (gripNow && !prevPadGrip) latchGripToggle = true;

        padJump = cross;
        padSlide = circle;
        padInteract = square;
        padSprintHeld = l3;
        padGripHeld = gripNow;
        padFocus = focusNow;

        // Sustained full left stick (> 0.95 for 0.4 s) engages sprint; easing below 0.70 releases promptly
        if (moveOut.rawMagnitude >= FULL_STICK_SPRINT_THRESHOLD) {
          fullStickTimer += dt;
          if (fullStickTimer >= FULL_STICK_SPRINT_TIME) autoSprintActive = true;
        } else {
          fullStickTimer = 0;
          if (moveOut.rawMagnitude < FULL_STICK_SPRINT_RELEASE) autoSprintActive = false;
        }

        const anyPadActivity =
          moveOut.magnitude > 0 ||
          lookOut.magnitude > 0 ||
          cross ||
          circle ||
          square ||
          l3 ||
          gripNow ||
          focusNow;
        if (anyPadActivity) setDevice('gamepad');

        prevPadCross = cross;
        prevPadCircle = circle;
        prevPadSquare = square;
        prevPadL3 = l3;
        prevPadGrip = gripNow;
      } else {
        lookProcessor.reset();
        fullStickTimer = 0;
        autoSprintActive = false;
        r2Engaged = false;
        l2Engaged = false;
      }

      // --- 2. Keyboard & Mouse (last-pressed SOCD so fast A/D reversals never stall at 0) ---
      const dDown = keysDown.has('KeyD');
      const aDown = keysDown.has('KeyA');
      const wDown = keysDown.has('KeyW');
      const sDown = keysDown.has('KeyS');
      let kbX = dDown && aDown ? (lastHorizKey === 'KeyA' ? -1 : 1) : (dDown ? 1 : 0) - (aDown ? 1 : 0);
      let kbY = wDown && sDown ? (lastVertKey === 'KeyS' ? -1 : 1) : (wDown ? 1 : 0) - (sDown ? 1 : 0);
      const kbLen = Math.hypot(kbX, kbY);
      if (kbLen > 1) {
        kbX /= kbLen;
        kbY /= kbLen;
      }
      if (keysDown.has('AltLeft') || keysDown.has('AltRight')) {
        kbX *= walkScale;
        kbY *= walkScale;
      }

      const ySign = cfg.invertY ? -1 : 1;
      // Moving mouse up gives negative movementY -> positive lookY (looking up) unless inverted.
      const mouseLookX = accumMouseX * mouseRadPerPx * cfg.sensitivity;
      const mouseLookY = -accumMouseY * mouseRadPerPx * cfg.sensitivity * ySign;
      accumMouseX = 0;
      accumMouseY = 0;

      const kbJump = keysDown.has('Space');
      const kbGripHeld = mouseDown.has(0) || keysDown.has('KeyF');
      const kbSlide = keysDown.has('ControlLeft') || keysDown.has('ControlRight') || keysDown.has('KeyC');
      const kbSprintHeld = keysDown.has('ShiftLeft') || keysDown.has('ShiftRight');
      const kbFocus = mouseDown.has(2) || keysDown.has('KeyQ');
      const kbInteract = keysDown.has('KeyE');

      // --- 3. Combine devices (largest magnitude move wins; looks sum) ---
      const usePadMove = Math.hypot(padMoveX, padMoveY) >= Math.hypot(kbX, kbY);
      out.moveX = usePadMove ? padMoveX : kbX;
      out.moveY = usePadMove ? padMoveY : kbY;
      out.lookX = padLookX + mouseLookX;
      out.lookY = padLookY + mouseLookY;

      // Apply hold vs toggle for sprint and grip
      if (cfg.sprintMode === 'toggle') {
        if (latchSprintToggle) sprintToggled = !sprintToggled;
        // Stop toggle sprint if the player completely stops moving.
        if (Math.hypot(out.moveX, out.moveY) < 0.08) sprintToggled = false;
        out.sprint = sprintToggled || autoSprintActive;
      } else {
        sprintToggled = false;
        out.sprint = padSprintHeld || kbSprintHeld || autoSprintActive;
      }

      if (cfg.gripMode === 'toggle') {
        if (latchGripToggle) gripToggled = !gripToggled;
        out.grip = gripToggled;
      } else {
        gripToggled = false;
        out.grip = padGripHeld || kbGripHeld;
      }

      // Edge-latched digital inputs are guaranteed to survive into at least one fixed step
      out.jump = padJump || kbJump || latchJump;
      out.slide = padSlide || kbSlide || latchSlide;
      out.focus = padFocus || kbFocus;
      out.interact = padInteract || kbInteract || latchInteract;

      latchJump = false;
      latchSlide = false;
      latchInteract = false;
      latchSprintToggle = false;
      latchGripToggle = false;

      recorder?.push(out);
      return out;
    },

    dispose(): void {
      if (hasWindow) {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('pointerlockchange', onPointerLockChange);
        canvas?.removeEventListener('contextmenu', onContextMenu);
      }
      exitPointerLock();
      deviceListeners.clear();
      pauseListeners.clear();
      photoListeners.clear();
    },
  };
}

const EMPTY_INPUT = createEmptyInputFrame();
