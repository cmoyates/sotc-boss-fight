import { Quaternion, Vector3 } from 'three';
import { right } from './gait';
import { smooth, Spring } from './ik';
import type { Brain } from './brain';
import type { Rig } from './rig';

// Dimensions of the bronze lip in tenor.tmsh, measured from the yoke pin.
const length = 9.78, radius = 3.72, settledPitch = -0.295;
const rim = Array.from({ length: 32 }, (_, index) => {
  const angle = index * Math.PI / 16;
  return new Vector3(radius * Math.cos(angle), 0, radius * Math.sin(angle));
});
const sample = new Vector3(), tilt = new Quaternion();

export class FallenBell {
  private readonly lip = new Vector3();
  private readonly rest = new Quaternion();
  private readonly pitch = new Spring();
  private readonly contact = new Vector3();
  private vertical = 0;
  private forward = 0;
  private sinceImpact = -1;
  released = false;
  private stopped = false;
  settled = false;

  constructor(private rig: Rig, private brain: Brain) {}

  reset() {
    this.released = this.stopped = this.settled = false;
    this.sinceImpact = -1;
    this.pitch.value = this.pitch.velocity = this.vertical = 0;
  }

  step(dt: number) {
    const { bones, world } = this.rig;
    const { events, gait, elapsed } = this.brain;
    const { bell, tongue } = bones;
    if (elapsed < 5) return;
    if (this.stopped) {
      // One final identical advance zeroes both linear and angular frame velocities.
      this.settled = true;
      return;
    }
    if (!this.released) {
      this.released = true;
      this.rest.copy(bell.rotation);
      this.lip.set(0, -length, 0).applyQuaternion(this.rest).add(bell.position);
      this.forward = 1.35;
      events.emit('world/structureBreak', { position: bell.position.clone(), size: 4 });
    }

    // Carry a little forward momentum from the torn strap. Rebound once, then
    // rock on the rim as it digs into the sand. Water never acts as a floor.
    if (this.sinceImpact >= 0) {
      this.sinceImpact += dt;
      this.forward *= Math.exp(-dt * 2.7);
      this.pitch.update(settledPitch, dt, 4.1, 0.52);
      if (this.sinceImpact >= 3.6) {
        this.stopped = true;
        this.pitch.value = settledPitch;
      }
    }
    this.lip.addScaledVector(gait.forward, this.forward * dt);
    this.vertical -= 9.81 * dt;
    this.lip.y += this.vertical * dt;
    bell.rotation.copy(this.rest).multiply(tilt.setFromAxisAngle(right, this.pitch.value));
    let support = -Infinity;
    for (const offset of rim) {
      sample.copy(offset).applyQuaternion(bell.rotation);
      const x = this.lip.x + sample.x, z = this.lip.z + sample.z;
      const bed = world.terrainHeight(x, z);
      if (bed - sample.y > support) {
        support = bed - sample.y;
        this.contact.set(x, bed, z);
      }
    }
    if (!Number.isFinite(support)) support = gait.centre.y;
    const level = support - smooth(this.sinceImpact / 1.7);
    if (this.lip.y <= level || this.stopped) {
      this.lip.y = level;
      if (this.sinceImpact < 0) {
        this.sinceImpact = 0;
        this.vertical = -this.vertical * 0.29;
        this.pitch.velocity = -0.58;
        events.emit('creature/collapse', { position: this.contact.clone() });
      } else this.vertical = 0;
    }
    bell.position.set(0, length, 0).applyQuaternion(bell.rotation).add(this.lip);
    tongue.pose();
  }
}
