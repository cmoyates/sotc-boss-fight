import { expect, test } from 'bun:test';
import { collapse, timings } from './benchmark';

// Generous limits, so a slow shared machine does not fail the build; the printed numbers are the point.
test('timings', () => expect(timings()).toBeLessThan(4), 60000);
test('worst moment: tower, pillar and a footstep at once', () => expect(collapse()).toBeLessThan(4), 60000);
