import { Camera, Desktop, DeviceMobile, FolderPlus, ListPlus, Plus, QrCode } from '@phosphor-icons/react'
import { open } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Track } from '../../shared/api'
import { pickFile } from '../../shared/files'
import { tr, trn } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'
import { ask } from '../../shared/ui/Ask'
import { Button } from '../../shared/ui/Button'
import { PageHeader } from '../../shared/ui/PageHeader'
import { AddField } from './AddField'
import { AppFileImport } from './AppFileImport'
import { AppleConnect } from './AppleConnect'
import { Card, SourceRows, useInRows } from './Card'
import { Detector } from './Detector'
import { FoundFolders } from './FoundFolders'
import { GoogleConnect } from './GoogleConnect'
import { phoneFolders } from './phoneMusic'
import { PhoneProblemNote, pickLabel, usePhoneFolderPick } from './PhoneFolderPick'
import { SpotifyConnect, SpotifyFileRow } from './SpotifyConnect'
import { labelOf } from '../settings/catalog'
import { useWatchedFolders } from './useWatchedFolders'

/** A list of songs kept in a file (.txt / .csv / a playlist file): each found on YouTube, like a pasted one. */
function ListFile() {
  const [busy, setBusy] = useState(false)
  const openFile = async () => {
    const file = await pickFile({ filters: [{ name: tr('Song lists'), extensions: ['txt', 'csv', 'tsv', 'm3u', 'm3u8', 'xspf'] }] }).catch((e) => void useStore.setState({ error: String(e) }))
    if (!file) return
    setBusy(true)
    await useStore.getState().importSongList('', null, file)
    setBusy(false)
  }
  return (
    <Card icon={ListPlus} title={tr('A list of songs')} sub={<bdi>.txt, .csv, .m3u, .xspf</bdi>}>
      <Button variant="ghost" disabled={busy} onClick={() => void openFile()}>
        {busy ? tr('Importing…') : tr('Open a file…')}
      </Button>
    </Card>
  )
}

/** A friend's QR code held in front of the webcam. The camera stays off until Settings › Playback allows it: asked here, once. */
function ScanCode() {
  const scan = async () => {
    const { settings, update } = useSettings.getState()
    if (!settings.webcamScan) {
      const body = tr('Adds a Scan with the webcam button to Add a device and Listening rooms, and lets Add music scan a friend’s QR code. The camera is asked for only when you press it; nothing is recorded and no picture leaves this PC.')
      if (!(await ask({ title: tr(labelOf('Scan QR codes with the webcam')), body, ok: tr('Turn on') }))) return
      update({ webcamScan: true })
    }
    const { scanWebcam } = await import('../share/webcam')
    const code = await scanWebcam()
    if (code) useStore.setState({ incoming: code.trim() })
  }
  return (
    <Card icon={QrCode} title={tr('A friend’s QR code')} sub={tr('Their link or 6-digit code goes in the field above')}>
      <Button variant="ghost" onClick={() => void scan()}>
        <Camera size={15} /> {tr('Scan')}
      </Button>
    </Card>
  )
}

/**
 * The phone's way to its services' lists: signed in on the PC, they come by the devices' sync. Google refuses sign-ins
 * inside phone apps, Spotify's and Apple's pages open in a window the phone shows over the app with no way back
 * (docs/notes/ideas/mobile.md: imports stay on the PC). The phone's own songs: PhoneMusic.
 */
export function FromPc({ onLeave }: { onLeave?: () => void }) {
  const go = useStore((s) => s.go)
  return (
    <Card icon={Desktop} title={tr('From your PC')} sub={tr('Sign in to YouTube Music, Spotify or Apple Music in Legato on your PC: your playlists come to this phone when your devices sync.')}>
      <Button variant="ghost" onClick={() => (onLeave?.(), go({ name: 'settings', section: 'sync' }))} className="mt-auto self-start">
        <Plus size={14} /> {tr('Add a device')}
      </Button>
    </Card>
  )
}

/** The watched folders by name, their paths under the pointer. A drive's root is named too ("D:"). */
function FolderNames({ folders, after = [] }: { folders: string[]; after?: string[] }) {
  const names = folders.map((folder) => folder.split(/[\\/]/).filter(Boolean).at(-1))
  return (
    <span title={folders.join('\n')} className="block truncate">
      {[...names, ...after].join(' · ')}
    </span>
  )
}

/** Watched folder added right here (Settings › Sources lists and removes them). Also in the welcome (WaysIn). */
export function AddFolder() {
  const { folders, busy, run } = useWatchedFolders()
  const watch = (added: string[]) => run(() => api.setLocalFolders([...folders, ...added]))
  const add = async () => {
    const dir = await open({ directory: true, title: tr('Music folder') })
    if (typeof dir === 'string' && !folders.includes(dir)) await watch([dir])
  }
  return (
    <Card
      icon={FolderPlus}
      title={tr('A music folder')}
      sub={folders.length ? <FolderNames folders={folders} /> : tr('Watched: new songs come in by themselves')}
      more={<FoundFolders watched={folders} busy={busy} onAdd={(added) => void watch(added)} />}
    >
      <Button variant="ghost" disabled={busy} onClick={() => void add()} className="mt-auto self-start">
        {busy ? tr('Scanning…') : tr('Add folder')}
      </Button>
    </Card>
  )
}

/**
 * The phone's own songs, AddFolder's twin. Find: Android's permission (its dialog the first time), then its Music and
 * Download folders watched. Pick: any folder on the phone or its SD card, in Android's own folder picker, one at a time.
 * Settings › Accounts › Local files lists and removes them. Also in the welcome.
 */
export function PhoneMusic() {
  const tracks = useStore((s) => s.tracks)
  const { folders, busy, run } = useWatchedFolders()
  const { pick, problem, setProblem } = usePhoneFolderPick(folders, run)
  const inRows = useInRows()
  const files = tracks.filter((t) => t.ids.local).length
  const find = async () => {
    const phone = await phoneFolders()
    setProblem(phone ? null : 'refused')
    // Watched already: scanned again as they are (a folder removed in Settings stays out).
    if (phone) await run(() => (folders.length ? api.rescanLocal() : api.setLocalFolders(phone)))
  }
  return (
    <Card
      icon={DeviceMobile}
      title={tr('Music on this phone')}
      sub={folders.length > 0 && <FolderNames folders={folders} after={[trn(files, '{n} file', '{n} files')]} />}
      more={problem && <PhoneProblemNote problem={problem} />}
    >
      <div className="mt-auto flex flex-wrap gap-2">
        <Button variant={inRows ? 'ghost' : 'primary'} disabled={busy} onClick={() => void find()}>
          {busy ? tr('Scanning…') : folders.length ? tr('Rescan') : tr('Find my songs')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void pick()}>
          <FolderPlus size={14} /> {pickLabel(folders)}
        </Button>
      </div>
    </Card>
  )
}

export function AddView() {
  // Music Detector's song: searched for, shown above the results.
  const onFound = (t: Track) => useStore.getState().searchFor(`${t.artist} ${t.title}`, t)
  return (
    <>
      <PageHeader title={tr('Add music')} />
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-8">
        <div className="stagger flex max-w-3xl flex-col gap-8 phone:gap-6">
          <AddField />
          <SourceRows title={tr('From an account')}>
            {phoneApp ? <FromPc /> : <GoogleConnect />}
            {(phoneApp || offered('playerPageImports')) && <SpotifyConnect />}
            {!phoneApp && offered('playerPageImports') && <AppleConnect />}
          </SourceRows>
          <SourceRows title={phoneApp ? tr('From this phone') : tr('From this PC')}>
            {phoneApp ? <PhoneMusic /> : <AddFolder />}
            <AppFileImport />
            {!phoneApp && <SpotifyFileRow />}
            <ListFile />
          </SourceRows>
          <SourceRows title={tr('From around you')}>
            {offered('musicDetector') && <Detector onFound={onFound} />}
            {!phoneApp && <ScanCode />}
          </SourceRows>
        </div>
      </div>
    </>
  )
}
