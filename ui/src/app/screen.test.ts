import { describe, expect, it } from 'vitest'
import { startClosingPlayerOnNavigate, storedView, validScreen } from './screen'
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
