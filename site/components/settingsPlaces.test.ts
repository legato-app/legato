import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { COPIES } from './copies'

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

const table = /CATEGORIES[^=]*= \[([\s\S]*?)\n\]/.exec(read('../../ui/src/features/settings/catalog.ts'))![1]
const pages = [...table.matchAll(/label: msg\('([^']+)'\)/g)].map((found) => found[1])

// Dec 2026: Settings was reorganised and the site kept sending people to the old pages.
it('a place in Settings named on the site is a page the app has', () => {
  expect(pages).toContain('Library and storage')
  const docs = fileURLToPath(new URL('../content/docs', import.meta.url))
  const guides = readdirSync(docs, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.mdx')).map((name) => readFileSync(join(docs, name), 'utf8'))
  for (const text of [read('./content.tsx'), ...guides]) {
    for (const [, place] of text.matchAll(/Settings › (.{0,40})/g)) expect(pages.some((page) => place.startsWith(page)), place).toBe(true)
  }
})

/** The pages of Settings a language's texts name, as `label` writes them, in English. */
const placesIn = (code: string, label: (english: string) => string) => {
  const text = JSON.stringify(COPIES[code]).toLowerCase()
  return pages.flatMap((page) => Array<string>(text.split(`${label('Settings')} › ${label(page)}`.toLowerCase()).length - 1).fill(page))
}

it.each(Object.keys(COPIES).filter((code) => code !== 'en'))('%s names the places in Settings in the words of the app', (code) => {
  const words = read(`../../ui/src/shared/i18n/locales/${code}.ts`)
  const label = (english: string) => new RegExp(`^  '${english}': '(.+)',$`, 'm').exec(words)![1]
  expect(placesIn(code, label)).toEqual(placesIn('en', (english) => english))
})
