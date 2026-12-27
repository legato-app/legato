import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { withLocalNetwork } from './localNetwork'
import type { Box } from './artbox'
import type {
  AddReport,
  AlbumInfo,
  ArtistLink,
  ArtistPath,
  Bio,
  Bookmark,
  CacheStats,
  CastDevice,
  CastStatus,
  Chapter,
  Contact,
  CountedFolder,
  DesktopSupport,
  DetectInput,
  Detection,
  DetectLayers,
  DeviceOffer,
  DeviceOfferEvent,
  DevicesStatus,
  Direction,
  DiscordCard,
  Dropped,
  Edit,
  EditDraft,
  Effects,
  ExportReport,
  FileList,
  FileOffer,
  FileTags,
  FileTransfer,
  FindReport,
  Heard,
  ImportDoubt,
  JumpPlaylist,
  LastfmStatus,
  LibraryChanges,
  LibraryData,
  LibraryHealth,
  LibraryPlaylist,
  LibraryTrack,
  LinkImport,
  Listen,
  ListenbrainzStatus,
  ListImport,
  ListRef,
  LiveReport,
  LiveSettings,
  Lmix,
  LyricHit,
  Lyrics,
  LyricsAsk,
  LyricsChoice,
  MediaNow,
  Merged,
  Mix,
  NearbyState,
  NewRelease,
  OfflineEstimate,
  OfflineStatus,
  OutputDevices,
  Pickup,
  Play,
  PlayerCommand,
  PlayerLevels,
  PlayerStatus,
  PlaylistEdit,
  PlexPin,
  PlexServer,
  PluginCall,
  PluginInfo,
  PluginInspect,
  PodcastFeed,
  Pref,
  ProfilesView,
  PushFailed,
  RadioStation,
  RemoteLink,
  RemoteSong,
  RoomEvent,
  RoomFind,
  RoomHeard,
  RoomNow,
  RoomReaction,
  RoomSong,
  RoomStatus,
  Scrobble,
  SearchResults,
  ServerExposure,
  ServerKind,
  ServerStatus,
  ServerSync,
  ShareCode,
  SharedSong,
  SharePreview,
  Shelf,
  ShieldStatus,
  ShortcutEntry,
  SongCredit,
  SongEnds,
  SongRelease,
  SongTags,
  Source,
  SourceStatus,
  SponsorSegment,
  SpotifyExport,
  SpotifyImport,
  SpotifyLibraryImport,
  SpotifyList,
  SpotifyPick,
  SpotifyProgress,
  Storage,
  SyncProbe,
  SyncReport,
  SyncStatus,
  SystemAccent,
  TagsSaved,
  Taken,
  TasteSignal,
  ThemeCodeReview,
  Track,
  UpdateStatus,
  WatchCmd,
  WatchRect,
  WatchReport,
  VideoSongs,
  YtmAccount,
  YtmAccounts,
  YtmArtist,
  YtmArtistLink,
  YtmCharts,
  YtmCreated,
  YtmExplore,
  YtmHistoryDay,
  YtmHome,
  YtmLibraryPage,
  YtmLibraryPart,
  YtmListPage,
  YtmMoodGroup,
  YtmMore,
  YtmMorePage,
  YtmPlaylistChange,
  YtmPlaylistDetails,
  YtmSearch,
  YtmSearchScope,
} from './generated'

// Every type the commands and events carry is a Rust type: `pnpm types` (ts-rs) writes it into ./generated, never by hand.
// Re-exported here, so features import them from the api.
export * from './generated'

/** Services with an account to connect. */
export type Service = Extract<Source, 'youtube'>

/** Stable identity of a playlist: service + its id there (survives re-imports); own playlists by row id. */
export const playlistKey = (p: Pick<LibraryPlaylist, 'id' | 'source' | 'sourceId' | 'custom'>) => (p.custom ? `custom:${p.id}` : `${p.source}:${p.sourceId}`)

export const accountKey = (a: YtmAccount) => (a.pageId ? `${a.authuser}:${a.pageId}` : String(a.authuser))

/** This page's id for the visualizer stream (api.vizPage). */
const vizPageId = Math.random().toString(36).slice(2) + Date.now().toString(36)

/** Typed wrappers over Tauri commands (src-tauri/src/lib.rs). Rejections = error string. */
export const api = {
  sourcesStatus: async () =>
    Object.fromEntries(await invoke<[Service, SourceStatus][]>('sources_status')) as Record<Service, SourceStatus>,
  /** Once at start: the removed app-key path's leftovers leave the keychain. True when there was a key or sign-in. */
  spotifyKeyRetire: () => invoke<boolean>('spotify_key_retire'),
  removeSpotifyImports: () => invoke<void>('remove_spotify_imports'),
  /** `auto`: the automatic one, which reads only the lists that may have changed. */
  sync: (auto: boolean) => invoke<SyncReport>('sync_all', { auto }),
  library: () => invoke<LibraryData>('library'),
  /** null = too much changed: read the library whole. */
  libraryChanges: () => invoke<LibraryChanges | null>('library_changes'),
  playlistTracks: (id: number) => invoke<LibraryTrack[]>('playlist_tracks', { id }),
  /** New playlist id for create / duplicate. */
  editPlaylist: (edit: PlaylistEdit) => invoke<number | null>('edit_playlist', { edit }),
  /** Every occurrence out of a playlist: custom here, YouTube Music on the account (owner only; Liked = unlike). */
  removeFromPlaylist: (id: number, trackId: number) => invoke<void>('remove_from_playlist', { id, trackId }),
  /** Out of the library and every playlist here; syncs and folder scans leave it out. */
  removeFromLibrary: (trackId: number) => invoke<void>('remove_from_library', { trackId }),
  /** Duplicates: `others` become `keep` (every source, playlist spot and play on one song). */
  mergeTracks: (keep: number, others: number[]) => invoke<void>('merge_duplicates', { keep, others }),
  /** Songs not found: a search hit becomes the version of row `trackId` (no row of its own). */
  pickVersion: (trackId: number, track: Track) => invoke<void>('pick_version', { trackId, track }),
  /** The songs of the long video a pasted link names, when it is a list of them (a mix, a compilation). Null: one song, as any other. */
  videoSongs: (url: string) => invoke<VideoSongs | null>('video_songs', { url }),
  /** Pasted YouTube link → library. Returns "Artist – Title". */
  addLink: (url: string) => invoke<[number, string]>('add_link', { url }),
  /** A pasted Spotify song link, found on YouTube; nothing is added. */
  spotifySong: (link: string) => invoke<Track>('spotify_song', { link }),
  searchCatalogs: (query: string, country: string) => invoke<SearchResults>('search_catalogs', { query, country }),
  /** What YouTube's search box would suggest (lang = interface language). */
  searchSuggestions: (query: string, lang: string, country: string) => invoke<string[]>('search_suggestions', { query, lang, country }),
  /** Returns library row id. Finds a YouTube version when missing (1 search). */
  addTrack: (track: Track) => invoke<number>('add_track', { track }),
  /** Search hit with its YouTube version (one search if missing), nothing written: play without adding. */
  resolveTrack: (track: Track) => invoke<Track>('resolve_track', { track }),
  /** mood = a chip's params: the home filtered to it. */
  ytmHome: (mood?: string) => invoke<YtmHome>('ytm_home', { mood: mood ?? null }),
  ytmList: (list: ListRef) => invoke<Track[]>('ytm_list', { list }),
  /** Null = no artist of that name on YouTube Music. Works signed out. */
  ytmArtist: (name: string, titles?: string[], video?: string) => invoke<YtmArtist | null>('ytm_artist', { name, titles, video }),
  ytmChannel: (id: string) => invoke<YtmArtist | null>('ytm_channel', { id }),
  /** An album's or a playlist's page (never a radio's). Works signed out. */
  ytmPage: (list: ListRef) => invoke<YtmListPage>('ytm_page', { list }),
  /** Into the account's library, or out of it; `saveId`, `account`: the page's. */
  ytmSave: (list: ListRef, saveId: string, account: string, on: boolean) => invoke<void>('ytm_save', { list, saveId, account, on }),
  /** YouTube Music's search over every kind; `next`: the last page's token, for one kind only. Works signed out. */
  ytmSearch: (query: string, scope: YtmSearchScope, next: string | null = null) => invoke<YtmSearch>('ytm_search', { query, scope, next }),
  ytmExplore: () => invoke<YtmExplore>('ytm_explore'),
  ytmMoods: () => invoke<YtmMoodGroup[]>('ytm_moods'),
  /** `country`: two capital letters, "ZZ" = the whole world. */
  ytmCharts: (country: string) => invoke<YtmCharts>('ytm_charts', { country }),
  /** The page behind a shelf's "Show all" or a mood; `next`: the last page's token. */
  ytmMore: (more: YtmMore, next: string | null = null) => invoke<YtmMorePage>('ytm_more', { more, next }),
  /** What the account saved, read live; `next`: the last page's token. Signed in only. */
  ytmLibrary: (part: YtmLibraryPart, next: string | null = null) => invoke<YtmLibraryPage>('ytm_library', { part, next }),
  /** The account's own listening history. Signed in only. */
  ytmHistory: () => invoke<YtmHistoryDay[]>('ytm_history'),
  ytmFollow: (channel: string, on: boolean) => invoke<void>('ytm_follow', { channel, on }),
  /** Every artist the account follows. Signed in only. */
  ytmFollowed: () => invoke<YtmArtistLink[]>('ytm_followed'),
  /** A song's Related tab, by its YouTube id; empty when it has none. Works signed out. */
  ytmRelated: (video: string) => invoke<Shelf[]>('ytm_related', { video }),
  /** An imported YouTube playlist's details on the account; `id`: its row here. */
  ytmPlaylistDetails: (id: number) => invoke<YtmPlaylistDetails>('ytm_playlist_details', { id }),
  /** Only what `change` holds. */
  ytmPlaylistSave: (id: number, change: YtmPlaylistChange) => invoke<void>('ytm_playlist_save', { id, change }),
  /** A private playlist on the account, and its row here. */
  ytmPlaylistCreate: (name: string, trackIds: number[]) => invoke<YtmCreated>('ytm_playlist_create', { name, trackIds }),
  /** The first sign-in's import, told on onSpotifyImport. */
  ytmImport: () => invoke<SpotifyLibraryImport>('ytm_import'),
  tempoScan: (limit: number) => invoke<number>('tempo_scan', { limit }),
  discordLoginStatus: () => invoke<DiscordCard | null>('discord_login_status'),
  discordLoginConnect: () => invoke<DiscordCard>('discord_login_connect'),
  discordLoginDisconnect: () => invoke<null>('discord_login_disconnect'),
  lastfmStatus: () => invoke<LastfmStatus>('lastfm_status'),
  /** Key + shared secret from last.fm/api, then the user allows the app on last.fm (browser). Returns the user name. */
  lastfmConnect: (key: string, secret: string) => invoke<string>('lastfm_connect', { key, secret }),
  lastfmDisconnect: () => invoke<void>('lastfm_disconnect'),
  lastfmNowPlaying: (scrobble: Scrobble) => invoke<void>('lastfm_now_playing', { scrobble }),
  /** Listens still waiting (offline). */
  lastfmScrobble: (scrobble: Scrobble) => invoke<number>('lastfm_scrobble', { scrobble }),
  listenbrainzStatus: () => invoke<ListenbrainzStatus>('listenbrainz_status'),
  /** User token from listenbrainz.org › Settings, checked there. Returns the user name. */
  listenbrainzConnect: (token: string) => invoke<string>('listenbrainz_connect', { token }),
  listenbrainzDisconnect: () => invoke<void>('listenbrainz_disconnect'),
  listenbrainzNowPlaying: (listen: Listen) => invoke<void>('listenbrainz_now_playing', { listen }),
  /** Listens still waiting (offline, too fast). */
  listenbrainzSubmit: (listen: Listen) => invoke<number>('listenbrainz_submit', { listen }),
  /** Your music servers (Settings › Accounts), never their passwords. */
  serverStatus: () => invoke<ServerStatus[]>('server_status'),
  /** How an address as typed would be reached (null = not an address yet): the plain-http warning. */
  serverExposure: (address: string) => invoke<ServerExposure | null>('server_exposure', { address }),
  /** Checked with the server (Subsonic's `ping`, Jellyfin's token), then kept in the keychain. Plex: `plexSignIn`. */
  serverSignIn: (kind: ServerKind, address: string, user: string, password: string, plain = false, pin?: string) => invoke<ServerStatus>('server_sign_in', { kind, address, user, password, plain, pin }),
  serverSignOut: (key: string) => invoke<void>('server_sign_out', { key }),
  serverSync: (key: string) => invoke<ServerSync>('server_sync', { key }),
  /** Like = star on the server, unlike = unstar. `id` = the song's server id. */
  serverStar: (id: string, on: boolean) => invoke<void>('server_star', { id, on }),
  /** A play to the server: now playing (false, no position) at its start; at its end the position heard and whether it counts. */
  serverScrobble: (id: string, startedAtMs: number, submission: boolean, positionMs?: number) => invoke<void>('server_scrobble', { id, startedAtMs, submission, positionMs: positionMs ?? null }),
  /** Sign in with Plex: a PIN, Plex's own page opened in the browser with it. */
  plexSignIn: () => invoke<PlexPin>('plex_sign_in'),
  /** Waits for the user on Plex's page (a few minutes at most), then the account's servers. */
  plexWait: () => invoke<PlexServer[]>('plex_wait'),
  plexCancel: () => invoke<void>('plex_cancel'),
  /** The server picked: its best address, its token in the keychain. */
  plexPick: (id: string) => invoke<ServerStatus>('plex_pick', { id }),
  /** Year and every song of an album from the Apple catalog, with which ones you have. Null = not in the store. */
  /** `keptOnly`: null rather than a request, when the answer isn't kept. */
  albumInfo: (artist: string, album: string, trackIds: number[], country: string, keptOnly = false) => invoke<AlbumInfo | null>('album_info', { artist, album, trackIds, country, keptOnly }),
  /** YouTube versions for tracks with no full source (1 search each, daily budget). */
  findVersions: (ids: number[]) => invoke<FindReport>('find_versions', { ids }),
  /** Real covers for Apple tracks (1 batched lookup). Returns tracks updated. */
  backfillArt: (country: string) => invoke<number>('backfill_art', { country }),
  /** Apple 30 s preview into the local engine. Returns the Apple Music page. */
  /** loudness: the preview measured first, for Volume normalisation. */
  playPreview: (id: string, country: string, loudness: boolean, run: number) => invoke<string>('play_preview', { id, country, loudness, run }),
  /** With a password: a link sealed with it, and no QR code. */
  sharePlaylist: (id: number, password?: string) => invoke<ShareCode>('share_playlist', { id, password: password ?? null }),
  /** A one-song share for the share card: its link and the QR modules drawn in the card's corner. */
  songCode: (title: string, artist: string, youtube: string | null) => invoke<ShareCode>('song_code', { title, artist, youtube }),
  /** A shared code with one song, ready to play (nothing written to the library). */
  shareSong: (code: string, country: string, password?: string) => invoke<SharedSong>('share_song', { code, country, password: password ?? null }),
  /** Parses a link or QR text; counts tracks already in the library. Null: a protected share, ask for its password (or ask again). */
  sharePreview: (code: string, password?: string) => invoke<SharePreview | null>('share_preview', { code, password: password ?? null }),
  /** QR text from a PNG / JPEG file. */
  shareReadImage: (path: string) => invoke<string>('share_read_image', { path }),
  shareImport: (code: string, country: string, password?: string) => invoke<SpotifyLibraryImport>('share_import', { code, country, password: password ?? null }),
  /** Offers the playlist on the local network; returns the 6-digit code. */
  nearbySend: (id: number) => withLocalNetwork(() => invoke<string>('nearby_send', { id })),
  nearbyStatus: () => invoke<NearbyState>('nearby_status'),
  nearbyStop: () => invoke<void>('nearby_stop'),
  /** Finds the sender on the network; returns a share link for the import dialog. */
  nearbyReceive: (code: string) => withLocalNetwork(() => invoke<string>('nearby_receive', { code })),
  recordPlay: (play: Play) => invoke<void>('record_play', { play }),
  /** A walk between two library artists through the ones you listen to together; null = no chain. */
  artistPath: (from: string, to: string) => invoke<ArtistPath | null>('artist_path', { from, to }),
  /** Today's mixes, from local history and custom playlists. */
  mixes: () => invoke<Mix[]>('mixes', { utcOffset: -new Date().getTimezoneOffset() * 60 }),
  /** What the recommendation reads about every library song with a signal (decayed plays, last played, recent skips, liked, less, never); a song not listed has none. */
  tasteSignals: () => invoke<TasteSignal[]>('taste_signals', { utcOffset: -new Date().getTimezoneOffset() * 60 }),
  /** less = ranked lower in mixes, never = left out, null = back to normal. */
  setTrackPref: (trackId: number, pref: Pref | null) => invoke<void>('set_track_pref', { trackId, pref }),
  /** Your rating of a song in half stars (1..=10); 0 takes it off. */
  setRating: (trackId: number, stars: number) => invoke<void>('set_rating', { trackId, stars }),
  /** The user's word: music (true), not music (false), null = the app's guess again. */
  setMusic: (trackIds: number[], music: boolean | null) => invoke<void>('set_music', { trackIds, music }),
  /** "Never in mixes" on a song a mix discovered (not in the library): remembered by title and artist; `block` false undoes it. */
  blockFind: (title: string, artist: string, block = true) => invoke<void>('block_find', { title, artist, block }),
  /** "Not explicit" on songs a source marked explicit (true), or back (false). */
  setExplicit: (trackIds: number[], ok: boolean) => invoke<void>('set_explicit', { trackIds, ok }),
  /** Edit song info: local songs' tags rewritten in their files (one or several, in this order), only what's given. */
  editTags: (trackIds: number[], tags: SongTags) => invoke<TagsSaved>('edit_tags', { trackIds, tags }),
  /** A book's chapters (an m4b of the library); empty for any other song. */
  trackChapters: (trackId: number) => invoke<Chapter[]>('track_chapters', { trackId }),
  translateLyrics: (lines: string[], to: string) => invoke<string[]>('translate_lyrics', { lines, to }),
  songEnds: (trackIds: number[]) => invoke<SongEnds[]>('song_ends', { trackIds }),
  castScan: () => invoke<CastDevice[]>('cast_scan'),
  castPlay: (deviceId: string, trackId: number, title: string, positionMs: number) => invoke<void>('cast_play', { deviceId, trackId, title, positionMs }),
  castControl: (deviceId: string, action: 'pause' | 'play' | 'stop', ms: number) => invoke<void>('cast_control', { deviceId, action, ms }),
  /** What the device cast to is doing: asked only while casting. */
  castStatus: (deviceId: string) => invoke<CastStatus>('cast_status', { deviceId }),
  castVolume: (deviceId: string, level: number) => invoke<void>('cast_volume', { deviceId, level }),
  youtubeChapters: (videoId: string) => invoke<Chapter[]>('youtube_chapters', { videoId }),
  /** Songs by artists close to the three you play most, from Last.fm (your own key; once a day); not in the library, no ids. */
  lastfmDiscoveries: () => invoke<Track[]>('lastfm_discoveries'),
  /** Each local song's tags, for Edit song info to start from. */
  readTags: (trackIds: number[]) => invoke<FileTags[]>('read_tags', { trackIds }),
  /** A picture file picked for a cover, small, as a `data:` address; null when it can't be drawn. */
  pickedCover: (path: string) => invoke<string | null>('picked_cover', { path }),
  /** Edit song info › Look up on MusicBrainz: the releases a song is on (one request; its title and artist sent). */
  songReleases: (title: string, artist: string, album: string, durationMs: number | null) => invoke<SongRelease[]>('song_releases', { title, artist, album, durationMs }),
  /** A local song's lyrics (LRC or plain) saved into its file: the .lrc beside it, else its tags (tags.rs). */
  writeLyrics: (trackId: number, text: string) => invoke<void>('write_lyrics', { trackId, text }),
  clearHistory: () => invoke<void>('clear_history'),
  /** Private YouTube playlist; same one updated on later exports. */
  exportYoutube: (id: number) => invoke<ExportReport>('export_youtube', { id }),
  /** Opens music.youtube.com to sign in (no keys). */
  ytmSignIn: (add = false) => invoke<void>('ytm_sign_in', { add }),
  ytmSignOut: () => invoke<void>('ytm_sign_out'),
  /** Public Spotify playlist / album link → imported playlist (no account); tracks get their YouTube version. */
  importSpotifyLink: (url: string) => invoke<SpotifyImport>('import_spotify_link', { url }),
  /** Settings › General › Library backup: the whole library in one file (sign-ins stay out). */
  libraryBackup: (path: string) => invoke<string>('library_backup', { path }),
  /** A backup replaces the library, then the app restarts on it (no answer on success). */
  libraryRestore: (path: string) => invoke<void>('library_restore', { path }),
  /** What the backup holds and this library doesn't, added (its settings too when `settings`); nothing here goes. */
  libraryMergeBackup: (path: string, settings: boolean) => invoke<Merged>('library_merge_backup', { path, settings }),
  /** Android's picker addresses (shared/files.ts): a picked file copied into the cache, its path. A path stays. */
  pickedIn: (address: string) => invoke<string>('picked_in', { address }),
  /** Where to write a file that goes out to an address: name in the cache. */
  pickedTemp: (name: string) => invoke<string>('picked_temp', { name }),
  /** The file at path copied out to the address the user picked; its name there. */
  pickedOut: (path: string, address: string) => invoke<string>('picked_out', { path, address }),
  /** Explorer's drop: folders watched, audio files outside them kept, one rescan. */
  addDropped: (paths: string[]) => invoke<Dropped>('add_dropped', { paths }),
  /** A dropped or pasted Discord link: Rust checks and fetches it, keeps the file and says which kind (null: no Discord link in the text). */
  discordTake: (text: string) => invoke<Taken | null>('discord_take', { text }),
  /** Deezer or Apple Music playlist / album link, or a YouTube playlist's → a playlist of yours (no account); songs found on YouTube. */
  importLink: (url: string) => invoke<LinkImport>('import_link', { url }),
  /** Ends a running importLink, importSpotifyLink or importSongList ("canceled", nothing made). */
  importLinkStop: () => invoke<void>('import_link_stop'),
  /** Those imports' songs so far: how many are done, how many there are, and the list's name (importSongList's). */
  onImportProgress: (cb: (done: number, total: number, name?: string) => void) => listen<[number, number, string?]>('import-progress', (e) => cb(...e.payload)),
  /** Add music, a list of songs: text or a .txt / .csv file, each song found on YouTube, a playlist of the ones found. */
  importSongList: (name: string, text: string | null, path: string | null) => invoke<ListImport>('import_song_list', { name, text, path }),
  /** M3U / M3U8, XSPF or CSV by the extension of `path` (a file the user picked). */
  exportPlaylistFile: (playlistId: number, path: string) => invoke<void>('export_playlist_file', { playlistId, path }),
  /** Spotify's page in an app window, to sign in before its lists are read. */
  spotifyWebOpen: () => invoke<void>('spotify_web_open'),
  /** Signed in on Spotify's page. */
  spotifyWebStatus: () => invoke<boolean>('spotify_web_status'),
  spotifyWebSignOut: () => invoke<void>('spotify_web_sign_out'),
  /** Closes Spotify's window; the session stays. */
  spotifyWebClose: () => invoke<void>('spotify_web_close'),
  /** The signed-in user's playlists, read from Spotify's window. */
  spotifyLists: () => invoke<SpotifyList[]>('spotify_lists'),
  /** Reads the ticked lists there and imports them. Ended by importLinkStop ("canceled", lists saved so far stay). */
  spotifyImport: (picks: SpotifyPick[]) => invoke<SpotifyLibraryImport>('spotify_import', { picks }),
  /** Apple Music's own web player in an app window, on its sign-in sheet when signed out. */
  appleWebOpen: () => invoke<void>('apple_web_open'),
  appleWebStatus: () => invoke<boolean>('apple_web_status'),
  appleWebClose: () => invoke<void>('apple_web_close'),
  /** The signed-in user's playlists, read from Apple Music's window. */
  appleLists: () => invoke<SpotifyList[]>('apple_lists'),
  /** The ticked playlists imported; progress on onSpotifyImport. */
  appleImport: (picks: SpotifyPick[]) => invoke<SpotifyLibraryImport>('apple_import', { picks }),
  /** Opens Exportify's page; its file comes back on onSpotifyExport. */
  spotifyExportOpen: () => invoke<void>('spotify_export_open'),
  spotifyExportClose: () => invoke<void>('spotify_export_close'),
  /** Spotify track links pasted (its app copies a list's songs so): each named from its embed page, then the import screen. */
  importSpotifyTracks: (name: string, text: string) => invoke<SpotifyLibraryImport>('import_spotify_tracks', { name, text }),
  /** Exportify's file or Spotify's own data export, picked by the user: its lists, held for spotifyExportImport. */
  spotifyExportFile: (path: string) => invoke<SpotifyList[]>('spotify_export_file', { path }),
  /** Imports the ticked lists of that file. Ended by importLinkStop ("canceled", lists saved so far stay). */
  spotifyExportImport: (picks: SpotifyPick[]) => invoke<SpotifyLibraryImport>('spotify_export_import', { picks }),
  /** An iTunes / MusicBee library file (iTunes Music Library.xml): its playlists, to tick. */
  libraryFileLists: (path: string) => invoke<FileList[]>('library_file_lists', { path }),
  /** The ticked ones through the import screen ("spotify-import" events), each a playlist of yours. */
  libraryFileImport: (path: string, picks: SpotifyPick[]) => invoke<SpotifyLibraryImport>('library_file_import', { path, picks }),
  notFound: () => invoke<number[]>('not_found'),
  /** A song with no way to play yet, looked up on YouTube now at the imports' pace (Against Liner 13). True: found. */
  findNow: (trackId: number) => invoke<boolean>('find_now', { trackId }),
  libraryHealth: () => invoke<LibraryHealth>('library_health'),
  notFoundSearch: () => invoke<SpotifyLibraryImport>('not_found_search'),
  onSpotifyExport: (cb: (r: SpotifyExport) => void) => listen<SpotifyExport>('spotify-export', (e) => cb(e.payload)),
  onSpotifyImport: (cb: (p: SpotifyProgress) => void) => listen<SpotifyProgress>('spotify-import', (e) => cb(e.payload)),
  /** An import's match its length doesn't back: the song and the videos to pick from (Against Liner 9). */
  onImportDoubt: (cb: (d: ImportDoubt) => void) => listen<ImportDoubt>('import-doubt', (e) => cb(e.payload)),
  /** Every account in the Google session + keys of those synced. */
  ytmAccounts: () => invoke<YtmAccounts>('ytm_accounts'),
  /** Synced accounts, in order (first = exports). */
  setYtmAccounts: (accounts: YtmAccount[]) => invoke<void>('set_ytm_accounts', { accounts }),
  /** Account key ("spotify", "youtube:<accountKey>") → direction; missing = both. */
  syncDirections: () => invoke<Record<string, Direction>>('sync_directions'),
  setSyncDirection: (key: string, direction: Direction) => invoke<void>('set_sync_direction', { key, direction }),
  localFolders: () => invoke<string[]>('local_folders'),
  /** Saves folders, rescans. Returns local file count. */
  setLocalFolders: (folders: string[]) => invoke<number>('set_local_folders', { folders }),
  /** The system's Music and Downloads folders with their songs counted (no tags read). */
  countSongs: () => invoke<CountedFolder[]>('count_songs'),
  rescanLocal: () => invoke<number>('rescan_local'),
  /** A folder from Android's folder picker as its real path; null when Legato can't read it (never watched then). */
  pickedFolder: (authority: string, id: string, volumes: Record<string, string>) => invoke<string | null>('picked_folder', { authority, id, volumes }),
  /** Windows: the paths of files dropped on the window (file_drop.rs). */
  onFilesDropped: (cb: (paths: string[]) => void) => listen<string[]>('files-dropped', (e) => cb(e.payload)),
  /** A watched local folder changed and was scanned again (src-tauri folders.rs): local file count. */
  onLocalChanged: (cb: (count: number) => void) => listen<number>('local-changed', (e) => cb(e.payload)),
  /** A change a service refused after the fact (push.rs): kept to be sent again, or already undone in the library. */
  onPushFailed: (cb: (f: PushFailed) => void) => listen<PushFailed>('push-failed', (e) => cb(e.payload)),
  /** A second launch from a taskbar Jump List entry: `jumpPending` has it. */
  onJump: (cb: () => void) => listen('jump', () => cb()),
  /** Files read so far by a scan of the local folders: [done, total] (the last one has done = total). */
  onScan: (cb: (progress: [number, number]) => void) => listen<[number, number]>('scan-progress', (e) => cb(e.payload)),
  /** A second launch from a `legato://` link (protocol.rs): `linkPending` has it. */
  onLink: (cb: () => void) => listen('link', () => cb()),
  /** The `legato://` link this launch or a later one was started from, once (untrusted text). */
  linkPending: () => invoke<string | null>('link_pending'),
  /** The alarm's time came (alarm.rs); `missed`: the PC was asleep then, not rung. */
  onAlarm: (cb: (missed: boolean) => void) => Promise.all([listen('alarm', () => cb(false)), listen('alarm-missed', () => cb(true))]).then((offs) => () => offs.forEach((f) => f())),
  /** The alarm's next ring (unix ms), or none: kept in Rust, so it rings from the tray too. */
  setAlarm: (at: number | null) => invoke<void>('set_alarm', { at }),
  /** The Jump List entry this launch or a later one was started from, once: 'shuffle' or 'playlist:<id>'. */
  jumpPending: () => invoke<string | null>('jump_pending'),
  /** The taskbar's Jump List written again: Shuffle all, then these playlists (installed app on Windows only). */
  setJumpList: (shuffle: string, recent: string, playlists: JumpPlaylist[]) => invoke<void>('set_jump_list', { shuffle, recent, playlists }),
  player: (cmd: PlayerCommand) => invoke<void>('player', { cmd }),
  playerStatus: () => invoke<PlayerStatus>('player_status'),
  sponsorSegments: (video: string) => invoke<SponsorSegment[]>('sponsor_segments', { video }),
  /** Local and server songs about to play: their silences (`silence`) and how loud they are (`loudness`) go to the engine.
   *  `albums`: the files of each album they play in order. `albumGain`: a file's album gain even outside of one. */
  localPrepare: (paths: string[], silence: boolean, loudness: boolean, albums: string[][], albumGain: boolean) => invoke<void>('local_prepare', { paths, silence, loudness, albums, albumGain }),
  /** A server song heard through: how loud it was (LUFS, true peak), for its next plays. */
  keepLoudness: (path: string, lufs: number, peak: number) => invoke<void>('keep_loudness', { path, lufs, peak }),
  /** Volume normalisation: up to `limit` library files never measured are, quietly. Returns how many were (0: none left, or not now). */
  loudnessScan: (limit: number) => invoke<number>('loudness_scan', { limit }),
  /** A local file's shape for the seek bar (0 to 255 along the song), measured once and kept; null when unreadable. */
  localWaveform: (path: string) => invoke<number[] | null>('local_waveform', { path }),
  /** Live processing of local files (crates/dsp): applies from the next block, nothing restarts. */
  playerLive: (settings: LiveSettings) => invoke<void>('player_live', { settings }),
  /** Live Editor: a song's saved edits (key from effects.ts songKey), or the presets (null). */
  edits: (song: string | null) => invoke<Edit[]>('edits', { song }),
  saveEdit: (id: number | null, song: string | null, name: string, effects: Effects) => invoke<number>('save_edit', { id, song, name, effects }),
  deleteEdit: (id: number) => invoke<void>('delete_edit', { id }),
  activateEdit: (song: string, id: number | null) => invoke<void>('activate_edit', { song, id }),
  /** Live Editor settings not saved as a version (kept through a close), per song. */
  editDraft: (song: string) => invoke<EditDraft | null>('edit_draft', { song }),
  saveEditDraft: (song: string, draft: EditDraft | null) => invoke<void>('save_edit_draft', { song, draft }),
  /** Live Editor: a local file's copy with the effects applied, as a new WAV (the original is only read). */
  exportEdit: (input: string, output: string, effects: Effects) => invoke<void>('export_edit', { input, output, effects }),
  exportStop: () => invoke<void>('export_stop'),
  /** Export progress, 0..1 (null: length unknown). */
  onExport: (cb: (progress: number | null) => void) => listen<number | null>('export', (e) => cb(e.payload)),
  /** Sync Mode (syncmode.rs): this PC's state, folders found, PCs met. */
  syncStatus: () => invoke<SyncStatus>('sync_status'),
  /** Hosts talked to today (Settings › Privacy); utcOffset: local time's from UTC, seconds. */
  netToday: (utcOffset: number) => invoke<Contact[]>('net_today', { utcOffset }),
  /** Before setting up a folder: is another PC syncing there, with a password? */
  syncProbe: (folder: string) => invoke<SyncProbe>('sync_probe', { folder }),
  syncSetup: (folder: string, password: string | null) => invoke<Merged>('sync_setup', { folder, password }),
  syncStop: () => invoke<void>('sync_stop'),
  syncNow: () => invoke<Merged>('sync_now'),
  syncDismiss: () => invoke<void>('sync_dismiss'),
  /** Your devices (devices.rs): this one, trusted and nearby ones, the code shown.
   *  `looking`: the list is on screen, so each device is asked every few seconds whether it is there. */
  devicesStatus: (looking = false) => invoke<DevicesStatus>('devices_status', { looking }),
  devicesNetwork: (on: boolean) => (on ? withLocalNetwork(() => invoke<void>('devices_network', { on })) : invoke<void>('devices_network', { on })),
  devicesAuto: (on: boolean) => invoke<void>('devices_auto', { on }),
  /** A code and its QR code for another device; the pairing's end comes as a "device-offer" event. */
  deviceOffer: (trust: boolean) => withLocalNetwork(() => invoke<DeviceOffer>('device_offer', { trust })),
  deviceOfferStop: (code: string) => invoke<void>('device_offer_stop', { code }),
  /** The code another device shows, or the link of its QR code. */
  devicePair: (code: string, link: string | null, trust: boolean) => withLocalNetwork(() => invoke<Merged>('device_pair', { code, link, trust })),
  deviceSync: (id: string) => withLocalNetwork(() => invoke<Merged>('device_sync', { id })),
  deviceForget: (id: string) => invoke<void>('device_forget', { id }),
  devicesWake: () => invoke<void>('devices_wake'),
  /** Sends these songs' local files to a paired device (filesend.rs); the rest comes as "file-transfer" events. */
  filesSend: (device: string, tracks: number[]) => withLocalNetwork(() => invoke<void>('files_send', { device, tracks })),
  /** The answer to a "file-offer" (yes: receive). */
  filesAnswer: (yes: boolean) => invoke<void>('files_answer', { yes }),
  filesCancel: (sending: boolean) => invoke<void>('files_cancel', { sending }),
  /** Where files from the user's other devices land when no folder is picked (Settings). */
  filesFolder: () => invoke<string>('files_folder'),
  onFileOffer: (cb: (offer: FileOffer) => void) => listen<FileOffer>('file-offer', (e) => cb(e.payload)),
  onFileTransfer: (cb: (transfer: FileTransfer) => void) => listen<FileTransfer>('file-transfer', (e) => cb(e.payload)),
  /** Another PC's last song, if one came in since launch (pick up on another PC). */
  syncPickup: () => invoke<Pickup | null>('sync_pickup'),
  /** Another PC's changes were merged here: reload. */
  onSync: (cb: (m: Merged) => void) => listen<Merged>('sync', (e) => cb(e.payload)),
  /** PCs whose file in the sync folder can't be read, once for each (their names). */
  onSyncUnreadable: (cb: (names: string[]) => void) => listen<string[]>('sync-unreadable', (e) => cb(e.payload)),
  onDevices: (cb: () => void) => listen('devices', () => cb()),
  onDeviceOffer: (cb: (r: DeviceOfferEvent) => void) => listen<DeviceOfferEvent>('device-offer', (e) => cb(e.payload)),
  onSyncPickup: (cb: (p: Pickup) => void) => listen<Pickup>('sync-pickup', (e) => cb(e.payload)),
  /** Listening rooms on the local network (rooms.rs): lead one, or join one and follow it. */
  roomStatus: () => invoke<RoomStatus>('room_status'),
  roomStart: () => withLocalNetwork(() => invoke<RoomStatus>('room_start')),
  roomEnd: () => invoke<void>('room_end'),
  /** The room led here opened to the internet (desktop): its invite link comes in the status. */
  roomOpenInternet: () => invoke<RoomStatus>('room_open_internet'),
  /** The host's player: what plays now (its time is taken in Rust). */
  roomHostNow: (now: RoomNow) => invoke<void>('room_host_now', { now }),
  roomHostNext: (songs: RoomSong[]) => invoke<void>('room_host_next', { songs }),
  roomReact: (reaction: RoomReaction) => invoke<void>('room_react', { reaction }),
  /** Rooms on this network (3 s of listening). */
  roomsNearby: () => withLocalNetwork(() => invoke<RoomHeard[]>('rooms_nearby')),
  /** A room heard (`id`) or scanned (`link`) with its code. */
  roomJoin: (id: string | null, link: string | null, code: string) => withLocalNetwork(() => invoke<RoomStatus>('room_join', { id, link, code })),
  roomLeave: () => invoke<void>('room_leave'),
  /** A room's song on this side; `now`: it plays now (a search may wait out the pace), else ahead of time. */
  roomResolve: (song: RoomSong, now: boolean) => invoke<RoomFind>('room_resolve', { song, now }),
  onRoom: (cb: (e: RoomEvent) => void) => listen<RoomEvent>('room', (e) => cb(e.payload)),
  /** A picture for a theme's background, copied in by content. Returns its name (shared/art coverImage). */
  saveBackground: (path: string) => invoke<string>('save_background', { path }),
  /** A background no theme uses any more. */
  forgetBackground: (name: string) => invoke<void>('forget_background', { name }),
  /** A .theme file with the background picture inside. */
  exportTheme: (path: string, theme: object) => invoke<void>('export_theme', { path, theme }),
  /** A .theme file read: picture stored, theme JSON back (check it with sanitizeTheme). */
  importTheme: (path: string) => invoke<unknown>('import_theme', { path }),
  /** A visualizer preset file picked by the user (.milk, .json): its text (vizPresetList.ts reads it). */
  readPreset: (path: string) => invoke<string>('read_preset', { path }),
  /** A preset's .json written where the user picked. */
  writePreset: (path: string, text: string) => invoke<void>('write_preset', { path, text }),
  /** A theme's own code (src-tauri theme_code.rs): where it stands on this PC, allowed, or allowed no more. PC only, not in Lite. */
  themeCodeReview: (themeId: string, script: object) => invoke<ThemeCodeReview>('theme_code_review', { themeId, script }),
  themeCodeAllow: (themeId: string, script: object) => invoke<void>('theme_code_allow', { themeId, script }),
  themeCodeForget: (themeId: string) => invoke<void>('theme_code_forget', { themeId }),
  /** The current theme's code started, if this PC allowed it and the launch isn't a safe start: its id, else null. */
  themeCodeStart: (themeId: string, name: string, script: object) => invoke<string | null>('theme_code_start', { themeId, name, script }),
  themeCodeStop: () => invoke<void>('theme_code_stop'),
  themeCodeRunning: () => invoke<string | null>('theme_code_running'),
  /** Something the running theme's code may hear of (Rust checks its permissions and a blind test). */
  themeCodeEvent: (name: string, payload: unknown) => invoke<void>('theme_code_event', { name, payload }),
  /** Third-party plugins (src-tauri plugins.rs, crates/plugins). */
  plugins: () => invoke<PluginInfo[]>('plugins_list'),
  /** A folder before installing it: its manifest and the permissions it asks for. */
  pluginInspect: (folder: string) => invoke<PluginInspect>('plugin_inspect', { folder }),
  /** Copies and turns on the plugin in `folder`, its permissions approved. Returns its id. */
  pluginInstall: (folder: string) => invoke<string>('plugin_install', { folder }),
  pluginSet: (id: string, on: boolean) => invoke<void>('plugin_set', { id, on }),
  pluginUninstall: (id: string) => invoke<void>('plugin_uninstall', { id }),
  /** Its storage (settings) erased, a running one restarted. */
  pluginReset: (id: string) => invoke<void>('plugin_reset', { id }),
  pluginReply: (plugin: string, id: number, ok: boolean, value?: unknown, error?: string) => invoke<void>('plugin_reply', { plugin, id, ok, value: value ?? null, error: error ?? null }),
  /** A blind test opened or closed: while open, plugins learn nothing of what plays. */
  pluginQuiz: (open: boolean) => invoke<void>('plugin_quiz', { open }),
  /** What the player tells running plugins (`perms::EVENTS` checks each one's permission). */
  pluginEvent: (name: 'track' | 'playing' | 'ended' | 'seek' | 'volume' | 'queue', payload: unknown) => invoke<void>('plugin_event', { name, payload }),
  /** The built-in Discord presence's user moved to the bundled plugin, once. null: done before. */
  pluginAdoptDiscord: (settings: unknown) => invoke<'moved' | 'kept' | null>('plugin_adopt_discord', { settings }),
  /** A plugin's menu item ('command') or panel control ('panel') was used. */
  pluginInput: (plugin: string, name: 'command' | 'panel', payload: unknown) => invoke<void>('plugin_input', { plugin, name, payload }),
  /** The visualizer's frame for the plugin whose look shows: the latest only, never queued. */
  pluginFrame: (plugin: string, payload: unknown) => invoke<void>('plugin_frame', { plugin, payload }),
  pluginLog: (id: string) => invoke<string[]>('plugin_log', { id }),
  onPluginCall: (cb: (c: PluginCall) => void) => listen<PluginCall>('plugin-call', (e) => cb(e.payload)),
  onPluginState: (cb: (id: string) => void) => listen<string>('plugin-state', (e) => cb(e.payload)),
  /** Live Editor settings for the native engine. */
  playerEffects: (effects: Effects) => invoke<void>('player_effects', { effects }),
  /** What the native engine plays, as heard. */
  playerLevels: () => invoke<PlayerLevels>('player_levels'),
  /**
   * Visualizer frames from the native engine: packed bytes (crates/dsp `viz::Frame::pack`) at 60 Hz until vizStop,
   * one silent frame when the sound stops. `fine`: in 1/12-octave bands (121), else 1/6 (61); `wave`: with the wave
   * blocks. Resolves with a function that drops the handler.
   */
  vizStart: async (onFrame: (bytes: unknown) => void, ask = { fine: false, wave: false }) => {
    const frames = new Channel<unknown>(onFrame)
    await invoke<void>('viz_start', { page: vizPageId, frames, fine: ask.fine, wave: ask.wave })
    return () => void (frames.onmessage = () => {})
  },
  vizStop: () => invoke<void>('viz_stop'),
  /** This page owns the visualizer stream (once, at load): a start still in flight from the page before a reload is dropped. */
  vizPage: () => invoke<void>('viz_page', { page: vizPageId }),
  /** Voice search: one phrase through Windows' speech recognition. */
  voiceListen: () => invoke<Heard>('voice_listen'),
  voiceStop: () => invoke<void>('voice_stop'),
  /** Words heard so far. */
  onSpeech: (cb: (text: string) => void) => listen<string>('speech', (e) => cb(e.payload)),
  /** Music Detector: an AudD token is saved (keychain). */
  detectorStatus: () => invoke<boolean>('detector_status'),
  /** null forgets it. */
  setDetectorToken: (token: string | null) => invoke<void>('set_detector_token', { token }),
  /** Listens ~10 s through the microphone (memory only), AudD names the song. */
  /** input: the microphone, or what this PC plays (pause the app's own playback first). */
  detectSong: (market: string, input: DetectInput, layers: DetectLayers) => invoke<Detection>('detect_song', { market, input, layers }),
  detectStop: () => invoke<void>('detect_stop'),
  /** While listening: seconds so far, microphone level 0..1. */
  onDetect: (cb: (seconds: number, level: number) => void) => listen<[number, number]>('detect', (e) => cb(e.payload[0], e.payload[1])),
  /** A local song's own lyrics, from its file alone (no network): what Edit lyrics opens with when none show. */
  fileLyrics: (trackId: number) => invoke<Lyrics | null>('file_lyrics', { trackId }),
  /** Lyrics of a song (LRCLIB, then YouTube Music's own when signed in), cached. null = none found. */
  lyrics: (ask: LyricsAsk) => invoke<Lyrics | null>('lyrics', { ask }),
  /** Every lyrics found for the song, best match first (the source picker): asked online on the click, not cached. */
  lyricsChoices: (ask: LyricsAsk) => invoke<LyricsChoice[]>('lyrics_choices', { ask }),
  /** Lyrics kept for this song, shown before any other; null (or the song's own) = back to the usual order. */
  lyricsPick: (ask: LyricsAsk, picked: Lyrics | null) => invoke<void>('lyrics_pick', { ask, picked }),
  /** Library songs whose lyrics, cached when they were shown, hold the text (none under 5 letters), with their line. */
  searchLyrics: (q: string) => invoke<LyricHit[]>('search_lyrics', { q }),
  /** Reads the own lyrics of every local file already known, for the search (once, after the first screen). */
  lyricsBackfill: () => invoke<void>('lyrics_backfill'),
  /** A moment of a library song kept, with an optional note: its bookmarks after, null when it can't keep more. */
  addBookmark: (trackId: number, ms: number, note: string) => invoke<Bookmark[] | null>('add_bookmark', { trackId, ms, note }),
  bookmarks: (trackId: number) => invoke<Bookmark[]>('bookmarks', { trackId }),
  /** One bookmark gone: its song's bookmarks after. */
  deleteBookmark: (id: number, trackId: number) => invoke<Bookmark[]>('delete_bookmark', { id, trackId }),
  /** Interface language, for what the shell shows itself (tray menu, taskbar buttons). */
  setUiLanguage: (lang: string) => invoke<void>('set_ui_language', { lang }),
  /** Windows' own settings page that unblocks a feature. */
  openWindowsSettings: (page: 'speech' | 'microphone') => invoke<void>('open_windows_settings', { page }),
  /** Raw JSON; validated by shared/theme/settings.sanitize. */
  loadSettings: () => invoke<unknown>('load_settings'),
  saveSettings: (settings: object) => invoke<void>('save_settings', { settings }),
  shieldStatus: () => invoke<ShieldStatus>('shield_status'),
  setShield: (enabled: boolean) => invoke<void>('set_shield', { enabled }),
  /** Windows accent (light / dark theme variants); null off Windows. */
  systemAccent: () => invoke<SystemAccent | null>('system_accent'),
  restartApp: () => invoke<void>('restart_app'),
  /** Each playlist's cover layout, by playlist key. */
  coverLayouts: () => invoke<Record<string, string>>('cover_layouts'),
  setCoverLayout: (key: string, layout: string | null) => invoke<Record<string, string>>('set_cover_layout', { key, layout }),
  /** The computer's profiles (desktop only). */
  profileList: () => invoke<ProfilesView>('profile_list'),
  profileAdd: (name: string, color: string) => invoke<ProfilesView>('profile_add', { name, color }),
  /** The open profile's name and colour. */
  profileEdit: (name: string, color: string) => invoke<ProfilesView>('profile_edit', { name, color }),
  /** The open profile's code set, changed or removed (`code` null); `current`: the one it has. */
  profileCode: (current: string | null, code: string | null) => invoke<ProfilesView>('profile_code', { current, code }),
  /** True once the code is right. */
  profileUnlock: (code: string) => invoke<boolean>('profile_unlock', { code }),
  /** Another profile removed (never the first nor the open one), `code` its own when it has one. */
  profileRemove: (id: string, code: string | null) => invoke<ProfilesView>('profile_remove', { id, code }),
  /** The app starts again on that profile. */
  profileSwitch: (id: string) => invoke<void>('profile_switch', { id }),
  /** What this desktop gives: a tray, a keyring (Linux desktops may lack either). */
  desktopSupport: () => invoke<DesktopSupport>('desktop_support'),
  /** Opens at sign-in: Windows' startup list (Task Manager › Startup apps) or Linux's autostart folder, read live. null
   *  where not offered. */
  autostart: () => invoke<boolean | null>('autostart'),
  setAutostart: (on: boolean) => invoke<void>('set_autostart', { on }),
  /** Other uploads of the same song when the video refuses embedding (101 / 150), best first. */
  alternativeVideos: (song: Track, exclude: string[]) => invoke<string[]>('alternative_videos', { song, exclude }),
  /** Of these videos, those whose owner turned embedding off (oEmbed, cached a day): straight to their watch page. */
  embedRefused: (videos: string[]) => invoke<string[]>('embed_refused', { videos }),
  /** Track id → [listens, last start]: Most played / Recently played. */
  playStats: () => invoke<Record<number, [number, number, number]>>('play_stats'),
  /** Plays since `since` (unix s, two weeks at most), oldest first. */
  recentPlays: (since: number) => invoke<Play[]>('recent_plays', { since }),
  /** Every play since `since` (unix s, 0 = all), oldest first: the Stats page. */
  playHistory: (since: number) => invoke<Play[]>('play_history', { since }),
  /** The History page, newest first: about `limit` plays before `before` (unix s; null: the newest). */
  historyPage: (before: number | null, limit: number) => invoke<Play[]>('history_page', { before, limit }),
  cacheStats: () => invoke<CacheStats>('cache_stats'),
  /** Bytes the cover cache holds on disk. */
  artCacheSize: () => invoke<number>('art_cache_size'),
  /** Cover cache cap in MB (the folder is pruned in the background when over it). */
  setArtCacheCap: (mb: number) => invoke<void>('set_art_cache_cap', { mb }),
  /** Empties the cover cache: covers download again when shown. Bytes freed. */
  clearArtCache: () => invoke<number>('clear_art_cache'),
  /** Settings › General › Storage: bytes by kind (webview: WebView2's folder, a PC's only). */
  storage: () => invoke<Storage>('storage'),
  /** Lyrics found and songs measured, the diagnostics log, or every offline copy; never the library. Bytes freed. */
  clearStorage: (what: 'caches' | 'log' | 'offline') => invoke<number>('clear_storage', { what }),
  /** Keep offline: what copying these server songs would take, the whole kept list (sent again when it changes), and
   *  how the copying stands. */
  offlineEstimate: (items: string[]) => invoke<OfflineEstimate>('offline_estimate', { items }),
  offlineSync: (items: string[], mobileData: boolean) => invoke<void>('offline_sync', { items, mobileData }),
  offlineStatus: () => invoke<OfflineStatus>('offline_status'),
  /** Third-party notices shipped with the app, in the default browser. */
  openLicenses: () => invoke<void>('open_licenses'),
  /** The UI is up: plugins, update and Sync Mode rounds may start (Rust also starts them after a few seconds). */
  appReady: () => invoke<void>('app_ready'),
  updateStatus: () => invoke<UpdateStatus>('update_status'),
  updateCheck: () => invoke<void>('update_check'),
  updateInstall: () => invoke<void>('update_install'),
  onUpdate: (cb: (s: UpdateStatus) => void) => listen<UpdateStatus>('update', (e) => cb(e.payload)),
  /** Global shortcuts (Settings › Shortcuts, Everywhere). Returns the actions the OS refused. */
  setGlobalShortcuts: (list: ShortcutEntry[]) => invoke<string[]>('set_global_shortcuts', { list }),
  /** A global shortcut was pressed (app in the background too). */
  onShortcut: (cb: (id: string) => void) => listen<string>('shortcut', (e) => cb(e.payload)),
  /** Linux: where the local page that holds the YouTube embed is served; null elsewhere (embed_relay.rs). */
  embedHost: () => invoke<string | null>('embed_host'),
  /** Blocked embed (101 / 150): the video plays from YouTube's watch page in a webview over the slot. Physical px. */
  ytwatchOpen: (video: string, start: number, rect: WatchRect | null) => invoke<void>('ytwatch_open', { video, start, rect }),
  /** null = hidden (cover mode), still playing. */
  ytwatchPlace: (rect: WatchRect | null) => invoke<void>('ytwatch_place', { rect }),
  ytwatchCmd: (cmd: WatchCmd) => invoke<void>('ytwatch_cmd', { cmd }),
  ytwatchClose: () => invoke<void>('ytwatch_close'),
  onYtWatch: (cb: (r: WatchReport) => void) => listen<WatchReport>('ytwatch', (e) => cb(e.payload)),
  /** Live processing reports of the watch page (live.js). */
  onLive: (cb: (r: LiveReport) => void) => listen<LiveReport>('live', (e) => cb(e.payload)),
  /** Picked image copied into the app; returns its name for the art scheme (cover/<name>). */
  saveCover: (playlistId: number, path: string) => invoke<string>('save_cover', { playlistId, path }),
  /** Track cover to a file (png/jpg). source = art scheme path, crop = fractions (video bars cut). Returns the file written. */
  exportCover: (source: string, crop: Box | null, path: string) => invoke<string>('export_cover', { source, crop, path }),
  /** Share card (PNG bytes) saved as the picked .png or .jpg; returns the file written. */
  /** `link`: a share link hidden in the PNG, so the picture dropped back on the app brings the music back. */
  savePicture: (png: Uint8Array, path: string, link?: string) => invoke<string>('save_picture', { png: Array.from(png), path, link: link ?? null }),
  /** The big title's artist picture: kept, else asked once (`ask`), one artist at a time. */
  artistPicture: (name: string, ask: boolean, titles?: string[], video?: string) => invoke<string | null>('artist_picture', { name, ask, titles, video }),
  /** Home's New from your artists: asks MusicBrainz once a day (the section is off until turned on). */
  newReleases: () => invoke<NewRelease[]>('new_releases'),
  /** An artist's links on MusicBrainz (its homepage, Wikipedia, Bandcamp…): two requests, when asked. */
  artistLinks: (name: string) => invoke<ArtistLink[]>('artist_links', { name }),
  /** Who wrote, produced and played on a song, from MusicBrainz: two requests, when asked. */
  songCredits: (title: string, artist: string, durationMs: number | null) => invoke<SongCredit[]>('song_credits', { title, artist, durationMs }),
  /** The opening paragraph of a Wikipedia article (an artist's, from their links), when asked. */
  artistBio: (page: string) => invoke<Bio>('artist_bio', { page }),
  /** A remix file (`.lmix`): read and checked by Rust, or written where the user chose. */
  lmixRead: (path: string) => invoke<Lmix>('lmix_read', { path }),
  lmixWrite: (path: string, mix: Lmix) => invoke<void>('lmix_write', { path, mix }),
  /** A remix as a `legato://remix/…` link, and back (checked like a file). */
  lmixLink: (mix: Lmix) => invoke<string>('lmix_link', { mix }),
  lmixFromLink: (link: string) => invoke<Lmix>('lmix_from_link', { link }),
  /** Internet radio (radio.rs): the directory's stations by name, the ones kept, keeping or letting one go. */
  radioSearch: (query: string) => invoke<RadioStation[]>('radio_search', { query }),
  /** Stations to start with: the most listened of a country (two letters) and of up to two genres. */
  radioSuggest: (country: string | null, tags: string[]) => invoke<RadioStation[]>('radio_suggest', { country, tags }),
  radioKept: () => invoke<RadioStation[]>('radio_kept'),
  radioKeep: (station: RadioStation, keep: boolean) => invoke<RadioStation[]>('radio_keep', { station, keep }),
  /** Podcasts (podcast.rs): a feed read now, the shows kept, keeping or letting one go. */
  podcastFeed: (url: string) => invoke<PodcastFeed>('podcast_feed', { url }),
  podcastKept: () => invoke<PodcastFeed[]>('podcast_kept'),
  podcastExport: () => invoke<string>('podcast_export'),
  podcastImport: (opml: string) => invoke<PodcastFeed[]>('podcast_import', { opml }),
  /** The output device (outputs.rs): the system's list and the pick, null = the system's default. */
  outputDevices: () => invoke<OutputDevices>('output_devices'),
  setOutputDevice: (name: string | null) => invoke<void>('set_output_device', { name }),
  /** An audio device was plugged in or out (unplug.rs, Windows). */
  onOutputsChanged: (cb: () => void) => listen('audio-outputs-changed', () => cb()),
  podcastKeep: (show: PodcastFeed, keep: boolean) => invoke<PodcastFeed[]>('podcast_keep', { show, keep }),
  /** Imported YouTube Music playlist: added on YouTube (Liked Music = like), then locally. */
  addToYoutube: (id: number, trackIds: number[]) => invoke<AddReport>('add_to_youtube', { id, trackIds }),
  serverPlaylistAdd: (id: number, trackIds: number[]) => invoke<AddReport>('server_playlist_add', { id, trackIds }),
  /** A playlist made here, created on a Subsonic server with its songs and mirrored from then on: how many songs went. */
  serverPlaylistCreate: (id: number, key: string) => invoke<number>('server_playlist_create', { id, key }),
  serverPlaylistRemove: (id: number, trackId: number) => invoke<void>('server_playlist_remove', { id, trackId }),
  serverPlaylistRename: (id: number, name: string) => invoke<void>('server_playlist_rename', { id, name }),
  /** Raw JSON; validated by features/player/session. */
  loadSession: () => invoke<unknown>('load_session'),
  saveSession: (session: object) => invoke<void>('save_session', { session }),
  /** A new player is about to start: the hidden window's page stays `visible` until the music moves. */
  holdPage: () => invoke<void>('hold_page'),
  /** Picture-in-picture (pipMode.ts, desktop): the window small and above the others (`classic`: the strip's size), at `place` (its last: physical x, y, width, height) when still on a screen; off: back as it was, giving the small one's place. */
  pip: (on: boolean, place: [number, number, number, number] | null, classic = false) => invoke<[number, number, number, number] | null>('pip', { on, place, classic }),
  /** Windows media panel; null = nothing playing. Cover: local file's (trackId), else `art` URL. */
  /** `turn` counts from 1 in each page. */
  mediaUpdate: (now: MediaNow | null, trackId: number | null, art: string | null, wanted: boolean, turn: number) => invoke<void>('media_update', { now, trackId, art, wanted, turn }),
  /** Phone remote: `labels` = the page's words in the interface's language, keyed by the English text. */
  remoteStart: (labels: Record<string, string>, fresh: boolean) => invoke<RemoteLink>('remote_start', { labels, fresh }),
  remoteStop: () => invoke<void>('remote_stop'),
  /** Streaming overlay: the phone remote's server (this PC only when alone); returns its link for OBS. */
  overlayStart: (viz: boolean) => invoke<string>('overlay_start', { viz }),
  overlayStop: () => invoke<void>('overlay_stop'),
  /** The overlay's visualizer bars (0 to 255); false = no page reads them. */
  overlayBars: (levels: number[]) => invoke<boolean>('overlay_bars', { levels }),
  remoteQueue: (next: RemoteSong[]) => invoke<void>('remote_queue', { next }),
  /** One line in the local diagnostics log (shared/diag.ts). message = our words; detail = what an error said, shown only with Include details. */
  diagLog: (level: 'info' | 'warn' | 'error', area: string, message: string, detail?: string) => invoke<void>('diag_log', { level, area, message, detail }),
  /** Settings › About › Copy diagnostics: the text for a bug report. details = song titles, account names and paths too. */
  diagReport: (details: boolean) => invoke<string>('diag_report', { details }),
  /** The whole log to a file the user picked. */
  diagSave: (path: string, details: boolean) => invoke<void>('diag_save', { path, details }),
}
