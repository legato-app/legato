import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryTrack, Track } from '../../shared/api'
import type { useAnswer } from './answer'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
const settings = { hideExplicit: false }
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: Object.assign(settings, { ...DEFAULTS, ...settings }), update: () => {}, current: () => DEFAULTS })) }
})
vi.mock('../../shared/phone', async (real) => ({ ...(await real<typeof import('../../shared/phone')>()), usePhone: () => false, useLow: () => false }))
let shown: { tracks: LibraryTrack[]; headings?: Map<number, string> }
vi.mock('../library/TrackTable', () => ({ TrackTable: (props: typeof shown & { empty: ReactNode }) => ((shown = props), props.tracks.length ? null : props.empty) }))
let answer: Partial<ReturnType<typeof useAnswer>>
vi.mock('./answer', async (real) => ({ ...(await real<typeof import('./answer')>()), useAnswer: () => ({ retry: () => {}, ...answer }) }))
const { useStore } = await import('../../app/store')
const { HistoryView } = await import('../history/HistoryView')

// Drawn without a page, the store gives its first state.
const signedIn = (connected: boolean) => void (useStore.getInitialState().status.youtube = { configured: connected, connected })
const drawn = (youtube = true) => renderToStaticMarkup(createElement(HistoryView, { youtube }))
const song = (title: string, explicit = false): Track => ({ title, artist: 'Glass Harbour', album: null, durationMs: null, isrc: null, ids: { youtube: title }, art: null, musicness: 'music', explicit })

beforeEach(() => {
  signedIn(true)
  settings.hideExplicit = false
  answer = {}
  shown = { tracks: [] }
})

it('has a YouTube Music chip only when signed in', () => {
  expect(drawn(false)).toContain('YouTube Music')
  signedIn(false)
  expect(drawn(false)).not.toContain('YouTube Music')
})

it('lists the songs under the days YouTube Music names, a song heard twice on each of them', () => {
  answer = { answer: [{ title: 'Today', tracks: [song('a'), song('b')] }, { title: 'December 2025', tracks: [song('a')] }] }
  drawn()
  expect(shown.tracks.map((track) => track.title)).toEqual(['a', 'b', 'a'])
  expect([...shown.headings!]).toEqual([[0, 'Today'], [2, 'December 2025']])
})

it('keeps each day over its first song shown when explicit ones are hidden', () => {
  settings.hideExplicit = true
  answer = { answer: [{ title: 'Today', tracks: [song('a', true), song('b')] }, { title: 'Yesterday', tracks: [song('c', true)] }, { title: 'Last week', tracks: [song('d')] }] }
  drawn()
  expect([...shown.headings!]).toEqual([[0, 'Today'], [1, 'Last week']])
})

it('says why there is nothing to show', () => {
  answer = { error: 'Google is refusing' }
  expect(drawn()).toMatch(/Google is refusing.*Try again/s)
  answer = { answer: [] }
  expect(drawn()).toContain('may be paused on your account')
  signedIn(false)
  // The account's was open: the way back to Legato's stays.
  expect(drawn()).toMatch(/role="tablist".*Sign in to YouTube Music/s)
})
