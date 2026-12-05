import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compareText, dateLocale, useLang } from './i18n'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return path === join(ROOT, 'shared', 'i18n') ? [] : sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

// The system's way to write a date or a number, whatever language the app speaks.
const SYSTEM = /(?:toLocale\w*String|(?:new\s+)?Intl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|PluralRules))\(\s*(?:\)|undefined)|navigator\??\.language\b/
// Not words on screen: the country whose store catalogs are asked.
const KEPT = ['shared/format.ts: export const region']

describe('text sorts', () => {
  const sorted = (code: 'en' | 'sv') => {
    useLang.setState({ lang: code })
    const names = ['Zebra', 'öl', 'Track 10', 'track 2', 'Oak']
    return names.sort(compareText)
  }

  it('follow the app’s language, and change with it', () => {
    expect(sorted('en')).toEqual(['Oak', 'öl', 'track 2', 'Track 10', 'Zebra'])
    // Swedish: ö is its own letter, after z.
    expect(sorted('sv')).toEqual(['Oak', 'track 2', 'Track 10', 'Zebra', 'öl'])
    useLang.setState({ lang: 'en' })
  })

  it('keep the sentinel of a missing album or genre last in every language', () => {
    for (const code of ['en', 'sv', 'ru', 'zh', 'ja', 'ko', 'ar', 'he', 'hi'] as const) {
      useLang.setState({ lang: code })
      expect(['\uffff', 'zz', 'яя', '中', '한', 'ي', 'ת'].sort(compareText).at(-1), code).toBe('\uffff')
    }
    useLang.setState({ lang: 'en' })
  })
})

describe('dates and numbers', () => {
  it('sees a formatter built without a language', () => {
    // Without `new` too: legal for the formats.
    const lines = ['new Intl.NumberFormat()', 'new Intl.DateTimeFormat(undefined, { month })', 'Intl.DateTimeFormat().format(date)', 'date.toLocaleString()', 'new Intl.PluralRules(locale())']
    expect(lines.map((line) => SYSTEM.test(line))).toEqual([true, true, true, true, false])
  })

  it('are written in the app’s language, never the system’s', () => {
    const found = sources(ROOT).flatMap((file) => {
      // ROOT ends with its separator.
      const name = file.slice(ROOT.length).replaceAll('\\', '/')
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => SYSTEM.test(line))
        .map((line) => `${name}: ${line.trim()}`)
    })
    expect(found.filter((line) => !KEPT.some((kept) => line.startsWith(kept)))).toEqual([])
  })

  it('keeps an English system’s own region for an English interface only', () => {
    useLang.setState({ lang: 'en' })
    expect([dateLocale('en-GB'), dateLocale('fr-FR')]).toEqual(['en-GB', 'en-US'])
    useLang.setState({ lang: 'fr' })
    expect(dateLocale('en-GB')).toBe('fr')
    useLang.setState({ lang: 'en' })
  })
})
