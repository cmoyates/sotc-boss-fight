import { Quaternion, Vector3 } from 'three';
import type { EventBus, MovingFrame } from '../contracts';
import type { Creature } from '../creature';
import type { Player } from '../player';
import { makeHit } from '../physics/world';
import type { Stage } from '../world/stage';
import { createCreatureStrands, snapStrands } from '../world/strands/placement';
import { Strands, type StrandKind, type StrandSpec } from '../world/strands/strands';
import { StrandsView } from '../world/strandsView';
import { Birds } from '../world/wildlife/birds';
import { createCreatureCapsules } from '../world/wildlife/capsules';
import { Critters } from '../world/wildlife/critters';
import { Random } from '../world/wildlife/random';
import { createCreatureRoosts, createFixedRoosts, snapRoosts, type Roost } from '../world/wildlife/roosts';
import { WildlifeView } from '../world/wildlifeView';

const CREATURE_STRANDS: Record<StrandKind, number> = { ribbon: 205, rope: 70, moss: 78 }, ROOSTS = 150;
/** The most upward-facing stone each kind may be fixed to, as the y of its normal. */
const STEEPEST: Record<StrandKind, number> = { ribbon: 1, rope: 0.2, moss: -0.15 };
/** Where the two gate pylons stand, and what hangs on each: kind, amount, height above the ground, length, width. */
const PYLONS = [[15, -262], [75, -250]] as const;
const GATE_DRESSING: [kind: StrandKind, amount: number, height: [number, number], length: [number, number], width: [number, number]][] = [
  ['ribbon', 16, [2.2, 6.5], [1.6, 3.4], [0.09, 0.2]], ['rope', 5, [14, 58], [5, 11], [0.06, 0.12]], ['moss', 9, [6, 50], [0.8, 2.2], [0.25, 0.5]],
];

const origin = new Vector3(), direction = new Vector3(), hit = makeHit();

/** The small life of the valley and everything that hangs and blows in it. */
export class Wildlife {
  birds!: Birds; critters!: Critters; strands!: Strands;
  private view!: WildlifeView; private strandsView!: StrandsView;
  private roosts: Roost[] = []; private specs: StrandSpec[] = [];
  /** Something came loose: look again at what each perch and strand is fixed to. */
  private loosened = false;

  constructor(private readonly events: EventBus, private readonly stage: Stage, private readonly creature: Creature, private readonly player: Player) {}

  /** After the sculpted meshes have loaded, so that everything sits on the stone that is seen. */
  prepare(fixedRoosts: ArrayLike<number>[]): void {
    const { events, stage: { physics, pipeline }, creature } = this, random = new Random(2024), frame = (bone: string): MovingFrame => creature.view.frame(bone);
    const sits = (roost: Roost): boolean => snapRoosts([roost], physics) === 1 && roost.normal.y > 0.55;
    this.roosts = createFixedRoosts(fixedRoosts).filter(sits);
    // Many places turn out to be a gap or the underside of something, so they are sought in several rounds.
    for (let round = 0; round < 14 && this.roosts.length < ROOSTS; round++) for (const roost of createCreatureRoosts(frame, random)) {
      if (this.roosts.length < ROOSTS && sits(roost) && (round > 11 || this.hasView(roost)) && !this.roosts.some((other) => other.frame === roost.frame && other.point.distanceTo(roost.point) < 0.8)) this.roosts.push(roost);
    }
    // The body is open work: a strand that finds no stone where it was meant to hang is left out, and another takes its place.
    // Moss beards and roots want something to hang from: on an open face they would only lie flat against it.
    const left: Record<StrandKind, number> = { ...CREATURE_STRANDS };
    for (const spec of createCreatureStrands(frame, 2400, random).sort(() => random.next() - 0.5)) {
      if (left[spec.kind] > 0 && snapStrands([spec], physics) === 1 && spec.normal.y < STEEPEST[spec.kind]) { this.specs.push(spec); left[spec.kind]--; }
    }
    this.dressGate(random); this.dressKneelers(random);

    this.birds = new Birds(physics, createCreatureCapsules(frame), this.roosts, { seed: 7 }); this.critters = new Critters(physics); this.strands = new Strands(this.specs, { terrain: physics });
    this.view = new WildlifeView(this.birds, this.critters, pipeline.shadows); this.strandsView = new StrandsView(this.strands, pipeline.shadows); pipeline.scene.add(this.view.object, this.strandsView.object);
    this.birds.bind(events); this.critters.bind(events);
    events.on('creature/stayDrawn', () => { this.loosened = true; }); events.on('world/structureBreak', () => { this.loosened = true; });
    // The silence may be skipped in development; whatever comes after it is just as empty.
    events.on('game/stage', ({ stage }) => { if (stage === 'choice') { this.birds.silence(); this.critters.silence(); } });
  }

  /** Birds like an open sky above them and an edge to drop from; in the middle of the deep moss they could not be seen either. */
  private hasView({ point, normal, frame }: Roost): boolean {
    const { physics } = this.stage, foot = origin.copy(point).addScaledVector(normal, 0.3).applyMatrix4(frame!.matrix).clone();
    if (physics.raycast(foot, direction.set(0, 1, 0), 7, hit)) return false;
    for (let side = 0; side < 6; side++) {
      const angle = (side / 6) * Math.PI * 2; origin.set(foot.x + Math.cos(angle) * 0.6, foot.y + 0.4, foot.z + Math.sin(angle) * 0.6);
      if (!physics.raycast(origin, direction.set(0, -1, 0), 1.6, hit)) return true;
    }
    return false;
  }

  /** Pilgrims' ribbons at the height of raised arms, roots and moss far above them. */
  private dressGate(random: Random): void {
    const { physics } = this.stage;
    for (const [x, z] of PYLONS) for (const [kind, amount, height, length, width] of GATE_DRESSING) for (let placed = 0, attempt = 0; placed < amount && attempt < amount * 8; attempt++) {
      const angle = random.range(-1.5, 1.5) + (random.chance(0.25) ? Math.PI : 0); direction.set(-Math.sin(angle), 0, -Math.cos(angle)); // mostly the side that faces the valley
      origin.set(x, physics.terrainHeight(x, z) + random.range(...height), z).addScaledVector(direction, -26); origin.x += random.range(-4, 4);
      if (!physics.raycast(origin, direction, 30, hit) || hit.frame || hit.normal.y > 0.7 || hit.point.y - physics.terrainHeight(hit.point.x, hit.point.z) < 2) continue;
      this.specs.push({ kind, frame: null, point: hit.point.clone(), normal: hit.normal.clone(), length: random.range(...length), width: random.range(...width) }); placed++;
    }
  }

  /** Everyone who knelt here before wears a scrap of the red cloth, tied at the neck and hanging down the back. */
  private dressKneelers(random: Random): void {
    const { physics, data } = this.stage;
    for (const { part, position, quaternion } of data.placements) {
      if (!part.startsWith('kneeler')) continue;
      const [x, y, z] = position as [number, number, number], turn = new Quaternion().fromArray(quaternion);
      // The head is bowed forward of the middle, so its crown is looked for.
      const crown = new Vector3(x, y, z);
      for (let i = 0; i < 49; i++) if (physics.raycast(origin.set(x + ((i % 7) - 3) * 0.11, y + 3, z + (Math.floor(i / 7) - 3) * 0.11), direction.set(0, -1, 0), 3, hit) && !hit.frame && hit.point.y > crown.y) crown.copy(hit.point);
      if (crown.y < y + 0.5) continue;
      for (const side of [-0.75, 0.15, 0.8]) {
        const back = new Vector3(Math.sin(side), 0, -Math.cos(side)).applyQuaternion(turn); // figures face +z in their own space
        origin.copy(crown).setY(crown.y - 0.42).addScaledVector(back, 1.2);
        if (physics.raycast(origin, direction.copy(back).negate(), 1.6, hit) && !hit.frame) this.specs.push({ kind: 'ribbon', frame: null, point: hit.point.clone(), normal: hit.normal.clone(), length: random.range(0.32, 0.62), width: random.range(0.045, 0.075) });
      }
    }
    // One single faded Ringer's ribbon tied near the top of the roadside tally stele.
    for (const { part, position, quaternion } of data.placements) {
      if (part !== 'tally_stele') continue;
      const [x, y, z] = position as [number, number, number], turn = new Quaternion().fromArray(quaternion);
      const front = new Vector3(0, 0, 1).applyQuaternion(turn);
      origin.set(x, y + 1.38, z).addScaledVector(front, 0.8);
      if (physics.raycast(origin, direction.copy(front).negate(), 1.2, hit) && !hit.frame) this.specs.push({ kind: 'ribbon', frame: null, point: hit.point.clone(), normal: hit.normal.clone(), length: 0.58, width: 0.055 });
    }
  }

  /** What was fixed to a plate, a pillar or a lintel that has fallen finds the stone behind it, or is gone. */
  private refasten(): void {
    this.loosened = false; const { physics } = this.stage;
    const holds = ({ point, normal, frame }: { point: Vector3; normal: Vector3; frame: MovingFrame | null }): boolean => {
      origin.copy(point).addScaledVector(normal, 0.4); direction.copy(normal).negate(); if (frame) { origin.applyMatrix4(frame.matrix); direction.transformDirection(frame.matrix); }
      return physics.raycast(origin, direction, 0.9, hit) && hit.frame === frame;
    };
    this.roosts.forEach((roost, i) => { if (!holds(roost)) this.birds.loseRoost(i); });
    this.specs.forEach((spec, i) => {
      if (holds(spec)) return;
      if (spec.frame && snapStrands([spec], physics) === 1) { spec.point.toArray(this.strands.localPoint, i * 3); spec.normal.toArray(this.strands.localNormal, i * 3); } else this.strandsView.hide(i);
    });
  }

  step(dt: number, focus: Vector3): void {
    if (!this.view) return;
    if (this.loosened) this.refasten();
    const { position } = this.player.view;
    this.view.remember(); this.birds.update(dt, position); this.critters.update(dt, position); this.view.observe(); this.strands.update(dt, focus);
  }

  render(alpha: number, eye: Vector3): void { if (this.view) { this.view.render(alpha, eye); this.strandsView.render(alpha, eye); } }
}
