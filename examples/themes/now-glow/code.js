// Now Glow: a column beside the page with the cover, the song, its progress and the line being sung, and a
// glow on the player bar that follows the music. Theme API 1; asks player:read and lyrics:read.

let playing = false

function showSong(state) {
  playing = state.playing
  theme.classes('playerBar', playing ? ['now-glow-on'] : [])
  if (!state.track) {
    theme.slot('now', [{ type: 'heading', text: 'Nothing plays' }])
    return
  }
  theme.slot('now', [
    { type: 'art', size: 220 },
    { type: 'heading', text: state.track.title },
    { type: 'text', text: state.track.artist, muted: true },
    { type: 'progress' },
    { type: 'divider' },
    { type: 'lyrics' },
  ])
}

// The glow breathes with the song: brighter at its start, softer towards its end.
theme.on('position', ({ positionMs, durationMs }) => {
  if (!playing || !durationMs) return
  const left = 1 - positionMs / durationMs
  theme.vars({ '--now-glow': (0.25 + 0.5 * left).toFixed(2) })
})

theme.on('state', showSong)
theme.on('scheme', ({ dark }) => theme.vars({ '--now-glow-ink': dark ? '#7cb8ff' : '#1d6fd1' }))

theme.style(`
  .now-glow-on { box-shadow: 0 -8px 32px -8px color-mix(in srgb, var(--now-glow-ink, #7cb8ff) calc(var(--now-glow, 0.4) * 100%), transparent); }
`)
theme.layout({ v: 1, regions: { right: ['theme:now'] } })
theme.player.state().then(showSong)
