import { describe, expect, it } from 'vitest'
import { isListLink, isTextQuery, linkKind, shouldWelcome, songLink, youtubeLink } from './firstRun'

describe('welcome', () => {
  it('shows once, on an empty library only', () => {
    expect(shouldWelcome(false, 0, 0)).toBe(true)
    expect(shouldWelcome(true, 0, 0)).toBe(false)
    // An update to someone with music: never.
    expect(shouldWelcome(false, 1200, 0)).toBe(false)
    expect(shouldWelcome(false, 0, 3)).toBe(false)
  })

  it('tells a playlist link from a song link', () => {
    expect(linkKind('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')).toBe('spotify')
    expect(linkKind('https://open.spotify.com/intl-fr/album/4m2880jivSbbyEGAKfITCa')).toBe('spotify')
    expect(linkKind('https://www.youtube.com/watch?v=5NV6Rdv1a3I')).toBe('youtube')
    expect(linkKind('https://youtu.be/5NV6Rdv1a3I')).toBe('youtube')
    expect(linkKind('https://music.youtube.com/watch?v=5NV6Rdv1a3I')).toBe('youtube')
    // A Spotify song isn't a list; plain words aren't links.
    expect(linkKind('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')).toBe('spotifySong')
    expect(linkKind('daft punk')).toBeNull()
  })

  it('takes a YouTube link typed in search, not words about YouTube', () => {
    for (const text of ['https://www.youtube.com/watch?v=5NV6Rdv1a3I', ' youtu.be/5NV6Rdv1a3I ', 'https://music.youtube.com/watch?v=5NV6Rdv1a3I', 'm.youtube.com/watch?v=5NV6Rdv1a3I']) expect(youtubeLink(text)).toBe(true)
    for (const text of ['youtube rewind 2019', 'best of youtube.com/watch?v=x', 'https://evil.example/youtube.com/watch?v=x', 'https://youtube.com.evil.example/watch?v=x']) expect(youtubeLink(text)).toBe(false)
  })

  it('knows Deezer and Apple Music lists, and what is not one', () => {
    expect(linkKind('https://www.deezer.com/fr/playlist/2477790684?utm_source=deezer')).toBe('deezer')
    expect(linkKind('https://link.deezer.com/s/32Xtqzp0nOOGSbVgBeVpe')).toBe('deezer')
    expect(linkKind('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb')).toBe('apple')
    expect(linkKind('https://music.apple.com/fr/album/in-between-dreams/1440857781')).toBe('apple')
    expect(['spotify', 'deezer', 'apple'].map((k) => isListLink({ spotify: 'https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa', deezer: 'https://deezer.com/album/12', apple: 'https://music.apple.com/us/album/x/12' }[k]!))).toEqual([true, true, true])
    expect(isListLink('https://youtu.be/5NV6Rdv1a3I')).toBe(false)
    // Another host, an artist page, a link inside a sentence: not an import.
    for (const text of ['https://evil.example/deezer.com/playlist/12', 'https://deezer.com.evil.example/playlist/12', 'https://www.deezer.com/fr/artist/27', 'listen https://www.deezer.com/playlist/12 now', 'https://music.apple.com/us/artist/drake/271256', 'https://itunes.apple.com/us/album/x/12']) expect(linkKind(text), text).toBeNull()
  })

  it('knows one Spotify song’s link, alone or in a copied message, and refuses a look-alike or several', () => {
    const song = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=1a2b3c4d5e6f4a7b'
    for (const text of [song, `écoute ça ${song} !`, `<${song}>`, 'open.spotify.com/intl-fr/track/4uLU6hMCjMI75M1A2tKUQC', 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', `${song}
${song}`]) expect(linkKind(text), text).toBe('spotifySong')
    for (const text of ['https://notopen.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'https://evil.example/open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'https://open.spotify.com.evil.example/track/4uLU6hMCjMI75M1A2tKUQC', `https://evil.example/?next=${song}`, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQCx', `${song} https://open.spotify.com/track/3XmwAZpIMNpTJy8faw3ajD`]) expect(linkKind(text), text).toBeNull()
  })

  it('takes any SoundCloud link as one song, Rust saying what isn’t one', () => {
    for (const text of ['https://soundcloud.com/forss/flickermood', ' soundcloud.com/forss/flickermood?si=abc ', 'https://m.soundcloud.com/forss/flickermood', 'https://on.soundcloud.com/7uSHpQx2', 'https://soundcloud.com/forss/sets/soulhack']) expect(linkKind(text), text).toBe('soundcloud')
    expect(isListLink('https://soundcloud.com/forss/flickermood')).toBe(false)
    // Not SoundCloud's host, or a link inside a sentence; a YouTube word in a SoundCloud slug stays SoundCloud's.
    for (const text of ['https://evil.example/soundcloud.com/a/b', 'https://soundcloud.com.evil.example/a/b', 'hear soundcloud.com/forss/flickermood']) expect(linkKind(text), text).toBeNull()
    expect(linkKind('https://soundcloud.com/someone/youtube-remix')).toBe('soundcloud')
  })
})

it('never takes a pasted link for a text query', () => {
  for (const link of ['https://youtu.be/dQw4w9WgXcQ', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=x', ' youtube.com/watch?v=dQw4w9WgXcQ ', 'https://soundcloud.com/artist/song']) {
    expect([songLink(link), isTextQuery(link)], link).toEqual([true, false])
  }
  expect([songLink('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=a'), isTextQuery('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=a')]).toEqual([true, false])
  expect([songLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), isTextQuery('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')]).toEqual([false, false])
  for (const words of ['youtube rewind', 'dQw4w9WgXcQ', '']) expect([songLink(words), isTextQuery(words)], words).toEqual([false, true])
})
