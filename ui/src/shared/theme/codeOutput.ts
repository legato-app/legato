/**
 * What a theme's code hands the interface (plan-v2 "Theme code", slice 4), checked before use: its CSS, its CSS
 * variables, class names on the shell's fixed surfaces and a layout. Data only, never markup; nothing in it reaches
 * the network (url() keeps data: pictures and the app's own local ones). Pure: no window, no settings.
 */
import { cleanCss } from '../css'
import { cleanOps, type DrawOp } from '../../features/plugins/drawList'
import { cleanTree } from '../../features/plugins/panel'
import { LAYOUT_API, sanitizeLayout, SLOT_NAME, type Layout } from './layout'

/** Its CSS, like a theme's own (`MAX_THEME_CSS`) but room for what code writes. */
export const MAX_CODE_CSS = 100_000
const MAX_VARS = 200
const MAX_VAR_VALUE = 500
const VAR_NAME = /^--[a-zA-Z0-9_-]{1,64}$/
/** The shell's parts a theme's code may put class names on: the logo never (`data-brand`). */
export const CLASS_SURFACES = ['topbar', 'sidebar', 'sidePanel', 'playerBar'] as const
export type ClassSurface = (typeof CLASS_SURFACES)[number]
const MAX_CLASSES = 32
const CLASS_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/

/** What one run of a theme's code changed. */
export interface CodeOutput {
  css: string
  vars: Record<string, string>
  classes: Partial<Record<ClassSurface, string[]>>
  /** Null: the theme's own layout. */
  layout: Layout | null
  /** Its parts, by name, drawn where a layout names `theme:<name>`. */
  slots: Record<string, SlotPart[]>
}

export const NO_OUTPUT: CodeOutput = { css: '', vars: {}, classes: {}, layout: null, slots: {} }

/**
 * What a theme code's part holds: a plugin panel's words (no button, field or link: nothing sends anything back), and
 * what plays drawn by the app (its cover, its progress, the line being sung) and shapes (`drawList.ts`).
 */
export type SlotPart =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string; muted: boolean }
  | { type: 'divider' }
  | { type: 'row'; children: SlotPart[] }
  | { type: 'art'; size: number }
  | { type: 'progress' }
  | { type: 'lyrics' }
  | { type: 'shapes'; height: number; ops: DrawOp[] }

const MAX_SLOTS = 8
const MAX_PARTS = 100
const MAX_DEPTH = 4
const clamp = (raw: unknown, low: number, high: number, fallback: number) => (typeof raw === 'number' && Number.isFinite(raw) ? Math.min(high, Math.max(low, Math.round(raw))) : fallback)

/** A part's list, checked: unknown parts dropped, sizes bounded. */
export function cleanSlot(raw: unknown): SlotPart[] {
  let count = 0
  const walk = (list: unknown, depth: number): SlotPart[] => {
    if (!Array.isArray(list) || depth > MAX_DEPTH) return []
    return list.flatMap((node): SlotPart[] => {
      if (++count > MAX_PARTS || !node || typeof node !== 'object') return []
      const given = node as Record<string, unknown>
      switch (given.type) {
        // A panel's own checks.
        case 'heading':
        case 'text':
        case 'divider':
          return cleanTree([given]) as SlotPart[]
        case 'row':
          return [{ type: 'row', children: walk(given.children, depth + 1) }]
        case 'art':
          return [{ type: 'art', size: clamp(given.size, 32, 320, 96) }]
        case 'progress':
        case 'lyrics':
          return [{ type: given.type }]
        case 'shapes':
          return [{ type: 'shapes', height: clamp(given.height, 16, 400, 120), ops: cleanOps(given.ops) }]
      }
      return []
    })
  }
  return walk(raw, 0)
}

/** `theme.slot(name, parts)`: one of its parts filled, replacing what it held; null or [] takes it off. */
export function withSlot(current: CodeOutput['slots'], name: unknown, raw: unknown): CodeOutput['slots'] {
  if (typeof name !== 'string' || !SLOT_NAME.test(name)) throw new Error('theme.slot: a name of 1 to 32 characters, a-z, 0-9 and -')
  const parts = raw === null || raw === undefined ? [] : Array.isArray(raw) ? cleanSlot(raw) : null
  if (!parts) throw new Error('theme.slot needs a list of parts')
  const next = { ...current }
  if (!parts.length) delete next[name]
  else if (name in next || Object.keys(next).length < MAX_SLOTS) next[name] = parts
  else throw new Error(`theme.slot: ${MAX_SLOTS} parts at most`)
  return next
}

/** `theme.style(css)`: the whole of its CSS, replacing the last. */
export const codeCss = (raw: unknown) => cleanCss(raw, MAX_CODE_CSS, { localArt: true })

/** A value that stays one declaration's: nothing that ends it or opens a block, nothing the CSS rules take out. */
function varValue(raw: unknown): string | null {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : null
  if (value === null || !value || value.length > MAX_VAR_VALUE || /[;{}<>!\\]/.test(value) || !closed(value)) return null
  return codeCss(value) === value ? value : null
}

/** Every parenthesis and quote it opens, closed: an open url( would run on into the next variable. */
function closed(value: string): boolean {
  let depth = 0
  for (const char of value) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0
    if (depth < 0) return false
  }
  const count = (quote: string) => value.split(quote).length - 1
  return depth === 0 && count('"') % 2 === 0 && count("'") % 2 === 0
}

/**
 * `theme.vars({ '--name': value })` over the ones it set before: a null or empty value takes one off. Names and values
 * that aren't right are passed over; an object that isn't one throws.
 */
export function withVars(current: Record<string, string>, raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('theme.vars needs an object of CSS variables')
  const next = { ...current }
  for (const [name, given] of Object.entries(raw)) {
    if (!VAR_NAME.test(name)) continue
    if (given === null || given === '') {
      delete next[name]
      continue
    }
    const value = varValue(given)
    if (value !== null && (name in next || Object.keys(next).length < MAX_VARS)) next[name] = value
  }
  return next
}

/** The variables as CSS: over the app's own (its palette is set on the root's style, which `!important` passes). */
export function varsCss(vars: Record<string, string>): string {
  const lines = Object.entries(vars).map(([name, value]) => `${name}: ${value} !important;`)
  return lines.length ? `:root:root { ${lines.join(' ')} }` : ''
}

/** `theme.classes(surface, names)`: the names it puts on one of the shell's surfaces, replacing the last; [] none. */
export function withClasses(current: CodeOutput['classes'], surface: unknown, raw: unknown): CodeOutput['classes'] {
  if (!CLASS_SURFACES.includes(surface as ClassSurface)) throw new Error(`theme.classes: no surface ${String(surface)}; one of ${CLASS_SURFACES.join(', ')}`)
  if (!Array.isArray(raw)) throw new Error('theme.classes needs a list of class names')
  const names = [...new Set(raw.filter((name): name is string => typeof name === 'string' && CLASS_NAME.test(name)))].slice(0, MAX_CLASSES)
  const next = { ...current }
  if (names.length) next[surface as ClassSurface] = names
  else delete next[surface as ClassSurface]
  return next
}

/** `theme.layout(layout)`: checked as a theme file's (its rules hold); null gives the theme's own back. */
export function codeLayout(raw: unknown): Layout | null {
  if (raw === null || raw === undefined) return null
  const layout = sanitizeLayout(raw)
  if (!layout) throw new Error('theme.layout: nothing in it this app can draw')
  if (layout.v > LAYOUT_API) throw new Error(`theme.layout: layout version ${layout.v}, this app draws ${LAYOUT_API}`)
  return layout
}
