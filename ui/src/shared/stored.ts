/**
 * What this PC alone remembers, in localStorage, as JSON. A private window, blocked or full storage: nothing kept,
 * nothing else lost.
 */

/** The value kept under `key` when `accept` takes it; else (absent, unreadable, another shape) `fallback`. */
export function readStored<Value>(key: string, fallback: Value, accept: (value: unknown) => boolean = () => true): Value {
  try {
    const text = localStorage.getItem(key)
    if (text === null) return fallback
    const value: unknown = JSON.parse(text)
    return accept(value) ? (value as Value) : fallback
  } catch {
    return fallback
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Kept for this run only.
  }
}

/** Keeps `value` for `id` in `known` (stored under `key`), as its newest; past `most`, the oldest are forgotten. */
export function keepNewest<Value>(key: string, known: Record<string, Value>, id: string, value: Value, most = 3000) {
  delete known[id]
  known[id] = value
  const ids = Object.keys(known)
  for (const old of ids.slice(0, Math.max(0, ids.length - most))) delete known[old]
  writeStored(key, known)
}

export function removeStored(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage blocked: there is nothing to remove.
  }
}

/** An object or a list, not a bare value. */
export const isObject = (value: unknown) => !!value && typeof value === 'object'
