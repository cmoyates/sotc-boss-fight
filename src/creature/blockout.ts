import { BoxGeometry, BufferGeometry, CapsuleGeometry, CylinderGeometry, Quaternion, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BoneSpec } from './anatomy';

const up = new Vector3(0, 1, 0);

function shaft(offset: Vector3, radius: number, round = false) {
  const length = offset.length();
  const shape = round ? new CapsuleGeometry(radius, length, 3, 10)
    : new CylinderGeometry(radius * 0.85, radius * 1.1, length + radius * 0.55, 12);
  return shape.applyQuaternion(new Quaternion().setFromUnitVectors(up, offset.clone().normalize()))
    .translate(offset.x / 2, offset.y / 2, offset.z / 2);
}

// All dimensions are in joint space. Keep holes through the rib cage and around the bell traversable.
export function blockout({ name, head, tail, radius }: BoneSpec) {
  const axis = new Vector3().fromArray(tail).sub(new Vector3().fromArray(head));
  const shapes: BufferGeometry[] = [];
  if (!radius) return new BufferGeometry();
  if (name === 'head') {
    shapes.push(new CylinderGeometry(4.9, 5.3, 3.8, 36).rotateX(Math.PI / 2).translate(0, 0, 2),
      new TorusGeometry(4.65, 0.42, 8, 36).translate(0, 0, 3.8));
  } else if (name === 'yoke') {
    shapes.push(new CylinderGeometry(1.5, 2, 10, 12).translate(0, 4, -1),
      new TorusGeometry(10, 1.65, 10, 36, Math.PI).rotateZ(Math.PI).translate(0, 14, -2));
    for (const sign of [-1, 1]) shapes.push(new CylinderGeometry(0.15, 1.65, 4, 12)
      .rotateZ(sign * 0.35).translate(sign * 9.3, 15.7, -2));
  } else if (name === 'chest') {
    shapes.push(new BoxGeometry(18, 3.4, 6).translate(0, 4.5, -0.5));
    for (const sign of [-1, 1]) {
      shapes.push(shaft(new Vector3(sign * 6, -10, 4), 1.05).translate(sign * 2, 4, -1));
      for (let rib = 0; rib < 3; rib++) shapes.push(new TorusGeometry(6.4, 0.68, 7, 16, 2.3)
        .rotateZ(-1.3).rotateY(sign < 0 ? Math.PI : 0).rotateX(Math.PI / 2).translate(0, 1 - rib * 2.8, 4.2));
    }
  } else if (name === 'bell') {
    shapes.push(new CylinderGeometry(2.4, 4.1, 9, 24, 1, true).translate(0, -5, 0),
      new TorusGeometry(4, 0.45, 8, 24).rotateX(Math.PI / 2).translate(0, -9.5, 0));
  } else if (name.startsWith('foot')) {
    shapes.push(new BoxGeometry(6.6, 3.8, 9).translate(0, -2.3, 0.5), new SphereGeometry(2.5, 14, 8));
  } else if (name.startsWith('toes')) {
    shapes.push(new BoxGeometry(6, 2.3, 3.9).translate(0, -0.45, 1.8));
  } else {
    shapes.push(shaft(axis, radius, true));
    if (radius >= 2) shapes.push(new CylinderGeometry(radius * 1.12, radius * 1.2, radius * 0.7, 12)
      .applyQuaternion(new Quaternion().setFromUnitVectors(up, axis.clone().normalize()))
      .translate(axis.x * 0.72, axis.y * 0.72, axis.z * 0.72));
  }
  const geometry = mergeGeometries(shapes);
  geometry.name = name;
  return geometry;
}
