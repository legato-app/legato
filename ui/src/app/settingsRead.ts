import { sanitize, type Settings } from '../shared/theme/theme'

/**
 * Hands the saved settings to `take`, once read. A failed read (the library busy in a Sync Mode pass) hands nothing: the
 * defaults in its place would empty the kept lists, deleting every offline copy, and be saved over the user's own.
 */
export async function whenSettingsRead(load: () => Promise<unknown>, take: (saved: Settings) => unknown) {
  const raw = await load().catch(() => null)
  if (raw !== null) await take(sanitize(raw))
}
