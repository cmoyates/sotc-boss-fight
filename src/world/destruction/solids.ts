/** Pieces the player can stand on: a frame and a collider that follow a debris body. */
import { BoxGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { Collider, type World } from '../../physics/world';
import { ASLEEP, DebrisFrame, GRAVITY, type DebrisBodies } from './bodies';

const matrix = new Matrix4(), position = new Vector3(), velocity = new Vector3(), turn = new Quaternion(), back = new Quaternion(), one = new Vector3(1, 1, 1);

export class SolidPiece {
  readonly frame: DebrisFrame;
  readonly collider: Collider;
  private settled = false;
  constructor(private readonly world: World, private readonly bodies: DebrisBodies, id: string, geometry: BufferGeometry) {
    this.frame = new DebrisFrame(id); this.frame.reset(matrix.identity());
    this.collider = new Collider(geometry, { frame: this.frame, material: 'stone' });
    this.collider.enabled = false;
    world.add(this.collider);
  }
  static box(world: World, bodies: DebrisBodies, id: string, x: number, y: number, z: number): SolidPiece { return new SolidPiece(world, bodies, id, new BoxGeometry(x, y, z)); }
  static drum(world: World, bodies: DebrisBodies, id: string, diameter: number, height: number): SolidPiece {
    return new SolidPiece(world, bodies, id, new CylinderGeometry(diameter / 2, diameter / 2, height, 20));
  }
  /** Start following a body that is already moving: the frame reports its velocity from the first step on. */
  attach(body: number, dt: number): void {
    const bodies = this.bodies, frame = this.frame;
    bodies.getPosition(body, position).addScaledVector(bodies.getVelocity(body, velocity), -dt);
    const spin = bodies.getAngularVelocity(body, velocity), speed = spin.length();
    bodies.getQuaternion(body, turn);
    if (speed > 1e-6) turn.premultiply(back.setFromAxisAngle(spin.divideScalar(speed), -speed * dt));
    frame.bodyId = body; frame.reset(matrix.compose(position, turn, one)); frame.advance(bodies.getMatrix(body, matrix), dt);
    this.collider.enabled = true; this.collider.refresh(); this.settled = false;
  }
  /** Hold still or follow a scripted pose. */
  pose(next: Matrix4, dt: number): void { this.frame.advance(next, dt); this.collider.refresh(); }
  place(next: Matrix4): void { this.frame.bodyId = -1; this.frame.reset(next); this.collider.enabled = true; this.collider.refresh(); }
  detach(): void { this.frame.bodyId = -1; this.collider.enabled = false; }
  /** After the bodies have stepped. */
  sync(dt: number): void {
    const body = this.frame.bodyId;
    if (body < 0) return;
    const asleep = this.bodies.state[body] === ASLEEP;
    if (asleep && this.settled) return;
    this.pose(this.bodies.getMatrix(body, matrix), dt);
    if (asleep) this.pose(matrix, dt); // second advance: the frame reports zero velocity
    this.settled = asleep;
  }
  dispose(): void { this.world.remove(this.collider); }
}

/**
 * Rigid body turning about a fixed horizontal edge under gravity.
 * `offset` and `height` place the centre of mass from the edge at angle 0; offset < 0 is the stable side.
 */
export class Hinge {
  readonly edge = new Vector3();
  /** Horizontal unit vector it falls towards. */
  readonly toward = new Vector3(1, 0, 0);
  readonly axis = new Vector3(0, 0, 1);
  readonly rotation = new Quaternion();
  readonly spin = new Vector3();
  angle = 0; speed = 0;
  offset = 0; height = 1;
  /** Moment of inertia about the edge divided by mass, m2. */
  gyration = 1;

  setDirection(x: number, z: number): void {
    const l = Math.hypot(x, z) || 1; this.toward.set(x / l, 0, z / l);
    this.axis.set(this.toward.z, 0, -this.toward.x); // up x toward: positive angles tip that way
  }
  /** Angle where the centre of mass stands over the edge. */
  get balance(): number { return Math.atan2(-this.offset, this.height); }
  acceleration(angle: number): number { return (GRAVITY * (this.offset * Math.cos(angle) + this.height * Math.sin(angle))) / this.gyration; }
  /** Velocity Verlet: second order, so the fall time matches the pendulum equation. */
  advance(dt: number): void {
    const a = this.acceleration(this.angle);
    this.angle += this.speed * dt + 0.5 * a * dt * dt;
    this.speed += 0.5 * (a + this.acceleration(this.angle)) * dt;
    this.update();
  }
  update(): void { this.rotation.setFromAxisAngle(this.axis, this.angle); this.spin.copy(this.axis).multiplyScalar(this.speed); }
  reset(): void { this.angle = 0; this.speed = 0; this.update(); }
  /** Rest pose to current pose. */
  transform(rest: Vector3, restTurn: Quaternion, position: Vector3, turn: Quaternion): void {
    position.copy(rest).sub(this.edge).applyQuaternion(this.rotation).add(this.edge); turn.copy(this.rotation).multiply(restTurn);
  }
  velocityAt(point: Vector3, out: Vector3): Vector3 { lever.copy(point).sub(this.edge); return out.crossVectors(this.spin, lever); }
}
const lever = new Vector3();
