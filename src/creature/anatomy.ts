import raw from './anatomy.json';

export interface BoneSpec {
  name: string;
  parent: string | null;
  /** Joint position in creature rest space (metres, Y up, facing +Z). */
  head: [number, number, number];
  tail: [number, number, number];
  radius: number;
}
export interface StaySpec {
  name: 'knee' | 'shoulder' | 'crown';
  bone: string;
  pos: [number, number, number];
  dir: [number, number, number];
  length: number;
}

const mirrorName = (name: string | null): string | null =>
  name && name.endsWith('L') ? `${name.slice(0, -1)}R` : name;
const mirrorPoint = (p: number[]): [number, number, number] => [-p[0]!, p[1]!, p[2]!];

const leftAndCentre = raw.bones as unknown as BoneSpec[];

/** All bones, parents always before children. */
export const BONES: BoneSpec[] = [
  ...leftAndCentre,
  ...leftAndCentre
    .filter((b) => b.name.endsWith('L'))
    .map((b) => ({
      ...b,
      name: mirrorName(b.name)!,
      parent: mirrorName(b.parent),
      head: mirrorPoint(b.head),
      tail: mirrorPoint(b.tail),
    })),
];
export const BONE_BY_NAME: Record<string, BoneSpec> = Object.fromEntries(BONES.map((b) => [b.name, b]));
export const STAYS = raw.stays as unknown as StaySpec[];
/** How far a stay slides before it is out. A little less than the depth of its shaft, so that it stays in its hole until the last heave. */
export const STAY_TRAVEL = 2.9;
export const EYES = raw.eyes as [number, number, number][];
export const FOOTPRINT = raw.footprint;
export const CREATURE_HEIGHT = raw.height;
