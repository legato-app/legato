import { msg, tr } from '../shared/i18n/i18n'
import { isCutShortcut } from '../shared/liteCuts'
/**
 * Keyboard shortcuts: one table of actions with their default keys, user bindings over it, combos read from what a key
 * types on the user's own layout (`keyName`). Pure: no store, no window (tests and the settings search import it).
 * In the app: `shortcuts.ts`. Everywhere (global, the app in the background or in the tray): Rust registers them.
 */

/** Modifiers in a fixed order, then the key (`keyName`): "Ctrl+Alt+ArrowRight", "Space", "Ctrl+KeyS". */
export type Combo = string

export type ActionId =
  | 'playPause'
  | 'next'
  | 'previous'
  | 'stop'
  | 'forward'
  | 'back10'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'shuffle'
  | 'repeat'
  | 'rate1'
  | 'rate2'
  | 'rate3'
  | 'rate4'
  | 'rate5'
  | 'nowPlaying'
  | 'fullscreen'
  | 'karaoke'
  | 'vizFull'
  | 'coverFull'
  | 'pip'
  | 'loop'
  | 'search'
  | 'voice'
  | 'settings'
  | 'goBack'
  | 'goForward'
  | 'arrange'
  | 'showApp'

export interface ActionInfo {
  id: ActionId
  label: string
  /** Default in the app (null = none). */
  keys: Combo | null
  /** Default everywhere, the app in the background included (null = none). */
  global: Combo | null
  /** Can't run in the app (only global makes sense). */
  globalOnly?: boolean
}

/**
 * Global defaults use Ctrl+Alt: rarely held by other apps. Media keys are never registered: the Windows media session
 * (media.rs) already takes them, a hotkey would steal them from every other player.
 */
export const ACTIONS: ActionInfo[] = [
  { id: 'playPause', label: msg('Play / pause'), keys: 'Space', global: 'Ctrl+Alt+Space' },
  { id: 'next', label: msg('Next track'), keys: 'Ctrl+ArrowRight', global: 'Ctrl+Alt+ArrowRight' },
  { id: 'previous', label: msg('Previous track'), keys: 'Ctrl+ArrowLeft', global: 'Ctrl+Alt+ArrowLeft' },
  { id: 'stop', label: msg('Stop'), keys: 'Ctrl+Shift+Space', global: null },
  { id: 'forward', label: msg('Forward 10 seconds'), keys: 'Shift+ArrowRight', global: null },
  { id: 'back10', label: msg('Back 10 seconds'), keys: 'Shift+ArrowLeft', global: null },
  { id: 'volumeUp', label: msg('Volume up'), keys: 'Ctrl+ArrowUp', global: 'Ctrl+Alt+ArrowUp' },
  { id: 'volumeDown', label: msg('Volume down'), keys: 'Ctrl+ArrowDown', global: 'Ctrl+Alt+ArrowDown' },
  { id: 'mute', label: msg('Mute / unmute'), keys: 'Ctrl+KeyM', global: null },
  { id: 'shuffle', label: msg('Shuffle on / off'), keys: 'Ctrl+KeyS', global: null },
  { id: 'repeat', label: msg('Repeat: off, queue, track'), keys: 'Ctrl+KeyR', global: null },
  { id: 'rate1', label: msg('Rate the song playing: 1 star'), keys: 'Alt+Digit1', global: null },
  { id: 'rate2', label: msg('Rate the song playing: 2 stars'), keys: 'Alt+Digit2', global: null },
  { id: 'rate3', label: msg('Rate the song playing: 3 stars'), keys: 'Alt+Digit3', global: null },
  { id: 'rate4', label: msg('Rate the song playing: 4 stars'), keys: 'Alt+Digit4', global: null },
  { id: 'rate5', label: msg('Rate the song playing: 5 stars'), keys: 'Alt+Digit5', global: null },
  { id: 'nowPlaying', label: msg('Open / close Now Playing'), keys: 'KeyF', global: null }, // F (user's choice 2026-10-23), was Ctrl+P.
  { id: 'fullscreen', label: msg('Full screen on / off'), keys: 'F11', global: null },
  { id: 'karaoke', label: msg('Karaoke on / off'), keys: 'KeyK', global: null },
  { id: 'vizFull', label: msg('Visualizer full screen on / off'), keys: 'KeyV', global: null },
  { id: 'coverFull', label: msg('Cover display on / off'), keys: 'KeyC', global: null },
  { id: 'pip', label: msg('Picture-in-picture on / off'), keys: 'KeyP', global: null },
  { id: 'loop', label: msg('A–B loop: start, end, clear'), keys: 'KeyL', global: null },
  { id: 'search', label: msg('Search'), keys: 'Ctrl+KeyK', global: null },
  // No default: Ctrl+Shift+letters are taken by text fields and other apps. The words it knows: voiceCommand.ts.
  { id: 'voice', label: msg('Search by voice'), keys: null, global: null },
  { id: 'settings', label: msg('Settings'), keys: 'Ctrl+Comma', global: null },
  { id: 'goBack', label: msg('Back'), keys: 'Alt+ArrowLeft', global: null },
  { id: 'goForward', label: msg('Forward'), keys: 'Alt+ArrowRight', global: null },
  // No default: a mode entered now and then (menus and Settings open it too).
  { id: 'arrange', label: msg('Arrange the app'), keys: null, global: null },
  { id: 'showApp', label: msg('Show Legato'), keys: null, global: 'Ctrl+Alt+KeyM', globalOnly: true },
]

/** The actions this edition has (Lite cuts some): what is bound, listed and searched. `ACTIONS` stays the whole table, so a
 * saved binding of a cut action is kept. */
export const OFFERED_ACTIONS: ActionInfo[] = ACTIONS.filter((a) => !isCutShortcut(a.id))

/** What the user changed (settings `shortcuts`): null = removed, absent = default. `typed`: what `keys`, saved by its place,
 *  types here (`byWhatTheyType`); an older version reads `keys`. */
export type Custom = Partial<Record<string, { keys?: Combo | null; typed?: Combo; global?: Combo | null }>>

export interface Binding {
  keys: Combo | null
  global: Combo | null
}

/** Effective bindings: user's over defaults. */
export function bindings(custom: Custom): Record<ActionId, Binding> {
  return Object.fromEntries(
    ACTIONS.map((a) => {
      const c = custom[a.id] ?? {}
      return [a.id, { keys: a.globalOnly ? null : (c.typed ?? (c.keys !== undefined ? c.keys : a.keys)), global: c.global !== undefined ? c.global : a.global }]
    }),
  ) as Record<ActionId, Binding>
}

/** Keys as KeyboardEvent gives them; only what a combo needs. */
export type Keys = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & { keyCode?: number }

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/
// Never bindable: the system and the media session own them.
const RESERVED = /^(Media|Audio|Volume|Launch|Browser|Power|Sleep|WakeUp)/

const KEY_NAMES: Record<string, string> = { ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Space: msg('Space'), Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Escape: msg('Esc'), Enter: msg('Enter'), Backspace: msg('Backspace'), Tab: msg('Tab'), Shift: msg('Shift') }
const NAME_OF_MARK = new Map(Object.entries(KEY_NAMES).map(([name, typed]) => [typed, name]))
/** A mark without a name above: its code point ("U3A" is ":", first on an AZERTY key). */
const OTHER_MARK = /^U([0-9A-F]{2,5})$/

/**
 * A key's name, by what it types on this layout: AZERTY's M is `KeyM` and its comma `Comma`, wherever they sit, as Settings
 * shows them and as Windows and X11 take the global ones. By place (KeyboardEvent.code) for what types nothing, the
 * digits (AZERTY's type "&é" without Shift) and the letters of another script (their keys carry Latin ones too).
 */
export function keyName(e: Pick<Keys, 'code' | 'key' | 'keyCode'>): string {
  const place = e.code || e.key
  if ([...e.key].length !== 1 || e.key === ' ' || /^(Digit|Numpad)/.test(place)) return place
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`
  // Ctrl+Alt+E types "€" on many layouts: the key code still says E.
  if (e.keyCode && e.keyCode >= 65 && e.keyCode <= 90) return `Key${String.fromCharCode(e.keyCode)}`
  if (/[\p{L}\p{M}]/u.test(e.key) && !/\p{Script=Latin}/u.test(e.key)) return place
  return NAME_OF_MARK.get(e.key) ?? `U${e.key.toLowerCase().codePointAt(0)!.toString(16).toUpperCase().padStart(2, '0')}`
}

const withModifiers = (e: Keys, name: string): Combo => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', name].filter(Boolean).join('+')

/** Combo of a key press. Null for a lone modifier or a key the system owns. */
export function comboOf(e: Keys): Combo | null {
  const place = e.code || e.key
  if (!place || MODIFIER_CODES.test(place) || RESERVED.test(place)) return null
  return withModifiers(e, keyName(e))
}

/** The key codes the system holds the marks by (global-hotkey's own table): the same on every layout, wherever the key sits. */
const MARK_KEY_CODES: Record<string, number> = { Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222 }

/** The action of a key press. Dec 2026: a mark's shortcut saved by its place ("Ctrl+Shift+Comma", now the "<" it types) still runs. */
export function actionOf(e: Keys, bound: ReadonlyMap<Combo, ActionId>): ActionId | undefined {
  const combo = comboOf(e)
  if (!combo) return undefined
  const otherMark = OTHER_MARK.test(keyName(e))
  const byPlace = e.code.startsWith('Intl') || (otherMark && !e.code.startsWith('Key'))
  return (
    bound.get(combo) ??
    (byPlace ? bound.get(withModifiers(e, e.code)) : undefined) ??
    // AZERTY with Caps Lock: its comma key types "?".
    (otherMark && e.keyCode === MARK_KEY_CODES.Comma ? bound.get(withModifiers(e, 'Comma')) : undefined)
  )
}

/** Often a dead key's, which types nothing by itself: its shortcut goes by place (`keyName`). */
const MAYBE_DEAD = /[\^`´¨~˜°ˇ˘¸˛˙˝]/

/**
 * Shortcuts for the app saved by their key's place (Stable up to v1.3.113), under what that key types on this keyboard: it was
 * the key pressed. `layout`: the browser's KeyboardLayoutMap. `old`: they were all saved so; else only the names no key here
 * types, which run by their place alone (`actionOf`). Those for everywhere work by the name shown, then as now: left alone.
 */
export function byWhatTheyType(custom: Custom, layout: ReadonlyMap<string, string>, old: boolean): Custom {
  const names = new Map([...layout].map(([code, key]) => [code, keyName({ code, key })]))
  const typedHere = new Set(names.values())
  const typed = (combo: Combo): Combo | undefined => {
    const cut = combo.lastIndexOf('+') + 1
    const [mods, place] = [combo.slice(0, cut), combo.slice(cut)]
    const name = names.get(place)
    if (!name || name === place || MAYBE_DEAD.test(layout.get(place)!)) return undefined
    if (!old && (typedHere.has(place) || !OTHER_MARK.test(name))) return undefined
    // With Shift or AltGr the key types another mark, which the map doesn't say.
    if (!name.startsWith('Key') && /Shift|Ctrl\+Alt/.test(mods)) return undefined
    return mods + name
  }
  return Object.fromEntries(
    Object.entries(custom).map(([id, binding]) => {
      const now = binding?.keys && !binding.typed ? typed(binding.keys) : undefined
      return [id, now ? { ...binding, typed: now } : binding]
    }),
  )
}

/** The combo to register everywhere, by the name the system holds this key under (Shift may make it type another mark).
 *  Null: a mark this layout moved, another key would be held. */
export function globalCombo(e: Keys): Combo | null {
  const name = keyName(e)
  const place = e.code || e.key
  const held = [name, place].find((n) => (n in MARK_KEY_CODES ? MARK_KEY_CODES[n] === e.keyCode : n === name && (n === place || /^Key/.test(n))))
  return held ? withModifiers(e, held) : null
}

/** Combo has a modifier (global ones need one: a bare key held system-wide would type nowhere else). */
export const hasModifier = (c: Combo) => /^(Ctrl|Alt|Shift|Meta)\+/.test(c)

/** "Ctrl+Alt+ArrowRight" → "Ctrl Alt →", "Ctrl+KeyS" → "Ctrl S". Key words in the interface's language (Maj, Espace…). */
export function comboLabel(c: Combo): string {
  return c
    .split('+')
    .map((p) => (KEY_NAMES[p] ? tr(KEY_NAMES[p]) : OTHER_MARK.test(p) ? String.fromCodePoint(parseInt(p.slice(1), 16)).toUpperCase() : p.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ')))
    .join(' ')
}

/** Accelerator for the OS hotkey (Rust global-shortcut): same names, Meta = Super. */
export const accelerator = (c: Combo) => c.replace(/\bMeta\b/, 'Super')

/** Actions sharing a combo with another, per kind (in the app, everywhere). */
export function conflicts(b: Record<ActionId, Binding>): Set<string> {
  const out = new Set<string>()
  for (const kind of ['keys', 'global'] as const) {
    const seen = new Map<Combo, ActionId>()
    for (const a of OFFERED_ACTIONS) {
      const c = b[a.id][kind]
      if (!c) continue
      const other = seen.get(c)
      if (other) out.add(`${kind}:${a.id}`).add(`${kind}:${other}`)
      else seen.set(c, a.id)
    }
  }
  return out
}

/** Trust boundary (saved settings): combos the parser above could have made. */
export const validCombo = (c: unknown): c is Combo => typeof c === 'string' && /^((Ctrl|Alt|Shift|Meta)\+){0,4}[A-Za-z][A-Za-z0-9]{0,24}$/.test(c)
