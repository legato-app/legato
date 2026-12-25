import { sanitize, type Settings } from '../shared/theme/theme'
import { byWhatTheyType } from './keys'

/** What each key of the user's keyboard types, where the browser says it (Chromium's). */
interface KeyboardApi {
  getLayoutMap: () => Promise<ReadonlyMap<string, string>>
}

/** The saved settings, checked, their shortcuts by what the keys type here. */
async function checked(raw: unknown): Promise<Settings> {
  const settings = sanitize(raw)
  const keyboard = (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard
  if (!keyboard || !Object.values(settings.shortcuts).some((binding) => binding?.keys)) return settings
  // v13 (Dec 2026) is the first defaults version whose shortcuts may be saved by what they type.
  const old = ((raw as Partial<Settings> | null)?.defaultsVersion ?? 0) < 13
  // Never waited for long, the settings come first; longer the one time an older version's are read: saved as v13 without
  // it, nothing would tell them apart any more.
  const layout = await Promise.race([keyboard.getLayoutMap(), new Promise<null>((done) => setTimeout(done, old ? 5_000 : 500, null))]).catch(() => null)
  if (!layout) return settings
  return { ...settings, shortcuts: byWhatTheyType(settings.shortcuts, layout, old) }
}

/**
 * The launch's read. A failed one gives the defaults and `read` false: what must never be taken for the user's own.
 * `updated`: saved by an older version, defaults of this one went into them (`sanitize`).
 */
export async function firstRead(load: () => Promise<unknown>) {
  let read = true
  const raw = await load().catch(() => ((read = false), null))
  const settings = await checked(raw)
  const before = (raw as Partial<Settings> | null)?.defaultsVersion
  return { settings, read, updated: before !== undefined && before < settings.defaultsVersion }
}

/**
 * The gate every save goes through: only over a file that was read, as the defaults of a failed read would replace all the
 * user saved. A change held back that way is told by `say`, once a launch. `read` null: the first read is not over yet.
 */
export function savingOverRead(say: () => void) {
  let said = false
  return (read: boolean | null, write: () => void) => {
    if (read) return write()
    if (read === false && !said) {
      said = true
      say()
    }
  }
}

/**
 * Hands the saved settings to `take`, once read. A failed read (the library busy in a Sync Mode pass) hands nothing: the
 * defaults in its place would empty the kept lists, deleting every offline copy, and be saved over the user's own.
 */
export async function whenSettingsRead(load: () => Promise<unknown>, take: (saved: Settings) => unknown) {
  const raw = await load().catch(() => null)
  if (raw !== null) await take(await checked(raw))
}
