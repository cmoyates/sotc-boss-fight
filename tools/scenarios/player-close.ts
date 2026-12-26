/**
 * A climb on the real creature in the real game from three metres away, with the contact meter running on what is drawn.
 *   BONE=chest UP=-4 SECONDS=6 DRIVE="{moveY:1}" WALK=1 bun tools/capture.ts --url "http://127.0.0.1:5201/?capture" --size 640x640 --scenario tools/scenarios/player-close.ts --out .tmp/close
 *   SHEET=.1 writes a contact sheet with one picture every .1 s instead of a video. SIDE=1 looks along the wall, 0 from behind.
 *   LIMB=0 looks at the left hand (1 right hand, 2 left foot, 3 right foot) instead of the body; use it with DISTANCE=1.
 */
import { writeFileSync } from 'node:fs';
import type { CaptureContext } from '../capture';

export default async ({ page, frames, record, out }: CaptureContext) => {
  const { env } = process, seconds = Number(env.SECONDS ?? 6), every = Number(env.SHEET ?? 0);
  const setup = { bone: env.BONE ?? 'thighL', up: Number(env.UP ?? 0), across: Number(env.ACROSS ?? 0), from: env.FROM ?? 'back', drive: env.DRIVE ?? '{moveY:1}', walk: !!env.WALK, action: env.ACTION ?? '', side: Number(env.SIDE ?? 0.8), distance: Number(env.DISTANCE ?? 3), limb: Number(env.LIMB ?? -1), skip: Number(env.SKIP ?? 1), columns: Number(env.COLUMNS ?? 6) };
  await frames(30);
  const found = await page.evaluate(async (setup) => {
    const toll = (window as any).__toll, { game } = toll, V = game.player.view.position.constructor, { controller, animator } = game.player, { rig } = game.creature.debug, joint = rig.bones[setup.bone];
    const { ContactMeter, report } = await import(/* @vite-ignore */ '/tests/player/contactMeter.ts' as string);
    const matrix = joint.frame.matrix.elements, bone = game.creature.view.boneMatrix('pelvis').elements, ahead = new V(bone[8], 0, bone[10]).normalize(), left = new V(ahead.z, 0, -ahead.x);
    const look = setup.from === 'back' ? ahead.clone() : setup.from === 'front' ? ahead.clone().negate() : setup.from === 'left' ? left.clone().negate() : left.clone();
    const origin = new V(matrix[12], matrix[13] + setup.up, matrix[14]).addScaledVector(new V(-look.z, 0, look.x), setup.across).addScaledVector(look, -16);
    const hit = { point: new V(), normal: new V(), distance: 0, material: 'stone', grip: 0, frame: null as any };
    if (!game.stage.physics.raycast(origin, look, 40, hit)) return 'nothing to climb there';
    if (!setup.walk) { const step = game.creature.step; game.creature.step = (dt: number) => { void dt; void step; rig.advance(1 / 120); }; }
    game.placePlayer(hit.point.clone().addScaledVector(hit.normal, 0.5).add(new V(0, -0.95, 0)), Math.atan2(hit.normal.x, hit.normal.z), 0);
    controller.facing.copy(hit.normal).multiplyScalar(-1).setY(0).normalize(); Object.assign(controller.params, { staminaMoss: 1e5, staminaStone: 1e5 }); controller.stamina = 1;
    const drive = new Function('t', `return ${setup.drive}`); let time = 0;
    game.autopilot = (input: any) => { Object.assign(input, { moveX: 0, moveY: 0, grip: true, jump: false }, drive(time)); };
    const meter = new ContactMeter(controller, animator, game.stage.physics, (frame: any) => rig.bones[frame.id].mesh.matrixWorld);
    game.freeCamera = game.rig.camera.clone(); const out = new V(), eye = new V(), focus = new V();
    toll.follow = (dt: number) => {
      time += dt; meter.sample(dt);
      const camera = game.freeCamera; out.copy(animator.renderFacing).multiplyScalar(-1); if (Math.hypot(out.x, out.z) < 0.3) out.copy(look).negate(); out.setY(0).normalize();
      focus.copy(setup.limb < 0 ? animator.centre : animator.planner.limbs[setup.limb].worldPosition); eye.copy(focus).addScaledVector(out, setup.distance * Math.cos(setup.side)).addScaledVector(new V(out.z, 0, -out.x), setup.distance * Math.sin(setup.side)); eye.y += 0.35;
      if (!toll.eye) { toll.eye = eye.clone().sub(focus); toll.focus = focus.clone(); }
      toll.eye.lerp(eye.sub(focus), 1 - Math.exp(-3 * dt)); toll.focus.copy(focus);
      camera.fov = 40; camera.position.copy(toll.focus).add(toll.eye); camera.lookAt(toll.focus); camera.updateProjectionMatrix();
    };
    if (setup.action) game.creature.force(setup.action);
    toll.meter = meter; toll.report = () => { meter.end(); return report(meter.holds, meter.rows); };
    for (let i = 0; i < setup.skip * 60; i++) { toll.frame(1 / 60); toll.follow(1 / 60); }
    return `on ${hit.frame?.id}, facing ${hit.normal.toArray().map((v: number) => v.toFixed(2)).join()}`;
  }, setup);
  console.log(found);
  if (every) {
    const url = await page.evaluate(({ seconds, every, columns }) => {
      const toll = (window as any).__toll, canvas = document.querySelector('canvas')!, total = Math.floor(seconds / every), size = 330;
      const sheet = document.createElement('canvas'); sheet.width = columns * size; sheet.height = Math.ceil(total / columns) * size; const g = sheet.getContext('2d')!;
      let time = 0;
      for (let i = 0; i < total; i++) {
        while (time < (i + 1) * every - 1e-6) { toll.frame(1 / 60); toll.follow(1 / 60); time += 1 / 60; }
        const x = (i % columns) * size, y = Math.floor(i / columns) * size, { controller, animator } = toll.game.player; g.drawImage(canvas, x, y, size, size);
        g.fillStyle = '#fff'; g.font = '13px ui-monospace, monospace'; g.fillText(`${time.toFixed(2)} ${controller.mode} ${animator.planner.limbs.map((l: any) => '.o#'[l.state]).join('')}`, x + 6, y + 16);
      }
      return sheet.toDataURL('image/jpeg', 0.92);
    }, { seconds, every, columns: setup.columns });
    writeFileSync(`${out}.jpg`, Buffer.from(url.split(',')[1]!, 'base64'));
  } else await record(`${out}.mp4`, seconds, { fps: 60, onFrame: async () => { await page.evaluate(() => (window as any).__toll.follow(1 / 60)); } });
  console.log(await page.evaluate(() => (window as any).__toll.report()));
};
