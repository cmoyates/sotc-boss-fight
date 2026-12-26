import { expect, test } from 'bun:test';
import { moves, viewpoints, warning } from './tells';

for (const move of moves) {
  test(move + ' gives all four viewpoints at least 700 ms to react', () => {
    for (const view of Object.keys(viewpoints) as Array<keyof typeof viewpoints>) {
      for (const moving of [true, false]) {
        expect(warning(move, view, moving), view + (moving ? ' walking' : ' still')).toBeGreaterThanOrEqual(0.7);
      }
    }
  });
}
