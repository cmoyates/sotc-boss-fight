import { describe, expect, test } from 'bun:test';
import {
  createEmptyInputFrame,
  createInput,
  InputRecorder,
  InputReplayer,
  LookStickProcessor,
  shapeMoveStick,
  type GamepadLike,
  type StickOutput,
} from '../../src/input';
import { createSettings } from '../../src/ui';

function makeMockGamepad(overrides: Partial<{
  axes: number[];
  pressed: Record<number, boolean | number>;
}> = {}): GamepadLike {
  const buttons = Array.from({ length: 16 }, (_, idx) => {
    const v = overrides.pressed?.[idx];
    if (typeof v === 'number') return { pressed: v > 0.5, value: v };
    return { pressed: Boolean(v), value: v ? 1 : 0 };
  });
  return {
    id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: overrides.axes ?? [0, 0, 0, 0],
    buttons,
  };
}

describe('stick curves and dead zones', () => {
  test('move stick applies 0.12 radial dead zone symmetrically', () => {
    const out: StickOutput = { x: 0, y: 0, magnitude: 0, rawMagnitude: 0 };

    // Inside dead zone on axis
    shapeMoveStick(0.11, 0, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.magnitude).toBe(0);

    // Inside radial dead zone diagonally (hypot(0.08, 0.08) = 0.113 < 0.12)
    shapeMoveStick(0.08, 0.08, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.magnitude).toBe(0);

    // Outside radial dead zone diagonally (hypot(0.1, 0.1) = 0.141 > 0.12)
    shapeMoveStick(0.1, 0.1, out);
    expect(out.magnitude).toBeGreaterThan(0);
    expect(out.x).toBeCloseTo(out.y, 6);

    // Gentle curve: half deflection produces less than linear half output for fine walking control
    shapeMoveStick(0.55, 0, out);
    const linearNorm = (0.55 - 0.12) / (0.98 - 0.12);
    expect(out.magnitude).toBeLessThan(linearNorm);
    expect(out.magnitude).toBeGreaterThan(0.2);

    // Full deflection saturates cleanly to 1
    shapeMoveStick(1, 0, out);
    expect(out.x).toBeCloseTo(1, 6);
    expect(out.magnitude).toBeCloseTo(1, 6);
  });

  test('look stick uses expo curve (~1.8), separate X/Y speeds, invertY, and full-tilt accel ramp', () => {
    const proc = new LookStickProcessor();
    const out: StickOutput = { x: 0, y: 0, magnitude: 0, rawMagnitude: 0 };
    const dt = 1 / 60;

    // Dead zone
    proc.sample(0.09, -0.07, dt, { sensitivity: 1, invertY: false }, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);

    // Expo curve check: half input is much gentler than linear
    proc.reset();
    proc.sample(0.55, 0, dt, { sensitivity: 1, invertY: false }, out);
    const halfSpeed = out.x;
    proc.reset();
    proc.sample(0.9, 0, dt, { sensitivity: 1, invertY: false }, out);
    const highSpeed = out.x;
    expect(highSpeed / halfSpeed).toBeGreaterThan(2.5);

    // Separate X and Y speeds (X faster than Y)
    proc.reset();
    proc.sample(0.8, 0, dt, { sensitivity: 1, invertY: false }, out);
    const rateX = Math.abs(out.x);
    proc.reset();
    proc.sample(0, 0.8, dt, { sensitivity: 1, invertY: false }, out);
    const rateY = Math.abs(out.y);
    expect(rateX).toBeGreaterThan(rateY * 1.2);

    // Invert Y flips sign
    proc.reset();
    proc.sample(0, 0.8, dt, { sensitivity: 1, invertY: true }, out);
    expect(out.y).toBeLessThan(0);

    // Acceleration ramp at sustained full tilt
    proc.reset();
    proc.sample(1, 0, dt, { sensitivity: 1, invertY: false }, out);
    const firstFull = out.x;
    for (let i = 0; i < 30; i++) {
      proc.sample(1, 0, dt, { sensitivity: 1, invertY: false }, out);
    }
    const rampedFull = out.x;
    expect(rampedFull).toBeGreaterThan(firstFull * 1.4);
  });
});

describe('DualSense mapping, edge latching, toggles, and recorder/replayer', () => {
  test('DualSense standard mapping, sustained full-stick sprint, and device detection', () => {
    let pad = makeMockGamepad();
    const settings = createSettings({ persist: false });
    const input = createInput(null, { settings, getGamepads: () => [pad] });

    let pauseHits = 0;
    input.onPause(() => pauseHits++);

    // Idle pad -> neutral frame
    let f = input.step(1 / 60);
    expect(f.moveX).toBe(0);
    expect(f.jump).toBe(false);

    // Press Cross (jump), R2 analog (grip), L2 (focus), Square (interact), Circle (slide), Options (pause)
    pad = makeMockGamepad({
      axes: [0, -1, 0.7, 0], // left stick full forward (-1 in Gamepad API -> +1 moveY)
      pressed: { 0: true, 1: true, 2: true, 6: 0.6, 7: 0.5, 9: true },
    });
    f = input.step(1 / 60);
    expect(input.device).toBe('gamepad');
    expect(f.moveY).toBeCloseTo(1, 4);
    expect(f.lookX).toBeGreaterThan(0);
    expect(f.jump).toBe(true);
    expect(f.grip).toBe(true);
    expect(f.slide).toBe(true);
    expect(f.focus).toBe(true);
    expect(f.interact).toBe(true);
    expect(pauseHits).toBe(1);

    // Sustained full left stick past 0.4 s engages sprint automatically
    pad = makeMockGamepad({ axes: [0, -1, 0, 0] });
    for (let i = 0; i < 30; i++) {
      f = input.step(1 / 60);
    }
    expect(f.sprint).toBe(true);

    // R1 also triggers grip
    pad = makeMockGamepad({ pressed: { 5: true } });
    f = input.step(1 / 60);
    expect(f.grip).toBe(true);

    // Trigger Schmitt hysteresis: R2 engages at >= 0.22, stays engaged at 0.14, releases below 0.10
    pad = makeMockGamepad({ pressed: { 7: 0.24 } });
    expect(input.step(1 / 60).grip).toBe(true);
    pad = makeMockGamepad({ pressed: { 7: 0.14 } });
    expect(input.step(1 / 60).grip).toBe(true);
    pad = makeMockGamepad({ pressed: { 7: 0.06 } });
    expect(input.step(1 / 60).grip).toBe(false);

    input.dispose();
  });

  test('toggle mode for grip and sprint works cleanly', () => {
    let pad = makeMockGamepad();
    const settings = createSettings({
      persist: false,
      initial: { gripMode: 'toggle', sprintMode: 'toggle' },
    });
    const input = createInput(null, { settings, getGamepads: () => [pad] });

    // Press R2 once -> grip toggles ON and remains ON after release
    pad = makeMockGamepad({ pressed: { 7: 0.8 } });
    expect(input.step(1 / 60).grip).toBe(true);
    pad = makeMockGamepad();
    expect(input.step(1 / 60).grip).toBe(true);
    // Press R2 again -> grip toggles OFF
    pad = makeMockGamepad({ pressed: { 7: 0.8 } });
    expect(input.step(1 / 60).grip).toBe(false);

    // L3 toggles sprint ON while moving
    pad = makeMockGamepad({ axes: [0, -0.6, 0, 0], pressed: { 10: true } });
    expect(input.step(1 / 60).sprint).toBe(true);
    pad = makeMockGamepad({ axes: [0, -0.6, 0, 0] });
    expect(input.step(1 / 60).sprint).toBe(true);

    input.dispose();
  });

  test('recorder and replayer roundtrip InputFrame sequences deterministically', () => {
    const recorder = new InputRecorder();
    recorder.start();

    let pad = makeMockGamepad();
    const input = createInput(null, { getGamepads: () => [pad] });
    input.setRecorder(recorder);

    for (let i = 0; i < 12; i++) {
      pad = makeMockGamepad({
        axes: [Math.sin(i * 0.4), -0.8, 0.5, -0.2],
        pressed: { 0: i % 3 === 0, 7: i > 4 ? 0.9 : 0 },
      });
      input.step(1 / 60);
    }
    const recorded = recorder.stop();
    expect(recorded.length).toBe(12);

    const replayer = InputReplayer.fromJSON(recorder.toJSON());
    input.setRecorder(null);
    input.setReplayer(replayer);

    const out = createEmptyInputFrame();
    for (let i = 0; i < 12; i++) {
      input.step(1 / 60, out);
      expect(out.moveX).toBeCloseTo(recorded[i]!.moveX, 6);
      expect(out.lookX).toBeCloseTo(recorded[i]!.lookX, 6);
      expect(out.jump).toBe(recorded[i]!.jump);
      expect(out.grip).toBe(recorded[i]!.grip);
    }
    expect(replayer.done).toBe(true);
    input.dispose();
  });
});
