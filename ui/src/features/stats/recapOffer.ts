// What Stats' recap banner shows. Pure.
import type { LibraryTrack, Play } from '../../shared/api'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { playsIn, RECAP_MIN_MS, recapSpans, type RecapSpan } from './recap'
import { spanLabel } from './recapCards'
import { musicPlays } from './stats'

/** The hour a first recap waits for, in minutes, and the LEDs that count it. */
export const RECAP_MIN_MINUTES = RECAP_MIN_MS / 60_000
export const RECAP_LEDS = 12

/** A recap to play, this month on its way to a first one, or no banner before any listening. */
export type RecapOffer = { state: 'ready'; spans: RecapSpan[] } | { state: 'soon'; minutes: number; lit: number } | { state: 'none' }

export function recapOffer(history: Play[], tracks: LibraryTrack[], now = new Date()): RecapOffer {
  const spans = recapSpans(history, tracks)
  if (spans.length) return { state: 'ready', spans }
  const music = musicPlays(history, tracks)
  if (!music.some((play) => play.listenedMs > 0)) return { state: 'none' }
  const month = playsIn(music, { year: now.getFullYear(), month: now.getMonth() })
  const minutes = Math.floor(month.reduce((ms, play) => ms + play.listenedMs, 0) / 60_000)
  // Whole LEDs only: never all lit before the hour is there.
  return { state: 'soon', minutes, lit: Math.floor(minutes / (RECAP_MIN_MINUTES / RECAP_LEDS)) }
}

/** A span as `recapSeen` keeps it: "2027", "2026-11". */
export const spanKey = ({ year, month }: RecapSpan) => (month === null ? `${year}` : `${year}-${month + 1}`)

/**
 * The recaps Home may offer today, first choice first, none already seen: all January, last year's; the first seven days
 * of a month, the month just ended. Any other day: none (and nothing is read for it).
 */
export function recapDue(now: Date, seen: string[]): RecapSpan[] {
  const year = now.getFullYear()
  const month = now.getMonth()
  const due: RecapSpan[] = []
  if (month === 0) due.push({ year: year - 1, month: null })
  if (now.getDate() <= 7) due.push(month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 })
  return due.filter((span) => !seen.includes(spanKey(span)))
}

/** `seen` with this span in it, the last four kept. */
export const seeRecap = (seen: string[], span: RecapSpan) => [...seen.filter((key) => key !== spanKey(span)), spanKey(span)].slice(-4)

/** The periods to pick from, in `recapSpans`' order, a line between two years. */
export const periodEntries = (spans: RecapSpan[], picked: RecapSpan, pick: (span: RecapSpan) => void): MenuEntry[] =>
  spans.flatMap((span, at) => [at > 0 && span.year !== spans[at - 1].year && '-', { label: spanLabel(span), checked: span === picked, onSelect: () => pick(span) }])
