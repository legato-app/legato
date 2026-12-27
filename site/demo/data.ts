import type { HomeItem, LibraryPlaylist, LibraryTrack, ListRef, LyricsAsk, Play, PlayerCommand, PlayerStatus, RoomStatus, SearchHit, Shelf, Source, YtmCharts, YtmListPage, YtmMore, YtmMorePage } from '../../ui/src/shared/api'
import { emit } from './tauri'
import { levels, startFrames, stopFrames, type Frames } from './viz'

// Everything here is invented: artists, albums, songs. Covers are drawn below, from a palette and a shape.

type Shape = 'sun' | 'rings' | 'bars' | 'hills' | 'split' | 'dots' | 'arc'
type Album = { title: string; artist: string; colors: [string, string, string]; shape: Shape; songs: string[] }

const ALBUMS: Album[] = [
  { title: 'Low Tide Radio', artist: 'Halden Marsh', colors: ['#0f3d4c', '#f2c14e', '#1b6b7a'], shape: 'sun', songs: ['Shipping Forecast', 'Salt on the Dial', 'Grey Water Waltz', 'Pier Lights Out', 'Harbour Master', 'Last Ferry'] },
  { title: 'Night Bus Home', artist: 'The Quiet Tenants', colors: ['#1d1a3a', '#ff6b6b', '#3b3478'], shape: 'bars', songs: ['Top Deck', 'Request Stop', 'Ring Road', 'Yellow Line', 'Terminus'] },
  { title: 'Copper Season', artist: 'Marlow Finch', colors: ['#7a3b1d', '#f4e3c1', '#b8622f'], shape: 'hills', songs: ['Rust Belt Lullaby', 'October Wire', 'Kettle Song', 'Slow Burn Avenue', 'Penny Arcade Dawn'] },
  { title: 'Paper Lanterns', artist: 'Ines Okoro-Vale', colors: ['#f3e9dc', '#c8553d', '#e8b4a0'], shape: 'dots', songs: ['Festival Rain', 'Folded Letter', 'Hold the Flame', 'Riverside, Late', 'Thirteen Wishes'] },
  { title: 'Soft Machinery', artist: 'Kaito Brandt', colors: ['#20242c', '#7fd1ae', '#39424f'], shape: 'rings', songs: ['Idle Gears', 'Warm Start', 'Conveyor Hymn', 'Night Shift Dream', 'Oil and Honey', 'Cooling Down'] },
  { title: 'Long Way Round the Lake', artist: 'Wren Hollis', colors: ['#2f5d50', '#e9f0e4', '#4f8a75'], shape: 'arc', songs: ['Cold Water Hands', 'Birch Road', 'Two Oars', 'The Far Shore', 'Coming Back Slower'] },
  { title: 'Second Floor Windows', artist: 'Juno Aldana', colors: ['#e7c6d5', '#3a2a4d', '#c98fb0'], shape: 'split', songs: ['Curtain Call for Nobody', 'Neighbours', 'Sunday Laundry', 'Fire Escape Song', 'Radiator Blues'] },
  { title: 'Static Bloom', artist: 'Ottolie Reyes', colors: ['#3a0f3f', '#ffb347', '#6d1f6b'], shape: 'rings', songs: ['Interference', 'Bloom Cycle', 'Pirate Station', 'Dead Air Dance', 'Carrier Wave'] },
  { title: 'Harbour Lights, 4 a.m.', artist: 'Nils Arrow', colors: ['#0b1f33', '#9fd3ff', '#16395a'], shape: 'dots', songs: ['Empty Quay', 'Sodium Glow', 'Tugboat Choir', 'Morning Is a Rumour'] },
  { title: 'Slow Orbit', artist: 'Velvet Cartographers', colors: ['#141414', '#f1f1f1', '#3d3d3d'], shape: 'arc', songs: ['Perihelion', 'Map of the Dark Side', 'Weightless Sunday', 'Return Window', 'Long Exposure'] },
  { title: 'Field Notes', artist: 'Amara Lindqvist', colors: ['#d9d3b4', '#3f4a2b', '#a9a878'], shape: 'hills', songs: ['Hedgerow', 'Barn Swallow', 'Wet Boots', 'Almanac', 'First Frost'] },
  { title: 'Kitchen Table Demos', artist: 'Rosalind Teague', colors: ['#c33c2e', '#fbeee0', '#8f261b'], shape: 'bars', songs: ['Take Four', 'Tea Gone Cold', 'Unfinished Chorus', 'Mum on Harmonies'] },
]

const LISTS = ['Sunday Morning', 'Train to Work', 'Late Drive', 'Kitchen Dancing', 'Focus, Mostly']

// A size of its own: a canvas reads its colours (Now Playing's tint and glow); without one Chrome draws one pixel.
function drawn({ colors: [bg, ink, soft], shape }: Album) {
  const parts: Record<Shape, string> = {
    sun: `<circle cx="50" cy="44" r="23" fill="${ink}"/><rect y="62" width="100" height="38" fill="${soft}"/><rect y="70" width="100" height="3" fill="${bg}"/><rect y="80" width="100" height="5" fill="${bg}"/>`,
    rings: [42, 32, 22, 12].map((r, i) => `<circle cx="50" cy="50" r="${r}" fill="${i % 2 ? bg : i ? ink : soft}"/>`).join(''),
    bars: [14, 30, 22, 44, 34, 58, 26].map((h, i) => `<rect x="${12 + i * 11}" y="${78 - h}" width="8" height="${h}" fill="${i % 3 ? soft : ink}"/>`).join(''),
    hills: `<circle cx="72" cy="26" r="11" fill="${ink}"/><path d="M0 70 Q28 38 56 66 T100 58 V100 H0Z" fill="${soft}"/><path d="M0 86 Q34 60 66 84 T100 80 V100 H0Z" fill="${ink}"/>`,
    split: `<rect x="50" width="50" height="100" fill="${ink}"/><circle cx="50" cy="50" r="26" fill="${soft}"/>`,
    dots: Array.from({ length: 25 }, (_, i) => `<circle cx="${18 + (i % 5) * 16}" cy="${18 + Math.floor(i / 5) * 16}" r="${2 + ((i * 7) % 6)}" fill="${i % 4 ? ink : soft}"/>`).join(''),
    arc: `<path d="M12 88 A38 38 0 0 1 88 88Z" fill="${soft}"/><path d="M26 88 A24 24 0 0 1 74 88Z" fill="${ink}"/><circle cx="74" cy="24" r="5" fill="${ink}"/>`,
  }
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 100 100"><rect width="100" height="100" fill="${bg}"/>${parts[shape]}</svg>`)}`
}

const COVERS = ALBUMS.map(drawn)

// Genre and year, per album: only songs with a local file show them, as in the app (local files' tags).
const TAGS: [string, number][] = [['Folk', 2019], ['Indie rock', 2021], ['Americana', 2017], ['Afropop', 2022], ['Electronic', 2020], ['Folk', 2016], ['Indie pop', 2023], ['Synth-pop', 2018], ['Ambient', 2024], ['Post-rock', 2015], ['Folk', 2014], ['Indie pop', 2012]]

// Each song's sources: a good part on two services, to show one track for both.
const SOURCES: Source[][] = [['youtube', 'spotify'], ['youtube'], ['spotify'], ['local'], ['apple'], ['youtube', 'apple'], ['youtube']]

const seconds = (s: string) => 148 + ([...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0) % 132

export const TRACKS: LibraryTrack[] = ALBUMS.flatMap((a, n) => a.songs.map((title) => ({ title, artist: a.artist, album: a.title, n }))).map(({ n, ...t }, i) => ({
  ...t,
  id: i + 1,
  added: i + 1,
  addedAt: null,
  durationMs: seconds(t.title) * 1000,
  isrc: null,
  ids: Object.fromEntries(SOURCES[i % SOURCES.length].map((s) => [s, `demo-${i + 1}`])),
  art: `demo:${n}`,
  ...(SOURCES[i % SOURCES.length].includes('local') ? { genre: TAGS[n % TAGS.length][0], year: TAGS[n % TAGS.length][1] } : {}),
}))

const ON_YOUTUBE = TRACKS.filter((t) => t.ids.youtube)

const PLAYLISTS: LibraryPlaylist[] = LISTS.map((name, i) => ({ id: i + 1, source: i % 2 ? 'spotify' : 'youtube', sourceId: `demo-${i + 1}`, name, trackCount: 9 + i, custom: false, newestFirst: false, orderManual: false }))
const inList = (id: number) => [...TRACKS.slice(id * 11), ...TRACKS].filter((t) => t.id % 3 !== id % 3).slice(0, 8 + id)

/** Cover of a track or an album, through the app's `art` scheme. */
export function art(path: string) {
  const local = path.match(/^local\/(\d+)/)
  const album = local ? TRACKS[Number(local[1]) - 1]?.art : decodeURIComponent(path)
  return COVERS[Number(album?.replace('demo:', ''))] ?? COVERS[0]
}

// Songs a search finds outside the library.
const CATALOG = [
  { title: 'Harbour Wall', artist: 'Nils Arrow', album: 'Harbour Lights, 4 a.m.', from: 'ytmusic', n: 8 },
  { title: 'The Harbour Line', artist: 'Halden Marsh', album: 'Low Tide Radio', from: 'apple', n: 0 },
  { title: 'Harbour Mouth (Live at the Boathouse)', artist: 'Wren Hollis', album: null, from: 'youtube', n: 5 },
  { title: 'Harbour Bells', artist: 'Amara Lindqvist', album: 'Field Notes', from: 'ytmusic', n: 10 },
  { title: 'Goodnight, Harbour', artist: 'The Quiet Tenants', album: null, from: 'youtube', n: 1 },
] as const

function search({ query }: Record<string, unknown>) {
  const word = String(query).toLowerCase()
  const known: SearchHit[] = TRACKS.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(word)).map((t) => ({ ...t, libraryId: t.id, from: t.ids.apple ? ['apple'] : ['ytmusic'] }))
  const more: SearchHit[] = CATALOG.filter((c) => c.title.toLowerCase().includes(word)).map((c, i) => ({ title: c.title, artist: c.artist, album: c.album, durationMs: seconds(c.title) * 1000, isrc: null, ids: { [c.from === 'apple' ? 'apple' : 'youtube']: `demo-found-${i}` }, art: `demo:${c.n}`, libraryId: null, from: [c.from] }))
  return { hits: [...more, ...known], errors: [] }
}

// YouTube Music's pages (Explore, a mood, a chart, an album): the same invented albums and songs, a few at a time.
const item = (title: string, subtitle: string, n: number, more: Partial<HomeItem>): HomeItem => ({ title, subtitle, art: `demo:${n}`, track: null, list: null, channel: null, by: [], ...more })
const albumItem = (n: number) => item(ALBUMS[n].title, `${n % 4 === 3 ? 'EP' : 'Album'} • ${ALBUMS[n].artist}`, n, { list: { type: 'browse', id: `MPREdemo${n}` }, by: [{ name: ALBUMS[n].artist, channel: null }] })
const songItem = (track: LibraryTrack) => item(track.title, track.artist, Number(track.art?.replace('demo:', '')), { track })
const mixItem = (name: string, n: number) => item(name, 'Playlist • Legato demo', n, { list: { type: 'browse', id: `VLPLdemo${n}` } })
const NEW_ALBUMS = 'FEmusic_new_releases_albums'
const MOODS = ['Chill', 'Commute', 'Energize', 'Feel good', 'Focus', 'Party', 'Relax', 'Romance', 'Sad', 'Sleep']
const GENRES = ['Ambient', 'Electronic', 'Folk', 'Indie', 'Jazz', 'Pop', 'Rock', 'Synth-pop']
const moods = (titles: string[]) => titles.map((title) => ({ title, params: `demo${title.replace(/\W/g, '')}` }))

function chart({ country }: Record<string, unknown>): YtmCharts {
  // Another country, other songs.
  const from = String(country).charCodeAt(0) % 20
  return { country: String(country), countries: [...new Set(['ZZ', 'BR', 'DE', 'FR', 'GB', 'JP', 'US', String(country)])], shelves: [{ title: 'Trending', items: TRACKS.slice(from, from + 12).map(songItem), more: null }] }
}
function morePage({ more }: Record<string, unknown>): YtmMorePage {
  if ((more as YtmMore).id === NEW_ALBUMS) return { shelves: [{ title: '', items: ALBUMS.map((_, n) => albumItem(n)), more: null }], next: null }
  return { shelves: [{ title: '', items: LISTS.map((name, n) => mixItem(name, n + 5)), more: null }], next: null }
}
function listPage({ list }: Record<string, unknown>): YtmListPage {
  const { id } = list as Extract<ListRef, { type: 'browse' }>
  const n = Number(/\d+$/.exec(id)?.[0] ?? 0) % ALBUMS.length
  const album = id.startsWith('MPRE')
  return { title: album ? ALBUMS[n].title : (LISTS[n - 5] ?? LISTS[0]), kind: album ? 'Album' : 'Playlist', by: album ? [{ name: ALBUMS[n].artist, channel: null }] : [], year: album ? TAGS[n][1] : null, about: null, art: `demo:${n}`, tracks: album ? TRACKS.filter((t) => t.album === ALBUMS[n].title) : inList(n), complete: true, saveId: null, saved: null, account: null, shelves: [] }
}
const newAlbums: Shelf = { title: 'New albums & singles', items: [8, 3, 6, 7, 1, 9, 4, 10].map(albumItem), more: { id: NEW_ALBUMS } }

// Written for this page.
const VERSES = ['Pier lights out along the bay', 'The last boat took the tide away', 'I kept your name in the radio hum', 'Counting the waves till the morning comes', 'Salt on my hands and the dial turned low', "Nobody's listening, so here we go", "Slow down, slow down, the harbour's asleep", 'Some things are easier not to keep']

function lyrics({ ask }: Record<string, unknown>) {
  const { durationMs } = ask as LyricsAsk
  const lines = Array.from({ length: Math.floor((durationMs ?? 200_000) / 5200) }, (_, i) => ({ ms: 2000 + i * 5200, text: VERSES[i % VERSES.length] }))
  return { lines, plain: null, instrumental: false, source: 'Written for this demo' }
}

// Every song here sings VERSES: a line typed finds a few of them, as the search page's "In the lyrics".
function sung({ q }: Record<string, unknown>) {
  const text = String(q).toLowerCase().trim()
  const line = text.length >= 5 ? VERSES.find((v) => v.toLowerCase().includes(text)) : undefined
  return line ? TRACKS.slice(3, 6).map((t) => ({ trackId: t.id, line })) : []
}

// Bookmarks inside a song: kept for the visit.
const MARKS: { id: number; trackId: number; ms: number; note: string }[] = []
const marksOf = (trackId: unknown) => MARKS.filter((b) => b.trackId === trackId).sort((a, b) => a.ms - b.ms)
function addMark({ trackId, ms, note }: Record<string, unknown>) {
  const near = MARKS.find((b) => b.trackId === trackId && Math.abs(b.ms - Number(ms)) < 1000)
  if (near) near.note = String(note) || near.note
  else MARKS.push({ id: MARKS.length + 1, trackId: Number(trackId), ms: Number(ms), note: String(note) })
  return marksOf(trackId)
}
function dropMark({ id, trackId }: Record<string, unknown>) {
  const at = MARKS.findIndex((b) => b.id === id)
  if (at >= 0) MARKS.splice(at, 1)
  return marksOf(trackId)
}

// Listening, newest first, for Home, Stats, Mixes and the recap story. Two dense months, and a thin trail back to last
// October: a recap with every slide needs two months of this year (so none for them in January) and songs first heard in it.
const NOW = Math.floor(Date.now() / 1000)
const YEAR_START = new Date(new Date().getFullYear(), 0, 1).getTime() / 1000
// Songs known: two artists before this year, one more from its start, its first quarter and its half.
function heardAt(at: number) {
  if (at < YEAR_START) return 11
  const done = (at - YEAR_START) / Math.max(1, NOW - YEAR_START)
  return done < 0.25 ? 16 : done < 0.5 ? 21 : 27
}
function listen(startedAt: number, pick: number): Play {
  const track = TRACKS[pick % heardAt(startedAt)]
  // Some were started from a playlist, the first one the most: the recap ranks them.
  const playlist = [1, 1, 1, 2, 2, 3][pick % 12]
  return { trackId: track.id, startedAt, listenedMs: track.durationMs ?? 0, completed: true, ...(playlist && { fromKind: 'playlist', fromId: playlist }) }
}
const DENSE = Array.from({ length: 480 }, (_, i) => listen(NOW - i * 10_800 - ((i * 977) % 3000), i * 13 + (i >> 3)))
// Three songs every other evening before them, not at the hour of the visit: the recap's clock says when they were.
const TRAIL_START = new Date((NOW - 63 * 86_400) * 1000).setHours(19, 0, 0, 0) / 1000
const TRAIL_DAYS = Math.ceil((TRAIL_START - new Date(new Date().getFullYear() - 1, 9, 1).getTime() / 1000) / 172_800)
const TRAIL = Array.from({ length: Math.max(0, TRAIL_DAYS) * 3 }, (_, i) => {
  const evening = Math.floor(i / 3)
  return listen(TRAIL_START - evening * 172_800 + (evening % 4) * 3600 - (i % 3) * 240, i * 7 + (i >> 2))
})
const PLAYS = [...DENSE, ...TRAIL]
// The app hands its history out oldest first.
const OLDEST_FIRST = [...PLAYS].reverse()

const MIXES = ['Daily Mix 1', 'Daily Mix 2', 'Daily Mix 3'].map((title, i) => ({ id: `demo-${i}`, title, reason: 'From what you played this week', trackIds: TRACKS.filter((t) => t.id % 3 === i).slice(0, 14).map((t) => t.id), kind: 'daily', words: {} }))

// The engine: no sound, only a position that moves.
const OPENING = TRACKS.findIndex((t) => t.ids.local)
// Two songs the listener added: Up next's own block.
const ADDED = [OPENING + 19, OPENING + 34]
const ORDER = [...TRACKS.keys()].filter((i) => !ADDED.includes(i))
ORDER.splice(OPENING + 1, 0, ...ADDED)

const engine = { run: 0, path: null as string | null, at: 0, since: 0, paused: true }
const durationOf = (path: string | null) => (path ? (TRACKS[Number(path.replace('demo-', '')) - 1]?.durationMs ?? 200_000) : null)
const position = () => engine.at + (engine.paused ? 0 : Date.now() - engine.since)

function player(cmd: PlayerCommand) {
  if (cmd.type === 'play') Object.assign(engine, { run: cmd.run, path: cmd.paths[0] ?? null, at: 0, since: Date.now(), paused: false })
  if (cmd.type === 'toggle') Object.assign(engine, { at: position(), since: Date.now(), paused: !engine.paused })
  if (cmd.type === 'seek') Object.assign(engine, { at: cmd.ms, since: Date.now() })
  if (cmd.type === 'stop') Object.assign(engine, { path: null, at: 0, paused: true })
  return null
}

const status = (): PlayerStatus => {
  const durationMs = durationOf(engine.path)
  const positionMs = position()
  return { run: engine.run, path: engine.path, positionMs, durationMs, paused: engine.paused, upcoming: [], error: null, refused: [], ended: !!durationMs && positionMs >= durationMs, trimEndMs: null }
}

const shot = new URLSearchParams(location.search)

// Listen together: an invented room, led here or joined (no network: two invented friends, one invented host).
const ROOM_OFF: RoomStatus = { role: 'off', room: '', host: '', people: [], code: null, link: null, qr: null, invite: null, now: null, next: [] }
let room: RoomStatus = ROOM_OFF
const FRIENDS = ['Pixel 8', 'Léa’s laptop']
function roomSet(next: RoomStatus) {
  room = next
  emit('room', { kind: 'state' })
}
/** A QR's look, not a real one (nothing to scan in the demo): three finder squares, the rest invented. */
function fakeQr(n = 25): [number, string] {
  const finder = (x: number, y: number) => {
    const m = Math.max(Math.abs(x - 3), Math.abs(y - 3))
    return m <= 3 && m !== 2
  }
  let bits = ''
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const f = x < 8 && y < 8 ? finder(x, y) : x >= n - 8 && y < 8 ? finder(x - (n - 7), y) : x < 8 && y >= n - 8 ? finder(x, y - (n - 7)) : null
      bits += (f ?? (x * 7 + y * 13 + x * y) % 5 < 2) ? '1' : '0'
    }
  return [n, bits]
}
function roomStart(): RoomStatus {
  roomSet({ ...ROOM_OFF, role: 'host', room: 'This PC', host: 'This PC', people: FRIENDS, code: '042917', qr: fakeQr() })
  // A friend's reaction, a moment after (the float over the cover).
  setTimeout(() => room.role === 'host' && emit('room', { kind: 'react', from: FRIENDS[0], reaction: 'fire' }), 1800)
  return room
}
function roomJoin(): RoomStatus {
  const t = TRACKS[(OPENING + 3) % TRACKS.length]
  const song = { title: t.title, artist: t.artist, album: t.album, durationMs: t.durationMs, isrc: null, youtube: null, spotify: null, art: null }
  roomSet({ ...ROOM_OFF, role: 'listener', room: 'Living room', host: 'Living room PC', people: ['This PC', FRIENDS[1]], now: { song, positionMs: 42_000, playing: true, at: Date.now(), seq: 1 } })
  return room
}

// Playlist covers' layouts, by playlist key, kept while the page is open.
const coverLayouts: Record<string, string> = {}
function setCoverLayout({ key, layout }: Record<string, unknown>) {
  if (typeof layout === 'string') coverLayouts[key as string] = layout
  else delete coverLayouts[key as string]
  return { ...coverLayouts }
}

// Sign in with Plex: each sign-in (and Cancel) moves it on, so an older wait stops.
let plexRound = 0

const ANSWERS: Record<string, (args: Record<string, unknown>) => unknown> = {
  room_status: () => room,
  room_start: () => roomStart(),
  room_end: () => roomSet(ROOM_OFF),
  room_leave: () => roomSet(ROOM_OFF),
  room_host_now: () => null,
  room_host_next: () => null,
  room_react: () => null,
  rooms_nearby: () => new Promise((done) => setTimeout(() => done([{ id: '0123456789abcdef', room: 'Living room', host: 'Living room PC', people: 1, full: false }]), 900)),
  room_join: () => roomJoin(),
  // The listener's own library has it: the room's song plays from it.
  room_resolve: ({ song }) => {
    const t = TRACKS.find((x) => x.title === (song as { title: string }).title)
    return t ? { kind: 'library', id: t.id } : { kind: 'missing' }
  },
  library: () => ({ tracks: TRACKS, playlists: PLAYLISTS, orders: Object.fromEntries(PLAYLISTS.map((p) => [p.id, inList(p.id).map((t) => t.id)])), merged: [] }),
  library_changes: () => null,
  // Picture-in-picture: the page stays as it is, no window to shrink.
  pip: () => null,
  playlist_tracks: ({ id }) => inList(id as number),
  profile_list: () => ({ profiles: [{ id: 'main', name: '', color: '#7cb8ff', hasCode: false, open: true }], damaged: false, locked: false }),
  cover_layouts: () => ({ ...coverLayouts }),
  set_cover_layout: setCoverLayout,
  sources_status: () => [['youtube', { configured: true, connected: true }]],
  // The app's first window, a little less sidebar: titles read whole.
  // The page's language (?lang=, from the site's other languages): the interface speaks it too.
  load_settings: () => ({ defaultsVersion: 9, welcomed: true, normaliseOffered: true, language: shot.get('lang') ?? 'en', reopen: false, startView: 'songs', songSort: 'added-old', columns: ['album', 'sources', 'duration'], sidebarWidth: 240, theme: shot.get('theme') ?? 'system' }),
  load_session: () => ({ ids: TRACKS.map((t) => t.id), remote: [], index: OPENING, order: ORDER, added: ADDED, shuffle: false, repeat: 'off', positionMs: 84_000, via: 'local', volume: 0.8, paused: true }),
  update_status: () => ({ current: 'demo', lastCheck: null, lastUpdate: null, justUpdated: true, state: 'idle' }),
  player: ({ cmd }) => player(cmd as PlayerCommand),
  player_status: status,
  search_catalogs: search,
  search_lyrics: sung,
  lyrics_backfill: () => null,
  // Keep offline: no server song here, so nothing is ever kept.
  offline_sync: () => null,
  offline_status: () => ({ songs: 0, kept: [], running: false, copying: null, stopped: null }),
  // Not started from the taskbar.
  jump_pending: () => null,
  radio_kept: () => [],
  artist_links: () => [],
  song_credits: () => [],
  artist_bio: () => Promise.reject(new Error('No bio in the demo')),
  radio_search: () => [],
  radio_keep: () => [],
  podcast_feed: () => ({ url: '', title: '', author: '', image: '', episodes: [] }),
  podcast_kept: () => [],
  podcast_keep: () => [],
  podcast_import: () => [],
  podcast_export: () => '',
  output_devices: () => ({ names: [], current: null }),
  set_output_device: () => null,
  link_pending: () => null,
  bookmarks: ({ trackId }) => marksOf(trackId),
  add_bookmark: addMark,
  delete_bookmark: dropMark,
  lyrics,
  // No file here: an array, what the other commands get, isn't one of these.
  file_lyrics: () => null,
  picked_cover: () => null,
  viz_start: ({ frames, fine, wave }) => startFrames(frames as Frames, fine === true, wave === true),
  player_levels: levels,
  viz_stop: stopFrames,
  // A made-up song's shape for the seek bar: a quiet start, verses and louder choruses, a fade out.
  local_waveform: () => Array.from({ length: 400 }, (_, i) => Math.round(Math.min(255, 40 + 150 * Math.min(1, i / 30, (400 - i) / 40) * (i % 120 > 60 ? 1.2 : 0.9) + 25 * Math.abs(Math.sin(i * 0.9))))),
  play_stats: () => Object.fromEntries(OLDEST_FIRST.map((p) => [p.trackId, [PLAYS.filter((x) => x.trackId === p.trackId).length, p.startedAt]])),
  recent_plays: ({ since }) => PLAYS.filter((p) => p.startedAt >= (since as number)),
  history_page: ({ before, limit }) => PLAYS.filter((p) => before === null || p.startedAt < (before as number)).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit as number),
  play_history: () => OLDEST_FIRST,
  mixes: () => MIXES,
  system_accent: () => null,
  autostart: () => false,
  desktop_support: () => ({ tray: true, keychain: true, selfUpdate: true }),
  ytm_home: () => ({ shelves: [], moods: [] }),
  // YouTube Music's other pages: the shape a page expects, nothing in it. The lists (Related, history, followed) are `answer`'s own.
  ytm_page: listPage,
  ytm_list: (args) => listPage(args).tracks,
  ytm_search: () => ({ top: null, sections: [], corrected: null, next: null }),
  ytm_explore: () => ({ shelves: [newAlbums] }),
  ytm_moods: () => [{ title: 'Moods & moments', moods: moods(MOODS) }, { title: 'Genres', moods: moods(GENRES) }],
  ytm_charts: chart,
  ytm_more: morePage,
  ytm_library: () => ({ items: [], next: null }),
  ytm_history: () => [{ title: 'Today', tracks: ON_YOUTUBE.slice(4, 10) }, { title: 'Yesterday', tracks: ON_YOUTUBE.slice(0, 7) }, { title: 'Last week', tracks: ON_YOUTUBE.slice(8, 20) }],
  ytm_playlist_details: () => ({ name: '', description: '', privacy: 'private', owned: false }),
  shield_status: () => ({ enabled: false, blocked: 0 }),
  edit_draft: () => null,
  // Settings: nothing set up.
  ytm_accounts: () => ({ signedIn: false, accounts: [], picked: [] }),
  sync_status: () => ({ onedrive: [], folder: null, protected: false, passwordGone: false, asked: false, deviceName: 'This PC', devices: [], last: null, error: null, unreadable: [] }),
  sync_directions: () => ({}),
  // Sync Mode › Your devices: two invented ones, one here (an empty answer broke the page).
  devices_status: () => ({
    network: true,
    auto: true,
    name: 'This PC',
    os: 'windows',
    form: 'tower',
    rows: [
      { id: 'demo-laptop', name: 'Study laptop', os: 'windows', form: 'laptop', trusted: true, here: true, offering: false, synced: Date.now() - 12 * 60_000, refused: false },
      { id: 'demo-phone', name: 'Phone', os: 'android', form: 'phone', trusted: true, here: false, offering: false, synced: Date.now() - 26 * 3_600_000, refused: false },
    ],
    offer: null,
    error: null,
  }),
  lastfm_status: () => ({ configured: false, user: null, waiting: 0 }),
  // Your music server: none signed in; the address field's warning as Rust would say it (`music_core::server::exposure`).
  server_status: () => [],
  server_exposure: ({ address }) => {
    const a = String(address).trim().toLowerCase()
    if (!a) return null
    const host = a.replace(/^https?:\/\//, '').split(/[/:]/)[0]
    const local = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost$)/.test(host) || !host.includes('.') || /\.(local|lan|home|internal)$/.test(host)
    return a.startsWith('https://') ? 'secure' : local ? 'local' : a.startsWith('http://') ? 'open' : 'secure'
  },
  // Sign in with Plex: an invented code, then two invented servers after a few seconds (as if the user had signed in on
  // Plex's page); Cancel stops the wait. Picking one needs a real server: refused below.
  plex_sign_in: () => {
    plexRound++
    return { code: 'DEMO7Q2KXW4P9M3RT6VB', expiresInS: 900, authUrl: 'https://app.plex.tv/auth' }
  },
  plex_wait: () => {
    const round = plexRound
    return new Promise((done, fail) =>
      setTimeout(() => (round === plexRound ? done([{ id: 'demo-attic', name: 'Attic NAS', owned: true }, { id: 'demo-friend', name: 'Sam’s server', owned: false }]) : fail(new Error('Sign-in with Plex cancelled'))), 5000),
    )
  },
  plex_cancel: () => {
    plexRound++
    return null
  },
  // An artist's picture (Now Playing's big title): their album's invented cover.
  artist_picture: ({ name }) => {
    const n = ALBUMS.findIndex((a) => a.artist === name)
    return n < 0 ? null : `demo:${n}`
  },
  nearby_status: () => ({ state: 'idle' }),
  cache_stats: () => Object.fromEntries(['library', 'playlists', 'mixes', 'stats', 'images'].map((k) => [k, { hits: 0, misses: 0, entries: 0, bytes: 0 }])),
  art_cache_size: () => 0,
  storage: () => ({ library: 0, covers: 0, caches: 0, log: 0, webview: null, offline: 0 }),
  detector_status: () => false,
  spotify_web_status: () => false,
  spotify_key_retire: () => false,
  video_songs: () => null,
}

// What needs an account, the network or the PC: said plainly, never faked.
const REFUSED = new Set(['add_link', 'add_to_youtube', 'add_track', 'album_info', 'alternative_videos', 'clear_art_cache', 'clear_history', 'clear_storage', 'detect_song', 'device_offer', 'device_pair', 'device_sync', 'edit_tags', 'export_cover', 'export_edit', 'export_theme', 'export_youtube', 'find_versions', 'import_link', 'import_song_list', 'import_spotify_link', 'import_theme', 'lastfm_connect', 'merge_duplicates', 'nearby_receive', 'nearby_send', 'open_licenses', 'open_windows_settings', 'play_preview', 'plex_pick', 'plugin_install', 'rescan_local', 'resolve_track', 'restart_app', 'save_background', 'save_cover', 'server_scrobble', 'server_sign_in', 'server_sign_out', 'server_star', 'server_sync', 'set_local_folders', 'share_import', 'share_playlist', 'share_preview', 'share_read_image', 'spotify_export_open', 'spotify_import', 'spotify_song', 'spotify_web_open', 'spotify_web_sign_out', 'sync_all', 'sync_join', 'sync_now', 'sync_offer', 'sync_setup', 'update_check', 'update_install', 'voice_listen', 'ytm_artist', 'ytm_follow', 'ytm_import', 'ytm_list', 'ytm_playlist_create', 'ytm_playlist_save', 'ytm_save', 'ytm_sign_in', 'ytm_sign_out', 'ytwatch_open'])

/** What Rust would say; a list, for all the commands no screen here reads. */
export function answer(cmd: string, args: Record<string, unknown>) {
  if (REFUSED.has(cmd)) throw new Error('Not in this demo: install Legato for that')
  return (ANSWERS[cmd] ?? (() => []))(args)
}
