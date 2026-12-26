import { Euler, PerspectiveCamera, Vector3 } from 'three';
import type { InputFrame } from '../contracts';
import { clamp, DEG2RAD, wrapAngle } from './spring';

export interface PhotoAuxInput {
  /** Roll left/right in -1..1 (e.g. Q / E or L1 / R1) */
  rollAxis: number;
  /** FOV narrow/widen in -1..1 (e.g. [ / ] or - / =) */
  fovAxis: number;
  /** Reset roll and FOV to defaults */
  reset: boolean;
}

/**
 * Free-fly photo camera (toggled with hidden key P).
 * Supports smooth 6-DOF flight, adjustable FOV (20..100 deg), and dutch roll (-45..45 deg).
 */
export class PhotoCameraController {
  readonly position = new Vector3();
  yaw = 0;
  pitch = 0;
  roll = 0;
  fov = 50;

  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  syncFromCamera(camera: PerspectiveCamera, yaw: number, pitch: number): void {
    this.position.copy(camera.position);
    this.yaw = wrapAngle(yaw);
    this.pitch = clamp(pitch, -89 * DEG2RAD, 89 * DEG2RAD);
    this.roll = 0;
    this.fov = camera.fov;
  }

  update(dt: number, input: InputFrame, camera: PerspectiveCamera, aux?: PhotoAuxInput): void {
    if (dt <= 0) return;

    this.yaw = wrapAngle(this.yaw - input.lookX);
    this.pitch = clamp(this.pitch + input.lookY, -89 * DEG2RAD, 89 * DEG2RAD);

    if (aux) {
      if (aux.reset) {
        this.roll = 0;
        this.fov = 50;
      } else {
        this.roll = clamp(this.roll + aux.rollAxis * 0.9 * dt, -45 * DEG2RAD, 45 * DEG2RAD);
        this.fov = clamp(this.fov + aux.fovAxis * 28 * dt, 20, 100);
      }
    }

    this.euler.set(this.pitch, this.yaw, this.roll, 'YXZ');
    camera.quaternion.setFromEuler(this.euler);

    this.forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.up.set(0, 1, 0);

    const speed = input.sprint ? 42 : input.focus ? 4.5 : 14;
    const vert = (input.jump ? 1 : 0) - (input.slide ? 1 : 0);

    this.position.addScaledVector(this.forward, input.moveY * speed * dt);
    this.position.addScaledVector(this.right, input.moveX * speed * dt);
    this.position.addScaledVector(this.up, vert * speed * dt);

    camera.position.copy(this.position);
    if (Math.abs(camera.fov - this.fov) > 0.01) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }
}
