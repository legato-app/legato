import { locale, trn } from '../../shared/i18n/i18n'

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 }

/** YouTube's English count of subscribers ("5.2M", "5.2M subscribers") in the user's language; undefined when it isn't one. */
export function subscribersText(said: string | null | undefined): string | undefined {
  const [, digits, unit] = /^(\d+(?:\.\d+)?)([KMB]?)(?: subscribers?)?$/.exec(said ?? '') ?? []
  if (digits === undefined) return undefined
  const count = Math.round(Number(digits) * (UNITS[unit] ?? 1))
  return trn(count, '{n} subscriber', '{n} subscribers', { n: count.toLocaleString(locale(), { notation: 'compact', maximumFractionDigits: 2 }) })
}
