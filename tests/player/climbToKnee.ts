/** From the ground to the first stay with nothing but sensible inputs: grip held, forward, and steering towards what you see. */
import { Vector3 } from 'three';
import { BONE_BY_NAME, STAYS } from '../../src/creature/anatomy';
import { PlayerController } from '../../src/player/controller';
import { createParams } from '../../src/player/params';
import { stage } from './climbReal';

const DT = 1 / 120, walking = process.argv.includes('--walk'), shifts = (process.argv.find((a) => a.startsWith('--shifts='))?.slice(9) ?? '0').split(',').map(Number);
const { world, events, creature } = await stage();
const knee = STAYS.find((stay) => stay.name === 'knee')!, frame = creature.debug.rig.bones[knee.bone]!.frame;
const local = new Vector3(...knee.pos).sub(new Vector3(...BONE_BY_NAME[knee.bone]!.head)), axis = new Vector3(...knee.dir).normalize();
const target = new Vector3(), foot = new Vector3(), away = new Vector3(), outward = new Vector3();
for (const shift of shifts) for (const [name, bone, side] of [['behind footR', 'footR', 0], ['beside footR', 'footR', -6], ['behind footL', 'footL', 0]] as const) {
  const player = new PlayerController(world, events, createParams());
  player.stays = [{ name: 'knee', frame, localPosition: local.clone(), localDirection: axis.clone(), length: knee.length, progress: 0 }];
  foot.setFromMatrixPosition(creature.debug.rig.bones[bone]!.frame.matrix);
  away.copy(axis).transformDirection(frame.matrix).setY(0).normalize();
  player.teleport(foot.clone().addScaledVector(away, side ? 0 : 9).add(new Vector3(side + (side ? 0 : shift), 0, side ? shift : 0)).setY(0), 0);
  let yaw = 0, time = 0, falls = 0, before = '', spent = false, tired = false; const log: string[] = [];
  for (; time < 120 && player.mode !== 'draw'; time += DT) {
    if (walking) creature.step(DT);
    world.refreshMovers();
    target.copy(local).applyMatrix4(frame.matrix).sub(player.position).y -= 1.2;
    const flat = Math.hypot(target.x, target.z);
    if (player.mode === 'climb') { player.normalWorld(outward); if (Math.hypot(outward.x, outward.z) > 0.3) turn(Math.atan2(outward.x, outward.z), 2.5); }
    else if (flat > 1) turn(Math.atan2(-target.x, -target.z), 4);
    const right = (target.x * Math.cos(yaw) - target.z * Math.sin(yaw)); // of the stay, on screen
    const climbing = player.mode === 'climb' || player.mode === 'hang';
    const moveX = climbing ? Math.max(-0.8, Math.min(0.8, right * 0.5)) : 0, moveY = climbing ? Math.max(-0.7, Math.min(1, target.y * 0.8)) : 1;
    // Out of breath: let go only where there is ground, and get it back before going on.
    if (player.stamina < 0.08) spent = true; else if (player.stamina > 0.6) spent = false; const resting = spent && player.mode === 'ground';
    // Getting tired: hang still on the next moss until the arms are fresh, as the game teaches.
    if (player.stamina < 0.35) tired = true; else if (player.stamina > 0.7) tired = false; const onMoss = climbing && player.climbGrip > 0.85;
    const wait = resting || (tired && onMoss) ? 0 : climbing && player.shaken > 0.25 ? 0 : 1; // flat against it until the worst is over
    player.step(DT, { moveX: moveX * wait, moveY: moveY * wait, lookX: 0, lookY: 0, jump: false, grip: !resting, slide: false, sprint: !climbing && flat > 6, focus: false, interact: false }, yaw);
    if (player.mode !== before) {
      if (player.mode === 'air' && climbing) falls++;
      before = player.mode; log.push(`${time.toFixed(1)} ${player.mode} y ${player.position.y.toFixed(1)}`);
    }
  }
  console.log(`${name}: ${player.mode === 'draw' ? `reached the stay in ${time.toFixed(1)} s` : `NOT reached, ${player.mode} at height ${player.position.y.toFixed(1)}`}, falls ${falls}${shift ? `, shifted ${shift}` : ''}, stamina ${player.stamina.toFixed(2)}`);
  if (process.argv.includes('--verbose')) console.log(log.join(' | '));
  function turn(goal: number, rate: number) { let d = goal - yaw; d -= Math.PI * 2 * Math.round(d / (Math.PI * 2)); yaw += d * (1 - Math.exp(-rate * DT)); }
}
process.exit(0);
