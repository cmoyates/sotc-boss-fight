import { Vector3 } from 'three';
import type { CreatureMood, CreatureView, EventBus, PlayerView } from '../contracts';
import { type Drive, type Gait, type Side } from './gait';
import { clamp, smooth } from './ik';
import { Resistance, zone } from './resistance';
import { Offer } from './offer';
import { inValley, LastWalk } from './shallows';
import type { Senses } from './senses';

export const circuitDefault: number[][] = [
  [-70, -120], [0, -135], [70, -110], [72, -20], [62, 60], [-10, 88], [-85, 72], [-128, 10], [-100, -60],
];
export const durations: Record<CreatureMood, number> = {
  dormant: 14, patrol: Infinity, drink: 21, rest: 22, toll: 9, watchMoon: 19, curious: 17, inspect: 9,
  wary: 8, brush: 8, shake: 7, stomp: 7, scrape: 9, reach: 8, stagger: 4.5, kneel: 19,
  shelter: 11, surrender: Infinity, dying: 25, dead: Infinity,
};
export const tower = new Vector3(-125, 51, -98);
const forwardTarget = new Vector3(), heading = new Vector3();
const violent = new Set<CreatureMood>(['reach', 'shake', 'stomp', 'brush', 'scrape', 'inspect']);
const armPattern = /Arm|forearm|hand|finger|thumb|clav/;
const legPattern = /thigh|shin|foot|toes/;

export class Brain {
  readonly drive: Drive;
  readonly palm = new Offer();
  readonly resistance = new Resistance();
  readonly scrapeTarget = new Vector3();
  get defending() { return violent.has(this.view.mood); }
  get guarding() { return this.view.drawn.shoulder && !this.view.drawn.crown; }
  get respite() { return this.recovery; }
  readonly params = { speed: 6, turn: 0, single: false, shuffle: false };
  readonly attention = new Vector3();
  readonly destination = new Vector3();
  readonly target = new Vector3();
  private forced: CreatureMood | null = null;
  private sinceToll = 52;
  private sinceKneel = 0;
  private recovery = 0;
  private quiet = 0;
  private drawing = 0;
  private plantedRest = 0;
  /** The last stay is not given up like the others: after each third it comes for whoever is pulling. */
  private refusals = 0;
  private refusing = false;

  resistDraw(name: 'knee' | 'shoulder' | 'crown', before: number, amount: number) {
    this.drawing = 1.35;
    if (before < 0.33 && amount >= 0.33 || before < 0.66 && amount >= 0.66) {
      this.resistance.spasm.begin(name);
      this.events.emit('creature/voice', { kind: 'pain', position: this.view.headPosition.clone() });
      this.recovery = 12;
      if (name === 'crown') this.refusals++;
    }
  }

  /** With both other stays gone it does not rest: whoever still holds on is met within seconds. */
  cornered() {
    this.recovery = this.quiet = this.plantedRest = 3.5;
    this.sinceToll = Math.min(this.sinceToll, 40);
  }

  /** Bow and reach over the shoulder first; the second time it bucks. */
  private refuse() {
    this.refusals--;
    this.refusing = true;
    this.trip++;
    this.enter(this.view.drawProgress.crown < 0.66 ? 'reach' : 'shake');
  }

  thrown() {
    this.quiet = 10;
    this.inspecting = false;
    if (!this.forced && violent.has(this.view.mood)) this.enter('patrol');
  }
  private nextStop = 22;
  private stopIndex = 0;
  private choice: CreatureMood = 'patrol';
  private score = 0;
  private approach = false;
  private nextDrink = 0;
  private nextRest = 0;
  private inspecting = false;
  private stampCount = 0;
  private singleCount = 0;
  private dying = 0;
  private trip = 0;
  private waterFound = false;
  waypoint = 1;
  elapsed = 0;
  time = 0;
  anticipation = 1;
  action = 0;
  windup = 0;
  side: Side = 'R';
  location = '';
  death = 0;
  pull = 0;

  constructor(readonly view: CreatureView, readonly events: EventBus, readonly gait: Gait,
    readonly senses: Senses, readonly circuit: number[][]) {
    this.drive = { heading: gait.heading.value, speed: 0, limp: false, stamp: null, kick: false, lock: false, single: false };
    this.waypoint %= circuit.length;
    this.attention.copy(gait.centre).addScaledVector(gait.forward, 60);
    this.attention.y += 22;
  }

  force = (mood: CreatureMood | null) => {
    this.forced = mood;
    this.params.single = false;
    if (mood === 'stagger') this.gait.push(this.gait.lateral.clone().multiplyScalar(-4.5));
    this.enter(mood ?? 'patrol');
  };

  singleStep() {
    this.force('patrol');
    this.params.single = true;
    this.singleCount = this.gait.stepCount;
  }

  private enter(to: CreatureMood) {
    const { view, senses, gait } = this;
    const from = view.mood;
    if (violent.has(from)) this.recovery = from === 'stomp' && view.drawn.knee ?
      (this.guarding ? 18 : 22) : 12 + (1 - view.distress) * 10;
    // The injured side cannot follow a stamp with a stride. Take the load
    // through the crutch until the shoulder gives, then brace on both feet.
    if (violent.has(from) && view.drawn.knee)
      this.plantedRest = this.guarding ? 12 : from === 'stomp' ? 18 : 11;
    view.mood = to;
    this.elapsed = 0;
    this.anticipation = violent.has(to) ? 2.3 - 0.9 * view.distress : 1.45 - 0.4 * view.distress;
    if (violent.has(to) && this.guarding) this.anticipation = 2.15;
    if (to === 'stomp' && view.drawn.knee) this.anticipation = 2.45;
    this.location = senses.touch;
    this.side = this.location.endsWith('L') ? 'L' : this.location.endsWith('R') ? 'R' :
      heading.subVectors(senses.memory, gait.centre).dot(gait.lateral) > 0 ? 'L' : 'R';
    // A hand cannot brush its own moving forearm. Chasing that target folds
    // the wrist through the shoulder and makes the elbow reverse in one tick.
    if ((to === 'brush' || to === 'reach') && armPattern.test(this.location))
      this.side = this.side === 'L' ? 'R' : 'L';
    if (this.guarding && to === 'reach') this.side = 'R';
    if (to === 'scrape') {
      this.scrapeTarget.copy(tower);
      if (Math.abs(gait.centre.x - 92) < 37 && Math.abs(gait.centre.z) < 88)
        this.scrapeTarget.set(92, 45, clamp(Math.round(gait.centre.z / 15) * 15, -75, 60));
    }
    if (to === 'toll') this.sinceToll = 0;
    if (to === 'kneel') this.sinceKneel = 0;
    if (to === 'inspect') this.inspecting = true;
    if (to === 'shake') this.inspecting = false;
    this.stampCount = gait.stepCount + (gait.active ? 1 : 0);
    this.drive.heading = gait.heading.value;
    if (from === to) return;
    this.events.emit('creature/mood', { from, to });
    const kind = to === 'curious' ? 'curious' : to === 'dying' ? 'lament' :
      to === 'stagger' ? 'groan' : to === 'surrender' ? 'sigh' : to === 'shake' ? 'alarm' : violent.has(to) ? (view.distress < 0.35 ? 'curious' : 'groan') : null;
    if (kind) this.events.emit('creature/voice', { kind, position: view.headPosition.clone() });
  }

  private offer(mood: CreatureMood, utility: number) {
    if (utility > this.score) {
      this.choice = mood;
      this.score = utility;
    }
  }

  private decide() {
    const { view, senses, gait } = this;
    const { awareness, distress, drawn, mood } = view;
    const contact = senses.touch && this.quiet <= 0 && this.recovery <= 0 &&
      !this.defending && this.elapsed > 1.8 && awareness + distress * 0.3 > 0.27;
    if (contact) {
      this.trip++;
      const part = zone(senses.touch);
      const nearWall = Math.hypot(gait.centre.x - tower.x, gait.centre.z - tower.z) < 35 ||
        Math.abs(gait.centre.x - 92) < 34 && Math.abs(gait.centre.z) < 82;
      const response = part === 'leg' ? 'stomp' : part === 'hips' ? 'brush' :
        part === 'arm' ? (this.inspecting ? 'shake' : 'inspect') :
        part === 'back' ? (nearWall ? 'scrape' : this.guarding ? 'reach' : 'shake') : 'reach';
      this.enter(response);
      return;
    }
    if (mood !== 'patrol' && this.elapsed < durations[mood]) return;
    if (mood !== 'patrol') {
      this.enter('patrol');
      return;
    }
    if (this.elapsed < 1.8) return;
    this.choice = 'patrol';
    this.score = 0.28;
    const towerDistance = Math.hypot(gait.centre.x - tower.x, gait.centre.z - tower.z);
    const nearWater = Number.isFinite(gait.world.waterHeight(gait.centre.x, gait.centre.z));
    if (gait.recovery > 0) this.offer('stagger', 2);
    if (this.sinceToll > 66) this.offer('toll', 1.2);
    if (drawn.knee && this.sinceKneel > 56) this.offer('kneel', 1.1);
    if (this.time > this.nextRest && towerDistance < 43 && (!drawn.shoulder || this.quiet <= 0 && this.recovery <= 0)) this.offer(drawn.shoulder ? 'scrape' : 'rest', 0.86);
    if (nearWater && !senses.touch && this.time > this.nextDrink) this.offer('drink', 0.82);
    if (!senses.touch && this.time > this.nextStop) this.offer(this.stopIndex % 2 ? 'watchMoon' : 'dormant', 0.38);
    if (!senses.touch && this.recovery <= 0 && this.quiet <= 0)
      this.offer(distress > 0.52 ? 'wary' : 'curious', awareness * 0.91);
    if (this.choice === 'patrol') return;
    this.trip++;
    const chosen = this.choice as CreatureMood;
    if (chosen === 'drink') this.nextDrink = this.time + 90;
    if (chosen === 'rest' || chosen === 'scrape') this.nextRest = this.time + 95;
    if (chosen === 'watchMoon' || chosen === 'dormant') {
      this.stopIndex++;
      this.nextStop = this.time + 39;
    }
    this.enter(chosen);
  }

  private seekWater(dt: number, player: PlayerView) {
    if (!this.waterFound && inValley(this.gait)) {
      this.waterFound = true;
      this.drive.walk = new LastWalk(this.gait);
    }
    if (this.drive.walk) {
      this.drive.walk.update(dt, player);
      this.approach = !this.drive.walk.arrived;
      return;
    }
    // Lab worlds may have a different shore, or no water at all.
    const { gait } = this;
    this.approach = false;
    if (!this.waterFound) {
      this.waterFound = true;
      this.destination.copy(gait.centre);
      let best = Infinity;
      for (let x = -140; x <= 85; x += 6) for (let z = -94; z <= 60; z += 6) {
        const depth = gait.world.waterHeight(x, z) - gait.world.terrainHeight(x, z);
        const distance = Math.hypot(gait.centre.x - x, gait.centre.z - z);
        if (depth > 0 && depth < 1.5 && distance < best) {
          this.destination.set(x, 0, z);
          best = distance;
        }
      }
    }
    this.approach = Math.hypot(gait.centre.x - this.destination.x, gait.centre.z - this.destination.z) > 9;
  }

  private steer(x: number, z: number, speed: number) {
    const { gait, drive } = this;
    heading.set(x - gait.centre.x, 0, z - gait.centre.z).normalize();
    for (const obstacle of gait.obstacles) {
      if (Math.hypot(obstacle.x - x, obstacle.z - z) < obstacle.radius) continue;
      const dx = obstacle.x - gait.centre.x, dz = obstacle.z - gait.centre.z;
      const ahead = dx * heading.x + dz * heading.z;
      const across = dx * heading.z - dz * heading.x;
      const clearance = obstacle.radius + 15;
      if (ahead > 0 && ahead < clearance + 18 && Math.abs(across) < clearance) {
        const deflection = (across >= 0 ? -1 : 1) * (1 - Math.abs(across) / clearance) * 1.85;
        const east = heading.x;
        heading.x += heading.z * deflection;
        heading.z -= east * deflection;
        heading.normalize();
      }
    }
    drive.heading = Math.atan2(heading.x, heading.z);
    drive.speed = speed;
  }

  step(dt: number, player: PlayerView) {
    const { view, drive, gait, params, senses } = this;
    this.elapsed += dt;
    this.time += dt;
    this.sinceToll += dt;
    this.sinceKneel += dt;
    this.quiet -= dt;
    this.drawing -= dt;
    this.plantedRest -= dt;
    this.recovery -= dt;
    this.pull *= Math.exp(-dt * 3);
    const drawn = view.drawn;
    if (this.refusals && !this.resistance.spasm.active && !this.forced && !drawn.crown) {
      // Someone who has already been shaken off has nothing left to refuse.
      if (zone(senses.touch) === 'crown' && senses.touch) this.refuse(); else this.refusals = 0;
    }
    if (this.refusing && (!violent.has(view.mood) || this.elapsed > durations[view.mood] || drawn.crown)) this.refusing = false;
    const drawing = !this.refusing && (this.drawing > 0 || this.resistance.spasm.active ||
      (player.mode === 'draw' && player.position.distanceToSquared(view.centreOfMass) < 55 ** 2));
    view.distress = clamp(view.distress + dt * (this.pull * 0.62 + (this.quiet > 0 ? -0.065 : senses.touch ? 0.009 : -0.024)),
      (drawn.knee ? 0.22 : 0) + (drawn.shoulder ? 0.37 : 0), 1);
    if (drawn.tongue || this.forced === 'dying') {
      this.dying += dt;
      const state = this.dying >= 25 ? 'dead' : 'dying';
      if (view.mood !== state) this.enter(state);
    } else if (drawn.crown) {
      this.seekWater(dt, player);
      const state = this.approach ? 'shelter' : 'surrender';
      if (view.mood !== state) this.enter(state);
    } else {
      this.waterFound = this.approach = false;
      this.drive.walk = undefined;
      this.dying = 0;
      if (!this.forced && (view.mood === 'surrender' || view.mood === 'dead' || view.mood === 'dying')) this.enter('patrol');
      if (!this.forced && drawing) {
        if (view.mood !== 'patrol') this.enter('patrol');
      } else if (!this.forced && this.plantedRest <= 0) this.decide();
    }
    const mood = view.mood;
    this.palm.step(dt, this, player);
    this.resistance.step(dt, this);
    this.death = mood === 'dead' ? 1 : smooth(this.dying / 25);
    this.windup = violent.has(mood) ? smooth(this.elapsed / 0.61) *
      (1 - smooth((this.elapsed - this.anticipation) / 0.85)) : 0;
    this.action = smooth((this.elapsed - this.anticipation) / 1.5) *
      (this.forced ? 1 : smooth((durations[mood] - this.elapsed) / 2.4));
    drive.limp = drawn.knee;
    drive.lock = mood === 'dead' || (params.single && gait.stepCount > this.singleCount);
    drive.single = params.single && !drive.lock;
    drive.speed = 0;
    drive.stamp = null;
    drive.kick = false;
    const origin = gait.centre;
    if (this.elapsed <= dt) this.target.copy(this.forced ? player.position : senses.memory);
    if (!drawn.crown && (drawing || this.refusing || !this.forced && this.plantedRest > 0)) {
      drive.lock = true;
    } else if (drive.walk) {
      drive.lock = drive.walk.arrived || mood !== 'shelter';
      drive.heading = gait.heading.value;
    } else if (this.approach) this.steer(this.destination.x, this.destination.z, 6);
    else if (mood === 'patrol') {
      if (this.forced) {
        drive.heading += params.turn * dt;
        drive.speed = params.shuffle ? 2 : params.speed;
      } else {
        const point = this.circuit[this.waypoint];
        if (Math.hypot(point[0] - origin.x, point[1] - origin.z) < 14) this.waypoint = (this.waypoint + 1) % this.circuit.length;
        const next = this.circuit[this.waypoint];
        this.steer(next[0], next[1], params.speed);
      }
    } else if ((mood === 'stomp' || (mood === 'shake' && legPattern.test(this.location))) &&
        this.elapsed > this.anticipation && gait.stepCount <= this.stampCount) {
      drive.stamp = this.side;
      drive.kick = true;
    } else if (mood === 'curious') {
      const distance = Math.hypot(this.target.x - origin.x, this.target.z - origin.z);
      this.steer(this.target.x, this.target.z, distance > 39 ? 3.5 : 0);
    } else if (mood === 'rest' || mood === 'scrape' && this.elapsed >= this.anticipation) {
      const wall = mood === 'scrape' ? this.scrapeTarget : tower;
      const distance = Math.hypot(wall.x - origin.x, wall.z - origin.z);
      // Back into the stone instead of spending the entire respite turning around.
      if (mood === 'scrape') {
        drive.heading = Math.atan2(origin.x - wall.x, origin.z - wall.z);
        if (distance > 17 && this.elapsed < this.anticipation + 6.5) drive.speed = -3.75;
      } else this.steer(tower.x, tower.z, distance > 30 && this.elapsed < 12 ? 4 : 0);
    }
    this.target.copy(this.forced || mood === 'surrender' ? player.position : senses.memory);
    if (!this.forced && mood !== 'surrender') {
      this.target.x += (1 - view.awareness) * 3 * Math.sin(this.trip);
      this.target.z += (1 - view.awareness) * 3 * Math.cos(this.trip);
    }
    forwardTarget.copy(origin).addScaledVector(gait.forward, 65);
    forwardTarget.y += 14;
    if (mood === 'toll' || mood === 'watchMoon' || (mood === 'surrender' && this.palm.atBell > 1.5))
      forwardTarget.set(70, 259, -998).add(origin);
    else if (mood === 'inspect') forwardTarget.setFromMatrixPosition(view.boneMatrix('hand' + this.side));
    else if (mood === 'curious' || mood === 'surrender' || mood === 'wary' || violent.has(mood))
      forwardTarget.copy(this.target).addScaledVector(player.up, 1.3);
    else if (mood === 'drink') forwardTarget.setFromMatrixPosition(view.boneMatrix('handR'));
    this.attention.lerp(forwardTarget, 1 - Math.exp(-dt * (mood === 'surrender' ? 0.55 : 2)));
    view.gazeTarget.copy(this.attention);
  }
}
