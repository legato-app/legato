import { globSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { COPIES } from './copies'
import { LANGS } from './langs'

it('the language list and the translated pages are the same', () => {
  expect(LANGS.map(({ code }) => code).sort()).toEqual(Object.keys(COPIES).sort())
})

it('a new page file is thought of in app/sitemap.ts, which lists the pages these make', () => {
  const pages = globSync('**/page.tsx', { cwd: fileURLToPath(new URL('../app', import.meta.url)) }).map((path) => path.replaceAll('\\', '/'))
  expect(pages.sort()).toEqual(['(docs)/docs/[[...slug]]/page.tsx', '(en)/page.tsx', '(share)/l/page.tsx', '[lang]/page.tsx'])
})
