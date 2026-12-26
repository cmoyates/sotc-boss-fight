import { Vector3 } from 'three';
import type { CreatureView, EventBus } from '../contracts';
import { windState } from '../core/wind';
import type { Particles } from '../world/particles';
import type { Stage } from '../world/stage';

/** Bones that may trail over the ground, and how far below the joint they touch it. */
const DRAGGED: ReadonlyArray<readonly [string, number]> = [['fingerB2L', 1.6], ['fingerB2R', 1.6], ['shinL', 0.8], ['shinR', 0.8]];

/** Turns events into marks on the world: pressed grass, waves, dust skirts, gusts. */
export class WorldEffects {
  private gustSpeed = 0;
  private readonly velocity = new Vector3();
  constructor(events: EventBus, private readonly stage: Stage, private readonly particles: Particles, private readonly creature: () => CreatureView) {
    const { disturbance, physics } = stage;
    events.on('creature/footstep', ({ position, foot, impact }) => {
      const e = this.creature().boneMatrix(`foot${foot}`).elements, length = Math.hypot(e[8]!, e[10]!) || 1, hx = e[8]! / length, hz = e[10]! / length;
      const wet = physics.waterHeight(position.x, position.z) > position.y - 0.05;
      disturbance.press(position.x, position.z, 6.4, 3.4, hx, hz, 1, 0.9, true);
      if (wet) { disturbance.splash(position.x, position.z, 7.5, 0.55 * impact); disturbance.splash(position.x + hx * 4, position.z + hz * 4, 5, 0.35 * impact); }
      particles.impactRing(position, 3.6, 6.6, hx, hz, impact, wet);
      this.gust(position.x, position.z, 5, 0.55 * impact, 26);
    });
    events.on('creature/footLift', ({ position }) => {
      const wet = physics.waterHeight(position.x, position.z) > position.y - 0.05;
      if (wet) disturbance.splash(position.x, position.z, 5, -0.25);
    });
    events.on('creature/handImpact', ({ position, impact }) => {
      disturbance.press(position.x, position.z, 3.2, 2.6, 0, 1, 1, 0.8, true);
      particles.impactRing(position, 3, 3, 0, 1, impact * 0.8, physics.waterHeight(position.x, position.z) > position.y - 0.2);
    });
    events.on('creature/collapse', ({ position }) => { for (let i = 0; i < 3; i++) particles.impactRing(position, 7 + i * 3, 9 + i * 3, 0, 1, 1.5, physics.waterHeight(position.x, position.z) > -1); this.gust(position.x, position.z, 5, 1.3, 32); });
    events.on('creature/toll', ({ position, strength }) => this.gust(position.x, position.z, 4, 1.15 * strength, 62));
    events.on('world/bellStruck', ({ position }) => {
      this.gust(position.x, position.z, 6, 1.5, 55);
      // The rim hums against the lake: fine clean rings, too gentle to break into foam.
      for (let i = 0; i < 8; i++) disturbance.splash(position.x + Math.cos(i * 0.785) * 4.2, position.z + Math.sin(i * 0.785) * 4.2, 1.5, 0.075);
    });
    events.on('creature/plateBreak', ({ position, size }) => this.crumble(position, size));
    events.on('world/structureBreak', ({ position, size }) => this.crumble(position, size * 1.4));
    events.on('player/footstep', ({ position, material, speed }) => {
      disturbance.press(position.x, position.z, 0.26, 0.2, 0, 1, 0.55, 0.16);
      if (material === 'water') { particles.scuff(position, this.velocity, 0.6 + speed * 0.12, 'spray'); disturbance.splash(position.x, position.z, 0.7, 0.05 + speed * 0.008); }
      else if (speed > 4.5) particles.scuff(position, this.velocity, speed * 0.12, material === 'grass' ? 'grass' : 'dust');
    });
    events.on('player/land', ({ position, material, impact }) => {
      disturbance.press(position.x, position.z, 0.5, 0.45, 0, 1, 0.8, 0.5);
      if (material === 'water') { particles.scuff(position, this.velocity, 3 + impact * 0.3, 'spray'); disturbance.splash(position.x, position.z, 1.3, 0.16); }
      else particles.scuff(position, this.velocity, 1 + impact * 0.25, material === 'grass' ? 'grass' : 'dust');
    });
  }
  private crumble(position: Vector3, size: number): void {
    for (let i = 0; i < 26; i++) { const a = i * 2.4, s = 1 + (i % 5); this.particles.emit(i % 2 ? 'dust' : 'chip', position.x + Math.cos(a) * size * 0.4, position.y + ((i * 0.37) % 1 - 0.5) * size, position.z + Math.sin(a) * size * 0.4, Math.cos(a) * s, 1.5 + (i % 4), Math.sin(a) * s, i % 2 ? 0.7 * size * 0.4 : 0.06 + 0.02 * (i % 6), i % 2 ? 1.6 : 0, 2.4 + (i % 7) * 0.3, i % 2 ? 0.45 : 1); }
  }
  gust(x: number, z: number, radius: number, amplitude: number, speed: number): void {
    if (windState.gustAmplitude > amplitude) return;
    windState.gustX = x; windState.gustZ = z; windState.gustRadius = radius; windState.gustAmplitude = amplitude; this.gustSpeed = speed;
  }
  /** Hands and knees that move while they touch: they tear the lake open, or scrape a furrow of bent grass and dust. */
  private readonly dragged = DRAGGED.map(() => ({ last: new Vector3(), touching: false }));
  private readonly tip = new Vector3();
  private drag(): void {
    const view = this.creature(), { disturbance, physics } = this.stage, { tip } = this;
    DRAGGED.forEach(([bone, reach], i) => {
      const mark = this.dragged[i]!; tip.set(0, -reach, 0).applyMatrix4(view.boneMatrix(bone));
      const water = physics.waterHeight(tip.x, tip.z), ground = physics.terrainHeight(tip.x, tip.z), wet = water > ground + 0.1, touching = tip.y < Math.max(water, ground) + 0.7;
      if (!touching || !mark.touching) { mark.touching = touching; mark.last.copy(tip); return; }
      const dx = tip.x - mark.last.x, dz = tip.z - mark.last.z, way = Math.hypot(dx, dz); if (way < 0.55) return;
      mark.last.copy(tip); if (way > 6) return;
      const hx = dx / way, hz = dz / way, side = this.stride++ % 2 ? 1 : -1, power = Math.min(1, way / 1.4);
      if (wet) {
        disturbance.splash(tip.x, tip.z, 2.6, 0.10 + 0.16 * power);
        for (let k = 0; k < 2; k++) this.particles.emit('spray', tip.x + hz * side * 1.3 + hx * k, water + 0.2, tip.z - hx * side * 1.3 + hz * k, hx * 2.2 + hz * side * (1.6 + k), 1.4 + 2.2 * power, hz * 2.2 - hx * side * (1.6 + k), 0.5 + 0.5 * power, 0.9, 1.3 + 0.4 * k, 0.5);
      } else {
        disturbance.press(tip.x, tip.z, 1.5, 1.5, hx, hz, 0.9, 0.6, true);
        this.particles.emit('dust', tip.x + hz * side, ground + 0.3, tip.z - hx * side, hx * 1.2 + hz * side, 0.5 + 0.6 * power, hz * 1.2 - hx * side, 0.9, 0.8, 2.6, 0.45);
      }
    });
  }
  private stride = 0;
  update(dt: number, playerVelocity: Vector3): void {
    this.velocity.copy(playerVelocity); if (dt > 0) this.drag();
    windState.gustRadius += this.gustSpeed * dt; windState.gustAmplitude *= Math.exp(-dt * (this.gustSpeed > 40 ? 0.38 : 1.1));
    if (windState.gustAmplitude < 0.02) windState.gustAmplitude = 0;
  }
}
