import { describe, expect, it, vi } from 'vitest'
import { api } from '../../shared/api'
import { lookUpSong } from './spotifySong'

const song = { title: 'Song', artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: 'video' } }

describe('a pasted Spotify song link', () => {
  it('is looked up once: asking again makes no call, a failure is not kept', async () => {
    const call = vi.spyOn(api, 'spotifySong').mockRejectedValueOnce('YouTube: Too Many Requests').mockResolvedValue(song)
    await expect(lookUpSong('spotify:track:one')).rejects.toBe('YouTube: Too Many Requests')
    expect(await lookUpSong('spotify:track:one')).toEqual(song)
    expect(await lookUpSong('spotify:track:one')).toEqual(song)
    expect(call).toHaveBeenCalledTimes(2)
  })
})
