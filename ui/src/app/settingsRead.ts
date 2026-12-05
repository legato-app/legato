import { sanitize, type Settings } from '../shared/theme/theme'

/** The launch's read. A failed one gives the defaults and `read` false: what must never be taken for the user's own. */
export async function firstRead(load: () => Promise<unknown>) {
  let read = true
  const settings = sanitize(await load().catch(() => ((read = false), null)))
  return { settings, read }
}

/** Runs `write` only over a file that was read: the defaults of a failed read would replace all the user saved. */
export function writeIfRead(read: boolean, write: () => void) {
  if (read) write()
}

/**
 * Hands the saved settings to `take`, once read. A failed read (the library busy in a Sync Mode pass) hands nothing: the
 * defaults in its place would empty the kept lists, deleting every offline copy, and be saved over the user's own.
 */
export async function whenSettingsRead(load: () => Promise<unknown>, take: (saved: Settings) => unknown) {
  const raw = await load().catch(() => null)
  if (raw !== null) await take(sanitize(raw))
}
