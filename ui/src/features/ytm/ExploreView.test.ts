import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS })) }
})
let answers: Record<string, { answer?: unknown; error?: string }>
vi.mock('./answer', () => ({ NoAnswer: ({ error }: { error: string }) => error, useAnswer: (key: string) => ({ ...answers[key], retry: () => {} }) }))
const { ExploreView } = await import('./ExploreView')

const drawn = (explore: object, moods: object) => {
  answers = { explore, moods }
  return renderToStaticMarkup(createElement(ExploreView))
}
const moods = { answer: [{ title: 'Genres', moods: [{ title: 'Shoegaze', params: 'ggMP' }] }] }

it('waits for the new releases, which stand above the moods: nothing drawn moves down', () => {
  expect(drawn({}, moods)).not.toContain('Shoegaze')
  expect(drawn({ answer: { shelves: [] } }, moods)).toContain('Shoegaze')
})

it('leaves out a block that failed, and says why when nothing is left', () => {
  expect(drawn({ error: 'Too many requests' }, moods)).not.toContain('Too many requests')
  expect(drawn({ error: 'Too many requests' }, { error: 'Too many requests' })).toContain('Too many requests')
})
