import { DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, type InstancedBufferGeometry } from 'three';

/**
 * Per-instance vec4 values that change every frame, each paired with what was drawn last frame, so that a vertex shader
 * can compute its own motion vectors. Attribute `aName` holds the present, `aNameBefore` the past.
 */
export class MovingInstances {
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly latest: Float32Array;
  private readonly seen: Int32Array;
  private readonly width: number;
  private frame = 1;
  count = 0;

  constructor(private readonly geometry: InstancedBufferGeometry, names: string[], capacity: number) {
    const width = (this.width = names.length * 4);
    this.buffer = new InstancedInterleavedBuffer(new Float32Array(capacity * width * 2), width * 2); this.buffer.setUsage(DynamicDrawUsage);
    this.latest = new Float32Array(capacity * width); this.seen = new Int32Array(capacity).fill(-1);
    names.forEach((name, i) => {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * 4));
      geometry.setAttribute(`${name}Before`, new InterleavedBufferAttribute(this.buffer, 4, width + i * 4));
    });
  }

  begin(): void { this.count = 0; this.frame++; }
  /** Adds one instance. `id` is stable over time; something that was not drawn last frame has no past and does not smear. */
  put(id: number, values: ArrayLike<number>): void {
    const { width, latest } = this, data = this.buffer.array as Float32Array, to = this.count++ * width * 2, from = id * width, known = this.seen[id] === this.frame - 1;
    for (let k = 0; k < width; k++) { const value = values[k]!; data[to + width + k] = known ? latest[from + k]! : value; data[to + k] = value; latest[from + k] = value; }
    this.seen[id] = this.frame;
  }
  end(): void {
    this.geometry.instanceCount = this.count;
    if (!this.count) return;
    this.buffer.clearUpdateRanges(); this.buffer.addUpdateRange(0, this.count * this.width * 2); this.buffer.needsUpdate = true;
  }
}

/** Vertex shader state: `deform` runs once for this frame and, in the colour pass, a second time for the last one. */
export const DEFORM_PASS = /* glsl */ `int deformPass = 0;`;
