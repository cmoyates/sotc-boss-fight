import { Quaternion, Vector3 } from 'three';
import { tower, type Brain } from './brain';
import { clamp, Limb, smooth, Spring } from './ik';
import { palmPitch, palmYaw } from './offer';
import { right, up, type Side } from './gait';
import type { Rig } from './rig';

const goal = new Vector3(), action = new Vector3(), pole = new Vector3(), force = new Vector3();
const rotation = new Quaternion();
const digits = ['fingerA', 'fingerB', 'fingerC', 'thumb'];

export class Arm {
  readonly limb: Limb;
  readonly wrist = new Vector3();
  readonly velocity = new Vector3();
  readonly swing = new Spring();
  readonly pitch = new Spring();
  readonly droop = new Spring();
  readonly turnover = new Spring();
  readonly elevation = new Spring();
  readonly curls = digits.map(() => new Spring());
  readonly sign: number;
  readonly tip = new Vector3();
  readonly brace = new Vector3();
  private planted = false;
  private started = false;
  private contact = false;
  private readonly fingers;
  private readonly clavicle;

  constructor(readonly rig: Rig, readonly brain: Brain, readonly side: Side) {
    const bones = rig.bones;
    this.limb = new Limb(bones['upperArm' + side], bones['forearm' + side], bones['hand' + side]);
    this.sign = side === 'L' ? 1 : -1;
    this.fingers = digits.map(name => [bones[name + '1' + side], bones[name + '2' + side]]);
    this.clavicle = bones['clav' + side];
  }

  step(dt: number, basis: Quaternion, impact: number, knee: number, cradle: number, shake: number, breath: number) {
    const { sign, side, brain, limb } = this;
    const { gait, view, time, elapsed, death } = brain;
    const { drawn, mood } = view;
    const { forward, lateral, centre, world } = gait;
    const slack = side === 'L' && drawn.shoulder && !drawn.crown;
    const affected = brain.side === side && !slack;
    const catching = gait.recovery > 0.2;
    const prop = catching && sign * gait.lean.dot(lateral) > 0;
    const brace = !slack && ((drawn.knee && side === 'L') || prop || knee > 0.15);
    const carried = brain.side === side && mood === 'inspect';
    const gather = (affected || mood === 'shake') ? brain.windup : 0;
    const elevation = this.elevation.update(carried ? 0.32 * brain.action : 0.22 * gather, dt, 4, 0.95, 1.8);
    const droop = this.droop.update(slack ? 0.5 : brace ? 0.18 * smooth(knee * 3) : 0, dt, 4);
    this.clavicle.pose(impact * 0.034, -sign * shake * 0.11,
      sign * (breath * 0.035 + elevation - droop));
    const shoulder = limb.upper.pose().position;
    const momentum = this.swing.update(-sign * gait.transfer.value * (slack ? 2 : 4.5) - gait.velocity.dot(forward) * 0.45,
      dt, slack ? 1.55 : 2.55, slack ? 0.28 : 0.64);
    goal.copy(shoulder).addScaledVector(lateral, sign * 8.8).addScaledVector(forward, 4 + momentum);
    goal.y -= slack ? 31.4 : 29.35;
    let pitch = -0.05, curl = 0.23;
    const focus = brain.action;
    const recovering = clamp(gait.recovery / (mood === 'stagger' ? 0.7 : 1.6));
    if (catching && sign * gait.lean.dot(lateral) <= 0 && !slack) {
      goal.addScaledVector(lateral, sign * 27 * recovering);
      goal.y += (mood === 'stagger' ? 41 : 22) * recovering;
      pitch = mood === 'stagger' ? -1.28 * recovering : pitch;
    }
    if (brace || slack) {
      action.copy(shoulder).addScaledVector(lateral, sign * 10).addScaledVector(forward, knee > 0.15 ? 13 : 6);
      const travel = Math.hypot(action.x - this.brace.x, action.z - this.brace.z);
      if (!this.planted || (travel > 5 && gait.transfer.value > 0.25) || travel > 11) {
        if (drawn.knee && !slack) action.addScaledVector(forward, 3.5);
        this.brace.copy(action);
        this.brace.y = world.terrainHeight(action.x, action.z);
        if (!Number.isFinite(this.brace.y)) this.brace.y = centre.y;
      }
      this.planted = !slack;
      goal.copy(this.brace);
      if (mood === 'curious') goal.addScaledVector(forward, 5 * knee);
      else if (knee > 0) goal.addScaledVector(forward, 8 * knee);
      goal.y += slack ? 14.42 : 12.37;
      curl = slack ? 0.09 : 0.51;
    } else this.planted = false;
    // Pull outward and back before the strike. The hand only moves inward on release.
    // Open the palm under an inspection, fan out for a brush and draw
    // the elbow behind the ribs before reaching over the shoulder.
    const spread = mood === 'brush' ? 7 : mood === 'inspect' ? 1 : 3.4;
    const windBack = mood === 'reach' ? 8 : mood === 'inspect' ? -3 : 3.5;
    goal.addScaledVector(lateral, sign * spread * gather).addScaledVector(forward, -windBack * gather);
    goal.y += (mood === 'reach' ? 7 : 3.5) * gather;
    if (mood === 'inspect') curl -= 0.21 * gather;
    if (drawn.knee && !drawn.shoulder && side === 'R' && mood === 'patrol' && !catching) {
      goal.addScaledVector(lateral, -8).addScaledVector(forward, -9);
      goal.y += 9;
    }
    if (slack && mood === 'patrol') {
      goal.addScaledVector(forward, -9).addScaledVector(lateral, 1);
      pitch = 0.04;
    }
    if (drawn.shoulder && side === 'R' && mood === 'patrol') {
      // Fold the remaining forearm across the yoke, fingers over the neck.
      goal.copy(shoulder).addScaledVector(forward, 18).addScaledVector(lateral, -12);
      goal.y += 2;
      pitch = 0.98;
    }
    if (mood === 'dormant') {
      goal.addScaledVector(forward, -9 * focus).addScaledVector(lateral, sign * 3 * focus);
      curl += 0.36 * focus;
    } else if (mood === 'watchMoon') {
      goal.addScaledVector(lateral, sign * 8 * focus).addScaledVector(forward, 5 * focus);
      goal.y += 6 * focus;
      pitch -= 0.55 * focus;
    } else if (mood === 'wary' && side === 'R') {
      action.copy(shoulder).addScaledVector(forward, 19).addScaledVector(lateral, -7);
      action.y -= 11;
      goal.lerp(action, focus);
      pitch = -1.85 * focus;
    } else if (mood === 'toll') {
      goal.addScaledVector(forward, -15 * focus).addScaledVector(lateral, sign * 4 * focus);
      goal.y += 7 * focus;
    } else if (mood === 'stomp' && !affected) {
      goal.addScaledVector(lateral, sign * 4 * focus).addScaledVector(forward, 12 * focus);
      goal.y += 10 * focus;
      pitch = -1.35 * focus;
    } else if (mood === 'scrape' && !slack) {
      goal.addScaledVector(forward, 16 * focus);
      goal.y += (side === 'R' ? 14 : 7) * focus;
    } else if (mood === 'drink' && side === 'R') {
      const scoop = smooth((elapsed - 6) / 5) * (1 - smooth((elapsed - 14) / 5));
      action.copy(centre).addScaledVector(forward, 23).addScaledVector(lateral, -9);
      action.y += 11.9;
      force.copy(view.headPosition).addScaledVector(forward, 4).addScaledVector(lateral, -4);
      force.y -= 7;
      action.lerp(force, scoop);
      goal.lerp(action, focus);
      pitch = -0.035 - 1.05 * scoop;
      curl = 0.39 + 0.38 * scoop;
    } else if (mood === 'rest' && side === 'R') {
      action.copy(tower).addScaledVector(forward, -6);
      action.y += 2;
      action.addScaledVector(lateral, -8);
      goal.lerp(action, focus);
      pitch = -1.16 * focus;
    } else if (mood === 'inspect' && !carried && !slack) {
      const brush = smooth((elapsed - brain.anticipation - 1) / 2) * focus;
      action.copy(view.headPosition).addScaledVector(forward, 15).addScaledVector(lateral, -sign * 1.5);
      action.y -= 8;
      goal.lerp(action, brush);
      pitch = -1.55 * brush;
    } else if (carried) {
      action.copy(view.headPosition).addScaledVector(forward, 12 + shake * 2).addScaledVector(lateral, sign * (7 + shake * 3));
      action.y -= 7;
      goal.lerp(action, focus);
      pitch = -2.03 * focus - 0.54 * gather;
      curl = 0.06;
    } else if ((mood === 'reach' || mood === 'brush') && (affected || (drawn.shoulder && side === 'R' && !brain.location.endsWith('R')))) {
      action.copy(brain.target).addScaledVector(lateral, sign * (3 + 4 * (1 - smooth((elapsed - 3) / 2))));
      action.y += mood === 'reach' ? -3 : 6;
      if (mood === 'brush') action.addScaledVector(forward, 13.5);
      if (mood === 'reach') action.addScaledVector(forward, -5).addScaledVector(lateral, sign * 4);
      goal.lerp(action, focus);
      pitch = (mood === 'reach' ? 1.9 : 0.25) * focus;
      curl = 0.2 + 0.68 * smooth((elapsed - 4) / 1.4);
    } else if (mood === 'shake') {
      goal.addScaledVector(lateral, sign * 8 * focus).addScaledVector(forward, 14 * shake);
      goal.y += 8 * focus;
    }
    if (mood === 'shelter' && !slack) {
      action.copy(this.rig.bones.bell.position).addScaledVector(lateral, sign * 9).addScaledVector(forward, 14);
      action.y -= 12;
      goal.lerp(action, focus);
      pitch = -1.9 * focus;
      curl += focus * 0.26;
    } else if (cradle > 0 && mood !== 'shelter') {
      action.copy(this.rig.bones.bell.position).addScaledVector(lateral, sign * 4.5).addScaledVector(forward, 2.4);
      // As the last breath goes, the palms slide apart and leave a path
      // between the fingers. Keep the surrendered climb intact until then.
      const release = smooth((death - 0.52) / 0.48);
      action.addScaledVector(lateral, sign * 9.5 * release).addScaledVector(forward, 3 * release);
      if (side === 'L') {
        const slack = smooth(brain.palm.progress / 0.55) * brain.palm.weight;
        action.addScaledVector(lateral, 9 * slack);
        action.y -= 3.3 * slack;
      }
      action.y -= 12.7;
      goal.lerp(action, cradle);
      // A sloping row of fingers leads from the shallows to the lip of the bell.
      const floor = world.terrainHeight(action.x + forward.x * 12.5, action.z + forward.z * 12.5);
      const drop = action.y - (Number.isFinite(floor) ? floor : centre.y) - 0.72;
      const ramp = -Math.acos(clamp(drop / 14.4, 0, 1)) + 0.34;
      pitch += (clamp(ramp, -1.24, 0) - pitch) * cradle;
      curl += (0.14 - curl) * cradle;
    }
    if (brain.side === side) goal.addScaledVector(lateral, sign * 1.55 * brain.resistance.arm.value);
    const ground = world.terrainHeight(goal.x, goal.z);
    if (Number.isFinite(ground)) goal.y = Math.max(goal.y, ground + (brace ? 12.37 - 3.65 * cradle : slack ? 14.42 : mood === 'drink' && side === 'R' ? 12.9 : 14.6) - 4 * Math.abs(pitch));
    const offer = side === 'R' ? brain.palm.weight : 0;
    if (offer) {
      goal.lerp(brain.palm.wrist, offer);
      pitch += (palmPitch - pitch) * offer;
      curl += (0.07 - curl) * offer;
    }
    if (!this.started) {
      this.wrist.copy(goal);
      this.started = true;
    }
    const burst = (mood === 'shake' || carried) && brain.resistance.active;
    const stiffness = slack ? 2.35 : burst ? 8.5 : 4.25;
    force.subVectors(goal, this.wrist).multiplyScalar(stiffness ** 2)
      .addScaledVector(this.velocity, -1.86 * stiffness).clampLength(0, burst ? 22 : offer === 1 && elapsed > 8 ? 1.65 : 15);
    // Brake back to walking speed instead of snapping to a lower cap at burst end.
    const limit = burst ? 15 : Math.max(10.6, this.velocity.length() - 15 * dt);
    this.velocity.addScaledVector(force, dt).clampLength(0, limit);
    this.wrist.addScaledVector(this.velocity, dt);
    pole.copy(lateral).multiplyScalar(sign * 1.5).addScaledVector(forward, -0.65 + 1.55 * knee);
    // Roll the elbow out of the path coming down the right wrist.
    pole.addScaledVector(forward, -1.45 * offer);
    pole.y = -0.6;
    if (mood === 'reach' && affected) {
      pole.y -= 3 * focus;
      pole.addScaledVector(forward, 2 * focus);
    }
    limb.solve(this.wrist, pole, basis, 3.8, dt);
    limb.end.rotation.copy(basis).multiply(rotation.setFromAxisAngle(up, palmYaw * offer))
      .multiply(rotation.setFromAxisAngle(right, this.pitch.update(pitch, dt, 3.4, 1, 1.22)));
    const turn = this.turnover.update(carried ? sign * 2.1 * smooth((elapsed - brain.anticipation - 1) / 2) * focus : 0, dt, 3.5, 1, 1.45);
    limb.end.rotation.multiply(rotation.setFromAxisAngle(up, turn));
    for (let index = 0; index < this.fingers.length; index++) {
      const flex = (1 - death) * smooth(1 - Math.abs((time + index * 0.38 + sign * 1.4) % 13 - 6) / 2);
      const bend = this.curls[index].update(curl + 0.23 * flex * (brace ? 0 : 1), dt, 4.6 - index * 0.42, 0.9, 5.5);
      const [proximal, distal] = this.fingers[index];
      proximal.pose(-bend * 0.65, 0, sign * (index === 3 ? 0.3 : 0.055) * bend);
      distal.pose(-bend, 0, 0);
    }
    const finger = this.fingers[1][1];
    this.tip.set(-0.2 * sign, -3.9, -0.3).applyQuaternion(finger.rotation).add(finger.position);
    const clearance = this.tip.y - world.terrainHeight(this.tip.x, this.tip.z) - 0.72;
    if (clearance < 0.18 && !this.contact && this.velocity.y < -0.4)
      brain.events.emit('creature/handImpact', { position: this.tip.clone(), impact: clamp(-this.velocity.y / 8) });
    this.contact = clearance < 0.32;
  }
}
