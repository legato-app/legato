import { beforeEach, expect, it, vi } from 'vitest'
import type { CastDevice, LibraryTrack } from '../../shared/api'
import { controlCast, setCastVolume, startCast } from './castStore'
import { useCasting } from './casting'

const calls = vi.hoisted(() => ({ play: vi.fn(), control: vi.fn(), status: vi.fn(), volume: vi.fn() }))
vi.mock('../../shared/api', () => ({ api: { castPlay: calls.play, castControl: calls.control, castStatus: calls.status, castVolume: calls.volume } }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ tracks: [], notify: vi.fn() }) } }))
vi.mock('../../shared/errors', () => ({ explain: () => ({ text: '' }) }))
vi.mock('../../shared/i18n/i18n', () => ({ tr: (text: string) => text }))
vi.mock('./sleep', () => ({ useSleep: { getState: () => ({ ends: null }) }, stopSleep: vi.fn(), albumEndsHere: () => false }))
vi.mock('./sources', () => ({ castable: () => true }))
vi.mock('./store', () => ({ usePlayer: { getState: () => ({ playing: false, pauseNow: vi.fn() }) }, passOver: () => false }))

const speaker = (id: string): CastDevice => ({ id, name: id })
const song = { id: 1, title: 'Song', artist: 'Artist' } as LibraryTrack

/** A call that answers when told to. */
const held = () => {
  let answer = () => {}
  const promise = new Promise<void>((done) => (answer = done))
  return { promise, answer }
}

const stops = () => calls.control.mock.calls.filter(([, action]) => action === 'stop').map(([id]) => id)

beforeEach(async () => {
  calls.control.mockResolvedValue(undefined)
  await controlCast('stop')
  vi.clearAllMocks()
  calls.play.mockResolvedValue(undefined)
  calls.control.mockResolvedValue(undefined)
  calls.volume.mockResolvedValue(undefined)
})

it('sends a stop pressed while the song was starting again once it has', async () => {
  await startCast(speaker('a'), song, 0)
  const start = held()
  calls.play.mockReturnValueOnce(start.promise)
  const next = startCast(speaker('a'), song, 0)
  await controlCast('stop')
  expect(stops()).toEqual(['a'])
  start.answer()
  await next
  expect(stops()).toEqual(['a', 'a'])
  expect(useCasting.getState().device).toBeNull()
})

it('stops a first speaker still starting when a second is picked', async () => {
  const start = held()
  calls.play.mockReturnValueOnce(start.promise)
  const first = startCast(speaker('a'), song, 0)
  await startCast(speaker('b'), song, 0)
  start.answer()
  await first
  expect(stops()).toEqual(['a'])
  expect(useCasting.getState().device?.id).toBe('b')
})

it('stops the speaker playing when another is picked, not the same one asked again', async () => {
  await startCast(speaker('a'), song, 0)
  await startCast(speaker('a'), song, 0)
  expect(stops()).toEqual([])
  await startCast(speaker('b'), song, 0)
  expect(stops()).toEqual(['a'])
})

it('sends the first and the last of the volumes moved to while one is on its way', async () => {
  await startCast(speaker('a'), song, 0)
  useCasting.setState({ status: { state: 'PLAYING', positionMs: 0, durationMs: null, volume: 10 } })
  const send = held()
  calls.volume.mockReturnValueOnce(send.promise)
  const first = setCastVolume(20)
  await setCastVolume(30)
  await setCastVolume(40)
  send.answer()
  await first
  expect(calls.volume.mock.calls.map(([, level]) => level)).toEqual([20, 40])
  expect(useCasting.getState().status?.volume).toBe(40)
})
