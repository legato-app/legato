import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { inFull, playWhenReady } from './playWhenReady'
import { usePlayer } from './store'

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
const settle = () => new Promise((done) => setTimeout(done))
/** Songs that come when told to. */
function slow() {
  let land: (songs: LibraryTrack[]) => void = () => {}
  let fail: (error: unknown) => void = () => {}
  const songs = new Promise<LibraryTrack[]>((done, refuse) => ([land, fail] = [done, refuse]))
  return { songs, land, fail }
}
const playing = () => usePlayer.getState().now?.trackId
const notify = vi.fn(() => 0)

beforeEach(() => {
  notify.mockClear()
  useStore.setState({ notify, tracks: [] })
  usePlayer.setState({ list: [], order: [], index: 0, now: undefined })
})
afterEach(() => vi.restoreAllMocks())

it('plays the songs once they are here, a song added to the queue meanwhile or not', async () => {
  usePlayer.getState().playTracks([song(1)], 0)
  const card = slow()
  void playWhenReady(card.songs)
  usePlayer.getState().enqueue([song(2)], false)
  card.land([song(10), song(11)])
  await settle()
  expect(playing()).toBe(10)
})

it('leaves alone what was played since', async () => {
  const card = slow()
  void playWhenReady(card.songs)
  usePlayer.getState().playTracks([song(1)], 0)
  card.land([song(10)])
  await settle()
  expect(playing()).toBe(1)
})

it('two asks answered in reverse order: the last one asked plays', async () => {
  const [first, second] = [slow(), slow()]
  void playWhenReady(first.songs)
  void playWhenReady(second.songs)
  second.land([song(20)])
  await settle()
  first.land([song(10)])
  await settle()
  expect(playing()).toBe(20)
})

it('says a failure, and an empty list plays nothing', async () => {
  const card = slow()
  void playWhenReady(card.songs)
  card.fail('offline')
  await settle()
  expect(notify).toHaveBeenCalledWith('offline', { kind: 'error' })
  const play = vi.fn()
  await playWhenReady(Promise.resolve([]), play)
  expect(play).not.toHaveBeenCalled()
})

it('a catalog song plays its full version, or as it is when none is found', async () => {
  const track = { title: 'A', artist: 'B', album: null, durationMs: null, isrc: null, ids: { apple: '1' } }
  vi.spyOn(api, 'resolveTrack').mockResolvedValueOnce({ ...track, ids: { apple: '1', youtube: 'full' } }).mockRejectedValueOnce('none')
  expect((await inFull(track)).ids.youtube).toBe('full')
  expect((await inFull(track)).ids).toEqual({ apple: '1' })
})
