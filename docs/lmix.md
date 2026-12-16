# Remix files (`.lmix`)

A remix is a song and the Live Editor's settings for it, shared as a file or a link. Code: `music_dsp::lmix` (format,
checks, fuzz tests), `src-tauri/src/lmix.rs` (files, the cache copy), `ui/src/features/editor/remixFile.ts` (menus, open).

## Two forms

| | YouTube form | Local-file form |
|---|---|---|
| Version | 1 | 2 |
| Holds | the video id, names, settings | names, settings, and the song's own audio |
| Shape | JSON text, 64 KB at most | one line of compact JSON, a line feed, then the audio bytes |
| Made from | a song playing from YouTube | a library song playing from this PC's file (`mixSong`) |
| Link | `legato://remix/…` (`to_link`) | none: too big for a link |

A YouTube song's audio is never carried (CLAUDE.md, legal playback): the YouTube form only names the video. The
local-file form is the owner's exception of 2026-11-11: the user's own file, as it is on disk (never re-encoded).

The head of version 2: `{"format":"lmix","version":2,"name","title","artist","effects","audio":{"kind","bytes"}}`, unknown
fields refused. `kind` is `mp3`, `flac`, `ogg`, `m4a` or `wav`.

## Checks when one is opened (untrusted)

- The whole file 50 MB + 64 KB at most, checked before it is read (`MAX_FILE`); the audio 50 MB at most (`MAX_AUDIO`).
- `bytes` is exactly the length after the line feed; `kind` is the kind the audio's own first bytes say (`AudioKind::sniff`),
  never only what the head says. An executable named as a song is refused.
- Names cut and cleaned, settings clamped, as in version 1.
- The audio is copied to the cache (`remix/<hash>.<kind>`, kept a week, the same audio opened twice is one copy) and plays
  through the native engine like a file of this PC: Symphonia decodes it, in Rust, like any local file.

## Checks when one is written

- The page names the file to carry; Rust takes it only if it is a library song's local file (`Source::Local`), so a page
  can't have any other file of the PC read into a share. Its size is checked before it is read.
- Before saving, a box says the file carries the song itself, and that sharing it is the user's call (their music or
  their rights).

## Decided alone (2026-12-16, autonomous run; the owner's questions of 2026-11-11)

- **The note at export**: a confirmation box, each time (not a setting that hides it).
- **Size limit**: 50 MB of audio, enough for a long song in FLAC.
- **Personal servers**: not local. A server's song is streamed from that server; carrying it would mean downloading it.
  Only a song of this PC's own library files can be carried. A dropped file outside the library neither.
- **Version kept at 1 for the YouTube form**: an older Legato keeps opening those. An older Legato opening a version 2 file
  refuses it as too big (it reads 64 KB at most): it can't be told to update, it was written before this form existed.
- **Files from Discord**: a link to a version 2 file posted on Discord is refused by `discord_file`'s remix cap (64 KB) for
  now; dropping the downloaded file works.

Untried in the app: a real export, a real drop, the box, playing the cache copy with the editor's settings.
