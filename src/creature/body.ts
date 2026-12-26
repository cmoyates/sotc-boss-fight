import { Quaternion, Vector3 } from 'three';
import { Arm } from './arm';
import type { Brain } from './brain';
import { type Foot, type Side, sides, up } from './gait';
import { clamp, Limb, smooth, Spring } from './ik';
import type { Rig } from './rig';
import { Secondary } from './secondary';

const goal = new Vector3(), pole = new Vector3(), basis = new Quaternion(), heelTurn = new Quaternion(), right = new Vector3(1, 0, 0);
const ballOfFoot = new Vector3(0, 1.6, 3.4), ankleFromBall = new Vector3(0, 2.6, -4.9);
const shock = (age: number, delay: number, duration: number) => {
  const phase = (age - delay) / duration;
  return phase < 0 || phase > 1 ? 0 : 16 * phase ** 2 * (1 - phase) ** 2;
};

class Flinch extends Spring {
  private target = 0;
  private lastPull = -Infinity;
  private pulse = 0;

  // The encounter calls pullStay every tick while the spike gives, then pauses
  // between heaves. Trigger one impulse per stroke, including the first small one.
  pull(progress: number, time: number) {
    if (progress > 0 && time - this.lastPull > 0.18) this.pulse = 0.25 + 0.75 * progress;
    this.target = progress;
    this.lastPull = time;
  }

  react(dt: number) {
    this.update(this.target + this.pulse, dt, 7.5, 0.8, 23);
    this.pulse *= Math.exp(-dt * 6);
    this.target *= Math.exp(-dt * 3);
  }
}

export class Body {
  readonly secondary: Secondary;
  readonly legs;
  readonly arms;
  readonly bow = new Spring();
  readonly kneel = new Spring();
  readonly cradle = new Spring();
  readonly twist = new Spring();
  readonly tilt = new Spring();
  readonly roll = new Spring();
  readonly bob = new Spring();
  readonly strain = new Spring();
  readonly preload = new Spring();
  readonly countershift = new Spring();
  readonly turn = new Spring();
  readonly flinches = { knee: new Flinch(), shoulder: new Flinch(), tongue: new Flinch(), crown: new Flinch() };
  private collapsed = false;
  private kneeHeight = 0;
  private breathAge = 0;
  private settling = 0;

  constructor(readonly rig: Rig, readonly brain: Brain) {
    const bones = rig.bones;
    this.secondary = new Secondary(rig, brain);
    this.legs = {
      L: new Limb(bones.thighL, bones.shinL, bones.footL, 2.45),
      R: new Limb(bones.thighR, bones.shinR, bones.footR, 2.45),
    };
    this.arms = { L: new Arm(rig, brain, 'L'), R: new Arm(rig, brain, 'R') };
  }

  private readonly stance = { L: { ankle: new Vector3(), rotation: new Quaternion(), raised: 0 }, R: { ankle: new Vector3(), rotation: new Quaternion(), raised: 0 } };
  /** On its knees no sole stays flat: the heel comes up over the toes, which stay on the ground. */
  private tiptoe(side: Side, foot: Foot, raised: number) {
    const stance = this.stance[side];
    stance.raised = raised;
    stance.rotation.copy(foot.rotation).multiply(heelTurn.setFromAxisAngle(right, raised));
    stance.ankle.copy(ballOfFoot).applyQuaternion(foot.rotation).add(foot.position).add(goal.copy(ankleFromBall).applyQuaternion(stance.rotation));
  }

  step(dt: number) {
    const { brain, rig } = this;
    const { gait, view, elapsed, time, action, death } = brain;
    const { bones, world } = rig;
    const { mood, drawn } = view;
    const { spasm, hips, bow: recoilBow, roll: shoulderRoll, knees, bowScale } = brain.resistance;
    const { forward, lateral, feet, impacts } = gait;
    // Rise over both pads before making a new plant.
    if (this.kneel.value > 0.045) brain.drive.lock = true;
    const centre = gait.step(dt, brain.drive);
    basis.setFromAxisAngle(up, gait.heading.value);
    const age = Math.min(impacts.L, impacts.R);
    const transfer = gait.transfer.value;
    const final = mood === 'surrender' || mood === 'dead' || mood === 'dying';
    const low = final || mood === 'kneel' || mood === 'curious';
    const grounded = !gait.active && low;
    this.settling = grounded ? this.settling + dt : 0;
    const knee = this.kneel.update(grounded ? smooth((this.settling - 0.6) / 3.8) * (final ? 1 : action) : 0, dt, 3.8, 1, 0.8);
    if (knee > 0.93 && !this.collapsed) {
      this.collapsed = true;
      brain.events.emit('creature/collapse', { position: centre.clone() });
    } else if (knee < 0.2) this.collapsed = false;
    const cradle = this.cradle.update(final ? smooth((knee - 0.32) / 0.65) : mood === 'shelter' ? action * 0.74 : 0, dt, 2.9);
    const flinches = this.flinches;
    flinches.knee.react(dt);
    flinches.shoulder.react(dt);
    flinches.crown.react(dt);
    flinches.tongue.react(dt);
    const recoil = Math.max(flinches.knee.value, flinches.shoulder.value, flinches.crown.value, flinches.tongue.value);
    this.breathAge += dt * (1 - death) / (8.8 - view.distress * 3.2);
    const breathing = smooth(1 - Math.abs((this.breathAge % 1) * 2 - 1));
    view.breath = (1 - death) * clamp(breathing + (0.7 - breathing) * recoil * 0.42);
    const breath = view.breath - 0.5;
    const impulse = mood === 'shake' ? shock(elapsed, brain.anticipation, 0.73) -
      shock(elapsed, brain.anticipation + 0.73, 0.73) : 0;
    const strain = this.strain.update(brain.pull, dt, 6);
    const pain = flinches.shoulder.value + flinches.crown.value * 0.6;
    const shake = this.twist.update(impulse * (0.22 + view.distress * 0.13), dt, 7, 0.7, 16);
    const toll = mood === 'toll' ? -0.14 * shock(elapsed, 0, 2.65) + 0.27 * shock(elapsed, 2, 3.65) : 0;
    const drink = mood === 'drink' ? action * (1 - 0.76 * shock(elapsed, 5.5, 13)) : 0;
    const scrape = mood === 'scrape' ? action * (0.6 + 0.4 * shock(elapsed, 7, 5)) : 0;
    const drag = brain.drive.walk && !brain.drive.walk.arrived ? 0.2 + 0.09 * clamp(-transfer) : 0;
    const brace = (drag + (drawn.knee || drawn.shoulder ? 0.24 : 0)) * (1 - scrape);
    const curious = mood === 'curious' ? 1.94 : final ? 1.15 + death * 0.28 : 0.42;
    const reach = mood === 'brush' ? clamp((33 - brain.target.y + centre.y) / 42) * action : 0;
    // The wind-up travels through the pelvis even when neither shoulder is
    // visible. Sink onto the supporting leg, then hold before releasing.
    const anticipation = Math.max(brain.windup, spasm.warning * 0.72);
    const preload = this.preload.update(anticipation, dt, 6.4, 0.96, 8);
    const away = brain.side === 'L' ? -1 : 1;
    const stagger = mood === 'stagger' ? smooth(gait.recovery / 1.8) : 0;
    const weight = mood === 'stomp' ? 1.65 : mood === 'shake' ? 0.5 : mood === 'inspect' ? -0.8 : 0.85;
    const shift = this.countershift.update(away * weight * anticipation, dt, 6.4, 0.96, 11);
    const idleBow = mood === 'dormant' ? 0.49 : mood === 'watchMoon' ? -0.21 : mood === 'wary' ? 0.14 : 0;
    const prepare = mood === 'scrape' ? -0.15 : mood === 'shake' ? 0.22 : mood === 'inspect' ? 0.055 : 0.12;
    const arch = brain.guarding && mood === 'reach' ? action * smooth((elapsed - brain.anticipation) / 3.2) * 0.37 : 0;
    const incline = (idleBow * action - arch + brace + 0.89 * drink + reach - scrape * 0.39 + toll + anticipation * prepare + stagger * 0.36) * (1 - knee) +
      curious * knee + 0.013 * breath + pain * 0.05;
    const bow = this.bow.update(incline, dt, 2.9, 1, 0.75);
    // Rotate the masonry against the horizon for riders high on the back.
    const shoulderLift = mood === 'reach' ? 0.09 : mood === 'brush' ? -0.12 : mood === 'stomp' ? -0.1 : 0;
    const lean = 0.069 * shoulderRoll.value + (spasm.site === 'shoulder' ? spasm.value * 0.069 : 0) + this.tilt.update(away * shoulderLift * anticipation + transfer * 0.033 + gait.lean.dot(lateral) * (0.04 + stagger * 0.18) - strain * 0.036 +
      (drawn.shoulder ? 0.24 : drawn.knee ? 0.18 : 0) * (1 - knee), dt, 3.7);
    const hipRoll = this.roll.update(transfer * 0.046 + (feet.L.position.y - feet.R.position.y) * knee / 11, dt, 4.2);
    const coil = mood === 'reach' ? -0.115 : mood === 'brush' ? 0.1 : 0;
    const torsoYaw = this.turn.update(transfer * 0.105 + scrape * 0.24 + away * coil * anticipation, dt, 3.6);
    const stepBob = this.bob.update(0.58 * transfer ** 2 - (mood === 'dormant' ? 2.3 * action : 0) - (drawn.knee ? 1.55 + 0.9 * clamp(-transfer) : 0)
      - 0.8 * flinches.knee.value - 2.8 * stagger - (mood === 'brush' ? 1.5 * action : 0), dt, 5, 0.9, 16);
    const compression = shock(age, 0.08, 0.68);
    const sway = (1 - death) * 0.23 * (smooth(1 - Math.abs(time % 11 - 5.5) / 5.5) - 0.5);
    const root = bones.root;
    root.position.copy(centre);
    root.rotation.copy(basis);
    for (const side of sides) this.tiptoe(side, feet[side], 0.7 * smooth(knee));
    const pelvis = bones.pelvis;
    pelvis.pose(-0.006 * compression, torsoYaw, hipRoll);
    pelvis.position.addScaledVector(lateral, sway + shift + hips.value).addScaledVector(forward, 11.6 * knee);
    if (knee > 0.001) {
      let pad = 0;
      for (const side of sides) {
        goal.copy(this.stance[side].ankle).addScaledVector(forward, 11.92);
        const ground = world.terrainHeight(goal.x, goal.z);
        pad += 0.5 * (Number.isFinite(ground) ? ground : centre.y);
      }
      this.kneeHeight = pad + 15.7;
    } else this.kneeHeight = centre.y + 16.12;
    pelvis.position.y = (centre.y + 26.6 + stepBob - 0.26 * compression - preload * 1.15) * (1 - knee) + this.kneeHeight * knee;
    for (const side of sides) {
      const leg = this.legs[side], foot = this.stance[side];
      const hip = leg.upper.pose().position;
      const horizontal = (hip.x - foot.ankle.x) ** 2 + (hip.z - foot.ankle.z) ** 2;
      const ceiling = foot.ankle.y + Math.sqrt(Math.max(0, (leg.maxReach - 0.15) ** 2 - horizontal));
      // Smooth minimum preserves a rigid stance without a velocity discontinuity at full extension.
      const excess = hip.y - ceiling;
      pelvis.position.y -= Math.max(0, excess) + 0.95 * clamp(1 - Math.abs(excess) / 3.8) ** 2;
    }
    for (const side of sides) {
      const leg = this.legs[side], foot = feet[side];
      pole.copy(forward).addScaledVector(lateral, foot.sign * (0.22 + (side === 'R' ? 0.12 * flinches.knee.value : 0) + 0.05 * shock(impacts[side], 0.03, 0.55)));
      pole.addScaledVector(lateral, knees[side].value * 0.17);
      if (side === 'R' && spasm.site === 'knee') pole.addScaledVector(lateral, spasm.value * 0.175);
      leg.solve(this.stance[side].ankle, pole, basis);
      leg.end.rotation.copy(this.stance[side].rotation);
      bones['toes' + side].pose(foot.toePitch - this.stance[side].raised);
    }
    const buck = spasm.recoil.value + shake * 0.076 + recoilBow.value * bowScale + (spasm.site === 'crown' ? spasm.value * 0.033 : 0);
    bones.spine1.pose(bow * 0.64 + buck, -torsoYaw, -hipRoll - lean * 0.5);
    bones.spine2.pose(bow * 0.25 + 0.009 * shock(age, 0.17, 0.78), -torsoYaw * 0.54, -lean * 0.5);
    bones.chest.pose(bow * 0.11 + breath * 0.018, shake * 0.18, pain * 0.08);
    bones.yoke.pose(0.012 * shock(age, 0.33, 1.01), 0, 0.02 * pain + 0.045 * flinches.crown.value);
    this.secondary.head(dt, bow, shock(age, 0.38, 0.98), recoil);
    this.secondary.swing(dt, basis, cradle, flinches.tongue.value);
    for (const side of sides) this.arms[side].step(dt, basis, shock(age, 0.26, 0.86), knee, cradle, shake, breath);
    view.centreOfMass.copy(pelvis.position).lerp(bones.chest.position, 0.34);
  }
}
