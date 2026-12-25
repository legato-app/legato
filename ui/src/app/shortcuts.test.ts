import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, type LibraryTrack } from '../shared/api'
import { usePlayer } from '../features/player/store'
import { ownsSpace, RUN } from './shortcuts'

vi.mock('./settings', () => ({ useSettings: Object.assign(() => undefined, { getState: () => ({ settings: {} }), subscribe: () => () => {} }) }))

const song = (server: string): LibraryTrack => ({ id: -7, added: 0, addedAt: null, title: 'T', artist: 'A', album: null, durationMs: null, isrc: null, ids: { server } })
const sent = vi.spyOn(api, 'player')
const commands = () => sent.mock.calls.map(([command]) => command.type)

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => sent.mockReset().mockResolvedValue(undefined as never))

it.each([
  ['a song goes back to its start', 's1:9', true],
  ['a live station has no start to go back to', 'radio:abc', false],
])('Stop: %s', (_, server, seeks) => {
  usePlayer.setState({ list: [song(server)], index: 0, order: [0], playing: true, now: { title: 'T', artist: 'A', trackId: -7, via: 'server', path: 'x' } })
  RUN.stop()
  expect(commands().includes('seek')).toBe(seeks)
})

it('Space presses a button reached by keyboard; on a search result it still pauses', () => {
  class Element {
    constructor(private is: string[]) {}
    matches = (selector: string) => selector.split(', ').some((one) => this.is.includes(one))
    closest = () => null
  }
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('document', { body: null })
  const owns = (...is: string[]) => ownsSpace(new Element(is) as unknown as EventTarget)
  expect([owns(':focus-visible'), owns(':focus-visible', '[data-space-pauses]'), owns(':focus-visible', '[data-list]'), owns()]).toEqual([true, false, false, false])
})
