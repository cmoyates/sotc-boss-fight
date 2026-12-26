import { Vector3, type Matrix4 } from 'three';
import { BONES } from '../creature/anatomy';
import { BODY_COUNT, type Pipeline } from '../render/pipeline';

/**
 * How much sky the creature takes away. Occlusion on the screen reaches a few metres and only knows what is in the picture;
 * a body of sixty-five metres, or a bell over the sand, needs its large bones as capsules. The nearest and thickest go to the renderer.
 */
export class BodyShade {
  private readonly bones = BONES.filter((bone) => bone.radius >= 1.3 && bone.name !== 'root').map((bone) => ({
    name: bone.name, radius: bone.radius, tail: new Vector3(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]), from: new Vector3(), to: new Vector3(), weight: 0,
  }));
  private readonly middle = new Vector3();

  constructor(private readonly pipeline: Pipeline) {}

  update(poseOf: (bone: string) => Matrix4, eye: Vector3): void {
    for (const bone of this.bones) {
      const pose = poseOf(bone.name); bone.from.setFromMatrixPosition(pose); bone.to.copy(bone.tail).applyMatrix4(pose);
      bone.weight = (bone.radius + 0.5 * bone.from.distanceTo(bone.to)) / Math.max(1, this.middle.copy(bone.from).lerp(bone.to, 0.5).distanceTo(eye));
    }
    this.bones.sort((a, b) => b.weight - a.weight);
    const { bodyFrom, bodyTo } = this.pipeline;
    for (let i = 0; i < BODY_COUNT; i++) {
      const { from, to, radius } = this.bones[i]!;
      bodyFrom.set([from.x, from.y, from.z, radius], i * 4); bodyTo.set([to.x, to.y, to.z, from.distanceTo(to) * 0.5], i * 4);
    }
  }
}
