import { ArrowClockwise, ArrowSquareOut, Copy, DownloadSimple } from '@phosphor-icons/react'
import { useShallow } from 'zustand/react/shallow'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type CacheStat, type CacheStats, type UpdateStatus } from '../../shared/api'
import { useDesktopSupport } from '../../shared/desktopSupport'
import { copyDiagnostics } from '../../shared/diag'
import { explain } from '../../shared/errors'
import { formatBytes, formatCount, timeAgo } from '../../shared/format'
import { Button } from '../../shared/ui/Button'
import { Toggle } from '../../shared/ui/controls'
import { Logo } from '../../shared/ui/Logo'
import { groupAlbums, groupArtists } from '../library/filter'
import { ReleaseNotes } from '../update/ReleaseNotes'
import { downloadUpdate, installUpdate, openReleasePage, useUpdate } from '../update/updates'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { DESKTOP_ONLY } from './desktopOnly'
import { ROW, ROW_TEXT } from './rowStyle'
import { DISCUSSIONS, PRIVACY_PAGE, REPO } from '../../shared/links'
import { notifyError } from '../../app/notifyError'
import { saveFile } from '../../shared/files'

// Status colors keep their meaning whatever the theme.
const pill: Record<UpdateStatus['state'], { color: string; pulse?: boolean }> = {
  idle: { color: '#80848E' },
  checking: { color: '#3B82F6', pulse: true },
  upToDate: { color: '#23A55A' },
  downloading: { color: '#3B82F6', pulse: true },
  available: { color: '#3B82F6' },
  ready: { color: '#F0B232', pulse: true },
  installing: { color: '#F0B232', pulse: true },
  error: { color: '#F23F43' },
}

function label(s: UpdateStatus | null): string {
  if (!s) return tr('Not checked yet')
  switch (s.state) {
    case 'checking':
      return tr('Checking for updates…')
    case 'upToDate':
      return tr('Up to date')
    case 'downloading':
      return tr('Downloading {version} · {percent} %', { version: s.version, percent: s.percent })
    case 'available':
      return tr('{version} is out', { version: s.version })
    case 'ready':
      return tr('{version} is ready', { version: s.version })
    case 'installing':
      return tr('Installing {version}…', { version: s.version })
    case 'error':
      return tr('Couldn’t check for updates')
    default:
      return tr('Not checked yet')
  }
}

function Row({ label: name, sub, children }: { label: string; sub?: ReactNode; children?: ReactNode }) {
  if (phoneApp && DESKTOP_ONLY.has(name)) return null
  return (
    <div data-setting={name} className={ROW}>
      <div className={ROW_TEXT}>
        <p className="text-[0.8125rem] font-medium">{tr(name)}</p>
        {sub && <div className="text-xs text-ink-2">{sub}</div>}
      </div>
      {children && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-4">{children}</div>}
    </div>
  )
}

/** Share of answers served from memory. */
const rate = (c?: CacheStat) => (c && c.hits + c.misses ? tr('{n} % from memory', { n: Math.round((c.hits / (c.hits + c.misses)) * 100) }) : tr('Nothing asked yet'))

function Stat({ value, name }: { value: string; name: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-bg px-3.5 py-3">
      <span className="text-lg font-bold tabular-nums">{value}</span>
      <span className="kicker">{name}</span>
    </div>
  )
}

/** Settings › About: version, updates, the app's state. */
export function AboutSection() {
  const { settings: s, update } = useSettings()
  const status = useUpdate((u) => u.status)
  const { selfUpdate, flatpak } = useDesktopSupport()
  const { tracks, playlists, stats, notify } = useStore(useShallow(({ tracks, playlists, stats, notify }) => ({ tracks, playlists, stats, notify })))
  const [cache, setCache] = useState<CacheStats>()
  // Copy diagnostics: with details = song titles, account names and file paths too.
  const [details, setDetails] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const load = () =>
      api
        .cacheStats()
        .then(setCache)
        .catch(() => {})
    void load()
    const id = setInterval(load, 5000)
    return () => clearInterval(id)
  }, [])
  const counts = useMemo(() => ({ albums: groupAlbums(tracks).length, artists: groupArtists(tracks).length, plays: Object.values(stats).reduce((n, [p]) => n + p, 0) }), [tracks, stats])
  const copy = () =>
    void copyDiagnostics(details).then((ok) => {
      if (!ok) return notify(tr('Couldn’t copy the diagnostics'), { kind: 'error' })
      notify(tr('Copied to clipboard'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  const save = () =>
    void saveFile({ defaultPath: `Legato diagnostics ${new Date().toISOString().slice(0, 10)}.txt`, filters: [{ name: tr('Diagnostics log'), extensions: ['txt'] }] }, (path) => api.diagSave(path, details)).then(
      (file) => void (file && notify(tr('Diagnostics saved: {file}', { file }))),
      notifyError,
    )
  const state = status?.state ?? 'idle'
  const busy = state === 'checking' || state === 'downloading' || state === 'installing'
  const { color, pulse } = pill[state]

  return (
    <div className="flex max-w-190 flex-col gap-6">
      {/* A phone: the button goes under the text, kept on one line (12rem). */}
      <div className="flex flex-wrap items-center gap-5 rounded-xl border border-line bg-raised p-5">
        <span data-brand className="grid size-16 shrink-0 place-items-center rounded-xl border border-line bg-bg [&_svg]:size-10">
          <Logo />
        </span>
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <p className="text-xl font-bold tracking-[-0.02em]">Legato</p>
          <p className="font-mono text-xs text-ink-2">
            {tr('Version {version}', { version: status?.current ?? '…' })} · {phoneApp || s.updateChannel === 'beta' ? tr('Beta') : tr('Stable')}
          </p>
          <p className="flex items-center gap-2 text-xs">
            <span className={`size-2 rounded-full ${pulse ? 'animate-pulse' : ''}`} style={{ background: color }} />
            {label(status)}
          </p>
          {flatpak && state === 'available' && <p className="text-xs text-ink-2">{tr('Update Legato from your software centre, or download the new .flatpak file.')}</p>}
        </div>
        {state === 'ready' ? (
          <Button onClick={() => void installUpdate()}>
            <DownloadSimple size={14} /> {phoneApp ? tr('Install update') : tr('Restart and update')}
          </Button>
        ) : status?.state === 'available' && !selfUpdate ? (
          <Button onClick={() => openReleasePage(status.version)}>
            <ArrowSquareOut size={14} /> {tr('Download update')}
          </Button>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => (phoneApp && state === 'available' ? downloadUpdate() : void api.updateCheck())}>
            <ArrowClockwise size={14} className={busy ? 'animate-spin' : ''} /> {state === 'available' ? tr('Download update') : tr('Check now')}
          </Button>
        )}
      </div>
      {state === 'downloading' && status?.state === 'downloading' && (
        <div className="-mt-3 h-1 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuenow={status.percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-ink transition-[width]" style={{ width: `${status.percent}%` }} />
        </div>
      )}

      <section data-setting="Updates" className="flex flex-col gap-2.5">
        <h2 className="kicker group-title">{tr('Updates')}</h2>
        <div className="rounded-xl border border-line bg-raised">
          {/* A .deb or .rpm installs nothing by itself: no switch for it. */}
          {selfUpdate && (
            <Row label={msg('Automatic updates')} sub={tr('Checked at every launch. Downloads in the background and installs between two songs or once nothing plays, then the app picks up where it was')}>
              <Toggle label={tr('Automatic updates')} checked={s.autoUpdate} onChange={(autoUpdate) => update({ autoUpdate })} />
            </Row>
          )}
          {/* The version pair reads old → new in every language. */}
          <Row label={msg('Last update')} sub={status?.lastUpdate ? `\u2066${status.lastUpdate.from} → ${status.lastUpdate.to}\u2069, ${timeAgo(status.lastUpdate.at * 1000)}` : tr('None installed yet')} />
          <Row label={msg('Last check')} sub={status?.lastCheck ? timeAgo(status.lastCheck * 1000) : tr('Not this session')} />
          {status?.state === 'error' && <Row label={msg('Error')} sub={<span className="break-words">{explain(status.message).text}</span>} />}
          {(status?.state === 'ready' || status?.state === 'available') && status.notes && (
            <Row label={tr('What’s new in {version}', { version: status.version })} sub={<ReleaseNotes text={status.notes} />} />
          )}
          {status?.state !== 'ready' && status?.state !== 'available' && status?.lastUpdate?.notes && (
            <Row label={tr('What’s new in {version}', { version: status.lastUpdate.to })} sub={<ReleaseNotes text={status.lastUpdate.notes} />} />
          )}
        </div>
      </section>

      <section data-setting="App status" className="flex flex-col gap-2.5">
        <h2 className="kicker group-title">{tr('App status')}</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2 rounded-xl border border-line bg-raised p-3">
          <Stat value={formatCount(tracks.length)} name={tr('Songs')} />
          <Stat value={formatCount(counts.albums)} name={tr('Albums')} />
          <Stat value={formatCount(counts.artists)} name={tr('Artists')} />
          <Stat value={formatCount(playlists.length)} name={tr('Playlists')} />
          <Stat value={formatCount(counts.plays)} name={tr('Listens')} />
        </div>
        <div className="rounded-xl border border-line bg-raised">
          <Row label={msg('Library cache')} sub={`${rate(cache?.library)} · ${tr('kept until the library changes')}`} />
          <Row label={msg('Mixes cache')} sub={`${rate(cache?.mixes)} · ${tr('rebuilt when you listen, each hour and each day')}`} />
          <Row label={msg('Images in memory')} sub={cache ? `${formatBytes(cache.images.bytes)} · ${trn(cache.images.entries, '{n} cover', '{n} covers')} · ${rate(cache.images)}` : '…'} />
        </div>
      </section>

      <section data-setting="About" data-brand className="flex flex-col gap-2.5">
        <h2 className="kicker group-title">{tr('About')}</h2>
        <div className="rounded-xl border border-line bg-raised">
          <Row label={msg('Source code')} sub={tr('Source-available: free to use, not to copy. Built with Tauri 2, Rust and React.')}>
            <Button variant="ghost" onClick={() => void openUrl(REPO).catch(() => {})}>
              <ArrowSquareOut size={14} /> GitHub
            </Button>
          </Row>
          <Row label={msg('Community')} sub={tr('Ask a question, share a theme or an idea in the project’s GitHub Discussions.')}>
            <Button variant="ghost" onClick={() => void openUrl(DISCUSSIONS).catch(() => {})}>
              <ArrowSquareOut size={14} /> Discussions
            </Button>
          </Row>
          <Row label={msg('Third-party licenses')} sub={tr('The open-source components the app is built on: their licenses, copyright notices and source links.')}>
            <Button variant="ghost" onClick={() => void api.openLicenses().catch(() => notify(tr('Couldn’t open the licenses file'), { kind: 'error' }))}>
              <ArrowSquareOut size={14} /> {tr('Open')}
            </Button>
          </Row>
          <Row label={msg('Privacy')} sub={phoneApp ? tr('No server, no account of ours: your library, history and settings stay on this phone.') : tr('No server, no account of ours: your library, history and settings stay on this PC.')}>
            <Button variant="ghost" onClick={() => void openUrl(PRIVACY_PAGE).catch(() => {})}>
              <ArrowSquareOut size={14} /> {phoneApp ? tr('What leaves your phone') : tr('What leaves your PC')}
            </Button>
          </Row>
          <Row label={msg('Copy diagnostics')} sub={(phoneApp ? tr('Versions, the settings that matter and the latest errors, as text for a bug report. Nothing is sent: the log stays on this phone. “Include details” adds song titles, account names and file paths.') : tr('Versions, the settings that matter and the latest errors, as text for a bug report. Nothing is sent: the log stays on this PC. “Include details” adds song titles, account names and file paths.'))}>
            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-ink-2">
              <input type="checkbox" className="size-3.5 accent-ink" checked={details} onChange={(e) => setDetails(e.target.checked)} />
              {tr('Include details')}
            </label>
            <Button variant="ghost" onClick={copy}>
              <Copy size={14} /> {copied ? tr('Copied') : tr('Copy')}
            </Button>
            <Button variant="ghost" onClick={save}>
              <DownloadSimple size={14} /> {tr('Save')}
            </Button>
          </Row>
        </div>
      </section>
    </div>
  )
}
