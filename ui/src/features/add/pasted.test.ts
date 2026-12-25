import { describe, expect, it } from 'vitest'
import { spotifyTracks } from './pasted'

describe('spotifyTracks', () => {
  it('counts the links Spotify copies, each once, not titles or lists', () => {
    expect(spotifyTracks('https://open.spotify.com/track/0DiWol3AO6WpXZgp0goxAV?si=1\nhttps://open.spotify.com/track/3XmwAZpIMNpTJy8faw3ajD')).toBe(2)
    expect(spotifyTracks('https://open.spotify.com/intl-fr/track/0DiWol3AO6WpXZgp0goxAV\nspotify:track:0DiWol3AO6WpXZgp0goxAV')).toBe(1)
    expect(spotifyTracks('Daft Punk - One More Time')).toBe(0)
    expect(spotifyTracks('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toBe(0)
  })
})
