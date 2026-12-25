// What a drop on the window is, by file type: Legato's own files first (a remix, a backup, a theme, a song list), music
// and folders otherwise. Only the extension decides here; each kind's reader checks the content (size, strict parser).
export type DropKind = 'remix' | 'backup' | 'theme' | 'songlist'

const SONG_LIST = /\.(m3u8?|xspf|csv|tsv|txt)$/i

const KINDS: [DropKind, RegExp][] = [
  ['remix', /\.lmix$/i],
  ['backup', /\.legato$/i],
  ['theme', /\.l?theme$/i],
]

/** The first of Legato's own files in a drop, in the order above, a song list last; none = music, folders or a picture (the usual flow). */
export function ownFile(paths: string[]): { kind: DropKind; path: string } | null {
  for (const [kind, ext] of KINDS) {
    const path = paths.find((p) => ext.test(p))
    if (path) return { kind, path }
  }
  const [list] = songLists(paths)
  return list ? { kind: 'songlist', path: list } : null
}

/** Every song list in a drop. A `.txt` dropped with other files is their lyrics or a note, never a list. */
export function songLists(paths: string[]): string[] {
  const lists = paths.filter((path) => SONG_LIST.test(path))
  return lists.length === paths.length ? lists : lists.filter((path) => !/\.txt$/i.test(path))
}

/** A list's name from its file: "Road trip.m3u8" → "Road trip". */
export const nameOfFile = (path: string) => (path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '').trim() || 'Playlist'
