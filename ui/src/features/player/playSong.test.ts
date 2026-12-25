import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import type { LibraryTrack } from '../../shared/api'
import { similarForQueue } from './radio'
import { playSong } from './playSong'
import { usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { hideExplicit: false, blockedArtists: [], similarVariety: 'balanced' } }) } }))
const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
const like = [song(901), song(902)]
vi.mock('./radio', async (original) => ({ ...(await original<typeof import('./radio')>()), similarForQueue: vi.fn(async () => like) }))

const matches = [1, 2, 3, 4].map(song)
const settle = () => new Promise((resolve) => setTimeout(resolve))
const queued = () => usePlayer.getState().list.map((t) => t.id)
const typed = (query: string) => useStore.setState({ view: { name: 'playlist', id: 7 }, scoped: true, query })

describe('one song played from a list', () => {
  beforeEach(() => {
    vi.mocked(similarForQueue).mockReset().mockResolvedValue(like)
    usePlayer.setState({ shuffle: false, repeat: 'off' })
    useStore.setState({ search: null })
    typed('')
  })

  it('found by words: it plays at once, then songs like it, never the other matches', async () => {
    typed('song')
    const done = playSong(matches, 1)
    expect(usePlayer.getState().now?.trackId).toBe(2)
    expect(queued()).toEqual([2])
    await done
    expect(queued()).toEqual([2, 901, 902])
    expect(usePlayer.getState()).toMatchObject({ fromKind: 'radio', from: 'Song 2 radio', added: [] })
  })

  it('no words: the list goes on, and nothing is asked', async () => {
    await playSong(matches, 1)
    expect(queued()).toEqual([1, 2, 3, 4])
    // Criteria narrow the list, they name no song.
    typed('artist:band year:>2015')
    await playSong(matches, 1)
    expect(queued()).toEqual([1, 2, 3, 4])
    expect(similarForQueue).not.toHaveBeenCalled()
  })

  it('the Search page by what was searched, the top bar by what it was given; text left in the bar on another page counts for nothing', async () => {
    useStore.setState({ view: { name: 'search' }, search: { q: 'song', n: 1 }, query: '' })
    await playSong(matches, 0)
    expect(queued()).toEqual([1, 901, 902])
    useStore.setState({ view: { name: 'home' }, query: 'song' })
    await playSong(matches, 0)
    expect(queued()).toEqual([1, 2, 3, 4])
    await playSong(matches, 2, { text: 'song' })
    expect(queued()).toEqual([3, 901, 902])
  })

  it('nothing like it, or an error: the song alone, no notice', async () => {
    typed('song')
    const notify = vi.spyOn(useStore.getState(), 'notify')
    vi.mocked(similarForQueue).mockResolvedValueOnce([])
    await playSong(matches, 0)
    expect(queued()).toEqual([1])
    vi.mocked(similarForQueue).mockRejectedValueOnce(new Error('offline'))
    await playSong(matches, 0)
    expect(queued()).toEqual([1])
    expect(notify).not.toHaveBeenCalled()
  })

  it('a late answer leaves a queue changed meanwhile alone', async () => {
    typed('song')
    const first = playSong(matches, 0)
    usePlayer.getState().enqueue([song(50)], true)
    await first
    expect(queued()).toEqual([1, 50])
    const second = playSong(matches, 0)
    usePlayer.getState().playTracks([song(60), song(61)], 0)
    await second
    await settle()
    expect(queued()).toEqual([60, 61])
  })
})
