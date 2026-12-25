import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RoomEvent, RoomFind, RoomNow, RoomSong, RoomStatus } from '../../shared/api'

const told = vi.hoisted(() => ({ room: null as unknown as (event: unknown) => void }))
const api = vi.hoisted(() => ({ roomStatus: vi.fn(), roomResolve: vi.fn(), onRoom: vi.fn((cb: (event: unknown) => void) => ((told.room = cb), Promise.resolve(() => {}))) }))
vi.mock('../../shared/api', async (real) => ({ ...(await real<object>()), api: new Proxy(api, { get: (calls, name) => calls[name as keyof typeof calls] ?? (() => Promise.reject(new Error('no Tauri here'))) }) }))

const song = (n: number): RoomSong => ({ title: `Song ${n}`, artist: 'Band', album: null, durationMs: 200_000, isrc: null, youtube: `video${n}`, art: null })
const now = (n: number, playing: boolean): RoomNow => ({ song: song(n), positionMs: 0, playing, at: Date.now(), seq: n })
const says = (event: RoomEvent) => told.room(event)
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const find = (n: number): RoomFind => ({ kind: 'track', track: { title: `Song ${n}`, artist: 'Band', album: null, durationMs: 200_000, isrc: null, ids: { youtube: `video${n}` } } })

let stop: () => void
let answer: (found: RoomFind) => void
let player: typeof import('../player/store').usePlayer.getState
let room: typeof import('./room').useRoom
/** The room's first song plays here, its next one is being looked for. */
beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  api.roomStatus.mockResolvedValue({ role: 'listener', now: now(1, true), next: [] } as unknown as RoomStatus)
  api.roomResolve.mockImplementation((s: RoomSong) => (s.title === 'Song 1' ? Promise.resolve(find(1)) : new Promise((done) => (answer = done))))
  const { usePlayer } = await import('../player/store')
  const { startRooms } = await import('./rooms')
  player = usePlayer.getState
  room = (await import('./room')).useRoom
  stop = startRooms()
  await wait(100)
  player().onYoutube({ state: 1, time: 0 })
  says({ kind: 'now', now: now(2, true) })
  await wait(100)
  expect(player()).toMatchObject({ playing: true, now: { youtubeId: 'video1' } })
})
afterEach(() => {
  stop()
  room.setState({ status: null })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('a listener’s pause while the room’s next song is looked for holds: it loads, and waits for Catch up', async () => {
  player().toggle()
  answer(find(2))
  await wait(3_000)
  expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video2' } })
  expect(room.getState().own).toBe(true)
  const { catchUp } = await import('./rooms')
  catchUp()
  expect(player().playing).toBe(true)
})

it('the host’s pause meanwhile holds too, and their Play starts it', async () => {
  says({ kind: 'now', now: now(2, false) })
  answer(find(2))
  await wait(0)
  expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video2' } })
  await wait(6_000)
  says({ kind: 'now', now: now(2, true) })
  expect(player().playing).toBe(true)
  expect(room.getState().own).toBe(false)
})

it('a room song nothing answered for is asked again when it comes back, one searched in vain is not', async () => {
  const asked = () => api.roomResolve.mock.calls.filter(([s]) => (s as RoomSong).title === 'Song 2').length
  const comesBack = async () => {
    says({ kind: 'now', now: { ...now(1, true), seq: 3 } })
    await wait(3_000)
    says({ kind: 'now', now: { ...now(2, true), seq: 4 } })
    await wait(100)
  }
  answer({ kind: 'later' })
  await wait(100)
  expect(room.getState().missing).toBe('Song 2')
  expect(asked()).toBe(1)
  api.roomResolve.mockRejectedValueOnce(new Error('no answer'))
  await comesBack()
  expect(asked()).toBe(2)
  await comesBack()
  expect(asked()).toBe(3)
  answer({ kind: 'missing' })
  await wait(100)
  await comesBack()
  expect(asked()).toBe(3)
})
