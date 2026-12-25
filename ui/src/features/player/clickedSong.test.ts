import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RUN } from '../../app/shortcuts'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type PlayerStatus } from '../../shared/api'
import { lastRun } from './engineForTests'
import { NO_FADE } from './fade'
import { onListenEnd } from './listens'
import { startMedia } from './media'
import { usePlayer } from './store'

const heard = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>())
vi.mock('@tauri-apps/api/event', () => ({ listen: (name: string, told: (event: { payload: unknown }) => void) => (heard.set(name, told), Promise.resolve(() => {})) }))
vi.mock('../../app/settings', () => ({ useSettings: Object.assign(() => undefined, { getState: () => ({ settings: {} }), subscribe: () => () => {} }) }))

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: 200_000, isrc: null, ids: { local: `C:/music/${id}.flac` } })
const player = usePlayer.getState
const settle = () => new Promise((resolve) => setTimeout(resolve))
/** The engine's word: song `id` of run `run` is at `positionMs`. */
const engineSays = (run: number, id: number, positionMs: number) => player().onLocal({ run, path: `C:/music/${id}.flac`, positionMs, durationMs: 200_000, paused: false, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null } satisfies PlayerStatus)

const rate = vi.fn(async () => {})
const editPlaylist = vi.fn(async () => null)
const scrobbled: number[] = []
let stops: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'recordPlay').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'mediaUpdate').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'syncDirections').mockResolvedValue({} as never)
  useStore.setState({ tracks: [1, 2, 3].map(song), notify: vi.fn(() => 0), refreshChanged: vi.fn(async () => {}), rate, editPlaylist })
  usePlayer.setState({ repeat: 'off', shuffle: false, skipLong: 0, fade: NO_FADE })
  stops = [startMedia(), onListenEnd((play) => scrobbled.push(play.trackId))]
})
afterEach(() => {
  for (const stop of stops) stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('a song clicked, the late word of the one before after it: the like, the rating, the listen, the scrobble and the media panel are the clicked song’s', async () => {
  player().playTracks([1, 2, 3].map(song), 2)
  await settle()
  const before = lastRun()
  engineSays(before, 3, 90_000)
  void player().playAt(0)
  await settle()
  engineSays(before, 3, 90_250)

  expect(vi.mocked(api.mediaUpdate).mock.lastCall?.slice(0, 2)).toEqual([expect.objectContaining({ title: 'Song 1' }), 1])
  RUN.rate3()
  expect(rate.mock.calls).toEqual([[1, 6, true]])
  heard.get('media-key')!({ payload: 'like' })
  await vi.waitFor(() => expect(editPlaylist.mock.calls).toEqual([[{ type: 'like', trackIds: [1] }]]))

  for (const at of [0, 1_000, 2_000, 3_000]) engineSays(lastRun(), 1, at)
  void player().playAt(1)
  expect(vi.mocked(api.recordPlay).mock.calls.map(([play]) => play)).toEqual([expect.objectContaining({ trackId: 1, listenedMs: 3_000 })])
  expect(scrobbled).toEqual([1])
})
