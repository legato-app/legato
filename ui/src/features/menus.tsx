/** Right-click menus, one builder per kind of thing (track, playlist, album, artist, player, app). Built when opened: fresh state. */
import { UsersThree, Devices, DotsThree, ArrowCounterClockwise, ArrowDown, ArrowsClockwise, ArrowsOutSimple, ArrowUp, ArrowSquareOut, ClipboardText, Layout, Copy, CopySimple, Disc, DownloadSimple, ChartBar, Eye, EyeSlash, MusicNotesSimple, FolderOpen, FolderSimple, FolderSimplePlus, FrameCorners, PushPin, PushPinSlash, Info, Power, ImageSquare, Gear, Link, Timer, SpeakerHifi, Users, ListBullets, ListPlus, MagnifyingGlass, MicrophoneStage, MinusCircle, Moon, Palette, Gradient, Gauge, Equalizer, FlipVertical, Pause, PencilSimple, PictureInPicture, Play, Playlist, Plus, PlusCircle, Prohibit, PuzzlePiece, Queue, Books, Microphone, Television, Radio, Repeat, Scales, ShareNetwork, Shuffle, SlidersHorizontal, Sparkle, Star, SortAscending, SkipBack, SkipForward, SpeakerHigh, SpeakerSlash, Swatches, ThumbsDown, Trash, UploadSimple, VinylRecord, BookmarkSimple, Alarm, ArrowsIn, Question, SquaresFour, X } from '@phosphor-icons/react'
import { ArrowLeft, ArrowRight } from '../shared/ui/directional'
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
import { useSettings } from '../app/settings'
import { shellLayoutOn, turnLayoutsOff } from '../app/shellLayout'
import { playlistSongs, useStore, type View } from '../app/store'
import { api, playlistKey, type Edit, type LibraryPlaylist, type PluginInfo, type LibraryTrack, type SearchHit } from '../shared/api'
import { pickFile, saveFile } from '../shared/files'
import { bigTrackArt } from '../shared/art'
import { loadFit } from '../shared/artfit'
import { fileName, starsText } from '../shared/format'
import { COVER_ORDERS, VIZ_BANDINGS, VIZ_COLORMAPS, VIZ_COLORS, VIZ_FACES, VIZ_GRADIENTS, VIZ_PRESET_COLORS, VIZ_WEIGHTINGS, type PlaylistCover, type PlaylistFolder } from '../shared/theme/theme'
import type { MenuEntry } from '../shared/ui/ContextMenu'
import { shapeMenu, type MenuKind } from '../shared/ui/menuShape'
import { labelOf, SETTINGS_SECTIONS } from './settings/catalog'
import { SourceIcon } from '../shared/ui/SourceIcon'
import { takesEdits, useServers } from './sources/serverStore'
import { holds, playingFrom, removalHere } from './library/holding'
import { navOf, withHidden } from './sidebar/navHidden'
import { isStation } from './radio/station'
import { clearLoop, markLoop } from './player/abLoop'
import { useLoop } from './player/loopPoints'
import { toggleMetronome, useMetronome } from './player/metronome'
import { layoutOf, setCoverLayout, useCoverLayouts, type CoverLayout } from './library/coverLayouts'
import { shownMode } from './library/covers'
import { addToPlaylist, addToYoutubePlaylist, markMusic, markNotExplicit, removeRows, removeTrackFromPlaylist, songs } from './library/edits'
import { ownLiked, youtubeLiked } from './library/likedMusic'
import { newPlaylist, newYoutubePlaylist } from './library/newPlaylist'
import { libraryRows } from './library/libraryRows'
import { addsHere } from './library/addTo'
import { editInfo, editPlaylistDetails, findDuplicates, openCast, showCredits } from './library/dialogs'
import { hasDetails } from './ytm/playlistChange'
import { repeatedRows } from './library/duplicates'
import { PlaylistCover as PlaylistIcon } from './library/PlaylistCover'
import { primaryArtist } from './library/filter'
import { isFull, viaLabel, vias, type Via } from './player/sources'
import { bypass, deletePreset, deleteVersion, playVersion, presetEffects, reset, setEffects, useEditor } from './editor/editor'
import { PRACTICE, practiceNow, practicePatch } from './editor/practice'
import { mixSong } from './editor/mixSong'
import { loadPlugins, pluginCommands, runCommand } from './plugins/host'
import { canPlay, isRemote, nowTrack, remoteTrack, usePlayer } from './player/store'
import { startAutoDj } from './player/autoDj'
import { inAlbumOrder } from './library/albumOrder'
import { playSong } from './player/playSong'
import { playWhenReady } from './player/playWhenReady'
import { startMix, startRadio, startRadioFrom } from './player/radio'
import { chaptersMenu } from './player/chapters'
import { sleepMenu } from './player/sleep'
import { openBlind } from './blind/blindOpen'
import { chooseOutput, refreshOutputs, useOutputs } from './player/outputs'
import { setDeviceEq, useDeviceEq } from './player/deviceEq'
import { EQ_PRESETS } from './player/effects'
import { deleteFolder, newFolder, renameFolder, setFolder, togglePinned } from './sidebar/folderActions'
import { forgetSongs } from './player/mergedSongs'
import { closeKaraoke, nowFix, nudgeLyrics, toggleKaraoke } from './player/karaokeMode'
import { canVizFull, toggleVizFull, useVizFull } from './player/vizFull'
import { closeCoverFull, toggleCoverFull } from './player/coverFull'
import { closePip, openPip } from './player/pipMode'
import { openShare } from './share/share'
import { inRoom, openRoom, useRoom } from './rooms/room'
import { VIZ_BANDING_LABELS, VIZ_COLOR_LABELS, VIZ_COLORMAP_LABELS, VIZ_FACE_LABELS, VIZ_GRADIENT_LABELS, VIZ_PRESET_COLOR_LABELS, VIZ_WEIGHTING_LABELS } from './player/vizLooks'
import { nextPreset, presetOptions } from './player/vizPresets'
import { needleLook } from './player/vizVu'
import { lookOptions, lookSettings, lookValue, usePluginViz } from './plugins/pluginViz'
import { msg, tr, trn } from '../shared/i18n/i18n'
import { ask, askText } from '../shared/ui/Ask'
import { startArranging } from '../app/arrangeDraft'
import { isPhone } from '../shared/phone'
import { phoneApp } from '../shared/platform'
import { addBookmark, bookmarkTime, goToBookmark, momentNow, removeBookmark, useBookmarks } from './player/bookmarks'
import { artistBlocked } from './player/blockedArtists'
import { keepItem } from './offline/KeepOffline'
import { notifyError } from '../app/notifyError'
import { sendableDevices } from './filesend/sendable'
import { copyText } from '../app/copyText'
import { canShareOut, shareOut } from '../shared/phoneShare'
import { shufflePlay } from './player/shufflePlay'
import { fromPlaylist } from './player/fromLabel'
import { ownRow } from './library/ownRow'
import { writable } from './library/playlistDrop'

const app = () => useStore.getState()
const player = () => usePlayer.getState()

/** Stats' recap banner: play it, or pick its period (`periods`: stats/recapOffer.ts). */
export const recapMenu = (play: () => void, periods: MenuEntry[]): MenuEntry[] => [{ label: tr('Play recap'), icon: <Play size={16} />, onSelect: play }, '-', ...periods]

/** The recap story (RecapStory.tsx): what its own buttons do; no pause or share where it has no such button. */
export function recapStoryMenu({ paused, togglePause, sound, share, close }: { paused: boolean; togglePause?: () => void; sound?: { muted: boolean; toggle: () => void }; share?: () => void; close: () => void }): MenuEntry[] {
  return [
    togglePause && { label: paused ? tr('Play') : tr('Pause'), icon: paused ? <Play size={16} /> : <Pause size={16} />, onSelect: togglePause },
    sound && { label: sound.muted ? tr('Unmute') : tr('Mute'), icon: sound.muted ? <SpeakerSlash size={16} /> : <SpeakerHigh size={16} />, onSelect: sound.toggle },
    share && { label: tr('Share'), icon: <ShareNetwork size={16} />, onSelect: share },
    '-',
    { label: tr('Close'), icon: <X size={16} />, onSelect: close },
  ]
}

/** A song's link: copied, or on the phone sent through Android's share sheet (one id: shown and hidden together). */
const linkItems = (url: string | undefined): MenuEntry[] =>
  url
    ? [
        { id: 'copyLink', label: tr('Copy link'), icon: <Link size={16} />, onSelect: () => copyText(url, tr('Link copied')) },
        canShareOut() && { id: 'copyLink', label: tr('Share…'), icon: <ShareNetwork size={16} />, onSelect: () => shareOut(url) },
      ]
    : []

/** A text the page shows (an artist's About): copy it. */
export const textMenu = (text: string): MenuEntry[] => [{ label: tr('Copy'), icon: <Copy size={16} />, onSelect: () => copyText(text, tr('Copied')) }]

/** Biggest cover that loads, bars cut like the big cover, to a file the user picks. */
async function saveCover(t: LibraryTrack) {
  let found: { src: string; box: Awaited<ReturnType<typeof loadFit>>['box'] } | undefined
  for (const src of bigTrackArt(t)) {
    try {
      found = { src, box: (await loadFit(src)).box }
      break
    } catch {
      // Next size down.
    }
  }
  if (!found) throw new Error(tr('No cover for this song'))
  const { src, box } = found
  const name = await saveFile(
    {
      title: tr('Save cover'),
      defaultPath: `${fileName(`${t.artist} - ${t.title}`)}.jpg`,
      filters: [
        { name: tr('JPEG image'), extensions: ['jpg'] },
        { name: tr('PNG image'), extensions: ['png'] },
      ],
    },
    (path) => api.exportCover(new URL(src).pathname, box, path),
  )
  if (name) app().notify(tr('Cover saved: {file}', { file: name }))
}

const saveCoverItem = (t: LibraryTrack) => bigTrackArt(t).length > 0 && { label: tr('Save cover…'), icon: <DownloadSimple size={16} />, onSelect: () => void saveCover(t).catch(notifyError) }

/** A playlist as an M3U8 / XSPF / CSV file: local songs by path, the others by their page. */
async function savePlaylistFile(p: LibraryPlaylist) {
  const name = await saveFile(
    {
      title: tr('Save playlist as a file'),
      defaultPath: `${fileName(p.name)}.m3u8`,
      filters: [
        { name: tr('M3U playlist'), extensions: ['m3u8', 'm3u'] },
        { name: tr('XSPF playlist'), extensions: ['xspf'] },
        { name: tr('CSV table'), extensions: ['csv'] },
      ],
    },
    (path) => api.exportPlaylistFile(p.id, path),
  )
  if (name) app().notify(tr('Playlist saved: {file}', { file: name }))
}

/** Track page on its service, best first. */
function pages(t: LibraryTrack): { label: string; url: string }[] {
  return [
    t.ids.youtube && { label: 'YouTube Music', url: `https://music.youtube.com/watch?v=${t.ids.youtube}` },
    t.ids.apple && { label: 'Apple Music', url: `https://music.apple.com/song/${t.ids.apple}` },
    t.ids.spotify && { label: 'Spotify', url: `https://open.spotify.com/track/${t.ids.spotify}` },
  ].filter((p): p is { label: string; url: string } => !!p)
}

/** "Artist – Title" lines, for pasting a list anywhere. */
const copyList = (tracks: LibraryTrack[]) => copyText(tracks.map((t) => `${t.artist} – ${t.title}`).join('\n'), trn(tracks.length, '{n} song copied', '{n} songs copied'))

/** Finder and copy for any list of songs (user's request 2026-10-23: duplicate finder from every right-click). */
function listTools(tracks: LibraryTrack[], scope: { name?: string; playlistId?: number } = {}): MenuEntry[] {
  if (tracks.length < 2) return []
  // The finder merges library rows: a recommendation has none.
  const own = tracks.filter((t) => !isRemote(t))
  return [
    own.length > 1 && { id: 'findDuplicates', label: tr('Find duplicates'), icon: <CopySimple size={16} />, onSelect: () => findDuplicates({ ...scope, ids: own.map((t) => t.id) }) },
    { id: 'copyList', label: tr('Copy song list'), icon: <ClipboardText size={16} />, onSelect: () => copyList(tracks) },
  ]
}

/** A new playlist that lives on the account, with these songs: absent signed out. */
const onYoutube = (songs?: () => number[] | Promise<number[]>): MenuEntry => app().status.youtube.connected && { label: tr('New playlist on YouTube Music…'), icon: <SourceIcon source="youtube" size={14} />, onSelect: () => void newYoutubePlaylist(songs) }

const hidden = () => new Set(useSettings.getState().settings.hiddenPlaylists)
const setHidden = (key: string, hide: boolean) => {
  const keys = useSettings.getState().settings.hiddenPlaylists.filter((k) => k !== key)
  useSettings.getState().update({ hiddenPlaylists: hide ? [...keys, key] : keys })
}

/**
 * Add to playlist choices: a new one, your playlists, your YouTube Music ones (added there too), then the other imported
 * ones (in here, kept through their imports), each with its sidebar icon. Hidden ones left out. A submenu of the song
 * menus; the row and Now Playing buttons open it alone.
 */
export function addToItems(ids: () => number[] | Promise<number[]>, only?: LibraryTrack): MenuEntry[] {
  // The songs may have to be looked up or added first: a failure there is said too.
  const put = (send: (ids: number[]) => Promise<void>) => Promise.resolve().then(ids).then(send).catch(notifyError)
  const add = (id: number) => put((rows) => addToPlaylist(id, rows))
  const addYoutube = (p: LibraryPlaylist) => put((rows) => addToYoutubePlaylist(p, rows))
  const off = hidden()
  const shown = app().playlists.filter((p) => !off.has(playlistKey(p)))
  const youtube = shown.filter(writable)
  const here = shown.filter((p) => addsHere(p, writable))
  return [
      {
        label: tr('New playlist…'),
        icon: <Plus size={16} />,
        onSelect: async () => {
          const name = await askText({ title: tr('Name of the new playlist'), ok: tr('Create'), value: tr('New playlist') })
          if (!name) return
          const id = await app().editPlaylist({ type: 'create', name })
          if (id !== null) await add(id)
        },
      },
      onYoutube(ids),
      '-',
      // One song: a playlist already holding it is checked, and a click takes it out.
      ...shown.filter((p) => p.custom).map((p) => {
        const held = !!only && holds(app().orders, p.id, only.id)
        return { label: p.name, icon: <PlaylistIcon p={p} size={16} />, checked: held, onSelect: () => void (held ? removeTrackFromPlaylist(p.id, only!.id) : add(p.id)) }
      }),
      youtube.length > 0 && '-',
      ...youtube.map((p) => ({ label: p.name, icon: <PlaylistIcon p={p} size={16} />, onSelect: () => void addYoutube(p) })),
      here.length > 0 && '-',
      // Imported: only a song added here comes out; one from its service stays checked, the service's to take out.
      ...here.map((p) => {
        const held = !!only && holds(app().orders, p.id, only.id)
        const mine = held && !!p.added?.includes(only!.id)
        return { label: p.name, icon: <PlaylistIcon p={p} size={16} />, checked: held, disabled: held && !mine, onSelect: () => void (mine ? removeTrackFromPlaylist(p.id, only!.id) : add(p.id)) }
      }),
  ]
}

/** "Add to playlist ›". */
function addTo(tracks: () => LibraryTrack[] | Promise<LibraryTrack[]>, only?: LibraryTrack): MenuEntry {
  return { label: tr('Add to playlist'), icon: <ListPlus size={16} />, items: addToItems(async () => libraryRows(await tracks()), only) }
}

const orderLabels: Record<PlaylistCover['order'], string> = { playlist: msg('Playlist order'), recent: msg('Recently added'), title: msg('Title'), artist: msg('Artist'), album: msg('Album'), duration: msg('Longest first') }

/** "Cover ›": first song, grid of 4, picked image; songs taken in which order. */
function coverMenu(p: LibraryPlaylist): MenuEntry {
  const key = playlistKey(p)
  const cur = useSettings.getState().settings.playlistCovers[key] ?? { mode: 'first', order: 'playlist' }
  const set = (patch: Partial<PlaylistCover>) => {
    const all = useSettings.getState().settings.playlistCovers
    useSettings.getState().update({ playlistCovers: { ...all, [key]: { ...cur, ...patch } } })
  }
  const layouts = useCoverLayouts.getState().layouts
  const layout = layoutOf(cur, layouts, key)
  // A cover picked without a layout takes the playlist's off.
  const plain = (patch: Partial<PlaylistCover>) => {
    set(patch)
    if (layouts[key]) void setCoverLayout(key, null)
  }
  const mode = (m: PlaylistCover['mode'], label: string) => ({ label, checked: shownMode(cur) === m && !layout, onSelect: () => plain({ mode: m }) })
  // A layout saves the cover as a grid: what an older version shows in its place.
  const arranged = (l: CoverLayout, label: string) => ({
    label,
    checked: layout === l,
    onSelect: () => {
      set({ mode: 'grid' })
      void setCoverLayout(key, l)
    },
  })
  return {
    label: tr('Cover'),
    icon: <ImageSquare size={16} />,
    items: [
      mode('first', tr('First song')),
      mode('grid', tr('Grid of 4 songs')),
      arranged('split', tr('Split of two songs')),
      arranged('stack', tr('Stack of songs')),
      arranged('strips', tr('Strips of songs')),
      arranged('aura', tr('Colour aura')),
      {
        label: cur.image ? tr('Custom image (change…)') : tr('Custom image…'),
        checked: cur.mode === 'image',
        onSelect: async () => {
          const path = await pickFile({ title: tr('Playlist cover'), filters: [{ name: tr('Images'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] }).catch((e) => void notifyError(e))
          if (!path) return
          api.saveCover(p.id, path).then((image) => plain({ mode: 'image', image }), notifyError)
        },
      },
      '-',
      { label: tr('Songs taken in'), disabled: cur.mode === 'image', items: COVER_ORDERS.map((o) => ({ label: tr(orderLabels[o]), checked: cur.order === o, onSelect: () => set({ order: o }) })) },
    ],
  }
}

/** A phone shows no sidebar whose Playlists title brings it back: undone there, or from the playlist's own menu. */
function hidePlaylist(playlist: LibraryPlaylist) {
  const key = playlistKey(playlist)
  setHidden(key, true)
  if (phoneApp) app().notify(tr('{name} hidden', { name: playlist.name }), { action: { label: tr('Undo'), run: () => setHidden(key, false) } })
  else app().notify(tr('{name} hidden · right-click Playlists to show it again', { name: playlist.name }))
}

/** Playlists title in the sidebar: new playlist, hidden ones back. */
export function playlistsMenu(): MenuEntry[] {
  const off = hidden()
  const gone = app().playlists.filter((p) => off.has(playlistKey(p)))
  return [
    {
      label: tr('New playlist'),
      icon: <Plus size={16} />,
      onSelect: () => void newPlaylist(),
    },
    onYoutube(),
    '-',
    {
      label: tr('Hidden playlists') + (gone.length ? ` · ${gone.length}` : ''),
      icon: <EyeSlash size={16} />,
      disabled: !gone.length,
      items: [
        ...gone.map((p) => ({ label: p.name, icon: p.custom ? <Playlist size={16} /> : <SourceIcon source={p.source} size={14} />, onSelect: () => setHidden(playlistKey(p), false) })),
        gone.length > 1 && '-',
        gone.length > 1 && { label: tr('Show all'), icon: <Eye size={16} />, onSelect: () => useSettings.getState().update({ hiddenPlaylists: [] }) },
      ],
    },
  ]
}

function playVia(t: LibraryTrack, play: (via: Via) => void): MenuEntry {
  const ways = vias(t)
  return ways.length > 1 && { label: tr('Play via'), icon: <SpeakerHigh size={16} />, items: ways.map((v) => ({ label: tr(viaLabel[v]), onSelect: () => play(v) })) }
}

/** Library row of a recommendation once added, else the song itself. */
const ownOf = (t: LibraryTrack) => ownRow(t, app().tracks)

/** Recommendations → library (then they can go in playlists); none left to add: absent. */
export function addToLibraryItem(tracks: LibraryTrack[]): MenuEntry {
  const fresh = tracks.map(ownOf).filter(isRemote)
  return (
    fresh.length > 0 && {
      label: tr('Add to library'),
      icon: <Plus size={16} />,
      onSelect: () =>
        libraryRows(fresh)
          .then(() => app().notify(fresh.length === 1 ? tr('Added “{title}” to your library', { title: fresh[0].title }) : trn(fresh.length, 'Added {n} song', 'Added {n} songs')))
          .catch(notifyError),
    }
  )
}

/**
 * "Add to playlist ›" for a song that isn't in the library yet (a recommendation, a YouTube result playing): a playlist
 * holds library rows, so the song is added to the library as it goes in (one step instead of two, said in the notice).
 * A radio station is no song: nothing.
 */
function addRemoteTo(t: LibraryTrack): MenuEntry | false {
  if (isStation(t)) return false
  return {
    label: tr('Add to playlist'),
    icon: <ListPlus size={16} />,
    items: addToItems(async () => {
      const ids = await libraryRows([t])
      app().notify(tr('Added “{title}” to your library too', { title: t.title }))
      return ids
    }),
  }
}

/** A song of Up next moved without dragging it: a finger scrolls the list, a screen reader has no pointer. */
function queueMoves(index?: number): MenuEntry[] {
  if (index === undefined) return []
  const { order, move } = player()
  const place = order.indexOf(index)
  return [
    { id: 'moveUp', label: tr('Move up'), icon: <ArrowUp size={16} />, disabled: place < 1, onSelect: () => move(index, order[place - 1]) },
    { id: 'moveDown', label: tr('Move down'), icon: <ArrowDown size={16} />, disabled: place < 0 || place === order.length - 1, onSelect: () => move(index, order[place + 1]) },
  ]
}

/** Song from a recommendation (not in the library): play, queue, add, links. */
function remoteMenu(t: LibraryTrack, play: () => void, moves: MenuEntry[]): MenuEntry[] {
  return [
    { label: tr('Play'), icon: <Play size={16} />, onSelect: () => play() },
    { label: tr('Play next'), icon: <Queue size={16} />, onSelect: () => player().enqueue([t], true) },
    { label: tr('Add to queue'), icon: <ListPlus size={16} />, onSelect: () => player().enqueue([t], false) },
    ...moves,
    { label: tr('Start radio'), icon: <Radio size={16} />, onSelect: () => void startRadio(t) },
    '-',
    addToLibraryItem([t]),
    addRemoteTo(t),
    '-',
    // A song a mix discovered has no library row to hold "never": it is remembered by title and artist.
    !isStation(t) && { label: tr('Never in mixes'), icon: <Prohibit size={16} />, onSelect: () => api.blockFind(t.title, t.artist).then(() => app().notify(tr('Left out of your mixes'), { action: { label: tr('Undo'), run: () => void api.blockFind(t.title, t.artist, false).catch(notifyError) } }), notifyError) },
    ...linkItems(pages(t)[0]?.url),
    { label: tr('Copy title and artist'), icon: <Copy size={16} />, onSelect: () => copyText(`${t.artist} – ${t.title}`, tr('Title and artist copied')) },
    ...pages(t).map((p) => ({ label: tr('Open in {service}', { service: p.label }), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(p.url).catch(notifyError) })),
  ]
}

/** "Remove from this playlist" on a playlist's page, sorted or searched too (by the song then, its rows don't match). */
function removeFromThisPlaylist(t: LibraryTrack, playlistId?: number, position?: number): MenuEntry {
  const here = removalHere(app().playlists.find((p) => p.id === playlistId), t.id, position)
  if (!here || playlistId === undefined) return false
  return { label: tr('Remove from this playlist'), icon: <MinusCircle size={16} />, onSelect: () => void (here === 'song' ? removeTrackFromPlaylist(playlistId, t.id) : removeRows(playlistId, [[here.row, t.id]])) }
}

/**
 * "Remove from ›": every playlist holding the song (yours here, YouTube Music ones on the account, Liked Music = the
 * like goes, an imported one it was added to here; Spotify's own songs are read-only), then the whole library.
 */
function removeFrom(t: LibraryTrack, { library = true }: { library?: boolean } = {}): MenuEntry {
  const { playlists, orders, status, raw } = app()
  const holding = playlists.filter((p) => orders[p.id]?.includes(t.id))
  // Liked Music shows yours folded in: a song only there leaves yours, one on the account leaves both.
  const own = ownLiked(raw.playlists)
  const onAccount = (p: LibraryPlaylist) => !!raw.orders[p.id]?.includes(t.id)
  const mineToo = own && youtubeLiked(raw.playlists) && raw.orders[own.id]?.includes(t.id) ? own : undefined
  const fromYoutube = async (p: LibraryPlaylist) => {
    try {
      await api.removeFromPlaylist(p.id, t.id)
      if (mineToo && p.id === youtubeLiked(raw.playlists)?.id) await app().editPlaylist({ type: 'removeTrack', id: mineToo.id, trackId: t.id })
      await app().refreshChanged()
      const undo = () => void api.addToYoutube(p.id, [t.id]).then(() => app().refreshChanged()).catch(notifyError)
      app().notify(tr('Removed from {name} on YouTube Music: {songs}', { name: p.name, songs: songs([t.id]) }), { kind: 'removed', action: { label: tr('Undo'), run: undo } })
    } catch (e) {
      notifyError(e)
    }
  }
  const fromServer = async (p: LibraryPlaylist) => {
    try {
      await api.serverPlaylistRemove(p.id, t.id)
      await app().refreshChanged()
      const undo = () => void api.serverPlaylistAdd(p.id, [t.id]).then(() => app().refreshChanged()).catch(notifyError)
      app().notify(tr('Removed from {name} on your music server: {songs}', { name: p.name, songs: songs([t.id]) }), { kind: 'removed', action: { label: tr('Undo'), run: undo } })
    } catch (e) {
      notifyError(e)
    }
  }
  const fromLibrary = async () => {
    const ok = await ask({ title: tr('Remove “{title}” from your library?', { title: t.title }), body: tr('It also leaves every playlist in Legato. Your YouTube Music and Spotify playlists keep it, and syncs won’t bring it back here. Files on disk stay where they are.'), ok: tr('Remove') })
    if (!ok) return
    try {
      await api.removeFromLibrary(t.id)
      forgetSongs([t.id])
      await app().refreshChanged()
      app().notify(tr('Removed “{title}” from your library', { title: t.title }), { kind: 'removed' })
    } catch (e) {
      notifyError(e)
    }
  }
  // Without the library (the player's menu): only offered while a playlist holds the song.
  if (!library && !holding.length) return false
  return {
    label: tr('Remove from'),
    icon: <MinusCircle size={16} />,
    items: [
      ...holding.map((p): MenuEntry => {
        const youtube = !p.custom && p.source === 'youtube'
        if (!p.custom && p.added?.includes(t.id)) return { label: p.name, icon: <PlaylistIcon p={p} size={16} />, onSelect: () => void removeTrackFromPlaylist(p.id, t.id) }
        if (takesEdits(p)) return { label: p.name, icon: <PlaylistIcon p={p} size={16} />, onSelect: () => void fromServer(p) }
        return {
          label: p.custom || youtube ? p.name : tr('{name} (read-only)', { name: p.name }),
          icon: <PlaylistIcon p={p} size={16} />,
          disabled: !p.custom && onAccount(p) && (!youtube || !status.youtube.connected),
          onSelect: () => void (p.custom ? removeTrackFromPlaylist(p.id, t.id) : !onAccount(p) && mineToo ? removeTrackFromPlaylist(mineToo.id, t.id) : fromYoutube(p)),
        }
      }),
      library && holding.length > 0 && '-',
      library && { label: tr('Library…'), icon: <Trash size={16} />, danger: true, onSelect: () => void fromLibrary() },
    ],
  }
}

/** "Never play this artist again" (or back): for radio, mixes and autoplay; a song picked by hand still plays. */
export function neverArtistItem(artist: string): MenuEntry {
  const { settings, update } = useSettings.getState()
  const blocked = artistBlocked(artist, settings.blockedArtists)
  const set = (blockedArtists: string[]) => update({ blockedArtists })
  const allow = () => set(useSettings.getState().settings.blockedArtists.filter((name) => !artistBlocked(artist, [name])))
  const block = () => {
    set([...useSettings.getState().settings.blockedArtists, artist])
    app().notify(tr('{name} won’t come up in radio, mixes or autoplay', { name: artist }), { kind: 'removed', action: { label: tr('Undo'), run: allow } })
  }
  return { id: 'neverArtist', label: blocked ? tr('Allow this artist again') : tr('Never play this artist again'), icon: <Prohibit size={16} />, onSelect: blocked ? allow : block }
}

/** Your rating: whole stars here (halves in a list's Rating column); the one it has, picked again, takes it off. */
function rateItem(t: LibraryTrack): MenuEntry {
  const was = app().stats[t.id]?.[2] ?? 0
  return {
    label: tr('Rating'),
    icon: <Star size={16} />,
    items: [
      ...[2, 4, 6, 8, 10].map((n) => ({ label: starsText(n), checked: was === n, onSelect: () => void app().rate(t.id, was === n ? 0 : n, true) })),
      { label: tr('No rating'), disabled: !was, onSelect: () => void app().rate(t.id, 0, true) },
    ],
  }
}

/** An item (or what a helper made) with its id in `MENU_ITEMS`. */
const tag = (id: string, e: MenuEntry): MenuEntry => (e && e !== '-' ? { ...e, id } : e)

/** The songs' own files sent to one of the user's paired devices (`docs/file-send.md`): absent while none is paired. */
function sendToDevice(tracks: () => LibraryTrack[] | Promise<LibraryTrack[]>): MenuEntry {
  const devices = sendableDevices()
  const send = (device: (typeof devices)[number]) =>
    Promise.resolve(tracks())
      .then(async (list) => (await import('./filesend/filesend')).sendTo(device, list.filter((t) => t.ids.local).map((t) => t.id)))
      .catch(notifyError)
  return devices.length > 0 && { id: 'sendToDevice', label: tr('Send to a device'), icon: <Devices size={16} />, items: devices.map((device) => ({ label: device.name, onSelect: () => void send(device) })) }
}

/** A menu as the user's layout wants it (Settings: right-click menus): the preset, the items hidden, their order, the rest under More…. */
export function shaped(kind: MenuKind, entries: MenuEntry[]): MenuEntry[] {
  return shapeMenu(kind, entries, useSettings.getState().settings.menuLayout, (items) => ({ id: 'more', label: tr('More…'), icon: <DotsThree size={16} />, items }))
}

/** ctx.list / index = where it sits (play from there). playlistId = the playlist page it is on, position = its row there in the playlist's own order. queueIndex = row of the Up next panel. */
export function trackMenu(t: LibraryTrack, ctx: { list?: LibraryTrack[]; index?: number; playlistId?: number; position?: number; queueIndex?: number } = {}): MenuEntry[] {
  const list = ctx.list ?? [t]
  const index = ctx.index ?? 0
  // Added since: library actions (playlists) from now on.
  t = ownOf(t)
  // A row of Up next plays on in the queue, whatever is typed on the page behind.
  const play = (via?: Via) => (ctx.queueIndex === undefined ? void playSong(list, index, { via }) : player().playTracks(list, index, via))
  if (isRemote(t)) return remoteMenu(t, play, queueMoves(ctx.queueIndex))
  const playable = canPlay(t)
  const go = app().go
  return shaped('track', [
    { id: 'play', label: tr('Play'), icon: <Play size={16} />, disabled: !playable, onSelect: () => play() },
    { id: 'playNext', label: tr('Play next'), icon: <Queue size={16} />, disabled: !playable, onSelect: () => player().enqueue([t], true) },
    { id: 'addToQueue', label: tr('Add to queue'), icon: <ListPlus size={16} />, disabled: !playable, onSelect: () => player().enqueue([t], false) },
    ctx.queueIndex !== undefined && { id: 'removeFromQueue', label: tr('Remove from queue'), icon: <MinusCircle size={16} />, onSelect: () => player().dequeue(ctx.queueIndex!) },
    ...queueMoves(ctx.queueIndex),
    tag('playVia', playVia(t, play)),
    vias(t).length > 0 && { id: 'startRadio', label: tr('Start radio'), icon: <Radio size={16} />, onSelect: () => void startRadio(t) },
    vias(t).length > 0 && { id: 'startMix', label: tr('Start a mix from this song'), icon: <Sparkle size={16} />, onSelect: () => void startMix(t) },
    '-',
    tag('addTo', addTo(() => [t], t)),
    tag('removeFromPlaylist', removeFromThisPlaylist(t, ctx.playlistId, ctx.position)),
    tag('removeFrom', removeFrom(t)),
    '-',
    t.album && { id: 'goToAlbum', label: tr('Go to album'), icon: <Disc size={16} />, onSelect: () => go({ name: 'album', album: t.album!, artist: primaryArtist(t.artist) }) },
    { id: 'goToArtist', label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: () => go({ name: 'artist', artist: primaryArtist(t.artist) }) },
    neverArtistItem(primaryArtist(t.artist)),
    !isFull(t) &&
      app().status.youtube.connected && {
        id: 'findFull',
        label: tr('Find full version'),
        icon: <MagnifyingGlass size={16} />,
        onSelect: () =>
          api
            .findVersions([t.id])
            .then(async (r) => {
              await app().refreshChanged()
              app().notify(r.found ? tr('Full version found') : tr('No full version found'))
            })
            .catch(notifyError),
      },
    '-',
    tag('rate', rateItem(t)),
    {
      id: 'mixes',
      label: tr('Mixes'),
      icon: <ThumbsDown size={16} />,
      items: [
        { label: tr('Less like this'), icon: <ThumbsDown size={16} />, onSelect: () => api.setTrackPref(t.id, 'less').then(() => app().notify(tr('Less of this in your mixes')), notifyError) },
        { label: tr('Never in mixes'), icon: <Prohibit size={16} />, onSelect: () => api.setTrackPref(t.id, 'never').then(() => app().notify(tr('Left out of your mixes')), notifyError) },
        { label: tr('Back to normal'), icon: <ArrowCounterClockwise size={16} />, onSelect: () => api.setTrackPref(t.id, null).then(() => app().notify(tr('Mix preference reset')), notifyError) },
      ],
    },
    // Music or not, the user's word over the app's guess (hidden videos fold).
    t.explicit && { id: 'explicit', label: tr('Not explicit'), icon: <ArrowCounterClockwise size={16} />, onSelect: () => void markNotExplicit([t.id], true) },
    t.musicness === 'notMusic'
      ? { id: 'music', label: tr('It’s music'), icon: <MusicNotesSimple size={16} />, onSelect: () => void markMusic([t.id], true) }
      : { id: 'music', label: tr('Not music: hide it'), icon: <EyeSlash size={16} />, onSelect: () => void markMusic([t.id], false) },
    '-',
    ...linkItems(pages(t)[0]?.url),
    { id: 'copyTitle', label: tr('Copy title and artist'), icon: <Copy size={16} />, onSelect: () => copyText(`${t.artist} – ${t.title}`, tr('Title and artist copied')) },
    tag('saveCover', saveCoverItem(t)),
    ...pages(t).map((p) => ({ id: 'openIn', label: tr('Open in {service}', { service: p.label }), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(p.url).catch(notifyError) })),
    { id: 'credits', label: tr('Credits…'), icon: <Users size={16} />, onSelect: () => showCredits(t) },
    t.ids.local && { id: 'editInfo', label: tr('Edit song info…'), icon: <PencilSimple size={16} />, onSelect: () => editInfo([t]) },
    t.ids.local && sendToDevice(() => [t]),
    t.ids.local && { id: 'showInFolder', label: tr('Show in folder'), icon: <FolderOpen size={16} />, onSelect: () => revealItemInDir(t.ids.local!).catch(notifyError) },
    list.length > 1 && {
      id: 'thisList',
      label: tr('This list'),
      icon: <ListBullets size={16} />,
      items: [
        { label: tr('Play all'), icon: <Play size={16} />, onSelect: () => player().playTracks(list, 0) },
        { label: tr('Shuffle play'), icon: <Shuffle size={16} />, onSelect: () => shufflePlay(list) },
        ...listTools(list, { playlistId: ctx.playlistId, name: app().playlists.find((p) => p.id === ctx.playlistId)?.name }),
      ],
    },
    ...pluginItems('track', { trackId: t.id, title: t.title, artist: t.artist }),
  ])
}

/** Menu items plugins added for this place, after a separator. */
function pluginItems(where: 'track' | 'playlist' | 'player', context: Record<string, unknown>): MenuEntry[] {
  const items = pluginCommands(where)
  if (!items.length) return []
  return ['-', ...items.map(({ plugin, command }) => ({ label: command.title, icon: <PuzzlePiece size={16} />, onSelect: () => runCommand(plugin, command.id, context) }))]
}

/** Moving the app's parts by hand: a PC's wide window only. */
const arrangeItem = (): MenuEntry => !phoneApp && !isPhone() && { label: tr('Arrange the app…'), icon: <SquaresFour size={16} />, onSelect: startArranging }

/** The way back from a theme's layout: no id, so no menu setting hides it. */
const defaultLayoutItem = (): MenuEntry => shellLayoutOn() && { label: tr('Default layout'), icon: <Layout size={16} />, onSelect: turnLayoutsOff }

/** A plugin's panel placed by a theme: the plugin's own menu, and the way back from the layout. */
export const pluginPanelMenu = (p: PluginInfo): MenuEntry[] => [...pluginMenu(p, () => app().go({ name: 'addons' })), '-', defaultLayoutItem()]

/** A third-party plugin's card (Add-ons). */
export function pluginMenu(p: PluginInfo, about: () => void): MenuEntry[] {
  const name = p.manifest?.name ?? p.id
  return [
    { label: p.on ? tr('Turn off') : tr('Turn on'), icon: <Power size={16} />, onSelect: () => void api.pluginSet(p.id, !p.on).then(loadPlugins, notifyError) },
    { label: tr('About…'), icon: <Info size={16} />, onSelect: about },
    { label: tr('Show in folder'), icon: <FolderOpen size={16} />, onSelect: () => revealItemInDir(p.folder).catch(notifyError) },
    '-',
    {
      label: tr('Uninstall {name}', { name }),
      icon: <Trash size={16} />,
      danger: true,
      onSelect: () => void api.pluginUninstall(p.id).then(() => (loadPlugins(), app().notify(tr('{name} uninstalled', { name }), { kind: 'removed' })), notifyError),
    },
  ]
}

/** Catalog search result (Add music). */
export function hitMenu(hit: SearchHit, add: () => void, busy: boolean, play: () => void): MenuEntry[] {
  const item = remoteTrack(hit)
  // In the library (added here or before): its menu, playlists included.
  const t = app().tracks.find((x) => x.id === hit.libraryId) ?? ownOf(item)
  if (!isRemote(t)) return trackMenu(t)
  const links = pages({ ...hit, id: 0, added: 0, addedAt: null })
  return shaped('track', [
    { id: 'play', label: tr('Play'), icon: <Play size={16} />, onSelect: play },
    { id: 'playNext', label: tr('Play next'), icon: <Queue size={16} />, onSelect: () => player().enqueue([item], true) },
    { id: 'addToQueue', label: tr('Add to queue'), icon: <ListPlus size={16} />, onSelect: () => player().enqueue([item], false) },
    '-',
    { id: 'addToLibrary', label: tr('Add to library'), icon: <Plus size={16} />, disabled: busy, onSelect: add },
    tag('addTo', addRemoteTo(item)),
    '-',
    ...linkItems(links[0]?.url),
    { id: 'copyTitle', label: tr('Copy title and artist'), icon: <Copy size={16} />, onSelect: () => copyText(`${hit.artist} – ${hit.title}`, tr('Title and artist copied')) },
    ...links.map((p) => ({ id: 'openIn', label: tr('Open in {service}', { service: p.label }), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(p.url).catch(notifyError) })),
  ])
}

/** Several tracks at once (album, artist, mix). */
/** Edit song info for the local files among these songs (an album, a selection), in their order. */
function editAll(tracks: LibraryTrack[]): MenuEntry {
  const own = tracks.filter((t) => t.ids.local)
  if (!own.length) return null
  return { label: own.length === 1 ? tr('Edit song info…') : trn(own.length, 'Edit info of {n} song…', 'Edit info of {n} songs…'), icon: <PencilSimple size={16} />, onSelect: () => editInfo(own) }
}

export function tracksMenu(tracks: LibraryTrack[], extra: MenuEntry[] = [], ordered: () => Promise<LibraryTrack[]> = () => Promise.resolve(tracks)): MenuEntry[] {
  const playable = tracks.some((t) => canPlay(t))
  const queue = (next: boolean) => void ordered().then((list) => player().enqueue(list, next))
  return shaped('tracks', [
    { id: 'play', label: tr('Play'), icon: <Play size={16} />, disabled: !playable, onSelect: () => void playWhenReady(ordered()) },
    { id: 'shuffle', label: tr('Shuffle play'), icon: <Shuffle size={16} />, disabled: !playable, onSelect: () => shufflePlay(tracks) },
    { id: 'playNext', label: tr('Play next'), icon: <Queue size={16} />, disabled: !playable, onSelect: () => queue(true) },
    { id: 'addToQueue', label: tr('Add to queue'), icon: <ListPlus size={16} />, disabled: !playable, onSelect: () => queue(false) },
    { id: 'startRadio', label: tr('Start radio'), icon: <Radio size={16} />, disabled: !playable, onSelect: () => void startRadioFrom(tracks) },
    { id: 'autoDj', label: tr('Auto-DJ'), icon: <VinylRecord size={16} />, disabled: !playable, onSelect: () => startAutoDj(tracks) },
    '-',
    tag('addTo', addTo(ordered)),
    tag('editAll', editAll(tracks)),
    tracks.some((t) => t.ids.local) && sendToDevice(() => tracks),
    ...extra,
    '-',
    ...listTools(tracks),
  ])
}

/** An album's songs: played, queued and added in its own order. */
export const albumMenu = (tracks: LibraryTrack[], extra?: MenuEntry[]) => tracksMenu(tracks, extra, () => inAlbumOrder(tracks))

/** A music server by its own name, else its address. */
const serverName = (s: { name: string | null; address: string }) => s.name || s.address.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** A playlist made here, created on your Subsonic server and mirrored from then on (Rust checks the direction and the songs). */
async function sendToServer(p: LibraryPlaylist, s: { key: string; name: string | null; address: string }) {
  // It writes on the user's own server: asked first.
  const body = tr('A new playlist is made there with its songs; nothing already on the server is changed. From then on it follows the server, like its other playlists.')
  if (!(await ask({ title: tr('Send “{name}” to {server}?', { name: p.name, server: serverName(s) }), body, ok: tr('Send') }))) return
  const n = await api.serverPlaylistCreate(p.id, s.key)
  await app().refreshChanged()
  app().notify(tr('Sent to {name}: {songs}', { name: serverName(s), songs: trn(n, '{n} song', '{n} songs') }), { action: { label: tr('Open'), run: () => app().go({ name: 'playlist', id: p.id }) } })
}

export function playlistMenu(p: LibraryPlaylist): MenuEntry[] {
  const { go, editPlaylist, notify, status } = app()
  const tracks = () => playlistSongs(p.id)
  const ytImport = p.source === 'youtube' && !p.custom
  const key = playlistKey(p)
  const { pinnedPlaylists, playlistFolders: folders } = useSettings.getState().settings
  const pinned = pinnedPlaylists.includes(key)
  const remote = ytImport && `https://music.youtube.com/playlist?list=${p.sourceId.split('~')[0]}`
  return shaped('playlist', [
    { id: 'play', label: tr('Play'), icon: <Play size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => player().playTracks(t, 0, undefined, undefined, fromPlaylist(p)), notifyError) },
    { id: 'shuffle', label: tr('Shuffle play'), icon: <Shuffle size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => shufflePlay(t, fromPlaylist(p)), notifyError) },
    { id: 'playNext', label: tr('Play next'), icon: <Queue size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => player().enqueue(t, true), notifyError) },
    { id: 'addToQueue', label: tr('Add to queue'), icon: <ListPlus size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => player().enqueue(t, false), notifyError) },
    { id: 'startRadio', label: tr('Start radio'), icon: <Radio size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => startRadioFrom(t, p.name), notifyError) },
    { id: 'autoDj', label: tr('Auto-DJ'), icon: <VinylRecord size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => startAutoDj(t, p.name), notifyError) },
    useSettings.getState().settings.blindTest && { id: 'blindTest', label: tr('Blind test from this playlist…'), icon: <Question size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then((t) => openBlind(t), notifyError) },
    '-',
    { id: 'open', label: tr('Open'), icon: <Playlist size={16} />, onSelect: () => go({ name: 'playlist', id: p.id }) },
    tag('pin', pinned ? { label: tr('Unpin'), icon: <PushPinSlash size={16} />, onSelect: () => togglePinned(key) } : { label: tr('Pin to top'), icon: <PushPin size={16} />, onSelect: () => togglePinned(key) }),
    keepItem({ playlist: key }, p.name),
    {
      id: 'moveToFolder',
      label: tr('Move to folder'),
      icon: <FolderSimple size={16} />,
      items: [
        // The folder it's in, checked: picked again, the playlist leaves it.
        ...folders.map((f) => ({ label: f.name || tr('Folder'), checked: f.keys.includes(key), onSelect: () => setFolder(key, f.keys.includes(key) ? null : f.id) })),
        folders.length > 0 && '-',
        { label: tr('New folder…'), icon: <FolderSimplePlus size={16} />, onSelect: () => void newFolder(key) },
      ],
    },
    { id: 'findDuplicates', label: tr('Find duplicates'), icon: <CopySimple size={16} />, disabled: p.trackCount < 2, onSelect: () => tracks().then((t) => findDuplicates({ name: p.name, ids: t.map((x) => x.id), playlistId: p.id }), notifyError) },
    p.custom &&
      repeatedRows(app().orders[p.id] ?? []).length > 0 && {
        id: 'removeRepeated',
        label: tr('Remove repeated songs'),
        icon: <MinusCircle size={16} />,
        onSelect: () => void removeRows(p.id, repeatedRows(app().orders[p.id] ?? [])),
      },
    { id: 'copyList', label: tr('Copy song list'), icon: <ClipboardText size={16} />, disabled: !p.trackCount, onSelect: () => tracks().then(copyList, notifyError) },
    { id: 'saveFile', label: tr('Save as file…'), icon: <DownloadSimple size={16} />, disabled: !p.trackCount, onSelect: () => void savePlaylistFile(p).catch(notifyError) },
    ...(p.custom && p.trackCount ? useServers.getState().list.filter((s) => s.kind === 'subsonic') : []).map((s) => ({
      id: 'sendTo',
      label: tr('Send to {name}', { name: serverName(s) }),
      icon: <Devices size={16} />,
      onSelect: () => void sendToServer(p, s).catch(notifyError),
    })),
    p.trackCount > 0 && sendToDevice(tracks),
    { id: 'copyName', label: tr('Copy name'), icon: <Copy size={16} />, onSelect: () => copyText(p.name, tr('Name copied')) },
    // A Subsonic server's playlist too: renamed there in the background, its old name back here if it refuses.
    (p.custom || takesEdits(p)) && {
      id: 'rename',
      label: tr('Rename…'),
      icon: <PencilSimple size={16} />,
      onSelect: async () => {
        const name = await askText({ title: tr('Rename playlist'), ok: tr('Rename'), value: p.name })
        if (!name || name === p.name) return
        if (p.custom) void editPlaylist({ type: 'rename', id: p.id, name })
        else void api.serverPlaylistRename(p.id, name).then(() => app().refreshChanged(), notifyError)
      },
    },
    // Greyed out signed out, as the export.
    hasDetails(p) && { id: 'editYtm', label: tr('Edit on YouTube Music…'), icon: <PencilSimple size={16} />, disabled: !status.youtube.connected, onSelect: () => editPlaylistDetails(p.id) },
    {
      id: 'duplicate',
      label: p.custom ? tr('Duplicate') : tr('Duplicate as custom playlist'),
      icon: <Copy size={16} />,
      onSelect: async () => {
        const id = await editPlaylist({ type: 'duplicate', id: p.id, name: tr('{name} (copy)', { name: p.name }) })
        if (id !== null) go({ name: 'playlist', id })
      },
    },
    tag('cover', coverMenu(p)),
    { id: 'share', label: tr('Share…'), icon: <ShareNetwork size={16} />, disabled: !p.trackCount, onSelect: () => (go({ name: 'playlist', id: p.id }), useStore.setState({ sharing: p.id })) },
    !ytImport && {
      id: 'exportYtm',
      label: tr('Export to YouTube Music'),
      icon: <UploadSimple size={16} />,
      disabled: !status.youtube.connected || !p.trackCount,
      onSelect: () =>
        api
          .exportYoutube(p.id)
          .then((r) => notify(tr('Exported to YouTube Music: {added} added, {already} already there', { added: r.added, already: r.already })))
          .catch(notifyError),
    },
    // Services give no dates: "date added" sorts follow the end new songs land on.
    !p.custom && {
      id: 'dateOrder',
      label: tr('Date added order'),
      icon: <SortAscending size={16} />,
      items: [
        { label: tr('Learned from syncs'), checked: !p.orderManual, onSelect: () => void editPlaylist({ type: 'setOrder', id: p.id, newestFirst: null }) },
        { label: tr('Newest songs at the top'), checked: p.orderManual && p.newestFirst, onSelect: () => void editPlaylist({ type: 'setOrder', id: p.id, newestFirst: true }) },
        { label: tr('Newest songs at the bottom'), checked: p.orderManual && !p.newestFirst, onSelect: () => void editPlaylist({ type: 'setOrder', id: p.id, newestFirst: false }) },
      ],
    },
    remote && { id: 'copyLink', label: tr('Copy link'), icon: <Link size={16} />, onSelect: () => copyText(remote, tr('Link copied')) },
    remote && { id: 'openYtm', label: tr('Open in YouTube Music'), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(remote).catch(notifyError) },
    '-',
    hidden().has(key) ? { id: 'hide', label: tr('Show playlist'), icon: <Eye size={16} />, onSelect: () => setHidden(key, false) } : { id: 'hide', label: tr('Hide playlist'), icon: <EyeSlash size={16} />, onSelect: () => hidePlaylist(p) },
    p.custom && {
      id: 'delete',
      label: tr('Delete…'),
      icon: <Trash size={16} />,
      danger: true,
      onSelect: async () => {
        if (!(await ask({ title: tr('Delete “{name}”?', { name: p.name }), body: tr('The songs stay in your library.'), ok: tr('Delete') }))) return
        await editPlaylist({ type: 'delete', id: p.id })
        const v = app().view
        if (v.name === 'playlist' && v.id === p.id) go({ name: 'songs' })
      },
    },
    ...pluginItems('playlist', { playlistId: p.id, name: p.name }),
  ])
}

/** A folder of Your library: its playlists' songs together, rename, delete (its playlists stay). */
export function folderMenu(f: PlaylistFolder, playlists: LibraryPlaylist[]): MenuEntry[] {
  const some = playlists.some((p) => p.trackCount > 0)
  // Each song once, in the folder's order.
  const songs = () => Promise.all(playlists.map((p) => playlistSongs(p.id))).then((lists) => [...new Map(lists.flat().map((t) => [t.id, t])).values()])
  return shaped('folder', [
    { id: 'play', label: tr('Play'), icon: <Play size={16} />, disabled: !some, onSelect: () => songs().then((t) => player().playTracks(t, 0), notifyError) },
    { id: 'shuffle', label: tr('Shuffle play'), icon: <Shuffle size={16} />, disabled: !some, onSelect: () => songs().then(shufflePlay, notifyError) },
    { id: 'startRadio', label: tr('Start radio'), icon: <Radio size={16} />, disabled: !some, onSelect: () => songs().then((t) => startRadioFrom(t, f.name), notifyError) },
    { id: 'autoDj', label: tr('Auto-DJ'), icon: <VinylRecord size={16} />, disabled: !some, onSelect: () => songs().then((t) => startAutoDj(t, f.name), notifyError) },
    '-',
    { id: 'rename', label: tr('Rename…'), icon: <PencilSimple size={16} />, onSelect: () => void renameFolder(f) },
    { id: 'delete', label: tr('Delete folder'), icon: <Trash size={16} />, danger: true, onSelect: () => deleteFolder(f.id) },
  ])
}

/** Sidebar entries (Home, Songs, Settings…): open it; its songs when it has some; settings sections; counts on/off. */
export function navMenu(to: View, tracks?: LibraryTrack[]): MenuEntry[] {
  const { go } = app()
  const { settings, update } = useSettings.getState()
  const nav = navOf(to.name)
  return shaped('nav', [
    { id: 'open', label: tr('Open'), icon: <ArrowSquareOut size={16} />, onSelect: () => go(to) },
    to.name === 'settings' && { id: 'goTo', label: tr('Go to'), icon: <Gear size={16} />, items: SETTINGS_SECTIONS.map(([section, label]) => ({ label: tr(label), onSelect: () => go({ name: 'settings', section }) })) },
    '-',
    ...(tracks?.length ? (to.name === 'album' ? albumMenu : tracksMenu)(tracks) : []),
    '-',
    { id: 'counts', label: tr(labelOf('Counts in the sidebar')), checked: settings.sidebarCounts, onSelect: () => update({ sidebarCounts: !settings.sidebarCounts }) },
    // One of the sidebar's own entries: hidden from here, back in Settings › Appearance › Sidebar entries. The page stays reachable;
    // on it, Home takes over.
    nav && { id: 'hide', label: tr('Hide from the sidebar'), icon: <EyeSlash size={16} />, onSelect: () => (update({ hiddenNav: withHidden(settings.hiddenNav, nav, true) }), navOf(app().view.name) === nav && app().go({ name: 'home' })) },
  ])
}

/** Player surfaces: bar, mini player, Now Playing (like YouTube's own player menu). */
/** controls: false = without what Now Playing's own buttons do (play, skip, shuffle, repeat, full screen): its More. */
export function playerMenu({ controls = true }: { controls?: boolean } = {}): MenuEntry[] {
  const { now, playing, shuffle, repeat, full, positionMs, list, index, toggle, step, toggleShuffle, setFull } = player()
  if (!now) return appMenu()
  const playingNow = nowTrack()
  const lib = playingNow && ownOf(playingNow)
  // Recommendation playing: not in the library, so no playlist or library actions.
  const t = lib && !isRemote(lib) ? lib : undefined
  const video = now.youtubeId
  const mini = useSettings.getState().settings.miniPlayer
  const rep = (r: typeof repeat, label: string) => ({ label, checked: repeat === r, onSelect: () => usePlayer.setState({ repeat: r }) })
  return shaped('player', [
    controls && { id: 'playPause', label: playing ? tr('Pause') : tr('Play'), icon: playing ? <Pause size={16} /> : <Play size={16} />, onSelect: toggle },
    controls && { id: 'previous', label: tr('Previous'), icon: <SkipBack size={16} />, onSelect: () => step(-1) },
    controls && { id: 'next', label: tr('Next'), icon: <SkipForward size={16} />, onSelect: () => step(1) },
    '-',
    controls && { id: 'shuffle', label: tr('Shuffle'), checked: shuffle, disabled: !now.trackId, onSelect: toggleShuffle },
    controls && { id: 'repeat', label: tr('Repeat'), icon: <Repeat size={16} />, disabled: !now.trackId, items: [rep('off', tr('Off')), rep('all', tr('Whole queue')), rep('one', tr('This track'))] },
    '-',
    controls && { id: 'fullScreen', label: full ? tr('Leave full screen') : tr('Full screen'), icon: <ArrowsOutSimple size={16} />, onSelect: () => setFull(!full) },
    { id: 'karaoke', label: tr('Karaoke'), icon: <MicrophoneStage size={16} />, onSelect: toggleKaraoke },
    { id: 'coverDisplay', label: tr('Cover display'), icon: <FrameCorners size={16} />, onSelect: toggleCoverFull },
    !phoneApp && { id: 'pip', label: tr('Picture-in-picture'), icon: <PictureInPicture size={16} />, onSelect: () => void openPip() },
    { id: 'sharePicture', label: tr('Share as a picture…'), icon: <ImageSquare size={16} />, onSelect: openShare },
    tag('room', roomItem()),
    { id: 'liveEditor', label: tr('Live Editor'), icon: <SlidersHorizontal size={16} />, onSelect: () => (useSettings.getState().update({ editor: true }), setFull(true)) },
    // The mix now in the editor (a version playing included), shared from the player's own menu too.
    mixSong(now) && { id: 'shareMix', label: tr('Share this mix as a file…'), icon: <ShareNetwork size={16} />, onSelect: () => void import('./editor/remixFile').then((m) => m.exportRemix()) },
    video && { id: 'copyMixLink', label: tr('Copy this mix’s link'), icon: <Link size={16} />, onSelect: () => void import('./editor/remixFile').then((m) => m.copyRemixLink()) },
    tag('chapters', chaptersMenu()),
    useSettings.getState().settings.castSpeakers && { id: 'cast', label: tr('Cast to speakers…'), icon: <SpeakerHifi size={16} />, onSelect: openCast },
    useSettings.getState().settings.focusSessions && { id: 'focus', label: tr('Focus session…'), icon: <Timer size={16} />, onSelect: () => void import('./player/focus').then((m) => m.startSession('focus')) },
    useSettings.getState().settings.focusSessions && { id: 'workout', label: tr('Workout session…'), icon: <Timer size={16} />, onSelect: () => void import('./player/focus').then((m) => m.startSession('workout')) },
    { id: 'sleepTimer', label: tr('Sleep timer'), icon: <Moon size={16} />, items: sleepMenu() },
    !phoneApp && { id: 'alarm', label: tr('Alarm…'), icon: <Alarm size={16} />, onSelect: () => (setFull(false), app().go({ name: 'settings', section: 'playback', focus: 'Alarm' })) },
    { id: 'miniPlayer', label: tr('Mini player'), icon: <PictureInPicture size={16} />, checked: mini || !!video, disabled: !!video, onSelect: () => useSettings.getState().update({ miniPlayer: !mini }) },
    '-',
    t && tag('playVia', playVia(t, (via) => player().playTracks(list, index, via))),
    t && tag('addTo', addTo(() => [t], t)),
    t && tag('removeFromPlaylist', removeFromPlayingList(t)),
    t && tag('rate', rateItem(t)),
    t && tag('bookmarks', bookmarkItem(t.id)),
    tag('abLoop', loopItem()),
    tag('output', outputItem()),
    useSettings.getState().settings.eqPerDevice && tag('deviceEq', deviceEqItem()),
    t && tag('practiceSpeed', practiceSpeed()),
    { id: 'countIn', label: tr('Count in, then play'), icon: <Timer size={16} />, onSelect: () => void import('./player/countIn').then((m) => m.countInPlay(t?.bpm)) },
    { id: 'metronome', label: tr('Metronome'), icon: <Timer size={16} />, checked: useMetronome.getState().bpm !== null, onSelect: () => void toggleMetronome(t?.bpm) },
    t?.album && { id: 'goToAlbum', label: tr('Go to album'), icon: <Disc size={16} />, onSelect: () => (setFull(false), app().go({ name: 'album', album: t.album!, artist: primaryArtist(t.artist) })) },
    t && { id: 'goToArtist', label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: () => (setFull(false), app().go({ name: 'artist', artist: primaryArtist(t.artist) })) },
    lib && tag('saveCover', saveCoverItem(lib)),
    lib && isRemote(lib) && tag('addToLibrary', addToLibraryItem([lib])),
    lib && isRemote(lib) && tag('addTo', addRemoteTo(lib)),
    '-',
    video && { id: 'copyVideoUrl', label: tr('Copy video URL'), icon: <Link size={16} />, onSelect: () => copyText(`https://youtu.be/${video}`, tr('Video URL copied')) },
    video && canShareOut() && { id: 'copyVideoUrl', label: tr('Share…'), icon: <ShareNetwork size={16} />, onSelect: () => shareOut(`https://youtu.be/${video}`) },
    video && { id: 'copyVideoUrlAt', label: tr('Copy video URL at current time'), icon: <Link size={16} />, onSelect: () => copyText(`https://youtu.be/${video}?t=${Math.floor(positionMs / 1000)}`, tr('Video URL copied')) },
    video && { id: 'openYoutube', label: tr('Open on YouTube'), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(`https://www.youtube.com/watch?v=${video}&t=${Math.floor(positionMs / 1000)}s`).catch(notifyError) },
    now.page && { id: 'listenApple', label: tr('Listen on Apple Music'), icon: <ArrowSquareOut size={16} />, onSelect: () => openUrl(now.page!).catch(notifyError) },
    now.path && { id: 'showInFolder', label: tr('Show in folder'), icon: <FolderOpen size={16} />, onSelect: () => revealItemInDir(now.path!).catch(notifyError) },
    ...pluginItems('player', { trackId: t?.id ?? null, title: now.title, artist: now.artist }),
  ])
}

/**
 * "Remove from {playlist}" for the own playlist the queue plays from (matched by the name the queue keeps); played from
 * anywhere else, "Remove from ›" every playlist holding the song, so it is offered whenever one does.
 */
export function removeFromPlayingList(t: LibraryTrack): MenuEntry {
  const from = player().from
  const p = playingFrom(app().playlists, app().orders, from, t.id)
  if (!p) return removeFrom(t, { library: false })
  return { label: tr('Remove from {name}', { name: p.name }), icon: <MinusCircle size={16} />, onSelect: () => void removeTrackFromPlaylist(p.id, t.id) }
}

/** A–B loop (abLoop.ts): the moment now as its start or end, or cleared. Shown without the Live Editor only (liteCuts.ts). */
function loopItem(): MenuEntry {
  const { a, b, song } = useLoop.getState()
  const mine = song !== null
  return {
    label: tr('A–B loop'),
    icon: <Repeat size={16} />,
    checked: a !== null && b !== null,
    items: [
      { label: tr('Loop starts here'), checked: mine && a !== null, onSelect: () => markLoop(false) },
      { label: tr('Loop ends here'), checked: mine && b !== null, onSelect: () => markLoop(true) },
      { label: tr('Clear the loop'), disabled: !mine, onSelect: clearLoop },
    ],
  }
}

/** The playing song's bookmarks: keep this moment (with a note or not), go back to one, take one off. */
function bookmarkItem(trackId: number): MenuEntry {
  const { trackId: of, list } = useBookmarks.getState()
  const marks = of === trackId ? list : []
  const name = (b: (typeof marks)[number]) => (b.note ? `${bookmarkTime(b)} · ${b.note.slice(0, 40)}` : bookmarkTime(b))
  return {
    label: tr('Bookmarks'),
    icon: <BookmarkSimple size={16} />,
    items: [
      { label: tr('Bookmark this moment'), onSelect: () => void (momentNow() && addBookmark(momentNow()!)) },
      {
        label: tr('Bookmark with a note…'),
        onSelect: async () => {
          const at = momentNow()
          const note = at && (await askText({ title: tr('A note for this moment'), ok: tr('Bookmark'), value: '' }))
          if (at && note) void addBookmark(at, note)
        },
      },
      ...(marks.length ? ['-' as const, ...marks.map((b) => ({ label: name(b), onSelect: () => goToBookmark(b) })), '-' as const, { label: tr('Remove a bookmark'), items: marks.map((b) => ({ label: name(b), onSelect: () => void removeBookmark(b) })) }] : []),
    ],
  }
}

/** The visualizer (the strip under the cover, its full screen): the look (the needles: their dial), full screen. */
export function vizMenu(): MenuEntry[] {
  const { visualizerStyle: look, visualizerWeighting: weighting, visualizerColor: color, visualizerGradient: gradient, visualizerBands: bands, visualizerFloor: floor, visualizerFace: face, visualizerColormap: colormap, visualizerPlugin: plugin, visualizerPreset: preset, visualizerPresetColors: presetColors, visualizerPresets: saved } = useSettings.getState().settings
  const open = useVizFull.getState().open
  return shaped('visualizer', [
    {
      id: 'vizStyle', label: tr('Visualizer style'),
      icon: <ChartBar size={16} />,
      items: lookOptions(usePluginViz.getState().looks).map((o) => ({ label: o.label, checked: lookValue(look, plugin) === o.value, onSelect: () => useSettings.getState().update(lookSettings(o.value)) })),
    },
    needleLook(look) && {
      id: 'vizFace', label: tr('Meter face'),
      icon: <Gauge size={16} />,
      items: VIZ_FACES.map((v) => ({ label: tr(VIZ_FACE_LABELS[v]), checked: face === v, onSelect: () => useSettings.getState().update({ visualizerFace: v }) })),
    },
    look === 'spectrogram' && {
      id: 'vizColormap', label: tr('Spectrogram colors'),
      icon: <Swatches size={16} />,
      items: VIZ_COLORMAPS.map((v) => ({ label: tr(VIZ_COLORMAP_LABELS[v]), checked: colormap === v, onSelect: () => useSettings.getState().update({ visualizerColormap: v }) })),
    },
    look === 'preset' && {
      id: 'vizPreset', label: tr('Visualizer preset'),
      icon: <Sparkle size={16} />,
      items: [
        ...presetOptions(saved).map((o) => ({ label: o.label, checked: preset === o.value, onSelect: () => useSettings.getState().update({ visualizerPreset: o.value }) })),
        '-',
        { label: tr('Next preset'), icon: <SkipForward size={16} />, onSelect: () => useSettings.getState().update({ visualizerPreset: nextPreset(preset, saved) }) },
        // The file reading waits for its first use: not in the first screen's code.
        { label: tr('Import a preset…'), icon: <DownloadSimple size={16} />, onSelect: () => void import('./player/presetFiles').then((m) => m.importPreset()) },
      ],
    },
    look === 'preset' && {
      id: 'vizPresetColors', label: tr('Preset colors'),
      icon: <Swatches size={16} />,
      items: VIZ_PRESET_COLORS.map((v) => ({ label: tr(VIZ_PRESET_COLOR_LABELS[v]), checked: presetColors === v, onSelect: () => useSettings.getState().update({ visualizerPresetColors: v }) })),
    },
    {
      id: 'vizWeighting', label: tr('Visualizer weighting'),
      icon: <Scales size={16} />,
      items: VIZ_WEIGHTINGS.map((v) => ({ label: tr(VIZ_WEIGHTING_LABELS[v]), checked: weighting === v, onSelect: () => useSettings.getState().update({ visualizerWeighting: v }) })),
    },
    {
      id: 'vizColor', label: tr('Visualizer color'),
      icon: <Palette size={16} />,
      items: VIZ_COLORS.map((v) => ({ label: tr(VIZ_COLOR_LABELS[v]), checked: color === v, onSelect: () => useSettings.getState().update({ visualizerColor: v }) })),
    },
    {
      id: 'vizGradient', label: tr('Visualizer gradient'),
      icon: <Gradient size={16} />,
      items: VIZ_GRADIENTS.map((v) => ({ label: tr(VIZ_GRADIENT_LABELS[v]), checked: gradient === v, onSelect: () => useSettings.getState().update({ visualizerGradient: v }) })),
    },
    {
      id: 'vizBands', label: tr('Visualizer bands'),
      icon: <Equalizer size={16} />,
      items: VIZ_BANDINGS.map((v) => ({ label: tr(VIZ_BANDING_LABELS[v]), checked: bands === v, onSelect: () => useSettings.getState().update({ visualizerBands: v }) })),
    },
    { id: 'vizReflection', label: tr('Visualizer reflection'), icon: <FlipVertical size={16} />, checked: floor, onSelect: () => useSettings.getState().update({ visualizerFloor: !floor }) },
    { id: 'vizFullScreen', label: open ? tr('Leave full screen') : tr('Full screen'), icon: <ArrowsOutSimple size={16} />, disabled: !open && !canVizFull(), onSelect: toggleVizFull },
  ])
}

/** Karaoke screen: the player's basics, the lyrics timing (same fix as the lyrics panel), leave. */
export function karaokeMenu(): MenuEntry[] {
  const { playing, toggle, step } = player()
  const fix = nowFix()
  return [
    { label: playing ? tr('Pause') : tr('Play'), icon: playing ? <Pause size={16} /> : <Play size={16} />, onSelect: toggle },
    { label: tr('Previous'), icon: <SkipBack size={16} />, onSelect: () => step(-1) },
    { label: tr('Next'), icon: <SkipForward size={16} />, onSelect: () => step(1) },
    '-',
    { label: tr('Lyrics earlier'), icon: <ArrowLeft size={16} />, onSelect: () => nudgeLyrics(-500) },
    { label: tr('Lyrics later'), icon: <ArrowRight size={16} />, onSelect: () => nudgeLyrics(500) },
    { label: tr('Reset'), icon: <ArrowCounterClockwise size={16} />, disabled: fix.offset === 0 && fix.rate === 1, onSelect: () => nudgeLyrics(null) },
    '-',
    { label: tr('Leave Karaoke (Esc)'), icon: <MicrophoneStage size={16} />, onSelect: closeKaraoke },
  ]
}

/** Cover display: the player's basics, its clock, leave. */
export function coverScreenMenu(): MenuEntry[] {
  const { playing, toggle, step } = player()
  const clock = useSettings.getState().settings.coverClock
  return [
    { label: playing ? tr('Pause') : tr('Play'), icon: playing ? <Pause size={16} /> : <Play size={16} />, onSelect: toggle },
    { label: tr('Previous'), icon: <SkipBack size={16} />, onSelect: () => step(-1) },
    { label: tr('Next'), icon: <SkipForward size={16} />, onSelect: () => step(1) },
    '-',
    { label: tr('Clock'), checked: clock, onSelect: () => useSettings.getState().update({ coverClock: !clock }) },
    '-',
    { label: tr('Leave the cover display (Esc)'), icon: <FrameCorners size={16} />, onSelect: closeCoverFull },
  ]
}

/** Picture-in-picture's screen (PipScreen.tsx). */
export function pipMenu(): MenuEntry[] {
  const { playing, toggle, step } = player()
  return [
    { label: playing ? tr('Pause') : tr('Play'), icon: playing ? <Pause size={16} /> : <Play size={16} />, onSelect: toggle },
    { label: tr('Previous'), icon: <SkipBack size={16} />, onSelect: () => step(-1) },
    { label: tr('Next'), icon: <SkipForward size={16} />, onSelect: () => step(1) },
    '-',
    { label: tr('Back to the full window (Esc)'), icon: <ArrowsIn size={16} />, onSelect: () => void closePip() },
  ]
}

/** Live Editor panel. */
export function editorMenu(hide: () => void): MenuEntry[] {
  const { effects } = useEditor.getState()
  return [
    { label: tr('Hear the changes'), checked: effects.on, onSelect: () => bypass(!effects.on) },
    { label: tr('Reset all'), icon: <ArrowCounterClockwise size={16} />, onSelect: reset },
    { label: tr('Share this mix as a file…'), icon: <ShareNetwork size={16} />, disabled: !mixSong(player().now), onSelect: () => void import('./editor/remixFile').then((m) => m.exportRemix()) },
    { label: tr('Copy this mix’s link'), icon: <Link size={16} />, disabled: !player().now?.youtubeId, onSelect: () => void import('./editor/remixFile').then((m) => m.copyRemixLink()) },
    '-',
    { label: tr('Hide the Live Editor'), icon: <EyeSlash size={16} />, onSelect: hide },
  ]
}

/** A saved version of the playing song. */
export function editVersionMenu(v: Edit, rename: () => void): MenuEntry[] {
  return [
    { label: tr('Play with this song'), icon: <Play size={16} />, checked: v.active, onSelect: () => playVersion(v.id).catch(notifyError) },
    { label: tr('Rename'), icon: <PencilSimple size={16} />, onSelect: rename },
    // This version's settings, not the ones in the editor now (a YouTube song only).
    { label: tr('Share this mix as a file…'), icon: <ShareNetwork size={16} />, disabled: !mixSong(player().now), onSelect: () => void import('./editor/remixFile').then((m) => m.exportRemix(presetEffects(v))) },
    { label: tr('Copy this mix’s link'), icon: <Link size={16} />, disabled: !player().now?.youtubeId, onSelect: () => void import('./editor/remixFile').then((m) => m.copyRemixLink(presetEffects(v))) },
    '-',
    { label: tr('Delete'), icon: <Trash size={16} />, danger: true, onSelect: () => deleteVersion(v.id).catch(notifyError) },
  ]
}

/** A Live Editor preset: built in (no id) or saved. */
export function editPresetMenu(name: string, apply: () => void, id?: number): MenuEntry[] {
  return [{ label: tr('Apply “{name}”', { name }), icon: <SlidersHorizontal size={16} />, onSelect: apply }, id !== undefined && '-', id !== undefined && { label: tr('Delete'), icon: <Trash size={16} />, danger: true, onSelect: () => deletePreset(id).catch(notifyError) }]
}

/** Anywhere without a menu of its own. */
/** Listen together on this network: the room's view (start, join, or the room you're in). */
function roomItem(): MenuEntry {
  return { label: inRoom(useRoom.getState().status) ? tr('Listening room') : tr('Listen together…'), icon: <UsersThree size={16} />, onSelect: openRoom }
}

/** Practice speed: the Live Editor's tempo (pitch kept), a few steps. The song's edit is left dirty as any Live Editor change is; Reset in the editor undoes it. */
function practiceSpeed(): MenuEntry {
  const now = useEditor.getState().effects
  const cur = practiceNow(now)
  const pick = (x: number) => {
    const p = practicePatch(now, x)
    if (p) setEffects(p)
  }
  return { label: tr('Practice speed'), icon: <Timer size={16} />, items: PRACTICE.map((x) => ({ label: x === 1 ? tr('Normal speed') : `${Math.round(x * 100)}%`, checked: Math.abs(cur - x) < 0.005, onSelect: () => pick(x) })) }
}

/** Equalizer for this output: a preset for the picked output device (Flat = none), added to the song's own edit. */
function deviceEqItem(): MenuEntry {
  const device = useOutputs.getState().current
  const at = useDeviceEq.getState().map[device ?? 'default'] ?? 'Flat'
  return { label: tr('Equalizer for this output'), icon: <SpeakerHigh size={16} />, items: EQ_PRESETS.map((p) => ({ label: tr(p.name), checked: p.name === at, onSelect: () => setDeviceEq(device, p.name) })) }
}

/** Output device: the system's list (kept from the last time; refreshed now), the picked one checked. Only with a choice to make. */
function outputItem(): MenuEntry | false {
  refreshOutputs()
  const { names, current } = useOutputs.getState()
  if (phoneApp || names.length < 2) return false
  const pick = (label: string, name: string | null) => ({ label, checked: (current ?? null) === name, onSelect: () => chooseOutput(name) })
  return { label: tr('Output device'), icon: <SpeakerHigh size={16} />, items: [pick(tr('System default'), null), ...names.map((n) => pick(n, n))] }
}

export function appMenu(): MenuEntry[] {
  const { back, fwd, goBack, goForward, go, sync, status, busy } = app()
  return shaped('app', [
    { id: 'back', label: tr('Back'), icon: <ArrowLeft size={16} />, disabled: !back.length, onSelect: goBack },
    { id: 'forward', label: tr('Forward'), icon: <ArrowRight size={16} />, disabled: !fwd.length, onSelect: goForward },
    '-',
    { id: 'sync', label: tr('Sync library'), icon: <ArrowsClockwise size={16} />, disabled: !status.youtube.connected || busy, onSelect: () => void sync() },
    useSettings.getState().settings.livingRoom && useSettings.getState().settings.tvHome && { id: 'tvHome', label: tr('TV home'), icon: <Television size={16} />, onSelect: () => go({ name: 'tv' }) },
    useSettings.getState().settings.podcasts && { id: 'podcasts', label: tr('Podcasts'), icon: <Microphone size={16} />, onSelect: () => go({ name: 'podcasts' }) },
    useSettings.getState().settings.booksPage && { id: 'audiobooks', label: tr('Audiobooks'), icon: <Books size={16} />, onSelect: () => go({ name: 'books' }) },
    useSettings.getState().settings.blindTest && { id: 'blindTest', label: tr('Blind test…'), icon: <Question size={16} />, onSelect: openBlind },
    { id: 'addMusic', label: tr('Add music'), icon: <PlusCircle size={16} />, onSelect: () => go({ name: 'add' }) },
    {
      id: 'newPlaylist',
      label: tr('New playlist'),
      icon: <Plus size={16} />,
      onSelect: () => void newPlaylist(),
    },
    '-',
    player().now && { id: 'nowPlaying', label: tr('Now playing'), icon: <ArrowsOutSimple size={16} />, onSelect: () => player().setFull(true) },
    tag('room', roomItem()),
    arrangeItem(),
    defaultLayoutItem(),
    { id: 'settings', label: tr('Settings'), icon: <Gear size={16} />, onSelect: () => go({ name: 'settings', section: 'general' }) },
  ])
}
