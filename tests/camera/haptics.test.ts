import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { createEventBus } from '../../src/core/events';
import { createHaptics, type HapticGamepadLike } from '../../src/input';
import { createSettings } from '../../src/ui';

describe('haptics dual-rumble mixer', () => {
  test('scales creature footsteps by distance with seismic delay and mixes smoothly', () => {
    const events = createEventBus();
    const settings = createSettings({ persist: false, initial: { hapticsIntensity: 1 } });

    const played: Array<{ strong: number; weak: number }> = [];
    let resets = 0;
    const mockPad: HapticGamepadLike = {
      vibrationActuator: {
        playEffect(_type, params) {
          played.push({ strong: params.strongMagnitude, weak: params.weakMagnitude });
        },
        reset() {
          resets++;
        },
      },
    };

    const haptics = createHaptics({ events, settings, getGamepad: () => mockPad });
    const player = { position: new Vector3(0, 0, 0), strain: 0 };

    // Prime listener position
    haptics.update(1 / 60, { player, paused: false });

    // Distant footstep (55 m away -> ~0.30 s seismic delay)
    events.emit('creature/footstep', { position: new Vector3(0, 0, -55), foot: 'L', impact: 1.0, material: 'earth' });
    haptics.update(0.05, { player, paused: false });
    expect(haptics.getCurrentOutput().strong).toBe(0); // Still in transit!

    // Advance past delay
    let distantPeak = 0;
    for (let i = 0; i < 30; i++) {
      haptics.update(1 / 60, { player, paused: false });
      distantPeak = Math.max(distantPeak, haptics.getCurrentOutput().strong);
    }
    expect(distantPeak).toBeGreaterThan(0.05);
    expect(distantPeak).toBeLessThan(0.5);

    // Let decay finish
    for (let i = 0; i < 60; i++) haptics.update(1 / 60, { player, paused: false });

    // Close footstep (5 m away) should be significantly stronger than distant footstep
    events.emit('creature/footstep', { position: new Vector3(0, 0, -5), foot: 'R', impact: 1.0, material: 'earth' });
    let closePeak = 0;
    for (let i = 0; i < 20; i++) {
      haptics.update(1 / 60, { player, paused: false });
      closePeak = Math.max(closePeak, haptics.getCurrentOutput().strong);
    }
    expect(closePeak).toBeGreaterThan(distantPeak * 2);

    // An ordinary jump landing (7.6 m/s) is a tap, never as strong as a step of the creature nearby.
    for (let i = 0; i < 40; i++) haptics.update(0.05, { player, paused: false });
    events.emit('player/land', { position: new Vector3(), material: 'grass', impact: 7.6, rolled: false });
    let landingPeak = 0;
    for (let i = 0; i < 20; i++) { haptics.update(0.01, { player, paused: false }); landingPeak = Math.max(landingPeak, haptics.getCurrentOutput().strong); }
    expect(landingPeak).toBeGreaterThan(0.05);
    expect(landingPeak).toBeLessThan(closePeak * 0.6);

    // Overlapping events + high grip strain mix cleanly within [0, 1]
    player.strain = 0.9;
    events.emit('creature/toll', { position: new Vector3(0, 20, -10), strength: 1 });
    events.emit('player/heave', { position: new Vector3(0, 0, 0), progress: 0.8 });
    haptics.update(0.08, { player, paused: false });
    const mixed = haptics.getCurrentOutput();
    expect(mixed.strong).toBeGreaterThan(0.4);
    expect(mixed.strong).toBeLessThanOrEqual(1);
    expect(mixed.weak).toBeGreaterThan(0.3);
    expect(mixed.weak).toBeLessThanOrEqual(1);

    // Pausing immediately zeroes output and resets actuator
    haptics.update(1 / 60, { player, paused: true });
    expect(haptics.getCurrentOutput().strong).toBe(0);
    expect(haptics.getCurrentOutput().weak).toBe(0);
    expect(resets).toBeGreaterThan(0);

    // Respects intensity setting = 0
    settings.set({ hapticsIntensity: 0 });
    events.emit('player/land', { position: new Vector3(), material: 'stone', impact: 12, rolled: false });
    haptics.update(0.02, { player, paused: false });
    expect(haptics.getCurrentOutput().strong).toBe(0);
    expect(haptics.getCurrentOutput().weak).toBe(0);
    expect(played.length).toBeGreaterThan(0);

    haptics.dispose();
  });
});
