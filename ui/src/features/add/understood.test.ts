import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ error: undefined as string | undefined, incoming: undefined as string | undefined, searchFor: vi.fn(), importSongList: vi.fn(), importSpotifyLists: vi.fn(), importSpotify: vi.fn(), importLink: vi.fn(), addLink: vi.fn() }))
const api = vi.hoisted(() => ({ nearbyReceive: vi.fn(), importSpotifyTracks: vi.fn(), discordTake: vi.fn() }))
const lite = vi.hoisted(() => ({ cut: false }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => store, setState: (patch: object) => void Object.assign(store, patch) } }))
vi.mock('../../shared/api', () => ({ api }))
vi.mock('../../shared/liteCuts', () => ({ offered: () => !lite.cut }))
const { addUnderstood, isRefused, understand, wording } = await import('./understood')

const PLAYLIST = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'
const TRACKS = ['https://open.spotify.com/track/0DiWol3AO6WpXZgp0goxAV?si=1', 'https://open.spotify.com/track/3XmwAZpIMNpTJy8faw3ajD']
const kind = (text: string) => understand(text)?.kind

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(store, { error: undefined, incoming: undefined })
  lite.cut = false
})

describe('understand', () => {
  it('says nothing of an empty field', () => {
    expect(understand(' \n ')).toBeNull()
  })

  it('knows each kind of link the app opens', () => {
    expect(understand(` ${PLAYLIST}\n`)).toEqual({ kind: 'list', text: PLAYLIST, brand: 'spotify' })
    expect(understand('https://www.deezer.com/fr/playlist/2477790684')).toMatchObject({ kind: 'list', brand: 'deezer' })
    expect(understand('https://music.apple.com/fr/album/x/1440857781')).toMatchObject({ kind: 'list', brand: 'apple' })
    expect(understand('https://youtu.be/5NV6Rdv1a3I')).toMatchObject({ kind: 'song', brand: 'youtube' })
    expect(understand('soundcloud.com/forss/flickermood')).toMatchObject({ kind: 'song', brand: 'soundcloud' })
    expect(understand('https://tidal.com/browse/track/77646169')).toMatchObject({ kind: 'song', brand: null })
    expect(understand(TRACKS[0])).toMatchObject({ kind: 'song', brand: 'spotify' })
    expect(kind('LG1:abc')).toBe('shared')
    expect(kind('legato://remix/abc')).toBe('shared')
    expect(kind('https://cdn.discordapp.com/attachments/1/2/a.lmix')).toBe('discord')
  })

  it('tells a friend’s code from a song with digits', () => {
    expect([kind('123456'), kind('123 456')]).toEqual(['code', 'code'])
    expect([kind('1999'), kind('1234567')]).toEqual(['words', 'words'])
  })

  it('counts the songs of a list, blank lines aside, and Spotify’s copied links on one line too', () => {
    expect(understand('Daft Punk - One More Time\r\n\r\nM83 - Midnight City\n')).toMatchObject({ kind: 'songs', count: 2 })
    expect(understand(TRACKS.join('\n'))).toMatchObject({ kind: 'songs', count: 2 })
    expect(understand(TRACKS.join(' '))).toMatchObject({ kind: 'songs', count: 2 })
  })

  it('takes the one playlist link out of a message, and refuses several rather than drop one', () => {
    expect(understand(`Listen to this!\n${PLAYLIST}`)).toMatchObject({ kind: 'list', text: PLAYLIST })
    expect(understand(`${PLAYLIST}\n${PLAYLIST}`)).toMatchObject({ kind: 'list', text: PLAYLIST })
    expect(kind(`${PLAYLIST}\nhttps://deezer.com/album/12`)).toBe('several')
  })

  it('says an address it can’t open is one, and leaves words with dots, slashes or a site’s name to the search', () => {
    for (const text of ['https://example.com/song', 'https://evil.example/youtube.com/watch?v=x', 'www.example.com', 'example.com/a', 'spotify:artist:4tZwfgrHOc3mvqYlEYSvVi', 'legato://room?h=1']) expect(kind(text), text).toBe('unknown')
    for (const text of ['AC/DC', 'Mr. Blue Sky', 'youtube rewind', 'Re:Zero', 'M.I.A.', 'N/A']) expect(kind(text), text).toBe('words')
    // Lite has no Live Editor to open a remix in.
    lite.cut = true
    expect(kind('legato://remix/abc')).toBe('unknown')
  })
})

describe('wording', () => {
  it('names the service whose songs are looked for on YouTube, and not YouTube’s own', () => {
    expect(wording({ kind: 'list', text: '', brand: 'deezer' }).says).toBe('A Deezer list: its songs are found on YouTube')
    expect(wording({ kind: 'list', text: '', brand: 'youtube' }).says).toBe('A YouTube playlist: it comes in whole')
  })

  it('refuses only what cannot be added', () => {
    const texts = ['https://example.com/song', `${PLAYLIST}\nhttps://deezer.com/album/12`, 'AC/DC', PLAYLIST, '123456']
    expect(texts.map((text) => isRefused(understand(text)!))).toEqual([true, true, false, false, false])
  })
})

describe('addUnderstood', () => {
  const add = (text: string, name = '') => addUnderstood(understand(text)!, name)

  it('sends each kind its own way', async () => {
    expect(await add('AC/DC')).toBe(true)
    expect(store.searchFor).toHaveBeenCalledExactlyOnceWith('AC/DC')
    await add(PLAYLIST)
    expect(store.importSpotify).toHaveBeenCalledExactlyOnceWith(PLAYLIST)
    store.importSongList.mockResolvedValue(true)
    expect(await add('a - b\nc - d', 'Mine')).toBe(true)
    expect(store.importSongList).toHaveBeenCalledExactlyOnceWith('Mine', 'a - b\nc - d', null)
    store.importSpotifyLists.mockImplementation((job: () => unknown) => job())
    await add(TRACKS.join('\n'))
    expect(api.importSpotifyTracks).toHaveBeenCalledExactlyOnceWith('Spotify songs', TRACKS.join('\n'))
    api.nearbyReceive.mockResolvedValue('LG1:abc')
    expect(await add('123456')).toBe(true)
    expect(store.incoming).toBe('LG1:abc')
  })

  it('says it failed, so the text comes back, and forgets an older error', async () => {
    store.importSpotify.mockImplementation(() => void (store.error = 'offline'))
    expect(await add(PLAYLIST)).toBe(false)
    expect(await add('LG1:abc')).toBe(true)
    store.importSongList.mockResolvedValue(false)
    expect(await add('a - b\nc - d')).toBe(false)
    api.nearbyReceive.mockRejectedValue(new Error('No sender'))
    expect(await add('123456')).toBe(false)
    expect(store.error).toContain('No sender')
  })
})
