import { Quaternion, Vector3 } from 'three';
import type { PropPlacement } from '../world/props';

/**
 * The valley keeps count. Everyone who came before is a small kneeling figure: the ones who stayed kneel in the shallows
 * where the bell came down, facing the eye; the ones who left kneel behind the hand, facing away from it.
 */
const KEY = 'toll.ringers', LIMIT = 12;
type Fate = 'remain' | 'leave';

export function recall(): Fate[] {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[]).filter((fate): fate is Fate => fate === 'remain' || fate === 'leave').slice(-LIMIT); } catch { return []; }
}
export function remember(fate: Fate): void {
  try { localStorage.setItem(KEY, JSON.stringify([...recall(), fate].slice(-LIMIT))); } catch { /* private browsing: the valley forgets */ }
}

const UP = new Vector3(0, 1, 0);
export function rememberedFigures(fates: Fate[], height: (x: number, z: number) => number, bell: { x: number; z: number }, hand: { x: number; z: number }): PropPlacement[] {
  let stayed = 0, left = 0;
  return fates.map((fate, i) => {
    // An uneven arc in both places, so that they look arrived rather than arranged.
    const k = fate === 'remain' ? stayed++ : left++, side = k % 2 ? 1 : -1, angle = side * (0.28 + 0.24 * Math.ceil(k / 2)) + 0.07 * Math.sin(i * 5.3), reach = (fate === 'remain' ? 15 : 11) + 1.7 * Math.sin(i * 2.9);
    const centre = fate === 'remain' ? bell : hand, x = centre.x + Math.sin(angle) * reach, z = centre.z + Math.cos(angle) * reach;
    const yaw = (fate === 'remain' ? Math.PI : 0) + 0.12 * Math.sin(i * 7.7), turn = new Quaternion().setFromAxisAngle(UP, yaw);
    return { asset: '/assets/ruins/figures.tmsh.gz', part: `kneeler_${'abc'[i % 3]!}`, position: [x, height(x, z) - 0.02, z], quaternion: [turn.x, turn.y, turn.z, turn.w], scale: 1, collide: true };
  });
}
