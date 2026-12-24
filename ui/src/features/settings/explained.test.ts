import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { firstRow } from './explained'

vi.mock('../../app/settings', () => ({ useSettings: (select: (state: object) => unknown) => select({ settings: {} }) }))
vi.mock('../../app/copyText', () => ({ copyText: vi.fn() }))
const { PageOf, Row } = await import('./SettingsRows')

const row = (top: number, folded = false) => ({ closest: () => (folded ? {} : null), getBoundingClientRect: () => ({ top }) }) as unknown as HTMLElement

describe('the row explained first', () => {
  it('is the first as seen, not in the document, and never one in a closed fold', () => {
    const [folded, low, first] = [row(0, true), row(300), row(80)]
    expect(firstRow([folded, low, first])).toBe(first)
    expect(firstRow([folded])).toBeUndefined()
  })
})

describe('a settings row', () => {
  const draw = (page: 'general' | null, control: ReactNode = 'control') => renderToStaticMarkup(createElement(PageOf.Provider, { value: page }, createElement(Row, { label: 'Open on', sub: 'What it does', children: control })))

  it('keeps its explanation for a screen reader, tied to the row, where the eyes have it beside the page', () => {
    const drawn = draw('general')
    const id = /aria-describedby="([^"]+)"/.exec(drawn)![1]
    expect(drawn).toContain('role="group"')
    expect(drawn).toMatch(new RegExp(`<p id="${id}" class="[^"]*@3xl/page:sr-only[^"]*">What it does</p>`))
  })

  it('shows it under its name on a page with nothing beside it (Privacy)', () => {
    expect(draw(null)).not.toContain('sr-only')
  })

  it('keeps it in sight when it is all the row has: no control (a desktop with no tray icons)', () => {
    const drawn = draw('general', false)
    expect(drawn).toContain('What it does')
    expect(drawn).not.toContain('sr-only')
    expect(drawn).not.toContain('data-row')
  })
})
