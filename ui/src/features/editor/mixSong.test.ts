import { describe, expect, it } from 'vitest'
import { mixSong } from './mixSong'

describe('mixSong', () => {
  it('names the video of a song playing from YouTube', () => {
    expect(mixSong({ via: 'youtube', youtubeId: 'dQw4w9WgXcQ', trackId: 3 })).toEqual({ video: 'dQw4w9WgXcQ' })
  })

  it('carries the file of a library song playing from this PC', () => {
    expect(mixSong({ via: 'local', path: '/music/a.flac', trackId: 3, youtubeId: 'dQw4w9WgXcQ' })).toEqual({ audio: '/music/a.flac' })
  })

  it('makes none for a server’s song, a preview, or a dropped file outside the library', () => {
    expect(mixSong({ via: 'server', path: 'server://x', trackId: 3 })).toBeNull()
    expect(mixSong({ via: 'preview', trackId: 3 })).toBeNull()
    expect(mixSong({ via: 'local', path: '/tmp/dropped.mp3' })).toBeNull()
    expect(mixSong({ via: 'local', path: '/cache/remix/ab.mp3', trackId: -2 })).toBeNull()
    expect(mixSong(undefined)).toBeNull()
  })
})
