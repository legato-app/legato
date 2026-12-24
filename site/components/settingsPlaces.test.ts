import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

// Dec 2026: Settings was reorganised and the site kept sending people to the old pages.
it('a place in Settings named on the site is a page the app has', () => {
  const table = /CATEGORIES[^=]*= \[([\s\S]*?)\n\]/.exec(read('../../ui/src/features/settings/catalog.ts'))![1]
  const pages = [...table.matchAll(/label: msg\('([^']+)'\)/g)].map((found) => found[1])
  expect(pages).toContain('Library and storage')
  const docs = fileURLToPath(new URL('../content/docs', import.meta.url))
  const guides = readdirSync(docs, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.mdx')).map((name) => readFileSync(join(docs, name), 'utf8'))
  for (const text of [read('./content.tsx'), ...guides]) {
    for (const [, place] of text.matchAll(/Settings › (.{0,40})/g)) expect(pages.some((page) => place.startsWith(page)), place).toBe(true)
  }
})
