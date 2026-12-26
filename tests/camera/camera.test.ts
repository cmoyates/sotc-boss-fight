import { describe, expect, test } from 'bun:test';
import { Euler, Vector3 } from 'three';
import { createCameraRig, DEG2RAD, RAD2DEG } from '../../src/camera';
import { createEventBus } from '../../src/core/events';
import { createCameraLabArena } from '../../src/dev/camera/arena';
import { createScriptedPlayer } from '../../src/dev/camera/scriptedPath';
import { createEmptyInputFrame } from '../../src/input';
import { createSettings } from '../../src/ui';

describe('camera rig invariants over 60 s scripted run with moving creature parts', () => {
  test('never penetrates geometry, stays <= 2.5 deg/frame at 60 fps without look input, and roll <= 3 deg', () => {
    const events = createEventBus();
    const settings = createSettings({ persist: false, initial: { shake: 1 } });
    const arena = createCameraLabArena(false);
    const player = createScriptedPlayer(false);
    const rig = createCameraRig({ world: arena.world, events, settings });

    const dt = 1 / 60;
    const totalSteps = 60 * 60; // Full 60 seconds at 60 fps
    const input = createEmptyInputFrame();

    // Prime at t = 0
    arena.update(0, dt, events);
    player.update(0, dt, arena.world, arena.creature, events);
    rig.reset(player.view, arena.creature);

    const prevForward = new Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
    const currForward = new Vector3();
    const euler = new Euler(0, 0, 0, 'YXZ');
    const handVel = new Vector3();

    let maxAngleDeltaDeg = 0;
    let maxRollDeg = 0;
    let worstPenetration = 0;
    let maxHandSpeed = 0;
    let maxLimbSpeed = 0;

    for (let step = 1; step <= totalSteps; step++) {
      const time = step * dt;
      arena.update(time, dt, events);
      player.update(time, dt, arena.world, arena.creature, events);

      // Measure moving creature limb velocity to confirm we actually test >= 12 m/s sweeps!
      const handMat = arena.creature.boneMatrix('handR');
      const handPos = new Vector3().setFromMatrixPosition(handMat);
      arena.creature.frame('handR').velocityAt(handPos, handVel);
      maxHandSpeed = Math.max(maxHandSpeed, handVel.length());
      const forearmPos = new Vector3().setFromMatrixPosition(arena.creature.boneMatrix('forearmR'));
      arena.creature.frame('forearmR').velocityAt(forearmPos, handVel);
      maxLimbSpeed = Math.max(maxLimbSpeed, handVel.length());

      // Zero manual look input for the full 60 s smoothness & collision test
      input.lookX = 0;
      input.lookY = 0;
      input.focus = time >= 56.5;

      rig.update(dt, input, player.view, arena.creature);

      // 1. Check geometry penetration (terrain + static walls/pillars/corridor + moving creature colliders)
      const camPos = rig.camera.position;
      const groundY = arena.world.terrainHeight(camPos.x, camPos.z);
      expect(camPos.y).toBeGreaterThanOrEqual(groundY + 0.18);

      const contacts = arena.world.sphereContacts(camPos, 0.22, 0.01);
      if (contacts.count > 0) {
        const minDist = contacts.hits[0]!.distance;
        if (minDist < worstPenetration) worstPenetration = minDist;
      }

      // 2. Check frame-to-frame view angle delta (must be <= 2.5 deg at 60 fps without look input)
      currForward.set(0, 0, -1).applyQuaternion(rig.camera.quaternion);
      const dot = Math.max(-1, Math.min(1, prevForward.dot(currForward)));
      const angleDeltaDeg = Math.acos(dot) * RAD2DEG;
      if (angleDeltaDeg > maxAngleDeltaDeg) maxAngleDeltaDeg = angleDeltaDeg;
      prevForward.copy(currForward);

      // 3. Check roll stays <= 3 deg even on rotating limbs
      euler.setFromQuaternion(rig.camera.quaternion, 'YXZ');
      const rollDeg = Math.abs(euler.z) * RAD2DEG;
      if (rollDeg > maxRollDeg) maxRollDeg = rollDeg;
    }

    expect(Math.max(maxHandSpeed, maxLimbSpeed)).toBeGreaterThan(12);
    expect(worstPenetration).toBeGreaterThanOrEqual(-0.02);
    expect(maxAngleDeltaDeg).toBeLessThanOrEqual(2.5);
    expect(maxRollDeg).toBeLessThanOrEqual(3.0);

    rig.dispose();
  });

  test('manual input always overrides auto-help and focus immediately', () => {
    const events = createEventBus();
    const settings = createSettings({ persist: false, initial: { shake: 0 } });
    const arena = createCameraLabArena(false);
    const player = createScriptedPlayer(false);
    const rig = createCameraRig({ world: arena.world, events, settings });

    const dt = 1 / 60;
    const input = createEmptyInputFrame();

    // Start in colonnade where player is moving, wait > 1.6 s so auto-help engages
    let time = 5.5;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    rig.reset(player.view, arena.creature, 0.9, -0.1);

    for (let i = 0; i < 150; i++) {
      time += dt;
      arena.update(time, dt);
      player.update(time, dt, arena.world, arena.creature);
      rig.update(dt, input, player.view, arena.creature);
    }
    expect(rig.debugState.autoHelpActive).toBe(true);

    // Inject manual look right (+0.12 rad -> yaw decreases by 0.12 rad) and look up (+0.08 rad)
    const yawBefore = rig.yaw;
    const pitchBefore = rig.debugState.pitch;
    input.lookX = 0.12;
    input.lookY = 0.08;
    time += dt;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    rig.update(dt, input, player.view, arena.creature);

    // Auto-help must stop the very frame stick moves, and yaw/pitch must immediately reflect manual input
    expect(rig.debugState.autoHelpActive).toBe(false);
    expect(yawBefore - rig.yaw).toBeCloseTo(0.12, 2);
    expect(rig.debugState.pitch - pitchBefore).toBeCloseTo(0.08, 2);

    // Focus mode still allows manual offset
    input.lookX = 0;
    input.lookY = 0;
    input.focus = true;
    for (let i = 0; i < 40; i++) {
      time += dt;
      arena.update(time, dt);
      player.update(time, dt, arena.world, arena.creature);
      rig.update(dt, input, player.view, arena.creature);
    }
    const focusYawBefore = rig.yaw;
    input.lookX = 0.15;
    time += dt;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    rig.update(dt, input, player.view, arena.creature);
    expect(focusYawBefore - rig.yaw).toBeGreaterThan(0.1);

    rig.dispose();
  });

  test('produces matching results across 30, 60, and 120 fps within tight tolerance', () => {
    const runAtFps = (fps: number) => {
      const events = createEventBus();
      const settings = createSettings({ persist: false, initial: { shake: 0 } });
      const arena = createCameraLabArena(false);
      const player = createScriptedPlayer(false);
      const rig = createCameraRig({ world: arena.world, events, settings });

      const dt = 1 / fps;
      const totalSeconds = 6;
      const steps = Math.round(totalSeconds * fps);
      const input = createEmptyInputFrame();

      // Start at t = 6.0 s (colonnade weaving + obstacles + movement)
      arena.update(6.0, dt);
      player.update(6.0, dt, arena.world, arena.creature);
      rig.reset(player.view, arena.creature, 0.2, -0.1);

      for (let i = 1; i <= steps; i++) {
        const t = 6.0 + i * dt;
        arena.update(t, dt);
        player.update(t, dt, arena.world, arena.creature);

        // Smooth continuous stick turn between t = 7..9 s (expressed in rad/frame -> rate * dt)
        input.lookX = t >= 7.0 && t < 9.0 ? 0.65 * dt : 0;
        input.lookY = t >= 7.5 && t < 8.5 ? 0.25 * dt : 0;
        input.focus = t >= 10.0 && t < 11.5;

        rig.update(dt, input, player.view, arena.creature);
      }

      const result = {
        pos: rig.camera.position.clone(),
        yaw: rig.yaw,
        pitch: rig.debugState.pitch,
        fov: rig.debugState.fov,
      };
      rig.dispose();
      return result;
    };

    const r30 = runAtFps(30);
    const r60 = runAtFps(60);
    const r120 = runAtFps(120);

    expect(r30.pos.distanceTo(r60.pos)).toBeLessThan(0.15);
    expect(r120.pos.distanceTo(r60.pos)).toBeLessThan(0.08);
    expect(Math.abs(r30.yaw - r60.yaw) * RAD2DEG).toBeLessThan(0.8);
    expect(Math.abs(r120.yaw - r60.yaw) * RAD2DEG).toBeLessThan(0.4);
    expect(Math.abs(r30.pitch - r60.pitch) * RAD2DEG).toBeLessThan(0.8);
    expect(Math.abs(r120.pitch - r60.pitch) * RAD2DEG).toBeLessThan(0.4);
    expect(Math.abs(r30.fov - r60.fov)).toBeLessThan(0.3);
    expect(Math.abs(r120.fov - r60.fov)).toBeLessThan(0.2);
  });

  test('under creature allows pitch up to 85 deg and shake stays below 0.6 deg for typical footsteps', () => {
    const events = createEventBus();
    const settings = createSettings({ persist: false, initial: { shake: 1 } });
    const arena = createCameraLabArena(false);
    const player = createScriptedPlayer(false);
    const rig = createCameraRig({ world: arena.world, events, settings });

    const dt = 1 / 60;
    const input = createEmptyInputFrame();

    // Place player right under the creature (t = 25 s)
    let time = 25.0;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    rig.reset(player.view, arena.creature, 0, 0);

    // Pitch hard upward
    input.lookY = 4 * DEG2RAD;
    for (let i = 0; i < 60; i++) {
      time += dt;
      arena.update(time, dt);
      player.update(time, dt, arena.world, arena.creature);
      rig.update(dt, input, player.view, arena.creature);
    }
    expect(rig.debugState.underCreature).toBe(true);
    expect(rig.debugState.pitch * RAD2DEG).toBeGreaterThan(80);
    expect(rig.debugState.pitch * RAD2DEG).toBeLessThanOrEqual(85.1);

    // Typical creature footstep impulse at 12 m produces rotational shake below 0.6 deg
    input.lookY = 0;
    rig.reset(player.view, arena.creature, 0, 0);
    const euler = new Euler(0, 0, 0, 'YXZ');
    rig.addImpulse(player.view.position.clone().add(new Vector3(0, 0, -12)), 0.65);
    let maxShakeRoll = 0;
    for (let i = 0; i < 60; i++) {
      rig.update(dt, input, player.view, arena.creature);
      euler.setFromQuaternion(rig.camera.quaternion, 'YXZ');
      maxShakeRoll = Math.max(maxShakeRoll, Math.abs(euler.z) * RAD2DEG);
    }
    expect(maxShakeRoll).toBeGreaterThan(0.05);
    expect(maxShakeRoll).toBeLessThan(0.6);

    rig.dispose();
  });

  test('never fights M&KB players with horizontal auto-follow and never spins 180 when running toward camera', () => {
    const events = createEventBus();
    const settings = createSettings({ persist: false, initial: { shake: 0, autoAlign: 'gamepad' } });
    const arena = createCameraLabArena(false);
    const player = createScriptedPlayer(false);

    // 1. Keyboard/mouse device: auto-follow stays silent so mouse always has full authority
    const kbmRig = createCameraRig({
      world: arena.world,
      events,
      settings,
      getDevice: () => 'keyboard',
    });
    const dt = 1 / 60;
    const input = createEmptyInputFrame();
    let time = 5.5;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    kbmRig.reset(player.view, arena.creature, 1.1, -0.05);

    for (let i = 0; i < 160; i++) {
      time += dt;
      arena.update(time, dt);
      player.update(time, dt, arena.world, arena.creature);
      kbmRig.update(dt, input, player.view, arena.creature);
    }
    expect(kbmRig.debugState.autoHelpActive).toBe(false);
    expect(Math.abs(kbmRig.yaw - 1.1) * RAD2DEG).toBeLessThan(3);
    kbmRig.dispose();

    // 2. Gamepad running straight toward the camera (yaw = PI while player moves North -Z): must NOT spin 180!
    const padRig = createCameraRig({
      world: arena.world,
      events,
      settings,
      getDevice: () => 'gamepad',
    });
    time = 5.5;
    arena.update(time, dt);
    player.update(time, dt, arena.world, arena.creature);
    padRig.reset(player.view, arena.creature, Math.PI, -0.05);

    for (let i = 0; i < 160; i++) {
      time += dt;
      arena.update(time, dt);
      player.update(time, dt, arena.world, arena.creature);
      padRig.update(dt, input, player.view, arena.creature);
    }
    // Yaw should stay near PI (within ~8 deg), NOT whip around to 0!
    const yawDiffFromPi = Math.abs(Math.atan2(Math.sin(padRig.yaw - Math.PI), Math.cos(padRig.yaw - Math.PI))) * RAD2DEG;
    expect(yawDiffFromPi).toBeLessThan(12);
    padRig.dispose();
  });
});
