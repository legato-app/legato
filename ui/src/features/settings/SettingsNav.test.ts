import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('../../app/store', () => ({ useStore: (select: (state: object) => unknown) => select({ view: { name: 'settings', section: 'player' }, status: {} }) }))
vi.mock('../../app/settings', () => ({ useSettings: (select: (state: object) => unknown) => select({ settings: { sidebarWidth: 240 } }) }))
vi.mock('../../shared/desktopSupport', () => ({ useDesktopSupport: () => ({}) }))
const { SettingsNav } = await import('./SettingsNav')

it('the sections are a surface of their own: a theme that hides or squeezes the sidebar leaves them', () => {
  const drawn = renderToStaticMarkup(createElement(SettingsNav))
  expect(drawn).toContain('data-surface="settings"')
  expect(drawn).not.toContain('sidebar')
  expect(drawn).toMatch(/aria-current="page"[^>]*>.*?Player/)
})
