/** Android's side of a permission (`MainActivity.kt`, the app's own page only): one message in, one answer back. */
export interface Bridge {
  postMessage(text: string): void
  onmessage: ((e: { data: unknown }) => void) | null
}

/**
 * Questions to a bridge that has one answer slot: asked one at a time, the later after the earlier's answer, and the
 * same question asked while it waits is the same promise (one dialog, one answer for every asker). Without it a second
 * question took the slot of the first, which then never came back.
 */
export function oneAtATime() {
  let tail: Promise<unknown> = Promise.resolve()
  const waiting = new Map<string, Promise<unknown>>()
  return <T>(bridge: Bridge, message: string, read: (data: unknown) => T): Promise<T> => {
    const same = waiting.get(message)
    if (same) return same as Promise<T>
    const asked = tail.then(
      () =>
        new Promise<T>((resolve) => {
          bridge.onmessage = (e) => {
            bridge.onmessage = null
            resolve(read(e.data))
          }
          bridge.postMessage(message)
        }),
    )
    const done = asked.finally(() => {
      if (waiting.get(message) === done) waiting.delete(message)
    })
    waiting.set(message, done)
    tail = done
    return done
  }
}
