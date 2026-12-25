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
    expect(explain(new Error('24 themes at most: remove one first.'))).toEqual({ text: '24 themes at most: remove one first.' })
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
  it('speaks of a device, not of a PC, when the sync folder is the trouble: a phone shows it too', () => {
    for (const raw of ['Enter the sync password on this PC', 'This sync folder had a password', "The sync folder's sync.json can't be read"]) expect(explain(raw).text, raw).not.toMatch(/\bPCs?\b/)
  })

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

describe('words no listener can read', () => {
  // As the libraries and systems write them; Windows in the language it speaks.
  it.each([
    ['Espace insuffisant sur le disque. (os error 112)', 'The disk is full'],
    ['No space left on device (os error 28)', 'The disk is full'],
    ['database or disk is full', 'The disk is full'],
    ['Accès refusé. (os error 5)', 'Legato isn’t allowed'],
    ['Permission denied (os error 13)', 'Legato isn’t allowed'],
    ['Input/output error (os error 5)', 'This file or folder isn’t there'],
    ['Le fichier spécifié est introuvable. (os error 2)', 'This file or folder isn’t there'],
    ['Le processus ne peut pas accéder au fichier (os error 32)', 'Another app is using this file'],
    ['Broken pipe (os error 32)', 'Connection cut'],
    ['unexpected end of file', 'Connection cut'],
    ['error sending request for url (https://x.example/): connection closed before message completed', 'Connection cut'],
    ['invalid peer certificate: Expired', 'No secure connection'],
    ['database is locked', 'The library is busy'],
    ['database disk image is malformed', 'The library’s file is damaged'],
    ["Couldn't access platform storage: Object does not exist", 'The system’s keychain can’t be reached'],
    ['no output device', 'No sound output'],
    ['Could not find any output device', 'No sound output'],
    ['Error opening the stream with the OS: The requested device is temporarily busy.', 'This sound output can’t be opened'],
    ['song.flac: Error opening the stream with the OS: Permission denied. Grant the required access.', 'This sound output can’t be opened'],
    ['Could not list supported configs for the device. Maybe its disconnected?', 'This sound output can’t be opened'],
    ["The sound output doesn't answer", 'This sound output can’t be opened'],
    ["The system's sound isn't answering: Error opening the stream with the OS: Host is down (os error 112)", 'The system’s sound isn’t answering'],
    ['malformed stream: riff', 'This file can’t be played'],
    // 112 is a full disk on Windows, a host that is down on Linux.
    ['Host is down (os error 112)', 'Connection cut'],
    ['Host is unreachable (os error 65)', 'Connection cut'],
    ['The media is write protected. (os error 19)', 'Legato isn’t allowed'],
    // Edit song info (core filetags/, local.rs).
    ["This file's tags are damaged or of a kind Legato can't edit without losing some of them", 'This file’s tags are damaged'],
    ["The edited file didn't read back as written: the original is left as it was", 'The change couldn’t be saved safely'],
    ['Another program changed this file: try again', 'The change couldn’t be saved safely'],
    ["This file's old tags only take a PNG or JPEG cover", 'This file only takes a PNG or JPEG cover'],
    ["Tags can't be edited in this kind of file", 'Only your own music files'],
    ["This is too big for a FLAC file's tags", 'Too big for Legato'],
    ['This file is read-only', 'Legato isn’t allowed'],
    ['Read-only file system (os error 30)', 'Legato isn’t allowed'],
    ['attempt to write a readonly database', 'Legato isn’t allowed'],
    ['unable to open database file: C:\\Users\\me\\library.db', 'Something went wrong'],
    ['disk I/O error', 'Something went wrong'],
    ["TypeError: Cannot read properties of undefined (reading 'id')", 'Something went wrong'],
    ['missing field `name` at line 3 column 1', 'Something went wrong'],
    ['UNIQUE constraint failed: playlists.source_id', 'Something went wrong'],
    ['invalid args `id` for command `rate`: command rate missing required key id', 'Something went wrong'],
    ['Quelque chose (os error 1450)', 'Something went wrong'],
    ['Invalid accounts', 'Something went wrong'],
  ])('%s', (raw, said) => {
    expect(explain(raw).text.slice(0, said.length)).toBe(said)
    expect(explain(raw).detail).toBe(raw)
  })

  it('names the file that can’t play, not its folders, and nothing in the log’s own words', () => {
    const raw = 'C:\\Users\\me\\Music\\song one.flac: the file is damaged'
    expect(explain(raw).text).toBe('song one.flac: This file can’t be played: it is damaged, or in a format Legato doesn’t know')
    expect(explain('/home/me/song.mp3: No such file or directory (os error 2)').text).toMatch(/^song\.mp3: This file or folder isn’t there/)
    expect(plainKind(raw)).toMatch(/^This file can’t be played/)
  })

  it('names your music server’s song that stopped, whatever its title looks like', () => {
    const raw = '“Timed out: 429”: Your music server cut the connection'
    expect(explain(raw)).toEqual({ text: '“Timed out: 429”: Your music server stopped sending this song: check your network, then play it again', detail: raw })
    expect(plainKind(raw)).toMatch(/^Your music server stopped/)
    // A toast explains it once more.
    expect(explain('“Song”: Your music server said: No such file').text).toBe('“Song”: Your music server answered: “No such file”')
  })

  it('keeps what your music server says: only its own words tell what to do', () => {
    const raw = 'Your music server said: Artist not found (code 0)'
    expect(explain(raw)).toEqual({ text: 'Your music server answered: “Artist not found”', detail: raw })
    expect(explain('Your music server said: HTTP 404').text).toBe('Your music server answered: “HTTP 404”')
    expect(explain(explain(raw).text).text).toBe(explain(raw).text)
    // Not in the log's own words.
    expect(plainKind(raw)).not.toContain('Artist')
  })

  it('never explains its own words again', () => {
    const texts = [...readFileSync(new URL('./errors.ts', import.meta.url), 'utf8').matchAll(/msg\((['"])(.*?)\1\)/g)].map((match) => match[2])
    expect(texts.length).toBeGreaterThan(130)
    expect(texts.filter((text) => explain(text).text !== text)).toEqual([])
  })
})

describe('plainKind', () => {
  it('words a known failure in English, service first, whatever the interface speaks', () => {
    expect(plainKind('Spotify → 503 Service Unavailable')).toBe('Spotify: The service is having trouble right now: try again later.')
    expect(plainKind(new Error('Failed to fetch'))).toBe('No internet connection: check your network, then try again.')
  })

  it('has nothing to say about any other text', () => {
    expect(plainKind('24 themes at most: remove one first.')).toBeUndefined()
    // Said in one sentence for all of them: the log keeps the caller's own words, which say more.
    expect(plainKind('missing field `name` at line 3 column 1')).toBeUndefined()
    expect(rawOf(new Error('Error: Playlist not found'))).toBe('Playlist not found')
  })
})

it('words an unsigned server thrown by the interface itself', () => {
  expect(explain(String(new Error('Your music server isn’t signed in'))).text).toBe('Your music server isn’t signed in: sign in again in Settings › Accounts')
})
