import type { CaptureContext } from '../capture';
/** Plays with a simulated DualSense and then with real key and mouse events, and reports what the game did with each. */
export default async ({ page, frames, shot, out }: CaptureContext) => {
  let failures = 0;
  const check = (name: string, passed: boolean, detail: unknown) => { if (!passed) failures++; console.log(passed ? 'ok  ' : 'FAIL', name, JSON.stringify(detail)); };
  const look = () => page.evaluate(() => {
    const { game } = (window as any).__toll, player = game.player, view = player.view, camera = game.rig.camera, rumble = (window as any).__rumble;
    const direction = camera.getWorldDirection(camera.position.clone());
    return {
      mode: view.mode as string, speed: Math.hypot(view.velocity.x, view.velocity.z), up: view.velocity.y as number, position: view.position.toArray() as number[],
      yaw: Math.atan2(direction.x, direction.z), pitch: Math.asin(direction.y), device: game.input.device as string, paused: !!game.paused,
      rumbles: rumble.count as number, strongest: rumble.strongest as number, menu: (document.querySelector('[role="dialog"], .pause, .toll-pause') as HTMLElement | null)?.innerText?.replace(/\s+/g, ' ').slice(0, 200) ?? '',
    };
  });
  const pad = (change: { axes?: number[]; buttons?: Record<number, number> }) => page.evaluate((change) => {
    const pad = (window as any).__pad; if (change.axes) pad.axes = change.axes;
    for (const [index, value] of Object.entries(change.buttons ?? {})) pad.buttons[+index] = { pressed: value > 0.5, value };
  }, change);

  await page.evaluate(() => {
    const rumble = ((window as any).__rumble = { count: 0, strongest: 0 });
    const pad = ((window as any).__pad = {
      id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
      vibrationActuator: { playEffect: async (_: string, p: any) => { rumble.count++; rumble.strongest = Math.max(rumble.strongest, p.strongMagnitude, p.weakMagnitude); return 'complete'; }, reset: async () => 'complete' },
    });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
  });
  await frames(60);
  const rest = await look();

  // ---- DualSense
  await pad({ axes: [0.05, -0.04, 0.03, 0.02] }); await frames(60);
  const drift = await look(); check('a stick at rest does not drift', drift.speed < 0.05 && Math.abs(drift.yaw - rest.yaw) < 0.02, { speed: drift.speed, turned: drift.yaw - rest.yaw });
  await pad({ axes: [0, -0.4, 0, 0] }); await frames(90);
  const walk = await look(); await pad({ axes: [0, -1, 0, 0] }); await frames(120);
  const run = await look(); check('half a stick walks, a full one runs', walk.speed > 0.6 && run.speed > walk.speed * 1.8, { walk: walk.speed, run: run.speed, device: run.device });
  await pad({ axes: [0, -1, 0, 0], buttons: { 0: 1 } }); await frames(8);
  const jump = await look(); await pad({ buttons: { 0: 0 } }); check('cross jumps', jump.up > 1 || jump.mode === 'air', { mode: jump.mode, up: jump.up });
  await frames(70); const before = await look(); await pad({ axes: [0, 0, 0.9, 0] }); await frames(30);
  const turned = await look(); check('the right stick turns the view', Math.abs(Math.atan2(Math.sin(turned.yaw - before.yaw), Math.cos(turned.yaw - before.yaw))) > 0.5, { radians: turned.yaw - before.yaw });
  await pad({ axes: [0, 0, 0, -0.8] }); await frames(25);
  const raised = await look(); check('pushing it forward looks up', raised.pitch > turned.pitch + 0.1, { from: turned.pitch, to: raised.pitch });
  await pad({ axes: [0, 0, 0, 0] }); await frames(20);
  await pad({ buttons: { 9: 1 } }); await frames(3); await pad({ buttons: { 9: 0 } }); await frames(20);
  const pausedAt = await look(); await shot(`${out}-pause.png`); await pad({ axes: [0, -1, 0, 0] }); await frames(40);
  const held = await look(); check('options pauses and the world stops', pausedAt.paused && Math.hypot(held.position[0]! - pausedAt.position[0]!, held.position[2]! - pausedAt.position[2]!) < 0.01, { paused: pausedAt.paused, menu: pausedAt.menu });
  await pad({ axes: [0, 0, 0, 0] }); await frames(5); await pad({ buttons: { 1: 1 } }); await frames(3); await pad({ buttons: { 1: 0 } }); await frames(10);
  const resumed = await look(); check('circle closes the menu', !resumed.paused, { paused: resumed.paused });
  await page.evaluate(() => { const { game } = (window as any).__toll; game.events.emit('creature/footstep', { foot: 'L', position: game.player.view.position.clone(), impact: 1, material: 'grass', velocity: 3, leg: 'legL', weight: 1 }); });
  await frames(30); const shaken = await look(); check('a heavy step close by is felt in the controller', shaken.rumbles > resumed.rumbles && shaken.strongest > 0.3, { rumbles: shaken.rumbles - resumed.rumbles, strongest: shaken.strongest });

  // ---- keyboard and mouse
  await page.keyboard.down('KeyW'); await frames(90);
  const typed = await look(); check('W runs and the device changes', typed.speed > 2 && typed.device === 'keyboard', { speed: typed.speed, device: typed.device });
  await page.keyboard.down('ShiftLeft'); await frames(90);
  const sprint = await look(); check('shift sprints', sprint.speed > typed.speed * 1.15, { speed: sprint.speed });
  await page.keyboard.up('ShiftLeft'); await page.keyboard.down('Space'); await frames(8); const leap = await look(); await page.keyboard.up('Space');
  check('space jumps', leap.up > 1 || leap.mode === 'air', { mode: leap.mode, up: leap.up });
  await frames(80); await page.keyboard.up('KeyW'); await frames(60);
  const stopped = await look(); check('letting go stops', stopped.speed < 0.3, { speed: stopped.speed });
  await page.mouse.move(600, 400); await page.mouse.down(); await page.mouse.move(760, 400, { steps: 8 }); await frames(20); await page.mouse.up();
  const dragged = await look(); check('the mouse turns the view', Math.abs(dragged.yaw - stopped.yaw) > 0.1, { radians: dragged.yaw - stopped.yaw });
  await page.keyboard.press('Escape'); await frames(20); const menu = await look(); await page.keyboard.press('ArrowDown'); await frames(4); await shot(`${out}-menu.png`);
  check('escape pauses', menu.paused, { paused: menu.paused, menu: menu.menu });
  await page.keyboard.press('Escape'); await frames(10); check('escape resumes', !(await look()).paused, {});
  console.log(failures ? `${failures} FAILED` : 'every device check passed');
};
