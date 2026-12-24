import { beforeEach, expect, it, vi } from 'vitest'
import { api, type LibraryTrack } from '../shared/api'
import { usePlayer } from '../features/player/store'
import { RUN } from './shortcuts'

vi.mock('./settings', () => ({ useSettings: Object.assign(() => undefined, { getState: () => ({ settings: {} }), subscribe: () => () => {} }) }))

const song = (server: string): LibraryTrack => ({ id: -7, added: 0, addedAt: null, title: 'T', artist: 'A', album: null, durationMs: null, isrc: null, ids: { server } })
const sent = vi.spyOn(api, 'player')
const commands = () => sent.mock.calls.map(([command]) => command.type)

beforeEach(() => sent.mockReset().mockResolvedValue(undefined as never))

it.each([
  ['a song goes back to its start', 's1:9', true],
  ['a live station has no start to go back to', 'radio:abc', false],
])('Stop: %s', (_, server, seeks) => {
  usePlayer.setState({ list: [song(server)], index: 0, order: [0], playing: true, now: { title: 'T', artist: 'A', trackId: -7, via: 'server', path: 'x' } })
  RUN.stop()
  expect(commands().includes('seek')).toBe(seeks)
})
