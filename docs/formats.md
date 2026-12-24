# Links and file formats

What Legato writes for others to open: links, codes and files. Each one comes from a stranger as far as the app is
concerned: it is size-capped, checked field by field, and never holds a path, a command or a secret in the clear. The
code named under each heading is the one source of truth; this page says what to expect in it.

## `legato://` links

Opened from a browser or another app, the first three start Legato (registered for the user, no admin:
`src-tauri/src/protocol.rs`; on Linux the `.desktop` file, `src-tauri/src/desktop_file.rs`) and go where a pasted one
goes (`ui/src/features/share/openedLink.ts`). Anything else handed over that way is dropped.

On Android the manifest claims them, and takes a text shared from any app (`ACTION_SEND`, plain text: the first web address
in it). `Links.kt` hands both to the page, which reads the link as a pasted one and asks before it opens, imports or adds
(`ui/src/features/share/phoneLinks.ts`); a room's invitation
waits for Join as on a PC, or says it needs a computer when it goes over the internet. Never a file or a path.

| Link | What it opens |
| --- | --- |
| `legato://playlist/<code>` | A shared playlist (below), the same import dialog as a pasted one. |
| `legato://remix/<base64url>` | A Live Editor remix (below). |
| `legato://room?…` | A listening room's invitation: [rooms.md](rooms.md). |
| `legato://pair?c=<code>&h=<ip:port>,…&i=<id>` | Pairing two devices for Sync Mode, read by the other device's camera, not the system: [sync-mode.md](sync-mode.md). |

## A shared playlist

`crates/core/src/share.rs` writes it, the website's share page reads it in the visitor's browser
(`site/components/sharelink.ts`, nothing sent to a server). The same bytes travel three ways:

- `https://legato-app.github.io/legato/l/#<base64url>`: for messages to anyone; the page shows the songs without the app.
- `legato://playlist/<base64url>`: the app's own link.
- `LG1:<base45>`: the QR code's text ([RFC 9285](https://www.rfc-editor.org/rfc/rfc9285) base45, all in the QR code's
  alphanumeric mode). A QR code carries ids only (version 1): names don't fit.

base64url has no padding. The bytes are zlib (deflate with its Adler-32 check), and once inflated (4 MB at most):

1. The version, one byte: 1 ids only, 2 with names, 3 with who shared, 4 with that person's picture, 5 sealed.
2. The playlist's name, then the number of songs (10,000 at most), then each song.
3. Version 3 and 4: who shared, as their Discord sign-in said (id, name, then the picture's hash for 4). Not verified:
   anyone can write a link by hand, so the app shows it as said, never as proven.

Numbers are unsigned LEB128 varints. A text is its length (a varint, 300 bytes at most) and its UTF-8. A song starts with
its kind:

| Kind | Then | Note |
| --- | --- | --- |
| `1` | the YouTube id, 8 bytes big-endian | No names: the receiver asks YouTube for them. |
| `4` | the YouTube id, then artist, title, length in seconds | The receiver adds the song as is, no request. |
| `2` | an Apple Music id, as a varint | |
| `3` | artist, title | Searched by the receiver. |

A YouTube id is its 11 base64url characters packed in 64 bits (10 × 6 bits, then the last character's 4 meaningful
bits). Spotify ids and ISRCs are left out on purpose: the receiver may have no way to play them, while a text it can
search.

**Version 5, a password.** Only Legato opens it; the share page says so and derives no key. After the version byte: the
key derivation (`1` = Argon2id, version 0x13, one lane, 32-byte key), its memory in KiB (a varint) and its passes (one
byte), a 16-byte salt, a 12-byte nonce, then a whole version 1 to 4 code (zlib and all) sealed with ChaCha20-Poly1305,
everything before it as associated data. That whole is deflated without compression, as every code is wrapped. A reader refuses
a cost outside its bounds rather than spend a phone's memory on a link.

## A remix, `.lmix`

A Live Editor remix (`crates/dsp/src/lmix.rs`): a YouTube video and the editor's settings for it, never its audio. A JSON
text of 64 KB at most, unknown fields refused, every setting clamped to what the editor allows:

```json
{
  "format": "lmix",
  "version": 1,
  "name": "Slowed",
  "video": "dQw4w9WgXcQ",
  "title": "…",
  "artist": "…",
  "effects": { "…": "the Live Editor's settings" }
}
```

As a link, `legato://remix/` then the same JSON in base64url, `effects` holding only what differs from a neutral
editor (a remix changes a few settings). Names keep 200 characters on one line.

A remix of a song that plays from the user's own file is version 2: the same head on one line, without `video`, then the
file's audio itself, 50 MB at most and never as a link
([lmix.md](https://github.com/legato-app/legato/blob/master/docs/lmix.md)).

## A theme, `.theme` and `.ltheme`

A theme (`ui/src/shared/theme/theme.ts` `Theme`) is JSON: its name, light or dark, its 13 colors, font, corners and
glow, and optionally its background, appearance choices (`look`), its CSS, its `layout`
([design.md › Theme layout](design.md#theme-layout)) and its code (`script`, [themes.md](themes.md)). The interface
checks every field as it imports one.

`crates/core/src/themefile.rs` packs it with its background picture or video (PNG, JPEG, WebP, GIF up to 15 MB; MP4 or
WebM up to 40 MB):

- `.theme`, the default: that JSON, the picture inside as `backgroundData` (base64). Readable, pasteable in Settings ›
  Appearance.
- `.ltheme`, the small one: `LGTHEME` and the format's version (one byte, 1), the length of what follows (u32,
  little-endian), the theme's compact JSON under zlib (1 MB at most once inflated), then the picture's bytes, re-encoded
  or scaled down when that makes it smaller.

## Sync Mode's files

The shared folder holds `Legato Sync/sync.json` and one `<pc id>.legatosync` per PC; the local network carries the same
snapshot. Their layout, what is sealed and how: [sync-mode.md](sync-mode.md).

## Plugins

A plugin's folder and its `manifest.json`: [plugins.md](plugins.md).
