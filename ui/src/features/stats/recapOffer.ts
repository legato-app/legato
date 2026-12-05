// What Stats' recap banner shows. Pure.
import type { Play } from '../../shared/api'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { playsIn, RECAP_MIN_MS, recapSpans, type RecapSpan } from './recap'
import { spanLabel } from './recapCards'

/** The hour a first recap waits for, in minutes, and the LEDs that count it. */
export const RECAP_MIN_MINUTES = RECAP_MIN_MS / 60_000
export const RECAP_LEDS = 12

/** A recap to play, this month on its way to a first one, or no banner before any listening. */
export type RecapOffer = { state: 'ready'; spans: RecapSpan[] } | { state: 'soon'; minutes: number; lit: number } | { state: 'none' }

export function recapOffer(history: Play[], now = new Date()): RecapOffer {
  const spans = recapSpans(history)
  if (spans.length) return { state: 'ready', spans }
  if (!history.some((play) => play.listenedMs > 0)) return { state: 'none' }
  const month = playsIn(history, { year: now.getFullYear(), month: now.getMonth() })
  const minutes = Math.floor(month.reduce((ms, play) => ms + play.listenedMs, 0) / 60_000)
  // Whole LEDs only: never all lit before the hour is there.
  return { state: 'soon', minutes, lit: Math.floor(minutes / (RECAP_MIN_MINUTES / RECAP_LEDS)) }
}

/** The periods to pick from, in `recapSpans`' order, a line between two years. */
export const periodEntries = (spans: RecapSpan[], picked: RecapSpan, pick: (span: RecapSpan) => void): MenuEntry[] =>
  spans.flatMap((span, at) => [at > 0 && span.year !== spans[at - 1].year && '-', { label: spanLabel(span), checked: span === picked, onSelect: () => pick(span) }])
