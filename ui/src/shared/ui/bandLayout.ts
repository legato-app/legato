import type { HeaderChoice } from '../theme/layout'

export type BandPlace = NonNullable<HeaderChoice['art']>

/** The band's areas: the art, the words, the tools (its buttons), under the words or, a wide pane allowing, `beside` them. */
export const BAND_AREAS: Record<BandPlace, { under: string; beside: string }> = {
  start: {
    under: 'grid-cols-[auto_minmax(0,1fr)] grid-rows-[1fr_auto] [grid-template-areas:"art_words"_"art_tools"] phone:[grid-template-areas:"art_words"_"tools_tools"]',
    beside: '@5xl/band:grid-cols-[auto_minmax(0,1fr)_auto] @5xl/band:grid-rows-1 @5xl/band:[grid-template-areas:"art_words_tools"]',
  },
  end: {
    under: 'grid-cols-[minmax(0,1fr)_auto] grid-rows-[1fr_auto] [grid-template-areas:"words_art"_"tools_art"] phone:[grid-template-areas:"words_art"_"tools_tools"]',
    beside: '@5xl/band:grid-cols-[minmax(0,1fr)_auto_auto] @5xl/band:grid-rows-1 @5xl/band:[grid-template-areas:"words_tools_art"]',
  },
  top: {
    under: 'grid-cols-[minmax(0,1fr)] [grid-template-areas:"art"_"words"_"tools"]',
    beside: '@5xl/band:grid-cols-[minmax(0,1fr)_auto] @5xl/band:[grid-template-areas:"art_art"_"words_tools"]',
  },
  none: {
    under: 'grid-cols-[minmax(0,1fr)] [grid-template-areas:"words"_"tools"]',
    beside: '@5xl/band:grid-cols-[minmax(0,1fr)_auto] @5xl/band:[grid-template-areas:"words_tools"]',
  },
}

/** The room the art keeps from the words. */
export const ART_GAP: Record<BandPlace, string> = { start: 'me-6 phone:me-4', end: 'ms-6 phone:ms-4', top: 'mb-4', none: '' }

/** The art's side in px. A theme's own size is for a PC's window. */
export function bandArtSize(window: { phone: boolean; low: boolean }, chosen?: number): number {
  if (window.phone) return 112
  return chosen ?? (window.low ? 136 : 184)
}

/** The height in px the name may take: one line on a low screen, else two (a longer name gets smaller, never cut). */
export function bandTitleRoom(window: { phone: boolean; low: boolean; short: boolean }): number {
  if (window.short) return 36
  if (window.phone) return 84
  return window.low ? 58 : 88
}
