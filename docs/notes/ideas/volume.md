# Volume normalisation: the design (2026-12-25)

One setting in place of two (Volume levelling, Adaptive Sound): "Volume normalisation", off by default, with a level: Quiet (-20 LUFS),
Normal (-14), Loud (-11). Every song, whatever its source, gets ONE gain, `level - the song's loudness`, from its first
sample to its last. Nothing inside a song changes: no compression, no EQ, no following.

## Where a song's loudness comes from
In order of trust; the first there is wins, and once known the gain never moves again.

| | Known from | When |
|---|---|---|
| Local file | ReplayGain tags, else its own measure (BS.1770 over the whole file, kept in the `loudness` table) | before it plays, once measured ahead; played cold, about a second in |
| Server song | its server's figure (ReplayGain, NormalizationGain, Plex's loudness), else a play heard through (kept like a file's) | before it plays |
| YouTube | the loudness kept for the video (YouTube's own figure, else a play heard through), else the figure in the page YouTube's player already holds | as the video starts, first play included |
| Preview | measured from its 30 s, in memory | before it plays |
| Anything else | measured as it plays | see "Unknown" |

**Measured ahead**, files only: the next songs of the queue as each song starts (also the files behind a YouTube song), then the
rest of the album being played, then the library: a few files every 15 s, on a thread in Windows' background mode (lowest
CPU and disk priority), on mains power only, on a PC only. A file kept online only (OneDrive) is left alone: measuring it
would download it. It stops at the number of rows the cache keeps. A server's songs are never fetched to be measured.

**Unknown**: the gain starts from a guess, the median of what this library already knows of the same source (files, servers' songs,
YouTube videos; 20 figures at least), else a commercial master (-11 LUFS, `USUAL_LUFS`). The guess counts as 2 s of sound already
heard (BS.1770 gates, on what was heard alone), 0.3 s once the song is heard louder: a loud song is turned down at once. It settles
during the first 3 s, when nobody has an anchor yet; then it moves 0.3 dB a second up and 0.5 down at most, too slow to be heard
as a move. A quiet start is most often an intro, a voice or a fade-in, and nothing tells it from a quiet song: the song isn't raised
over its own volume before 10 s of it are heard. When the chorus comes, the song is taken to be at least as loud as its loudest
3 s less 2 dB (forgotten slowly, for stations), and the gain comes down at up to 2 dB a second while it is heard 2 dB over the level, and never up in a silence or a break.
A loudness that arrives late is reached at the first paces.

## The limiter
A cut never clips: limiter off. A boost may push peaks over: the limiter takes them down (native: at once, 0.12 s back; YouTube:
Chromium's own compressor at 20:1, whose hidden make-up gain of 0.57 dB is taken off), and only them. So a quiet song with one
high peak reaches the level, that peak alone is held. Its limit: past 6 dB it would be heard on every drum hit, so a boost
stops when the song's highest peak would be 6 dB over, and at +12 dB. Peak unknown (YouTube): at +9. A very dynamic recording
(under about -20 LUFS with full-scale peaks, at Normal) therefore stays quieter than the rest: flattening it is what we don't do.

## YouTube's own turning-down, counted once
YouTube turns loud videos down through the video element's volume, and the captured sound comes before it. Multiplying by that volume and by our gain cut a loud
video twice. While normalising, the app's volume is read from the player (`getVolume()`, which YouTube's cut isn't in) and
the gain counts alone. `video.volume` is never written. Off: YouTube's own cut stays, as anywhere.

## Albums
An album played in order keeps its own differences: neighbours in Up next, shuffle off, same album and artist (the rule
"No fade within an album" uses). Its songs then share the album's loudness: the tags' album gain, else the mean of its songs' once
all are known (on a first play they may not be: each song then gets its own). Who had chosen Album keeps the tags' album gain everywhere.

## Kinds of sound
- Crossfade: each song carries its own gain in its own chain (or embed), so both sit at the level while they overlap; the gain
  holds during a fade out. Gapless: the next song starts on its gain at its first sample.
- Radio stations, podcasts, audiobooks: included. One steady gain changes nothing in a voice, and leaving them out would make the jump the setting
  is there to remove. A station has no end: always "Unknown". An audiobook file is measured like any file.
- Live Editor: the gain comes after the edit, for the song as it was: a bass boost stays a boost.
- The phone: the same, minus the library's pass (battery).

## What users had
No new key: the setting reads the old ones, so an older version on another PC or profile keeps working both ways. On = `adaptiveSound` or
`levelling` not `off`; level = `adaptiveLevel` when `adaptiveSound` is on, else -14 (what levelling aimed at). Turning it off writes both off.
