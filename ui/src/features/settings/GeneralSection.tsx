import { useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Storage } from '../../shared/api'
import { pickFile, saveFile } from '../../shared/files'
import { formatBytes } from '../../shared/format'
import { KeptRows } from '../offline/KeptRows'
import { COVER_CACHE_MB, type Settings } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, Toggle } from '../../shared/ui/controls'
import { clearRecent } from '../search/recent'
import { SettingToggle } from './SettingToggle'
import { useProfileDialog } from '../profiles/ProfileViews'
import { labelOf } from './catalog'
import { msg, tr } from '../../shared/i18n/i18n'
import { useDesktopSupport } from '../../shared/desktopSupport'
import { linuxApp, phoneApp } from '../../shared/platform'
import { LanguagePicker } from './LanguagePicker'
import { ask } from '../../shared/ui/Ask'
import { notifyError } from '../../app/notifyError'
import { offered } from '../../shared/liteCuts'
import { mergedChanges } from '../syncmode/merged'
import { Group, Row } from './SettingsRows'

/** Lives in Windows, not in settings: read on open, so a switch flipped in Task Manager shows here too. Hidden elsewhere. */
function OpenAtStartup() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    api.autostart().then(setOn, () => setOn(null))
  }, [])
  if (on === null) return null
  const change = (v: boolean) => {
    setOn(v)
    api.setAutostart(v).catch((e) => {
      setOn(!v)
      notifyError(e)
    })
  }
  return (
    <Row label={msg('Open at startup')} sub={linuxApp ? tr('Opens when you sign in to this computer') : tr('Opens when you sign in to Windows. Also in Task Manager › Startup apps')}>
      <Toggle label={tr('Open at startup')} checked={on} onChange={change} />
    </Row>
  )
}

/** Cover cache: its size cap on this PC, what it holds now, and a way to empty it. */
function CoverCacheRows() {
  const { settings: s, update } = useSettings()
  const [used, setUsed] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const count = () => void api.artCacheSize().then(setUsed, () => setUsed(null))
  useEffect(count, [])
  const clear = async () => {
    setBusy(true)
    await api.clearArtCache().catch(() => 0)
    setBusy(false)
    count()
  }
  const label = (mb: number) => (mb >= 1000 ? tr('{n} GB', { n: mb / 1000 }) : tr('{n} MB', { n: mb }))
  return (
    <div className="rounded-xl border border-line bg-raised">
      <Row setting="coverCacheMb" label={msg('Cover cache size')} sub={(phoneApp ? tr('Covers kept on this phone to show them quickly. Over the limit, the ones not shown for the longest time go first and download again when needed') : tr('Covers kept on this PC to show them quickly. Over the limit, the ones not shown for the longest time go first and download again when needed'))}>
        <Segmented label={tr('Cover cache size')} value={String(s.coverCacheMb)} onChange={(mb) => update({ coverCacheMb: Number(mb) as Settings['coverCacheMb'] })} options={COVER_CACHE_MB.map((mb) => ({ value: String(mb), label: label(mb) }))} />
      </Row>
      <Row label={msg('Clear covers')} sub={used === null ? undefined : (phoneApp ? tr('{size} on this phone now. Playlist pictures and theme backgrounds stay', { size: formatBytes(used) }) : tr('{size} on this PC now. Playlist pictures and theme backgrounds stay', { size: formatBytes(used) }))}>
        <Button variant="ghost" disabled={busy || used === 0} onClick={() => void clear()}>
          {tr('Clear covers')}
        </Button>
      </Row>
    </div>
  )
}

/** What the app keeps on disk, by kind (covers: the group above), and a Clear for what comes back by itself. */
function StorageRows() {
  const [s, setS] = useState<Storage | null>(null)
  const [busy, setBusy] = useState(false)
  const read = () => void api.storage().then(setS, () => setS(null))
  useEffect(read, [])
  const clear = async (what: 'caches' | 'log') => {
    setBusy(true)
    await api.clearStorage(what).catch(() => 0)
    setBusy(false)
    read()
  }
  const size = (n: number | null | undefined, what?: 'caches' | 'log') => (
    <span className="flex shrink-0 items-center gap-3">
      <span className="text-xs text-ink-2 tabular-nums">{n == null ? '…' : formatBytes(n)}</span>
      {what && (
        <Button variant="ghost" disabled={busy || !n} onClick={() => void clear(what)}>
          {tr('Clear')}
        </Button>
      )}
    </span>
  )
  return (
    <div className="rounded-xl border border-line bg-raised">
      <Row label={msg('Library')} sub={tr('Songs, playlists, history and settings, with the copies kept before each update and each day. Never cleared here')}>
        {size(s?.library)}
      </Row>
      <Row label={msg('Lyrics and song analyses')} sub={tr('Lyrics found, SponsorBlock’s parts, your files’ silences, loudness and waveforms: found or measured again as songs play')}>
        {size(s?.caches, 'caches')}
      </Row>
      <KeptRows bytes={s?.offline} onChanged={read} />
      <Row label={msg('Diagnostics log')} sub={tr('What Copy diagnostics reads, in Settings › About: 5 MB at most, the oldest lines go first')}>
        {size(s?.log, 'log')}
      </Row>
      {s?.webview != null && offered('webViewStorage') && (
        <Row label={msg('WebView2')} sub={tr('Windows’ browser engine inside Legato: your sign-ins and the pages’ caches. Windows trims it itself; not cleared here, so you stay signed in')}>
          {size(s.webview)}
        </Row>
      )}
    </div>
  )
}

/** The whole library in one file, and back: the app restarts on a restored one. */
function BackupRows() {
  const [busy, setBusy] = useState(false)
  const filters = [{ name: tr('Legato library backup'), extensions: ['legato'] }]
  const backUp = async () => {
    try {
      const name = await saveFile({ title: tr('Back up your library'), defaultPath: `Legato ${new Date().toISOString().slice(0, 10)}.legato`, filters }, (path) => (setBusy(true), api.libraryBackup(path)))
      if (name) useStore.getState().notify(tr('Library saved: {file}', { file: name }))
    } catch (e) {
      useStore.setState({ error: String(e) })
    } finally {
      setBusy(false)
    }
  }
  const [takeSettings, setTakeSettings] = useState(false)
  const addFrom = async () => {
    // A daily or pre-update copy (library-*.db) adds too.
    const path = await pickFile({ title: tr('Add from a backup'), filters: [{ ...filters[0], extensions: ['legato', 'db'] }] }).catch((e) => void useStore.setState({ error: String(e) }))
    if (!path) return
    setBusy(true)
    try {
      const changes = mergedChanges(await api.libraryMergeBackup(path, takeSettings))
      // Its settings first: the interface reads them before the lists they name.
      if (takeSettings) await useSettings.getState().reload()
      await useStore.getState().refresh()
      useStore.getState().notify(changes ? tr('Added from the backup: {changes}', { changes }) : tr('Nothing new in this backup.'))
    } catch (e) {
      useStore.setState({ error: String(e) })
    } finally {
      setBusy(false)
    }
  }
  const restore = async () => {
    // A daily or pre-update copy (library-*.db) restores too.
    const path = await pickFile({ title: tr('Restore a backup'), filters: [{ ...filters[0], extensions: ['legato', 'db'] }] }).catch((e) => void useStore.setState({ error: String(e) }))
    if (!path) return
    if (!(await ask({ title: tr('Replace your library with this backup?'), body: tr('Your playlists, likes, history and settings become the backup’s, then Legato restarts.'), ok: tr('Restore') }))) return
    setBusy(true)
    try {
      await api.libraryRestore(path)
    } catch (e) {
      useStore.setState({ error: String(e) })
      setBusy(false)
    }
  }
  return (
    <div className="rounded-xl border border-line bg-raised">
      <Row label={msg('Back up your library')} sub={(phoneApp ? tr('Playlists, likes, history, Live Editor versions and settings in one file, for another device or for later. Sign-ins stay out.') : tr('Playlists, likes, history, Live Editor versions and settings in one file, for another PC or for later. Sign-ins stay out.'))}>
        <Button variant="ghost" disabled={busy} onClick={() => void backUp()}>
          {tr('Back up…')}
        </Button>
      </Row>
      <Row label={msg('Library health')} sub={tr('Songs that can’t play, files gone, songs with no cover or missing their artist or album: one page to fix them.')}>
        <Button variant="ghost" onClick={() => useStore.getState().go({ name: 'health' })}>
          {tr('Open')}
        </Button>
      </Row>
      <Row label={msg('Add from a backup')} sub={tr('Adds what the file holds and this library doesn’t: songs, playlists, listens, ratings and Live Editor versions. Nothing here is removed.')}>
        <label className="flex items-center gap-2 text-xs text-ink-2">
          {tr('Take its settings too')}
          <Toggle label={tr('Take its settings too')} checked={takeSettings} onChange={setTakeSettings} />
        </label>
        <Button variant="ghost" disabled={busy} onClick={() => void addFrom()}>
          {tr('Add')}
        </Button>
      </Row>
      <Row label={msg('Restore a backup')} sub={tr('Replaces this library with the file’s, then Legato restarts. The library you have now is kept beside it first.')}>
        <Button variant="ghost" disabled={busy} onClick={() => void restore()}>
          {tr('Restore…')}
        </Button>
      </Row>
    </div>
  )
}

export function GeneralSection() {
  const { settings: s, update } = useSettings()
  const desktop = useDesktopSupport()
  return (
    <div className="contents">
      <Group title={msg('Language')}>
        <LanguagePicker value={s.language} onChange={(language) => update({ language })} />
      </Group>
      {!phoneApp && (
        <Group title={msg('Profiles')}>
          <div className="rounded-xl border border-line bg-raised">
            <Row label={msg('Add a profile')} sub={tr('Everyone keeps their own library, likes and history. The look, sound, local folders and music servers are shared.')}>
              <Button variant="ghost" onClick={() => useProfileDialog.setState({ open: 'add' })}>
                {tr('Add')}
              </Button>
            </Row>
          </div>
        </Group>
      )}
      <Group title={msg('Starting and closing')}>
        <div className="rounded-xl border border-line bg-raised">
          <OpenAtStartup />
          {/* A desktop with no tray icons: no switch, the row says what closing does there. */}
          <Row setting={desktop.tray ? 'closeToTray' : undefined} label={msg('Keep running in the notification area')} sub={!desktop.tray ? tr('This desktop shows no tray icons: closing the window quits Legato') : s.closeToTray ? tr('Closing the window keeps the music going; Quit from the icon’s menu') : tr('Closing the window quits the app')}>
            {desktop.tray && <SettingToggle setting="closeToTray" label="Keep running in the notification area" />}
          </Row>
          <Row setting="pipOnMinimize" label={msg('Picture-in-picture on minimize')} sub={tr('Minimizing while a song plays opens picture in picture, a small player above the other windows; its button brings the full window back')} toggle />
          <Row setting="pipClassic" label={msg('Classic mini player')} sub={tr('Picture in picture as a slim strip, the old-school way: a scrolling title, the time, every control; a YouTube video stays beside it')} toggle />
          <Row setting="reopen" label={msg('Reopen where you left off')} sub={tr('Same screen as when the app closed, Now Playing open if it was')} toggle />
          <Row setting="resume" label={msg('Resume playback on launch')} sub={tr('The last song picks up where it stopped, with its queue, when the app opens')} toggle />
          <Row label={msg('Open on')} sub={s.reopen ? tr('Used when “Reopen where you left off” is off (above)') : tr('Screen shown when the app starts')}>
            <Segmented label={tr('Open on')} value={s.startView} onChange={(startView) => update({ startView })} options={[{ value: 'home', label: tr('Home') }, { value: 'songs', label: tr('Songs') }, { value: 'mixes', label: tr('Mixes') }, { value: 'albums', label: tr('Albums') }, { value: 'artists', label: tr('Artists') }]} />
          </Row>
        </div>
      </Group>
      {/* The phone's app doesn't update itself (its row is desktop only): no empty group. */}
      {!phoneApp && (
        <Group title={msg('Updates')}>
          <div className="rounded-xl border border-line bg-raised">
            <Row setting="updateChannel" label={msg('Update channel')} sub={s.updateChannel === 'beta' ? tr('Every change first, so it may break. Back on Stable, the app waits for a Stable version newer than this one: it never goes back to an older one') : tr('Versions already tried on Beta. Pick Beta to get every change first')}>
              <Segmented label={tr('Update channel')} value={s.updateChannel} onChange={(updateChannel) => update({ updateChannel })} options={[{ value: 'stable', label: tr('Stable') }, { value: 'beta', label: tr('Beta') }]} />
            </Row>
          </div>
        </Group>
      )}
      <Group title={msg('Cover cache')}>
        <CoverCacheRows />
      </Group>
      <Group title={msg('Storage')}>
        <StorageRows />
      </Group>
      <Group title={msg('Library backup')}>
        <BackupRows />
      </Group>
      <Group title={msg('Pages and modes')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="livingRoom" label={msg('Living-room mode')} sub={tr('Larger interface for a PC on a TV: the arrow keys move between controls, Enter presses, Esc goes back')} toggle />
          <Row setting="tvHome" label={msg('TV home')} sub={tr('With living-room mode: opens big tiles when it turns on (search, songs, albums, artists, mixes, radio…) for the arrow keys or a gamepad')} toggle />
          <Row setting="booksPage" label={msg('Audiobooks')} sub={tr('Adds Audiobooks to the app menu: .m4b files, long files tagged as audiobooks and the folders you mark get their own page with where you stopped, and leave Songs, mixes and stats. Files of two hours and more show there too, and stay in your music')} toggle />
          <Row setting="podcastCheck" label={msg('Check podcasts')} sub={tr('Reads each kept show’s feed every six hours while the app is open and announces new episodes (only the feed addresses you typed are asked for)')} toggle />
          <Row setting="focusSessions" label={msg('Focus and workout sessions')} sub={tr('Adds Focus session… and Workout session… to the player\'s menu: a timer, a mix of your songs, and the music fades out at the end')} toggle />
          <Row setting="lastfmDiscoveries" label={msg('Last.fm suggestions')} sub={tr('Adds a Last.fm suggestions button to Mixes: songs by artists close to the three you play most, from Last.fm with your own key; their names go to Last.fm')} toggle />
          <Row setting="blindTest" label={msg('Blind test')} sub={tr('Adds Blind test… to the app menu: ten snippets of your library, four answers, a score; nothing of the player gives the song away')} toggle />
          <Row setting="recapSound" label={msg('Sound in the recap')} sub={tr('The top song of the period plays under your recap; your own music comes back where it was when it closes.')} toggle />
          <Row setting="podcasts" label={msg('Podcasts')} sub={tr('Adds Podcasts to the app menu: open RSS feeds you type, keep your shows, play their episodes (the feed address and the servers it names are reached)')} toggle />
        </div>
      </Group>
      <Group title={msg('Sharing')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="discordSignIn" label={msg('Discord sign-in')} sub={tr('Optional. Turns on Discord in Accounts: sign in with your name, picture and id only, no e-mail, and the playlists and songs you share say who shared them, unverified; only Discord is asked, with the sign-in kept in the system keychain')}>
            {/* Off: the sign-in is forgotten here (tokens, name and picture), nothing stays in links. Signing in is Accounts' (Discord). */}
            <Toggle label={tr('Discord sign-in')} checked={s.discordSignIn} onChange={(discordSignIn) => (update({ discordSignIn }), discordSignIn || void api.discordLoginDisconnect().catch(() => {}))} />
          </Row>
        </div>
      </Group>
      <Group title={msg('Notifications')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="toastPlace" label={msg('Notification position')} sub={tr('Where the short messages show (song added, liked, errors…)')}>
            <Segmented label={tr('Notification position')} value={s.toastPlace} onChange={(toastPlace) => update({ toastPlace })} options={[{ value: 'bottom', label: tr('Bottom') }, { value: 'bottomRight', label: tr('Bottom right') }, { value: 'top', label: tr('Top') }, { value: 'topRight', label: tr('Top right') }]} />
          </Row>
          <Row setting="toastShow" label={msg('Which notifications')} sub={tr('Important: errors, and the ones with a button (Undo, Open…)')}>
            <Segmented label={tr('Which notifications')} value={s.toastShow} onChange={(toastShow) => update({ toastShow })} options={[{ value: 'all', label: tr('All') }, { value: 'important', label: tr('Important only') }]} />
          </Row>
          <Row setting="toastTime" label={msg('How long notifications stay')} sub={tr('Errors stay twice as long')}>
            <Segmented label={tr(labelOf('How long notifications stay'))} value={s.toastTime} onChange={(toastTime) => update({ toastTime })} options={[{ value: 'short', label: tr('Short') }, { value: 'normal', label: tr('Normal') }, { value: 'long', label: tr('Long') }]} />
          </Row>
        </div>
      </Group>
      <Group title={msg('Search bar')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="rememberSearches" label={msg('Remember recent searches')} sub={(phoneApp ? tr('Listed when you click the search bar. Kept on this phone only, never synced') : tr('Listed when you click the search bar. Kept on this PC only, never synced'))}>
            <Toggle label={tr('Remember recent searches')} checked={s.rememberSearches} onChange={(rememberSearches) => (update({ rememberSearches }), rememberSearches || clearRecent())} />
          </Row>
          <Row setting="searchSuggestions" label={msg('Search suggestions')} sub={tr('YouTube’s suggestions as you type: what you type goes to Google')} toggle />
        </div>
      </Group>
      <Group title={msg('Voice and recognition')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="voiceSearch" label={msg('Voice search')} sub={tr('The mic in the search bar. Windows’ online speech recognition: your voice goes to Microsoft’s service while the mic listens, nothing is kept')} toggle />
          <Row setting="detector" label={msg('Music Detector')} sub={tr('Identify a song (Add music, or the mic): 10 seconds from the microphone or from what this PC plays, kept in memory, sent once to AudD with your token, nothing saved')} toggle />
          <Row setting="detectorSession" label={msg('Ask this PC’s media players first')} sub={tr('Music Detector on “This PC”: first asks the apps playing here (Spotify, a browser, VLC…) which song they say is playing, through Windows’ media session. Only the title, artist and album are read: no sound is listened to and nothing is sent anywhere.')} toggle />
          <Row setting="detectorAcoustid" label={msg('Name songs with AcoustID (free)')} sub={tr('Music Detector: before AudD, a fingerprint of the clip is made on this PC and looked up at AcoustID and MusicBrainz, which are free. Only the fingerprint is sent, never the sound. Works best on the start of a studio recording: a song caught in the middle, live or through the microphone is often not found.')} toggle />
        </div>
      </Group>
    </div>
  )
}
