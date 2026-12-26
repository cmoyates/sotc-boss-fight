import type { EventBus, GameEvents } from '../contracts';

type Handler = (event: never) => void;

export function createEventBus(): EventBus {
  const handlers = new Map<string, Set<Handler>>();
  return {
    on(type, handler) {
      let set = handlers.get(type);
      if (!set) handlers.set(type, (set = new Set()));
      set.add(handler as Handler);
      return () => set!.delete(handler as Handler);
    },
    emit<K extends keyof GameEvents>(type: K, event: GameEvents[K]) {
      const set = handlers.get(type);
      if (set) for (const handler of set) (handler as (e: GameEvents[K]) => void)(event);
    },
  };
}
