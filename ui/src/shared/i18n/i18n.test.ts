import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { missingLabels } from '../../features/settings/catalog'
import { CATALOG, LANGUAGES, loadLang, resolveLang, tr, trn, useLang } from './i18n'

const LOCALES = import.meta.glob<Record<string, string>>('./locales/*.ts', { eager: true, import: 'default' })

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'i18n' ? [] : sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

// A quoted text: '…', "…" or `…` without ${}.
const STR = String.raw`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|` + '`(?:[^`\\\\$]|\\\\.)*`'
const unquote = (s: string) => s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => ({ n: '\n', t: '\t' })[c] ?? c)

/** Every text the code asks to translate; `counted`: those of `trn`, the `other` text → its `one`. */
function used() {
  const out = new Set<string>()
  const counted = new Map<string, string>()
  for (const file of sources(ROOT)) {
    const code = readFileSync(file, 'utf8')
    for (const m of code.matchAll(new RegExp(String.raw`\b(?:tr|msg)\(\s*(${STR})`, 'g'))) out.add(unquote(m[1]))
    for (const m of code.matchAll(new RegExp(String.raw`\btrn\([^'"\x60]*?(${STR})\s*,\s*(${STR})`, 'g'))) {
      out.add(unquote(m[1]))
      out.add(unquote(m[2]))
      counted.set(unquote(m[2]), unquote(m[1]))
    }
  }
  return { texts: out, counted }
}

const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

/**
 * The forms each language needs beside `one` and `other`; the others need none. Not in it, on purpose: Russian's,
 * Ukrainian's and Polish's `many`, written as `other`, which only a fraction takes there (a text that counts in halves
 * adds `many`); Arabic's `zero`, read as `other`; Hebrew's `two`, said as `other` with a number; the `many` French,
 * Spanish, Italian and Portuguese have for whole millions, for "1 million de titres", never "1 000 000 titres".
 */
const FORMS: Record<string, string[]> = { ar: ['two', 'few', 'many'], pl: ['few'], ru: ['few'], uk: ['few'] }
/** Languages that say "one song" and "two songs" without a number. */
const IN_WORDS = ['ar', 'he']
/** Counts said through `tr`, no plural form to choose: no word right after the last number there ("Песен: 3 из 21"). */
const UNCOUNTED = ['{n} of {total} songs', '{done} of {total} songs', 'Imported “{name}”: {found} of {songs} songs', 'Only {n} of the {total} songs came in: the link shows no more.', '{found} of {songs} songs found on YouTube', 'Last import {when}: {n} playlists', 'All {n} songs', 'Add {n} songs to a playlist']
/** The number after a colon or in brackets, no word counted after it ("Не найдено песен: 5"): right for any count. */
const ANY_COUNT = /(: \{n\}\+?|\(\{n\}\))(?! ?\p{L})/u

describe.each(Object.entries(LOCALES))('translations %s', (path, table) => {
  const { texts, counted } = used()
  const code = /(\w+)\.ts$/.exec(path)![1]
  // `'{n} songs_few'`: the form of a counted text, when the language has it.
  const formOf = (key: string) => {
    const at = key.lastIndexOf('_')
    const form = key.slice(at + 1)
    return counted.has(key.slice(0, at)) && !['one', 'other'].includes(form) && (new Intl.PluralRules(code).resolvedOptions().pluralCategories as string[]).includes(form) ? form : undefined
  }

  it('is a catalogue language', () => {
    expect(CATALOG.map((l) => `./locales/${l.code}.ts`)).toContain(path)
  })

  it('has every text', () => {
    expect([...texts].filter((t) => !(t in table))).toEqual([])
  })

  it('keeps no text gone from the code', () => {
    expect(Object.keys(table).filter((k) => !texts.has(k) && !formOf(k))).toEqual([])
  })

  it('has every plural form its counts need', () => {
    const missing = [...counted.keys()].filter((other) => !ANY_COUNT.test(table[other])).flatMap((other) => (FORMS[code] ?? []).map((form) => `${other}_${form}`).filter((key) => !(key in table)))
    expect(missing).toEqual([])
  })

  it('counts no word after a number `tr` fills in, in a language with several plural forms', () => {
    const counts = UNCOUNTED.filter((text) => FORMS[code] && /\{(n|total|songs)\}(?!.*\{(n|total|songs)\}) \p{L}/u.test(table[text]))
    expect(counts).toEqual([])
  })

  it('has every setting label, unless it is marked toTranslate', () => {
    expect(missingLabels(table)).toEqual([])
  })

  it('keeps the same {slots}', () => {
    const ones = new Set([...counted].flatMap(([other, one]) => (one === other ? [] : [one])))
    const inWords = (key: string) => IN_WORDS.includes(code) && (formOf(key) === 'two' || ones.has(key))
    const differs = (key: string, text: string) => slots(key).join() !== slots(text).join() && !(inWords(key) && slots(key).join() === slots(`${text}{n}`).join())
    expect(Object.entries(table).filter(([key, text]) => differs(key, text))).toEqual([])
  })

  it('translates nothing to empty', () => {
    expect(Object.entries(table).filter(([, v]) => !v.trim())).toEqual([])
  })
})

describe('i18n', () => {
  afterEach(() => useLang.setState({ lang: 'en' }))

  it('follows Windows when asked, English otherwise', () => {
    expect(resolveLang('system', ['fr-FR', 'en-US'])).toBe('fr')
    expect(resolveLang('system', ['xx-XX', 'en-GB'])).toBe('en')
    expect(resolveLang('system', ['yy-YY'])).toBe('en')
    expect(resolveLang('fr', ['en-US'])).toBe('fr')
    expect(resolveLang('xx', [])).toBe('en')
    expect(LANGUAGES.map((l) => l.code)).toContain('fr')
  })

  // "You" is formal: no pronoun, verb or common imperative of the other form. The phrases voice search
  // listens for (`|` between them) take both.
  it.each([
    ['fr', 'tu|toi|te|ton|ta|tes|tiens?|tiennes?'],
    ['ru', 'ты|тебя|тебе|тобой|тво(?:[йяёию]|его|ему|им|их|ими|ей|ею|ём)|[а-яё]{2,}[еёи]шь(?:ся)?|(?:добав|встав|остав|отправ|постав|провер)ь|(?:[а-яё]{3,}у|сдела|созда|откро|настро)й|(?:введ|включ|войд|выбер|выключ|найд|нажм|обнов|перетащ|перезапуст|подключ|разреш|сохран|удал|повтор|начн|свяж)и'],
    ['uk', 'ти|тебе|тобі|тобою|тв(?:ій|о[яєїю]|ого|оєї|оїй|оєму|оїм|оїх|оїми|оєю)|[а-яіїєґ’]{2,}[еєиї]ш(?:ся)?|встав|перевір|дозволь|(?:[а-яіїєґ’]{3,}[ую]|дода|відкри)й|(?:введ|увімкн|вимкн|увійд|вибер|знайд|натисн|онов|перетягн|перезапуст|підключ|збереж|видал|почн|зроб|надішл)и'],
  ])('%s says "you" the formal way', (code, informal) => {
    const found = new RegExp(`(?<![\\p{L}’])(?:${informal})(?![\\p{L}’])`, 'iu')
    expect(Object.values(LOCALES[`./locales/${code}.ts`]).filter((text) => !text.includes('|') && found.test(text)), 'say "вы" / "ви" / "vous" in these, or narrow the pattern if a word only looks informal').toEqual([])
  })

  // Right to left, a Latin run starting with a dot shows it on the wrong side unless isolated (LRI … PDI).
  it.each(['ar', 'he'])('%s isolates every dotted file extension', (code) => {
    const bare = (text: string) => /(?<![\w.])\.[A-Za-z]/.test(text.replace(/⁦\.\w+⁩/g, ''))
    expect(Object.values(LOCALES[`./locales/${code}.ts`]).filter(bare)).toEqual([])
  })

  // Right to left, a number after a Latin name takes the name's side ("3 …Spotify"): `trn` marks its own (RLM), here the text does.
  it.each(['ar', 'he'])('%s keeps a number after a Latin name on its own side', (code) => {
    const counted = new Set([...used().counted].flat())
    const own = ([key, text]: [string, string]) => (counted.has(key.replace(/_(two|few|many)$/, '')) ? text.replace('{n}', '') : text)
    const loose = Object.entries(LOCALES[`./locales/${code}.ts`]).map(own).filter((text) => /(\{(service|name|device|version|user)\}|[A-Za-z])[^\p{L}\p{N}{}\u200f]*\{(done|percent|found|n)\}/u.test(text))
    expect(loose).toEqual([])
  })

  it('fills slots and counts by the language rules', async () => {
    expect(tr('Hello {name}', { name: 'A' })).toBe('Hello A')
    expect(trn(1, '{n} song', '{n} songs')).toBe('1 song')
    expect(trn(0, '{n} song', '{n} songs')).toBe('0 songs')
    expect(trn(1674, '{n} song', '{n} songs')).toBe('1,674 songs')
    await loadLang('fr')
    useLang.setState({ lang: 'fr' })
    expect(tr('Home')).toBe('Accueil')
    // French: 0 and 1 singular; untranslated text falls back to English.
    expect(trn(0, 'zzz {n} one', 'zzz {n} other')).toBe('zzz 0 one')
    expect(trn(1674, 'zzz {n} one', 'zzz {n} other')).toBe('zzz 1 674 other')
  })

  it('counts with every plural form a language has, a missing one read as other', async () => {
    const counts = async (lang: 'ar' | 'he' | 'ru' | 'uk' | 'pl', numbers: number[]) => {
      await loadLang(lang)
      useLang.setState({ lang })
      return numbers.map((n) => trn(n, '{n} song', '{n} songs'))
    }
    expect(await counts('ru', [0, 1, 2, 5, 11, 21, 22, 101])).toEqual(['0 песен', '1 песня', '2 песни', '5 песен', '11 песен', '21 песня', '22 песни', '101 песня'])
    expect(await counts('uk', [1, 3, 11, 21])).toEqual(['1 пісня', '3 пісні', '11 пісень', '21 пісня'])
    expect(await counts('pl', [1, 2, 5, 21, 22])).toEqual(['1 utwór', '2 utwory', '5 utworów', '21 utworów', '22 utwory'])
    // The mark keeps the number beside its word after a Latin name.
    const digits = (n: number) => `\u200f${n.toLocaleString('ar')}`
    expect(await counts('ar', [0, 1, 2, 3, 11, 100, 103])).toEqual([`${digits(0)} أغنية`, 'أغنية واحدة', 'أغنيتان', `${digits(3)} أغانٍ`, `${digits(11)} أغنية`, `${digits(100)} أغنية`, `${digits(103)} أغانٍ`])
    const inHebrew = (n: number) => `\u200f${n.toLocaleString('he')}`
    expect(await counts('he', [0, 1, 2, 11])).toEqual([`${inHebrew(0)} שירים`, 'שיר אחד', `${inHebrew(2)} שירים`, `${inHebrew(11)} שירים`])
    // Hebrew counts a half as one: said with its number, never "one star".
    expect(trn(0.5, '{n} star', '{n} stars')).toBe(`${inHebrew(0.5)} כוכב`)
    // Halves, the only fractions: "4.5 stars".
    await counts('ru', [])
    expect([2, 4.5, 5].map((n) => trn(n, '{n} star', '{n} stars'))).toEqual(['2 звезды', '4,5 звезды', '5 звёзд'])
    expect(trn(2, 'zzz {n} one', 'zzz {n} other')).toBe('zzz 2 other')
  })

  it('makes the plural rules once a language, not at each count', () => {
    const made = vi.spyOn(Intl, 'PluralRules')
    useLang.setState({ lang: 'sv' })
    for (let n = 0; n < 50; n++) trn(n, '{n} song', '{n} songs')
    useLang.setState({ lang: 'en' })
    expect(trn(1, '{n} song', '{n} songs')).toBe('1 song')
    expect(made.mock.calls).toEqual([['sv'], ['en']])
    made.mockRestore()
  })
})
