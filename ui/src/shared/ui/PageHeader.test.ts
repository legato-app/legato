import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { HeaderChoice } from '../theme/layout'
import { PageHeader } from './PageHeader'
import { PageLayout } from './pageLayout'

// No window here: a wide PC's.
vi.mock('../phone', () => ({ isLow: () => false, isPhone: () => false, isShort: () => false, useLow: () => false, usePhone: () => false }))

const drawn = (props: Partial<ComponentProps<typeof PageHeader>>, header?: HeaderChoice) => renderToStaticMarkup(createElement(PageLayout.Provider, { value: { header } }, createElement(PageHeader, { title: 'Low Tide', ...props })))
const band = { art: (size: number) => createElement('i', null, `art ${size}`), kicker: 'Album', sub: '6 songs', notice: 'Imported', actions: 'Play', side: 'Sort' }

it('draws a band around an art, a plain title without one', () => {
  const html = drawn(band)
  expect(html).toContain('data-page-header="art"')
  expect(html).toMatch(/<h1[^>]*>Low Tide<\/h1>/)
  for (const part of ['art 184', 'Album', '6 songs', 'Imported', 'Play', 'Sort']) expect(html).toContain(part)
  expect(drawn({ sub: '6 songs' })).toContain('data-page-header="plain"')
})

it('a theme leaves out the art and the small lines, never the legal one, and sizes the art', () => {
  const html = drawn(band, { art: 'none', kicker: false, sub: false })
  for (const part of ['data-header-art', 'Album', '6 songs']) expect(html).not.toContain(part)
  expect(html).toContain('Imported')
  expect(drawn(band, { artSize: 240 })).toContain('art 240')
})

it('the name is a button only where it can be renamed', () => {
  expect(drawn(band)).not.toContain('<button')
  expect(drawn({ ...band, onRename: () => {} })).toMatch(/<h1[^>]*><button[^>]*>Low Tide<\/button><\/h1>/)
})
