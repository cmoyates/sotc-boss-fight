/**
 * Record the real-time game master as stereo Opus (no capture mode or offline clock).
 * Start Vite with TOLL_NO_HMR=1 bunx vite --host 127.0.0.1 --port 5273 --strictPort
 * then bun tools/scenarios/listen.ts 5273 opening progress/raw/opening.webm [seconds]
 * Scenes: opening (practice then sprint), hang (hold to exhaustion), pass, climb, ruin (plates, pillar, lake drops),
 * surrender, silence, leave, remain, pause.
 * Stage jumps and teleports shorten travel. Watch the event log for actual draws, impacts and strikes.
 * Endings include the fall of the bell and stop just before reload. Allow 120 seconds for remain.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { BLOCK } from '../../src/world/destruction/shapes';

const [port, scene, output, duration] = process.argv.slice(2);
const stages: Record<string, string> = { opening: '', hang: '', pass: '', climb: '', ruin: '', surrender: 'struggle', silence: 'surrender', leave: 'silence', remain: 'silence', pause: '' };
const lengths: Record<string, number> = { remain: 120, leave: 100, silence: 105, surrender: 100, hang: 86, pause: 21 };
const seconds = Number(duration ?? lengths[scene] ?? 80);
if (!Number.isInteger(Number(port)) || !Object.hasOwn(stages, scene) || !output?.endsWith('.webm') || !Number.isFinite(seconds) || seconds <= 0) {
  throw new Error('Expected port, scene, output.webm and optional seconds');
}
const browser = await chromium.launch({ channel: 'chromium', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  await page.exposeFunction('resumeListening', () => page.getByRole('button', { name: 'Resume' }).click());
  page.on('pageerror', error => console.error(error));
  page.on('console', message => { if (message.type() === 'error' || message.text().startsWith('listen')) console.log(message.text()); });
  const stage = stages[scene];
  await page.goto(`http://127.0.0.1:${Number(port)}/${stage ? '?stage=' + stage : ''}`);
  await page.waitForFunction(() => (window as any).__toll?.ready, null, { timeout: 180_000 });
  await page.keyboard.press('Shift');
  const encoded = await page.evaluate(async ({ scene, seconds, block }) => {
    const { game } = (window as any).__toll;
    const { encounter, player, creature, rig, ruin, audio } = game;
    await audio.unlocking; // The key must have created the mixer, even if its banks are still loading.
    const { context, master } = audio.mixer;
    const destination = context.createMediaStreamDestination();
    master.connect(destination);
    const recorder = new MediaRecorder(destination.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
    const chunks: Blob[] = [];
    const result = new Promise<string>((resolve, reject) => {
      recorder.onerror = reject;
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = () => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob(chunks));
      };
    });
    recorder.start();
    const start = game.time, clock = context.currentTime;
    const log = (...args: unknown[]) => console.log('listen', (context.currentTime - clock).toFixed(2), ...args);
    for (const name of ['game/stage', 'creature/toll', 'creature/voice', 'creature/stayDrawn', 'player/heave', 'player/gripLost', 'world/structureBreak', 'world/bellStruck', 'creature/collapse']) {
      game.events.on(name, (event: any) => log(name, event.name ?? event.kind ?? event.stage ?? event.strength ?? event.size ?? event.cause ?? ''));
    }
    let dry = 0, wet = 0, grass = 0, nextReport = 0, lastMode = '', lastSection = '';
    game.events.on('world/debrisImpact', (event: any) => { if (event.water) wet++; else dry++; });
    game.events.on('player/footstep', (event: any) => { if (event.material === 'grass') grass++; });
    game.events.on('creature/footstep', (event: any) => log('foot', Math.round(audio.mixer.distanceTo(event.position)), event.material));
    const bone = (name: string) => player.view.position.clone().setFromMatrixPosition(creature.view.boneMatrix(name));
    const place = (point: any, dx: number, dz: number) => {
      point.x += dx; point.z += dz; point.y = game.stage.physics.terrainHeight(point.x, point.z);
      game.placePlayer(point, Math.atan2(dx, dz), 0.12);
    };
    if (['climb', 'ruin', 'surrender', 'silence'].includes(scene)) place(bone('pelvis'), 0, 30);
    if (scene === 'pass') {
      const forward = creature.debug.gait.forward;
      place(bone('pelvis'), 42 * forward.x + 25 * forward.z, 42 * forward.z - 25 * forward.x);
    }
    if (scene === 'remain') place(bone('pelvis'), 0, 20);
    let jumped = false, toppled = false, released = 0, nextStrike = Infinity;
    let drops = 0;
    game.autopilot = (input: any) => {
      const elapsed = game.time - start, { view } = player;
      const section = audio.music.director.section;
      if (elapsed >= nextReport || lastMode !== view.mode || lastSection !== section) {
        log(elapsed.toFixed(1), section, view.mode, view.heightAboveGround.toFixed(1), view.stamina.toFixed(2), 'grass', grass, 'dry', dry, 'wet', wet);
        lastMode = view.mode; lastSection = section; nextReport = elapsed + 5;
      }
      if (scene === 'opening') {
        if (elapsed < 6) return;
        if (encounter.practice.stay.progress >= 1) {
          if (!released) { released = elapsed; log('practice free'); }
          if (elapsed - released > 10) { input.moveY = 1; input.sprint = true; }
          return;
        }
      } else if (scene === 'climb' && elapsed < 8) return;
      if (scene === 'opening' || scene === 'hang' || scene === 'climb') {
        const practice = scene !== 'climb', held = view.mode === 'climb' || view.mode === 'hang';
        if (scene === 'hang' && (held || view.stamina < 0.25)) {
          input.grip = held; input.moveX = input.moveY = 0;
          return;
        }
        const stay = practice ? encounter.practice.stay : encounter.stays.find((item: any) => item.name === 'knee');
        const goal = practice ? stay.localPosition : held ? stay.localPosition.clone().applyMatrix4(stay.frame.matrix) : bone('footR');
        const dx = goal.x - view.position.x, dz = goal.z - view.position.z, flat = Math.hypot(dx, dz) || 1;
        const right = dx * Math.cos(rig.yaw) - dz * Math.sin(rig.yaw);
        input.moveX = held ? practice ? 0 : Math.max(-0.8, Math.min(0.8, right * 0.5)) : right / flat;
        input.moveY = held ? 1 : (-dx * Math.sin(rig.yaw) - dz * Math.cos(rig.yaw)) / flat;
        input.grip = held || view.mode === 'draw' || flat < (practice ? 4.5 : 9);
        input.sprint = !practice && flat > 12;
        input.jump = !practice && flat < 7.5 && view.mode === 'ground' && Math.floor(elapsed * 2) % 2 === 0;
      }
      // Separate the shoulder and crown. Jumping straight to surrender stacks three draws on one sample.
      if (scene === 'surrender' && elapsed > 4 && !creature.view.drawn.shoulder) {
        encounter.stays.find((stay: any) => stay.name === 'shoulder').progress = 1;
        creature.setDrawn('shoulder');
      }
      if (!jumped && elapsed > 4 && (scene === 'ruin' || (scene === 'surrender' && elapsed > 18) || (scene === 'silence' && encounter.tongueOffered))) {
        jumped = true;
        if (scene === 'silence') place(bone('bell'), 5, 8);
        encounter.jump(scene === 'ruin' ? 'struggle' : scene);
      }
      if (scene === 'ruin' && elapsed > 16 && !toppled) {
        toppled = true;
        const pillar = ruin.pillars[2];
        place(pillar.foot.clone(), -18, 20);
        ruin.topple(pillar, pillar.foot.clone().add({ x: -10, y: 0, z: -14 }));
      }
      if (scene === 'ruin' && drops < 3 && elapsed > 33 + 4 * drops) {
        // Drop real bodies into the lake, well clear of the pillar's tail.
        const { physics } = game.stage;
        let shore = 200;
        while (shore > 0 && physics.waterHeight(0, shore) <= physics.terrainHeight(0, shore)) shore--;
        const point = view.position.clone().set(0, physics.waterHeight(0, shore - 10) + 9, shore - 10);
        if (!Number.isFinite(point.y)) throw new Error('No lake at the drop site');
        if (!drops) place(point.clone(), 0, 14);
        const size = [0.45, 0.9, 1.8][drops++];
        ruin.destruction.bodies.spawn(block, point, game.camera.quaternion.clone().identity(), size, size, size);
      }
      if (scene === 'remain' && encounter.stage === 'choice' && creature.bellFallen && !jumped) {
        jumped = true;
        place(bone('bell'), 5, 7.5);
        nextStrike = elapsed + 2;
      }
      if (elapsed >= nextStrike) { input.interact = true; nextStrike += 7; }
      if (scene === 'pause' && elapsed > 11 && !jumped) {
        jumped = true; game.setPaused(true); setTimeout(() => (window as any).resumeListening(), 4000);
      }
      if (recorder.state === 'recording' && ((encounter.stage === 'leave' && encounter.stageTime > 42) ||
        (encounter.strikes >= 4 && encounter.sinceStrike > 42))) recorder.stop();
    };
    setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, seconds * 1000);
    return result;
  }, { scene, seconds, block: BLOCK });
  mkdirSync(dirname(output), { recursive: true });
  console.log(output, await Bun.write(output, Buffer.from(encoded, 'base64')), 'bytes');
} finally {
  await browser.close();
}
