import type { AudioState, EventBus } from '../contracts';
import type { Mixer } from './mixer';
import { approach, ramp } from './propagation';

/** Where the wind finds openings to whistle through: x, z, radius (docs/ARCHITECTURE.md, layout). */
const RUINS: [number, number, number][] = [[-125, -98, 34], [107, 40, 26], [107, 0, 26], [107, -45, 26], [-10, -20, 20], [45, -256, 50], [-178, 20, 34]];

export class WorldSounds {
  private wind = 0;
  private carried = 0;
  private birdTimer = 9;
  private birdsGone = 0;
  private uneaseTimer = 40;
  private readonly unsubscribe: (() => void)[];

  constructor(private readonly mixer: Mixer, events: EventBus) {
    this.unsubscribe = [
      events.on('world/birdsScatter', ({ position }) => {
        mixer.play('wings', { position });
        this.birdsGone = 60;
      }),
    ];
  }

  update(state: AudioState): void {
    const { mixer } = this;
    const { player, dt } = state;
    this.wind = approach(this.wind, state.wind, dt, 0.5);
    const wind = Math.abs(this.wind);
    // Below zero the air runs the other way: at the very end the valley breathes in, towards the eye.
    const indraught = Math.max(0, -this.wind);
    const speed = player.velocity.length();
    const height = Math.max(player.heightAboveGround, mixer.listener.y - 25);
    const high = ramp(height, 8, 50);
    // Moving air and moving through air are the same thing to an ear.
    const rush = ramp(speed, 7, 26);
    const exposed = 1 - 0.7 * mixer.insideChest;

    mixer.loop('windOpen', wind * (1 - 0.35 * high) * exposed, { rate: 0.94 + 0.12 * wind, time: 0.6 });
    mixer.loop('windGrass', wind ** 1.4 * state.grassNearby * (1 - high), { rate: 0.92 + 0.16 * wind, time: 0.4 });
    mixer.loop('windHigh', Math.min(1.3, wind * high + 0.9 * rush + 1.1 * indraught ** 1.5) * exposed, { rate: 0.88 + 0.3 * Math.max(wind * high, rush) + 0.35 * indraught, time: 0.35 });
    mixer.loop('windRuins', wind ** 1.6 * this.ruinsNearby() * (1 - mixer.contact), { rate: 1, time: 1 });
    // Clinging to something that moves: the gusts are its movement.
    this.carried = approach(this.carried, ramp(speed, 0.4, 7), dt, 0.45);
    mixer.loop('windBody', mixer.contact * wind * (0.35 + 0.65 * high) * exposed * (0.55 + 0.6 * this.carried), { rate: 0.92 + 0.2 * high, time: 0.5 });
    mixer.loop('water', state.waterNearby * Math.min(1, wind) ** 0.6 * (1 - high), { time: 0.8 }); // no wind, no waves
    this.unease(state);
    this.birds(state);
  }

  dispose(): void {
    this.unsubscribe.forEach((off) => off());
  }

  /** The thing in the north: one thin breath, minutes apart, once something has been taken from the bell. Never in the silence. */
  private unease({ dt, stage, creature }: AudioState): void {
    if (stage !== 'struggle' && stage !== 'surrender') return;
    const wounds = Number(creature.drawn.knee) + Number(creature.drawn.shoulder) + Number(creature.drawn.crown);
    if (!wounds || (this.uneaseTimer -= dt) > 0) return;
    const { mixer } = this;
    this.uneaseTimer = mixer.picker.between(70, 150) - 15 * wounds;
    mixer.play('unease', { position: { x: mixer.listener.x + mixer.picker.between(-120, 120), y: 260, z: mixer.listener.z - 400 } });
  }

  private birds({ dt, creature, stage, wind }: AudioState): void {
    this.birdsGone -= dt;
    const settled = stage === 'arrival' || stage === 'indifference' || stage === 'noticed' || stage === 'remain';
    if (!settled || this.birdsGone > 0 || creature.distress > 0.5 || wind < 0.05) return;
    this.birdTimer -= dt;
    if (this.birdTimer > 0) return;
    const { picker, listener } = this.mixer;
    this.birdTimer = picker.between(6, 26);
    const angle = picker.between(0, Math.PI * 2), distance = picker.between(22, 90);
    const position = { x: listener.x + Math.cos(angle) * distance, y: listener.y + picker.between(2, 25), z: listener.z + Math.sin(angle) * distance };
    this.mixer.play('bird', { position });
    if (picker.between(0, 1) < 0.35) this.mixer.play('bird', { position: { ...position, x: position.x + 30 }, delay: picker.between(1.2, 2.6), gain: -5 });
  }

  private ruinsNearby(): number {
    const { x, z } = this.mixer.listener;
    let nearest = 0;
    for (const [ruinX, ruinZ, radius] of RUINS) nearest = Math.max(nearest, ramp(Math.hypot(x - ruinX, z - ruinZ), radius * 1.8, radius * 0.7));
    return nearest;
  }
}
