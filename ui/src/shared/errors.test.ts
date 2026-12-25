import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { explain, plainKind, rawOf } from './errors'

describe('explain', () => {
  it('says what a network failure means, the raw error kept as detail', () => {
    const raw = 'error sending request for url (https://music.youtube.com/youtubei/v1/search?prettyPrint=false): error trying to connect: dns error: No such host is known. (os error 11001)'
    expect(explain(raw)).toEqual({ text: 'No internet connection: check your network, then try again.', detail: raw })
    expect(explain('YouTube Music: error sending request for url (https://x): operation timed out').text).toBe('YouTube Music: The service took too long to answer: try again in a moment.')
    expect(explain('YouTube Music refused a moment ago: asked again in a few minutes').text).toBe('YouTube Music: Too many requests for now: wait a few minutes, then try again.')
    expect(explain('YouTube Music search → 429 Too Many Requests').text).toBe('YouTube Music: Too many requests for now: wait a few minutes, then try again.')
    expect(explain('Spotify → 503 Service Unavailable').text).toBe('Spotify: The service is having trouble right now: try again later.')
    expect(explain(new Error('Failed to fetch')).text).toBe('No internet connection: check your network, then try again.')
  })

  it('says Google’s Sorry page in plain words, not its HTML', () => {
    expect(explain('YouTube Music search → 403 Forbidden <html><head><title>Sorry...</title>').text).toBe('YouTube Music: Too many requests for now: wait a few minutes, then try again.')
  })

  it('leaves the app’s own words alone', () => {
    expect(explain('Spotify: sync direction is Off').text).toBe('Spotify: Sync direction is Off: nothing comes in (Settings › Accounts)')
    expect(explain('Sign in to YouTube Music first (Settings › Accounts)')).toEqual({ text: 'Sign in to YouTube Music first (Settings › Accounts)' })
    expect(explain(new Error('Playlist not found'))).toEqual({ text: 'Playlist not found' })
    // A song title with a number in it isn't a status code.
    expect(explain('Couldn’t add “4290 Days”')).toEqual({ text: 'Couldn’t add “4290 Days”' })
  })

  it('says your music server’s failures before the generic network words', () => {
    expect(explain("Your music server doesn't answer (timed out)").text).toBe('Your music server doesn’t answer: check that it’s on and that its address is right')
    expect(explain('Your music server refused the sign-in (HTTP 401)').text).toBe('Your music server refused the sign-in: check the user and the password')
    expect(explain("Your music server's certificate isn't trusted (a self-signed one?): … (invalid peer certificate)").text).toMatch(/^Your music server’s certificate isn’t trusted/)
    expect(explain('Your music server stopped sending this song (timed out)').text).toBe('Your music server stopped sending this song: check your network, then play it again')
    expect(explain("Your music server doesn't have this item (Song not found)").text).toBe('Your music server no longer has this song: sync it again in Settings › Accounts')
    expect(explain('Your music server says it has no songs at all: the ones here are kept').text).toMatch(/^Your music server says it has no songs any more/)
    expect(explain('Your music server says one of its libraries has no songs: the ones here are kept').text).toMatch(/^One of your Plex libraries/)
    expect(explain("This file's letters can't be read for sure: save it as UTF-8, then import it again").text).toMatch(/^This file’s letters can’t be read for sure/)
    expect(explain('Music server: sync direction is Off (Settings › Accounts)').text).toBe('Sync direction is Off: nothing comes in (Settings › Accounts)')
  })

  it('says what works instead of a private Spotify playlist', () => {
    expect(explain("This Spotify playlist is private or doesn't exist").text).toBe("This Spotify playlist is private or doesn't exist: private playlists and Liked Songs come in with Add music › Spotify")
    expect(explain("This Spotify album is private or doesn't exist").text).toBe("This Spotify album was removed, or isn't available in your country")
  })

  it('has words for what a change on a YouTube Music account can answer', () => {
    // As Rust says it: whether the playlist was made is unknown, whatever the network's own words after it.
    expect(explain('YouTube Music gave no clear answer: the playlist may have been made: YouTube Music playlist/create → 503 Service Unavailable').text).toBe('YouTube Music: No clear answer: the playlist may have been made. Look there, or sync, before trying again.')
    const rust = ['crates/connectors/src/ytmusic.rs', 'crates/connectors/src/ytmusic/playlist_edit.rs', 'crates/connectors/src/ytmusic/follow.rs', 'src-tauri/src/ytm_accounts.rs', 'src-tauri/src/ytm_browse.rs', 'src-tauri/src/ytm_playlist.rs', 'src-tauri/src/ytm_follow.rs'].map((file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').split('#[cfg(test)]')[0]).join('')
    const said = [...rust.matchAll(/"((?:YouTube Music (?:gave no|refused to (?:make|change)|doesn't show|didn't say)|The YouTube Music account changed|That Google account|Changes made here|Done on YouTube|A YouTube Music playlist holds)[^"]*)"/g)].map((match) => match[1])
    expect(new Set(said).size).toBeGreaterThanOrEqual(11)
    expect(said.filter((text) => explain(text).detail === undefined)).toEqual([])
  })

  it('changes nothing the second time', () => {
    for (const raw of ['dns error', 'timed out', '429 Too Many Requests', 'YouTube → 502 Bad Gateway']) {
      const once = explain(raw).text
      expect(explain(once).text).toBe(once)
    }
  })
})

describe('pairing two devices, sending files to one', () => {
  const rust = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')
  const unsaid = (texts: string[]) => texts.filter((text) => explain(text).detail === undefined)

  it('has words for every refusal the shell writes itself', () => {
    const said = ['src-tauri/src/devices.rs', 'src-tauri/src/filesend.rs'].flatMap((file) => [...rust(file).matchAll(/(?:Err(?:::<[^>]*, String>)?|ok_or|String::from)\("([^"]+)"/g)].map((m) => m[1]))
    expect(said.length).toBeGreaterThan(14)
    expect(unsaid(said)).toEqual([])
  })

  it('has words for what the wire and the sync under them say, as Rust writes it', () => {
    const texts: [string, string[]][] = [
      ['crates/connectors/src/devices.rs', ['Wrong code', 'The other device said no', 'The other device stopped answering', 'Unreachable', 'Another device answers there', 'Another device', 'No device is showing a code on this network', 'Not on this network', "Can't use the local network", 'Bad intro', 'No ack', 'Handshake failed']],
      ['crates/connectors/src/nearby.rs', ['Frame too big']],
      ['crates/connectors/src/files.rs', ['The connection was cut', 'Not on the same local link', 'Bad frame', 'Bad reply', 'Bad first message']],
      ['crates/core/src/syncmode.rs', ['This device syncs another profile: nothing was merged', 'Sync file from a newer version of the app: update this PC', 'Damaged sync data', 'Enter the sync password on this PC', 'This sync folder had a password', "The sync folder's sync.json can't be read"]],
      ['src-tauri/src/syncmode.rs', ['Only the first profile pairs with other devices for now']],
    ]
    for (const [file, said] of texts) expect(said.filter((text) => !rust(file).includes(`"${text}`))).toEqual([])
    expect(unsaid(texts.flatMap(([, said]) => said))).toEqual([])
  })

  // The shell's `err()` writes an error with its causes ("{:#}"): the log keeps them, the screen never shows them.
  it('shows no system words when the shell gives the cause too', () => {
    const cause = 'Connection refused (os error 111)'
    for (const text of ['The other device stopped answering', 'Unreachable', "Can't use the local network", 'Bad intro', 'Damaged sync data']) {
      const said = explain(`${text}: ${cause}`)
      expect(said).toEqual({ text: explain(text).text, detail: `${text}: ${cause}` })
      expect(said.text).not.toContain('os error')
    }
  })

  it('says a room that doesn’t answer as a room, never as a device to pair', () => {
    for (const text of ['No answer', 'No answer: unexpected end of file', 'No answer: Handshake failed: x', 'Not a room']) expect(explain(text).text).toBe('No answer from the room. Is it still open?')
  })

  it('tells a code tried too often here from a room shut for it, and leaves the unknown as it is', () => {
    expect(explain('Too many wrong codes: start again').text).toBe('Too many wrong codes: start again')
    expect(explain('Too many wrong codes').text).toBe('Too many requests for now: wait a few minutes, then try again.')
    expect(explain('The relay refused: too many rooms').text).toBe('The relay refused this room. Try again later.')
    expect(explain('Something new')).toEqual({ text: 'Something new' })
  })
})

describe('plainKind', () => {
  it('words a known failure in English, service first, whatever the interface speaks', () => {
    expect(plainKind('Spotify → 503 Service Unavailable')).toBe('Spotify: The service is having trouble right now: try again later.')
    expect(plainKind(new Error('Failed to fetch'))).toBe('No internet connection: check your network, then try again.')
  })

  it('has nothing to say about any other text', () => {
    expect(plainKind('Playlist not found')).toBeUndefined()
    expect(rawOf(new Error('Error: Playlist not found'))).toBe('Playlist not found')
  })
})

it('words an unsigned server thrown by the interface itself', () => {
  expect(explain(String(new Error('Your music server isn’t signed in'))).text).toBe('Your music server isn’t signed in: sign in again in Settings › Accounts')
})
