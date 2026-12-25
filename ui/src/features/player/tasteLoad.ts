import { api, type TasteSignal } from '../../shared/api'
import { onListenEnd } from './listens'
import { loadTaste } from './taste'

export const RELOAD_EVERY = 20

/** Loads now and after every `RELOAD_EVERY`-th listen. Returns the way out. */
export function startTaste(ask: () => Promise<TasteSignal[]> = api.tasteSignals): () => void {
  void loadTaste(ask)
  let n = 0
  return onListenEnd(() => {
    if (++n % RELOAD_EVERY === 0) void loadTaste(ask)
  })
}
