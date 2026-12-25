import { describe, expect, it, vi } from 'vitest'
import { startClosingPlayerOnNavigate, startScreenSaving, storedView, validScreen } from './screen'
import { installScreen } from '../shared/screen'
import { usePlayer } from '../features/player/store'
import { useStore } from './store'

describe('validScreen', () => {
  it('keeps a screen that still exists', () => {
    expect(validScreen({ view: { name: 'playlist', id: 4 }, full: true }, [4])).toEqual({ view: { name: 'playlist', id: 4 }, full: true })
    expect(validScreen({ view: { name: 'songs' } }, [])).toEqual({ view: { name: 'songs' }, full: false })
    expect(validScreen({ view: { name: 'addons' } }, [])?.view).toEqual({ name: 'addons' })
  })

  it('drops deleted playlists and junk', () => {
    expect(validScreen({ view: { name: 'playlist', id: 9 } }, [4])).toBeNull()
    expect(validScreen({ view: { name: 'hack' } }, [])).toBeNull()
    expect(validScreen('x', [])).toBeNull()
  })

  it('YouTube Music pages come back whole, or not at all', () => {
    const back = (view: object) => validScreen({ view }, [])?.view
    const list = { name: 'ytmList', list: { type: 'browse', id: 'VLPL1' }, title: 'Road trip' }
    const more = { name: 'ytmMore', title: 'Albums', more: { id: 'MPADUC1' } }
    for (const view of [list, more, { name: 'explore' }, { name: 'ytmLibrary' }, { name: 'ytmLibrary', part: 'artists' }, { name: 'artist', artist: 'Glass Harbour', channel: 'UC1' }]) expect(back(view)).toEqual(view)
    for (const view of [{ ...list, list: null }, { ...list, title: 3 }, { ...more, more: 'UC1' }, { name: 'ytmMore', title: 'Albums' }, { name: 'ytmLibrary', part: 3 }, { name: 'artist', artist: 'Glass Harbour', channel: 4 }]) expect(back(view)).toBeUndefined()
  })

  it('the Search page comes back with its words, never with a link nor empty', () => {
    expect(validScreen({ view: { name: 'search' }, search: 'daft punk' }, [])).toEqual({ view: { name: 'search' }, full: false, search: 'daft punk' })
    expect(validScreen({ view: { name: 'search' } }, [])).toBeNull()
    expect(validScreen({ view: { name: 'search' }, search: '  ' }, [])).toBeNull()
    expect(validScreen({ view: { name: 'search' }, search: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M' }, [])).toBeNull()
    expect(validScreen({ view: { name: 'search' }, search: 'https://youtu.be/dQw4w9WgXcQ' }, [])).toBeNull()
  })

  it('settings reopen on the section only', () => {
    expect(validScreen({ view: { name: 'settings', section: 'sync', focus: 'Theme', wizard: 'spotify' } }, [])?.view).toEqual({ name: 'settings', section: 'sync' })
    // Sections gone since: where their settings went.
    expect(validScreen({ view: { name: 'settings', section: 'advanced' } }, [])?.view).toEqual({ name: 'settings', section: 'playback' })
    expect(validScreen({ view: { name: 'settings', section: 'shield' } }, [])?.view).toEqual({ name: 'settings', section: 'privacy' })
  })

  it('a page older versions lack is saved as the page they knew, and reopens on itself here', () => {
    const saved = storedView({ name: 'settings', section: 'player' })
    expect(saved).toMatchObject({ section: 'appearance', page: 'player' })
    expect(validScreen({ view: saved }, [])?.view).toEqual({ name: 'settings', section: 'player' })
    expect(storedView({ name: 'settings', section: 'general' })).toEqual({ name: 'settings', section: 'general' })
    expect(storedView({ name: 'songs' })).toEqual({ name: 'songs' })
  })
})

describe('navigation and Now Playing', () => {
  it('any navigation closes the player (logo Home from the player)', () => {
    const stop = startClosingPlayerOnNavigate()
    usePlayer.setState({ full: true })
    useStore.getState().go({ name: 'home' })
    expect(usePlayer.getState().full).toBe(false)
    // Opening the player itself is not a navigation.
    usePlayer.setState({ full: true })
    expect(usePlayer.getState().full).toBe(true)
    stop()
  })

  it('a search closes the player, the search page under it already or not; typing does not', () => {
    const stop = startClosingPlayerOnNavigate()
    useStore.getState().searchFor('first')
    expect(useStore.getState().view.name).toBe('search')
    usePlayer.setState({ full: true })
    useStore.getState().setQuery('seco')
    expect(usePlayer.getState().full).toBe(true)
    useStore.getState().searchFor('second')
    expect(usePlayer.getState().full).toBe(false)
    stop()
  })
})

describe('the stored screen', () => {
  it('keeps the page and its scroll as the phone leaves the screen (Android may end the app while away)', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: () => {} })
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
    const list = { scrollHeight: 3000, clientHeight: 600, clientWidth: 300, scrollTop: 900, hasAttribute: () => false }
    vi.stubGlobal('document', { querySelectorAll: () => [list] })
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }))
    const phone: { legatoScreen?: (on?: boolean) => void } = {}
    installScreen(phone)
    const stop = startScreenSaving()
    try {
      useStore.getState().go({ name: 'songs' })
      expect(JSON.parse(kept.get('screen')!).view).toEqual({ name: 'songs' })
      phone.legatoScreen!(false)
      const stored = JSON.parse(kept.get('screen')!)
      expect(stored.view).toEqual({ name: 'songs' })
      expect(stored.scroll).toContainEqual(['{"name":"songs"}', 900])
      useStore.getState().searchFor('daft punk')
      expect(JSON.parse(kept.get('screen')!)).toMatchObject({ view: { name: 'search' }, search: 'daft punk' })
    } finally {
      stop()
      vi.unstubAllGlobals()
    }
  })
})
