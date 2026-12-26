import { BufferAttribute, BufferGeometry, Euler, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { surfaceArrays } from '../core/tmsh';
import { Collider, Frame, World } from '../physics/world';
import { BONES, type BoneSpec } from './anatomy';
import { blockout } from './blockout';

const unit = new Vector3(1, 1, 1);
const orientation = new Euler();
const previous = new Quaternion(), current = new Quaternion(), previousPosition = new Vector3();

export class Joint {
  readonly node = new Group();
  readonly frame: Frame;
  readonly offset = new Vector3();
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly local = new Quaternion();
  readonly matrix = new Matrix4();
  readonly mesh: Mesh;
  collider?: Collider;
  readonly fallback: BufferGeometry;

  constructor(readonly spec: BoneSpec, readonly parent?: Joint) {
    this.node.name = spec.name;
    this.node.matrixAutoUpdate = false;
    this.frame = new Frame(spec.name);
    this.offset.fromArray(spec.head);
    if (parent) {
      this.offset.sub(new Vector3().fromArray(parent.spec.head));
      parent.node.add(this.node);
    }
    this.pose();
    this.fallback = blockout(spec);
    const bronze = /bell|tongue|yoke/.test(spec.name);
    this.mesh = new Mesh(this.fallback, new MeshStandardMaterial({
      color: bronze ? 0x618378 : /spine|finger|thumb/.test(spec.name) ? 0x786d56 : 0xd5c39f,
      roughness: 0.88, metalness: bronze ? 0.28 : 0,
    }));
    this.mesh.name = spec.name;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    if (spec.radius) this.node.add(this.mesh);
  }

  pose(pitch = 0, yaw = 0, roll = 0) {
    this.local.setFromEuler(orientation.set(pitch, yaw, roll, 'YXZ'));
    this.rotation.copy(this.local);
    this.position.copy(this.offset);
    if (this.parent) {
      this.position.applyQuaternion(this.parent.rotation).add(this.parent.position);
      this.rotation.premultiply(this.parent.rotation);
    }
    return this;
  }

  render(alpha: number) {
    previousPosition.setFromMatrixPosition(this.frame.previousMatrix).lerp(this.position, alpha);
    previous.setFromRotationMatrix(this.frame.previousMatrix);
    current.copy(previous).slerp(this.rotation, alpha);
    this.node.matrix.compose(previousPosition, current, unit);
    if (this.parent) this.node.matrix.premultiply(inverse.copy(this.parent.node.matrixWorld).invert());
    this.node.matrixWorld.compose(previousPosition, current, unit);
  }
}
const inverse = new Matrix4();

export class Rig {
  readonly object = new Group();
  readonly bones: Record<string, Joint> = {};
  readonly ordered: Joint[] = [];
  readonly hollows: Collider[] = [];

  constructor(readonly world: World) {
    this.object.name = 'Tenor';
    for (const spec of BONES) {
      const joint = new Joint(spec, spec.parent ? this.bones[spec.parent] : undefined);
      this.bones[spec.name] = joint;
      this.ordered.push(joint);
      if (!spec.parent) this.object.add(joint.node);
    }
    this.advance(0);
    this.attachParts(new Map());
  }

  attachParts = (parts: Map<string, BufferGeometry>) => {
    for (const joint of this.ordered) {
      const { name, radius } = joint.spec;
      if (!radius) continue;
      const render = parts.get(name) ?? joint.fallback;
      // What is touched is what is drawn: the coarse mesh lies up to a third of a metre off it, and hands and feet would float or sink.
      const collision = render;
      joint.mesh.geometry = render;
      if (joint.collider?.geometry === collision) continue;
      if (joint.collider) this.world.remove(joint.collider);
      joint.collider = this.world.add(new Collider(collision, {
        frame: joint.frame, material: name === 'bell' ? 'bronze' : 'stone',
        ...(collision.attributes.surface ? surfaceArrays(collision) : {}),
      }));
    }
  };

  /** Lumps in hollows that no lens can look into. They are touched like stone and never drawn, so nobody climbs in behind a plate and is lost from sight. */
  fillHollows(fillers: Record<string, { positions: number[]; indices: number[] }>): void {
    for (const [bone, { positions, indices }] of Object.entries(fillers)) {
      const geometry = new BufferGeometry(); geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3)); geometry.setIndex(indices);
      this.hollows.push(this.world.add(new Collider(geometry, { frame: this.bones[bone]!.frame, material: 'stone' })));
    }
  }

  advance(dt: number) {
    for (const joint of this.ordered) {
      joint.matrix.compose(joint.position, joint.rotation, unit);
      if (dt) joint.frame.advance(joint.matrix, dt);
      else joint.frame.reset(joint.matrix);
    }
    this.world.refreshMovers();
  }

  render(alpha: number) {
    for (const joint of this.ordered) joint.render(alpha);
    this.object.updateMatrixWorld(true);
  }
}
