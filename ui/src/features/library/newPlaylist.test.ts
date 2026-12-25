import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const askText = vi.hoisted(() => vi.fn())
vi.mock('../../shared/ui/Ask', () => ({ askText }))

import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { newYoutubePlaylist } from './newPlaylist'

const before = useStore.getState()
const go = vi.fn()
beforeEach(() => useStore.setState({ go, refreshChanged: () => Promise.resolve() } as never))
afterEach(() => {
  useStore.setState(before, true)
  vi.restoreAllMocks()
  go.mockReset()
})
const said = () => useStore.getState().toasts.map((toast) => [toast.kind, toast.text])

it('says the playlist is being made until YouTube Music answers, and opens it', async () => {
  askText.mockResolvedValue('Night drive')
  let answer!: (made: { id: number; leftOut: number }) => void
  const create = vi.spyOn(api, 'ytmPlaylistCreate').mockReturnValue(new Promise((done) => (answer = done)))
  const made = newYoutubePlaylist(() => [1, 2])
  await vi.waitFor(() => expect(create).toHaveBeenCalledWith('Night drive', [1, 2]))
  expect(said()).toEqual([['info', 'Making “Night drive” on YouTube Music…']])
  answer({ id: 7, leftOut: 1 })
  await made
  expect(said()).toEqual([['ok', '“Night drive” is on YouTube Music, private · 1 song has no YouTube version: left out']])
  expect(go).toHaveBeenCalledWith({ name: 'playlist', id: 7 })
  expect(create).toHaveBeenCalledOnce()
})

it('a refusal is said, once, and nothing opens', async () => {
  askText.mockResolvedValue('Night drive')
  const create = vi.spyOn(api, 'ytmPlaylistCreate').mockRejectedValue('YouTube Music refused to make the playlist')
  await newYoutubePlaylist()
  expect(said()).toEqual([['error', 'YouTube Music: This change was refused']])
  expect(go).not.toHaveBeenCalled()
  expect(create).toHaveBeenCalledOnce()
})

it('a name YouTube Music would not take is said while it is typed', async () => {
  askText.mockResolvedValue(null)
  await newYoutubePlaylist()
  const { wrong } = askText.mock.lastCall![0]
  expect(wrong('Night drive 🚗')).toBeUndefined()
  for (const name of ['a < b', 'a'.repeat(101)]) expect(wrong(name)).toMatch(/1 to 100/)
})
