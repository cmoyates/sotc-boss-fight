import { expect, test } from 'bun:test';
import { createSettings, DEFAULT_SETTINGS } from '../../src/ui/settings';

test('motion blur follows picture settings and ignores unknown saved values', () => {
  const settings = createSettings({ persist: false, initial: { motionBlur: 'full' } });
  expect(settings.get().motionBlur).toBe('full');
  const changed: string[] = [];
  settings.subscribe(event => changed.push(...event.changed));
  settings.set({ motionBlur: 'off' });
  expect(changed).toEqual(['motionBlur']);
  expect(settings.get().motionBlur).toBe('off');
  settings.set({ motionBlur: 'invalid' as never });
  expect(settings.get().motionBlur).toBe(DEFAULT_SETTINGS.motionBlur);
  settings.set({ motionBlur: 'full' });
  settings.reset();
  expect(settings.get().motionBlur).toBe(DEFAULT_SETTINGS.motionBlur);
});
