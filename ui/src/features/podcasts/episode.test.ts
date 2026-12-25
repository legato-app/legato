import { describe, expect, it } from 'vitest'
import type { PodcastFeed } from '../../shared/api'
import { episodeDate, episodeQueue, episodeTrack } from './episode'

const show: PodcastFeed = {
  url: 'https://feed.example/rss',
  title: 'Night',
  author: '',
  image: '',
  episodes: [
    { id: 'b', title: 'Two', url: 'https://cdn.example/2.mp3', durationMs: 60_000, published: '' },
    { id: 'a', title: 'One', url: 'https://cdn.example/1.mp3', durationMs: null, published: '' },
  ],
}

describe('podcast episodes', () => {
  it('an episode plays by its audio address, under the show name', () => {
    const t = episodeTrack(show, show.episodes[0])
    expect([t.title, t.artist, t.durationMs, t.ids.server]).toEqual(['Two', 'Night', 60_000, 'podcast:https://cdn.example/2.mp3'])
  })
  it('the queue is the show, started at the chosen episode', () => {
    const q = episodeQueue(show, show.episodes[1])
    expect([q.tracks.length, q.index]).toEqual([2, 1])
    expect(episodeQueue(show, { ...show.episodes[0], id: 'zz' }).index).toBe(0)
  })
  it('a date reads in the interface’s language, or as the feed wrote it', () => {
    expect(episodeDate('Mon, 02 Nov 2026 12:00:00 GMT', 'fr')).toBe('2 nov. 2026')
    for (const zone of ['GMT', '+1300', '-1100', 'CEST', 'Z', '']) for (const time of ['00:00:00', '23:59']) expect(episodeDate(`Mon, 02 Nov 2026 ${time} ${zone}`, 'fr'), `${time} ${zone}`).toBe('2 nov. 2026')
    expect([episodeDate('last Tuesday-ish', 'fr'), episodeDate('', 'fr')]).toEqual(['last Tuesday-ish', ''])
  })
})
