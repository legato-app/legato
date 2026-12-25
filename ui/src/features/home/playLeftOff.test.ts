import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { holdControls, usePlayer } from '../player/store'
import type { LeftOff } from './leftOff'
import { playLeftOff, songInPlayer } from './playLeftOff'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => path, invoke: vi.fn(async () => undefined) }))

const song = (id: number): LibraryTrack => ({ id, added: id, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: 200_000, isrc: null, ids: { youtube: `video${id}` } })
const songs = [song(1), song(2), song(3)]
const session: LeftOff = { songs, at: 1, ms: 60_000, name: 'Harbour', saved: { list: songs, index: 1, order: [0, 1, 2], shuffle: false, repeat: 'off', positionMs: 60_000, paused: true, from: 'Harbour', fromKind: 'album' } }

beforeEach(() => {
  usePlayer.setState({ now: undefined, list: [], from: undefined, fromKind: undefined, fromId: undefined, playing: false })
  return () => holdControls(null)
})

it('the last session plays from its place, though another song was started since Home opened', () => {
  usePlayer.getState().playTracks([song(9)], 0)
  playLeftOff(session)
  expect(usePlayer.getState()).toMatchObject({ now: { trackId: 2 }, positionMs: 60_000, playing: true, from: 'Harbour' })
})

it('a room keeps its song', () => {
  usePlayer.getState().playTracks([song(9)], 0)
  const said = vi.fn()
  holdControls(said)
  playLeftOff(session)
  expect(said).toHaveBeenCalledOnce()
  expect(usePlayer.getState().now?.trackId).toBe(9)
})

it('its queue is still the one playing at the next song, not once the same song plays from elsewhere', () => {
  playLeftOff(session)
  void usePlayer.getState().playAt(2)
  expect(songInPlayer(session, usePlayer.getState())).toBe(3)
  usePlayer.setState({ from: 'Songs', fromKind: 'songs' })
  expect(songInPlayer(session, usePlayer.getState())).toBeUndefined()
})
