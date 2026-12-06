// Criteria typed in the search bar ("in:chill artist:tiësto year:>2015"): they narrow the library's songs, the words left
// are searched as usual. The keys stay English in every language. Pure.
import type { LibraryPlaylist, LibraryTrack, Source } from '../../shared/api'
import type { SmartRule } from '../../shared/theme/theme'
import { passes } from '../smart/rules'
import { searchForm, tierOf } from './match'

// Left out: title (the words do it), tempo, rating, played and added (each needs a sentence to explain its typed form).
const KEYS = ['in', 'artist', 'album', 'genre', 'year', 'plays', 'source']
const SOURCES: Source[] = ['spotify', 'youtube', 'apple', 'server', 'local']
// A key, then its value: quoted (spaces allowed, the closing quote still to come while typing) or bare.
const TOKEN = new RegExp(`(^|\\s)(${KEYS.join('|')}):(?:"([^"]*)"|"([^"]*)$|(\\S+))`, 'gi')
const NUMBER = /^(>=|<=|>|<)?(\d+)$/

export interface Criteria {
  /** Each `in:` value: the songs must be in a playlist named like it. */
  playlists: string[]
  /** Smart playlists' own rules (`passes`). */
  rules: SmartRule[]
}

export interface Typed {
  criteria: Criteria
  /** Whether any criterion was typed. */
  found: boolean
  /** The text without them; the text as typed when there are none. */
  words: string
}

/** `year:2015` is both bounds, `year:>2015` one past it: the rules only know at least and at most. */
function numeric(field: 'year' | 'plays', value: string): SmartRule[] | null {
  const m = NUMBER.exec(value)
  if (!m) return null
  const n = Number(m[2])
  const rule = (op: string, at: number) => ({ field, op, value: String(at) })
  switch (m[1]) {
    case '>':
      return [rule('atLeast', n + 1)]
    case '<':
      return [rule('atMost', n - 1)]
    case '>=':
      return [rule('atLeast', n)]
    case '<=':
      return [rule('atMost', n)]
    default:
      return [rule('atLeast', n), rule('atMost', n)]
  }
}

/** Takes one typed criterion in; false when it is none (an empty value, an unknown source, a year that is no number). */
function take({ playlists, rules }: Criteria, key: string, value: string): boolean {
  if (!value) return false
  if (key === 'in') return !!playlists.push(value)
  if (key === 'source') {
    const source = value.toLowerCase()
    return SOURCES.some((s) => s === source) && !!rules.push({ field: 'source', op: 'is', value: source })
  }
  if (key === 'year' || key === 'plays') {
    const found = numeric(key, value)
    return !!found && !!rules.push(...found)
  }
  return !!rules.push({ field: key as 'artist' | 'album' | 'genre', op: 'has', value })
}

/** The criteria in typed text. What is no criterion (`re:zero`, a link, `artist:` alone) stays in the words. */
export function parseCriteria(text: string): Typed {
  const criteria: Criteria = { playlists: [], rules: [] }
  const left = text.replace(TOKEN, (whole, before: string, key: string, quoted?: string, open?: string, bare?: string) => (take(criteria, key.toLowerCase(), (quoted ?? open ?? bare ?? '').trim()) ? before : whole))
  const found = criteria.playlists.length + criteria.rules.length > 0
  return { criteria, found, words: found ? left.replace(/\s+/g, ' ').trim() : text.trim() }
}

/** A criterion typed and finished (a space after it): the search bar shows it as a bubble. `text` is how it was typed. */
export interface Chip {
  key: string
  value: string
  text: string
}

const FINISHED = new RegExp(`(^|\\s)(${KEYS.join('|')}):("[^"]*"|[^\\s"]\\S*)(?=\\s)`, 'gi')

/** The text as bubbles and the text left to type: only a criterion followed by a space is a bubble. */
export function splitChips(text: string): { chips: Chip[]; rest: string } {
  const chips: Chip[] = []
  const left = text.replace(FINISHED, (whole, before: string, key: string, value: string) => {
    const bare = value.replace(/^"|"$/g, '').trim()
    if (!take({ playlists: [], rules: [] }, key.toLowerCase(), bare)) return whole
    chips.push({ key: key.toLowerCase(), value: bare, text: whole.slice(before.length) })
    return before
  })
  return { chips, rest: chips.length ? left.replace(/\s{2,}/g, ' ').replace(/^\s+/, '') : text }
}

/** The text of bubbles and what is typed after them: `splitChips` reads it back the same. */
export const joinChips = (chips: Chip[], rest: string) => chips.map((chip) => `${chip.text} `).join('') + rest

/** The playlists whose name holds the text (accents and case ignored), the closest first: a name equal to it, then starting with it. */
export function playlistsNamed(value: string, playlists: LibraryPlaylist[]): LibraryPlaylist[] {
  const want = searchForm(value)
  return playlists
    .flatMap((p) => {
      const name = searchForm(p.name)
      return name.includes(want) ? [{ p, tier: tierOf(name, want) }] : []
    })
    .sort((a, b) => b.tier - a.tier || b.p.trackCount - a.p.trackCount)
    .map((x) => x.p)
}

/** The songs that pass every criterion: in a playlist named like each `in:` (several may match one), and each rule. */
export function criteriaTracks(criteria: Criteria, tracks: LibraryTrack[], playlists: LibraryPlaylist[], orders: Record<number, number[]>, stats: Record<number, [number, number, number?]>, now = Date.now() / 1000): LibraryTrack[] {
  const inEach = criteria.playlists.map((value) => new Set(playlistsNamed(value, playlists).flatMap((p) => orders[p.id] ?? [])))
  return tracks.filter((t) => inEach.every((ids) => ids.has(t.id)) && criteria.rules.every((rule) => passes(rule, t, stats, null, now)))
}

/** An `in:` being typed at the end of the text: what follows it so far, and where it starts. */
export function playlistToken(text: string): { value: string; start: number } | null {
  const m = /(^|\s)in:("[^"]*|[^\s"]*)$/i.exec(text)
  return m ? { value: m[2].replace(/^"/, ''), start: m.index + m[1].length } : null
}

/** The text with that `in:` finished by `name`, quoted when it has spaces, and a space after it to go on typing. */
export function completeToken(text: string, token: { start: number }, name: string): string {
  // A quote would end the value: it becomes a space (a name's spaces and quotes match alike once `searchForm` reads it).
  const plain = name.replace(/"/g, ' ').replace(/\s+/g, ' ').trim()
  return `${text.slice(0, token.start)}in:${/\s/.test(plain) ? `"${plain}"` : plain} `
}
