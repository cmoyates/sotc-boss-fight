import { Vector3 } from 'three';
import type { PlayerView } from '../contracts';
import type { Brain } from './brain';
import { clamp, smooth } from './ik';

const horizontal = new Vector3();
const socket = new Vector3();
export const palmYaw = 0.78;
export const palmPitch = -1.53;

// Once the weight settles, remember where on the palm the rider actually
// stood. Carry that point under the tongue without steering after their feet.
export class Offer {
  readonly wrist = new Vector3();
  private readonly bank = new Vector3();
  private readonly high = new Vector3();
  private standing = 0;
  private away = 0;
  private initialized = false;
  private carrying = false;
  private speed = 0;
  progress = 0;
  weight = 0;
  atBell = 0;

  step(dt: number, brain: Brain, player: PlayerView) {
    const { view, gait, elapsed } = brain;
    if (view.mood === 'dying') {
      this.weight = 1 - smooth(elapsed / 5);
      if (!this.initialized) this.weight = 0;
      return;
    }
    if (view.mood !== 'surrender') {
      this.initialized = this.carrying = false;
      this.weight = this.standing = this.atBell = this.progress = this.speed = this.away = 0;
      return;
    }
    this.weight = smooth((elapsed - 3) / 4);
    if (!this.initialized && this.weight > 0) {
      this.initialized = true;
      this.bank.copy(gait.centre).addScaledVector(gait.lateral, -11).addScaledVector(gait.forward, 18.5);
      horizontal.copy(this.bank).addScaledVector(gait.lateral, 4).addScaledVector(gait.forward, 2);
      const ground = gait.world.terrainHeight(horizontal.x, horizontal.z);
      this.bank.y = (Number.isFinite(ground) ? ground : gait.centre.y) - 3.25;
      this.wrist.copy(this.bank);
    }
    const palm = view.frame('handR');
    const support = player.support?.frame;
    const standing = player.mode === 'ground' && (support === palm || /^(finger[A-C]|thumb)[12]R$/.test(support?.id ?? ''));
    this.standing = standing && player.relativeVelocity.lengthSq() < 0.4 && elapsed > 8 ? this.standing + dt : 0;
    this.away = standing || player.mode === 'draw' ? 0 : this.away + dt;
    if (!this.carrying && this.standing >= 1.5 && this.progress === 0) {
      this.carrying = true;
      socket.set(0, -7.6, 0.75).applyMatrix4(view.boneMatrix('tongue'));
      this.high.setFromMatrixPosition(palm.matrix).sub(player.position).add(socket)
        .addScaledVector(gait.forward, 0.45).addScaledVector(gait.lateral, -0.55);
      this.high.y -= 1.64;
    }
    if (this.away > 0.35) this.carrying = false;
    // Limit the change in speed on reversal as well as on arrival.
    const distance = this.carrying ? 1 - this.progress : this.progress;
    const desired = (this.carrying ? 1 : -1) * Math.min(0.146, Math.sqrt(0.12 * distance));
    this.speed += clamp(desired - this.speed, -0.06 * dt, 0.06 * dt);
    this.progress = clamp(this.progress + dt * this.speed);
    if (this.progress === 0 || this.progress === 1) this.speed = 0;
    this.wrist.lerpVectors(this.bank, this.high, this.progress);
    this.atBell = this.progress === 1 ? this.atBell + dt : 0;
  }
}
