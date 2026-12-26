import type { AudioEngine, EventBus } from '../contracts';
import { Engine, type AudioOptions } from './engine';

export type { AudioOptions } from './engine';

/** Subscribe to events now, call unlock() from the first user gesture, then update() every rendered frame. */
export function createAudioEngine(events: EventBus, options?: AudioOptions): AudioEngine {
  return new Engine(events, options);
}
