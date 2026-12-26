/**
 * The first ascent in the real game: from the ground behind a foot to the knee stay, seen from a camera close beside the climber.
 *   FOOT=footL SECONDS=14 EVERY=.4 bun tools/capture.ts --url "http://127.0.0.1:5201/?capture" --size 640x640 --scenario tools/scenarios/player-ascent.ts --out .tmp/ascent
 * Writes a contact sheet, or a video with VIDEO=1. GAMECAM=1 keeps the game's own camera.
 */
import { writeFileSync } from 'node:fs';
import type { CaptureContext } from '../capture';

export default async ({ page, frames, record, out }: CaptureContext) => {
  const seconds = Number(process.env.SECONDS ?? 14), every = Number(process.env.EVERY ?? 0.4), foot = process.env.FOOT ?? 'footR', gameCamera = !!process.env.GAMECAM;
  await frames(60);
  await page.evaluate(({ foot, gameCamera }) => {
    const toll = (window as any).__toll, { game } = toll, V = game.player.view.position.constructor, view = game.creature.view, controller = game.player.controller;
    const bone = view.boneMatrix(foot).elements, back = new V(-bone[8], 0, -bone[10]).normalize(); // the creature faces +Z of its bones
    const at = new V(bone[12], 0, bone[14]).addScaledVector(back, 9); at.y = game.stage.physics.terrainHeight(at.x, at.z);
    game.placePlayer(at, Math.atan2(back.x, back.z), 0);
    const target = new V(), out = new V(), eye = new V(), focus = new V();
    game.autopilot = (input: any) => {
      const stay = controller.stays.find((s: any) => s.name === 'knee'); if (!stay) return;
      target.copy(stay.localPosition).applyMatrix4(stay.frame.matrix).sub(controller.position).y -= 1.2;
      const yaw = game.rig.yaw, climbing = controller.mode === 'climb' || controller.mode === 'hang';
      const right = target.x * Math.cos(yaw) - target.z * Math.sin(yaw), ahead = -target.x * Math.sin(yaw) - target.z * Math.cos(yaw), flat = Math.max(1, Math.hypot(right, ahead));
      input.grip = controller.stamina > 0.08; const calm = controller.shaken < 0.3 ? 1 : 0;
      input.moveX = climbing ? calm * Math.max(-0.8, Math.min(0.8, right * 0.5)) : right / flat;
      input.moveY = climbing ? calm * Math.max(-0.7, Math.min(1, target.y * 0.8)) : ahead / flat;
      input.sprint = !climbing && flat > 6;
    };
    if (!gameCamera) game.freeCamera = game.rig.camera.clone();
    toll.follow = () => {
      if (gameCamera) return;
      const camera = game.freeCamera, p = game.player.animator.renderPosition;
      out.copy(controller.facing).multiplyScalar(-1).setY(0).normalize();
      eye.copy(p).addScaledVector(out, 3.4).addScaledVector(new V(out.z, 0, -out.x), 2.6); eye.y += 1.9; focus.copy(p); focus.y += 0.95;
      if (!toll.eye) { toll.eye = eye.clone(); toll.focus = focus.clone(); }
      toll.eye.lerp(eye, 0.08); toll.focus.lerp(focus, 0.3);
      camera.fov = 34; camera.position.copy(toll.eye); camera.lookAt(toll.focus); camera.updateProjectionMatrix();
    };
  }, { foot, gameCamera });
  const state = () => page.evaluate(() => { const c = (window as any).__toll.game.player.controller; return `${c.mode} y ${c.position.y.toFixed(1)} stamina ${c.stamina.toFixed(2)}`; });
  if (process.env.VIDEO) {
    await record(`${out}.mp4`, seconds, { onFrame: async () => { await page.evaluate(() => (window as any).__toll.follow()); } });
    console.log(await state()); return;
  }
  const url = await page.evaluate(({ seconds, every }) => {
    const toll = (window as any).__toll, canvas = document.querySelector('canvas')!, total = Math.floor(seconds / every), columns = 7, size = 300;
    const sheet = document.createElement('canvas'); sheet.width = columns * size; sheet.height = Math.ceil(total / columns) * size; const g = sheet.getContext('2d')!;
    let time = 0;
    for (let i = 0; i < total; i++) {
      while (time < (i + 1) * every) { toll.follow(); toll.frame(1 / 60); time += 1 / 60; }
      const x = (i % columns) * size, y = Math.floor(i / columns) * size, c = toll.game.player.controller; g.drawImage(canvas, x, y, size, size);
      g.fillStyle = '#fff'; g.font = '14px ui-monospace, monospace'; g.fillText(`${time.toFixed(1)} ${c.mode} ${c.position.y.toFixed(1)}`, x + 6, y + 18);
    }
    return sheet.toDataURL('image/jpeg', 0.9);
  }, { seconds, every });
  writeFileSync(`${out}.jpg`, Buffer.from(url.split(',')[1]!, 'base64')); console.log(await state());
};
