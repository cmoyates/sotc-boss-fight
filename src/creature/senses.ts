import { Vector3 } from 'three';
import type { CreatureView, EventBus, PhysicsWorld, PlayerView } from '../contracts';
import { makeHit } from '../physics/world';
import { EYES, BONE_BY_NAME } from './anatomy';
import { clamp, smooth } from './ik';

const eyeOffsets = EYES.map(eye => new Vector3().fromArray(eye).sub(new Vector3().fromArray(BONE_BY_NAME.head.head)));
const direction = new Vector3(), forward = new Vector3(), guessed = new Vector3();

export class Senses {
  readonly memory = new Vector3();
  readonly eyes = eyeOffsets.map(() => new Vector3());
  readonly velocity = new Vector3();
  readonly hit = makeHit();
  touch = '';
  sight = 0;
  private heard = 0;
  private masked = 0;
  private sampleIn = 0;
  private contactIn = 0;
  private anchor = '';
  private noticed = false;
  private first = true;
  private readonly disposeHandlers: (() => void)[];

  constructor(readonly view: CreatureView, readonly world: PhysicsWorld, readonly events: EventBus) {
    this.disposeHandlers = [
      // The tongue also emits quiet clinks. Only a full strike masks outside sounds.
      events.on('creature/toll', event => { if (event.strength >= 0.5) this.masked = 3; }),
      events.on('player/footstep', event => this.hear(event.position, 12 + event.speed * 5)),
      events.on('player/land', event => this.hear(event.position, 24 + event.impact * 5)),
      events.on('player/slide', event => { if (event.active) this.hear(event.position, 42); }),
    ];
  }

  dispose() { for (const release of this.disposeHandlers) release(); }

  private hear(position: Vector3, range: number) {
    const distance = Math.hypot(position.x - this.view.centreOfMass.x, position.z - this.view.centreOfMass.z);
    const strength = clamp(1 - distance / range) * (this.masked > 0 ? 0.3 : 1);
    if (!strength) return;
    this.heard = Math.max(this.heard, strength * 0.64);
    // Hearing locates a patch of ground, with a consistent bearing error.
    guessed.copy(position);
    guessed.x += Math.sin(position.z) * (1 - strength) * 8;
    guessed.z -= Math.cos(position.x) * (1 - strength) * 8;
    this.memory.lerp(guessed, this.view.awareness < 0.04 ? 1 : strength);
  }

  private look(player: PlayerView) {
    const head = this.view.boneMatrix('head');
    forward.set(0, 0, 1).transformDirection(head);
    const { x, z } = player.position;
    // Measure range on the ground so a crouch directly under the face gets no concealment.
    const hidden = !player.support?.frame && player.velocity.lengthSq() < 1.5 ** 2 &&
      Math.hypot(x - this.view.centreOfMass.x, z - this.view.centreOfMass.z) > 20 &&
      this.world.terrainMaterial(x, z) === 'grass' && player.headPosition.y - this.world.terrainHeight(x, z) < 1.25;
    this.sight = 0;
    for (let index = 0; index < this.eyes.length; index++) {
      const eye = this.eyes[index].copy(eyeOffsets[index]).applyMatrix4(head);
      direction.subVectors(player.headPosition, eye);
      const distance = direction.length();
      direction.normalize();
      const cone = smooth((forward.dot(direction) - 0.28) / 0.58);
      if (!cone || distance > 145) continue;
      if (this.world.raycast(eye, direction, Math.max(0, distance - 0.4), this.hit)) continue;
      const size = clamp(player.position.distanceTo(player.headPosition) / 1.6, 0.32, 1.1);
      const motion = 0.58 + clamp(player.velocity.length() / 9) * 0.9;
      this.sight = Math.max(this.sight, clamp(cone * size * motion * (1 - smooth((distance - 25) / 120))) * (hidden ? 0.35 : 1));
    }
  }

  step(dt: number, player: PlayerView) {
    this.masked -= dt;
    this.sampleIn -= dt;
    if (this.sampleIn <= 0) {
      this.look(player);
      this.sampleIn += 0.1;
    }
    // The controller releases its floor support while hanging or climbing.
    // Sample the stone at the hands, including when crossing a bone seam.
    const frame = player.support?.frame;
    if (!frame && (player.mode === 'climb' || player.mode === 'hang')) {
      this.contactIn -= dt;
      if (this.contactIn <= 0) {
        this.contactIn = 0.075;
        guessed.copy(player.position).addScaledVector(player.up, 1.18);
        const near = this.world.closestSurface(guessed, 1.35, this.hit) && this.hit.frame;
        this.anchor = near && BONE_BY_NAME[near.id] && this.view.frame(near.id) === near ? near.id : '';
      }
    } else {
      this.contactIn = 0;
      this.anchor = '';
    }
    this.touch = frame && BONE_BY_NAME[frame.id] && this.view.frame(frame.id) === frame ? frame.id : this.anchor;
    let pressure = 0;
    if (this.touch) {
      const sensitivity = /hand|finger|neck|head|thumb/.test(this.touch) ? 1.6 :
        /shin|foot|thigh|toes/.test(this.touch) ? 0.48 : 1;
      pressure = clamp(sensitivity * (0.23 + player.relativeVelocity.length() / 6 + (player.mode === 'draw' ? 1 : 0)));
    }
    const confidence = Math.max(this.sight, this.heard, pressure);
    if (this.sight || pressure) {
      this.memory.lerp(player.position, this.view.awareness < 0.01 ? 1 : clamp(dt * (this.sight * 8 + pressure * 5)));
      this.velocity.lerp(player.velocity, dt * 3);
    } else {
      this.memory.addScaledVector(this.velocity, dt);
      this.velocity.multiplyScalar(Math.exp(-dt));
    }
    this.heard *= Math.exp(-dt * 1.5);
    const attention = this.view.awareness;
    this.view.awareness = clamp(attention + dt * (confidence * (1.15 - attention) - (1 - confidence) * attention * 0.105));
    if (!this.noticed && this.view.awareness > 0.31) {
      this.events.emit('creature/notice', { position: this.view.headPosition.clone(), first: this.first });
      this.noticed = true;
      this.first = false;
    }
    if (this.view.awareness < 0.12) this.noticed = false;
  }
}
