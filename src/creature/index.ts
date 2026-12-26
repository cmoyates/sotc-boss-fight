import { Object3D, Vector3 } from 'three';
import type { CreatureView, EventBus, PlayerView } from '../contracts';
import type { World } from '../physics/world';
import { STAYS } from './anatomy';
import { Body } from './body';
import { FallenBell } from './fallenBell';
import { Brain, circuitDefault } from './brain';
import { Gait, type Obstacle } from './gait';
import { clamp } from './ik';
import { Rig } from './rig';
import { Senses } from './senses';

export type Stay = keyof CreatureView['drawn'];
export interface CreatureOptions {
  world: World;
  events: EventBus;
  scene: Object3D;
  circuit?: number[][];
  obstacles?: (Obstacle | { x: number; z: number; r: number })[];
  player: () => PlayerView;
}

export function createCreature({ world, events, scene, circuit = circuitDefault, obstacles = [], player }: CreatureOptions) {
  const rig = new Rig(world);
  scene.add(rig.object);
  const view: CreatureView = {
    mood: 'patrol', awareness: 0, distress: 0, breath: 0,
    headPosition: new Vector3(), gazeTarget: new Vector3(), centreOfMass: new Vector3(),
    drawn: { knee: false, shoulder: false, crown: false, tongue: false },
    drawProgress: { knee: 0, shoulder: 0, crown: 0, tongue: 0 },
    object: rig.object,
    frame: name => rig.bones[name].frame,
    boneMatrix: name => rig.bones[name].frame.matrix,
    boneRenderMatrix: name => rig.bones[name].node.matrixWorld,
  };
  if (!circuit.length) circuit = circuitDefault;
  const [x, z] = circuit[0], next = circuit[1] ?? circuit[0];
  // The baked layout abbreviates radius to r. Normalise once before steering.
  const circles = obstacles.map(item => 'radius' in item ? item : { x: item.x, z: item.z, radius: item.r });
  const gait = new Gait(world, events, circles, x, z, Math.atan2(next[0] - x, next[1] - z));
  const senses = new Senses(view, world, events);
  const brain = new Brain(view, events, gait, senses, circuit);
  const body = new Body(rig, brain);
  const fallenBell = new FallenBell(rig, brain);
  const releaseGripListener = events.on('player/gripLost', event => {
    if (event.cause === 'thrown') brain.thrown();
  });
  view.gazeTarget.copy(brain.attention);
  body.step(1 / 120);
  rig.advance(0);
  rig.render(1);

  function setDrawn(name: Stay, drawn = true) {
    if (view.drawn[name] === drawn) return;
    if (drawn && name !== 'tongue' && view.drawProgress[name] > 0)
      brain.resistance.spasm.begin(name, true);
    view.drawn[name] = drawn;
    view.drawProgress[name] = drawn ? 1 : 0;
    if (!drawn) {
      if (name === 'tongue' && view.mood === 'dead') brain.force(null);
      return;
    }
    const stay = STAYS.find(item => item.name === name);
    const joint = rig.bones[stay?.bone ?? 'tongue'];
    const position = stay ? new Vector3().fromArray(stay.pos).sub(new Vector3().fromArray(joint.spec.head))
      .applyMatrix4(joint.frame.matrix) : joint.position.clone();
    view.distress = clamp(view.distress + 0.32);
    if (brain.guarding) brain.cornered();
    events.emit('creature/stayDrawn', { name, position });
    events.emit('creature/voice', { position: view.headPosition.clone(), kind: 'pain' });
    if (name === 'knee' || name === 'shoulder') {
      events.emit('creature/plateBreak', { position, size: 3 });
      gait.push(gait.lateral.clone().multiplyScalar(name === 'knee' ? 3.9 : -3.2));
    }
  }

  function pullStay(name: Stay, amount: number) {
    if (view.drawn[name]) return;
    const previous = view.drawProgress[name];
    view.drawProgress[name] = clamp(amount);
    brain.pull = view.drawProgress[name];
    if (name !== 'tongue' && brain.pull > 0) brain.resistDraw(name, previous, brain.pull);
    body.flinches[name].pull(brain.pull, brain.time);
    const bone = STAYS.find(stay => stay.name === name)?.bone ?? 'tongue';
    events.emit('creature/strain', { bone, amount: brain.pull });
  }

  return {
    view, eyes: body.secondary.eyes, params: brain.params, force: brain.force, attachParts: rig.attachParts,
    setDrawn, pullStay, applyImpulse: (velocityChange: Vector3) => gait.push(velocityChange),
    debug: { body, brain, gait, senses, rig },
    get bellFallen() { return fallenBell.settled; },
    step(dt: number) {
      if (dt <= 0) return;
      if (view.mood === 'dead' && (view.drawn.tongue || brain.death === 1) && body.kneel.value > 0.999) {
        brain.elapsed += dt;
        fallenBell.step(dt);
        rig.advance(dt);
        return;
      }
      if (fallenBell.released) fallenBell.reset();
      const current = player();
      senses.step(dt, current);
      brain.step(dt, current);
      body.step(dt);
      rig.advance(dt);
    },
    render(alpha: number, _dt: number) { rig.render(alpha); },
    dispose() {
      releaseGripListener();
      senses.dispose();
      scene.remove(rig.object);
      for (const joint of rig.ordered) {
        if (joint.collider) world.remove(joint.collider);
        joint.fallback.dispose();
        if (!Array.isArray(joint.mesh.material)) joint.mesh.material.dispose();
      }
    },
  };
}
export type Creature = ReturnType<typeof createCreature>;
