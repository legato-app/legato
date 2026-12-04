import { SpotifyLogo } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type ExportTrouble, type SpotifyList, type SpotifyPick } from '../../shared/api'
import { pickFile } from '../../shared/files'
import { msg, tr } from '../../shared/i18n/i18n'
import { EXPORTIFY } from '../../shared/links'
import { phoneApp } from '../../shared/platform'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Card } from './Card'
import { ExportifyGuide } from './ExportifyGuide'
import { ListPick } from './ListPick'
import { firstPageStep, PageReadDialogs, usePageRead, type PageStep } from './pageRead'
import { offered } from '../../shared/liteCuts'

// Liked Songs has no playlist of its own on Spotify (music_core::spotify_export::LIKED, spotify_page::LIKED).
const LIKED = 'liked'
// Spotify's rules: said once on this PC, before its page is first read.
const AGREED = 'spotify-rules-read'

type Step = 'export' | 'failed' | PageStep

const TROUBLES: Record<Exclude<ExportTrouble, 'closed'>, string> = {
  down: msg('Exportify isn’t working right now.'),
  refused: msg('Spotify didn’t give Exportify access to your lists.'),
  stalled: msg('Exportify stopped before it finished reading your lists.'),
  badFile: msg('Exportify’s file couldn’t be read.'),
}

/**
 * Spotify's playlists and Liked Songs, private ones too, any account. First way: Exportify's page in a window, driven by
 * the app (official API, src-tauri/src/spotify_export.rs): every list comes straight in. Second way, for when it's gone:
 * Spotify's own page read (against its rules, the dialog says so; src-tauri/src/spotify_web.rs), lists ticked here.
 * Its button goes wherever Spotify is offered: Add music, Settings › Accounts.
 */
export function SpotifyImport(props: { label: string; className?: string }) {
  return offered('playerPageImports') ? <SpotifyPageImport {...props} /> : null
}

function SpotifyPageImport({ label, className }: { label: string; className?: string }) {
  const [step, setStep] = useState<Step>()
  const [lists, setLists] = useState<SpotifyList[]>([])
  const [trouble, setTrouble] = useState<Exclude<ExportTrouble, 'closed'>>('down')

  const close = () => {
    setStep(undefined)
    void api.spotifyWebClose().catch(() => {})
    void api.spotifyExportClose().catch(() => {})
  }
  const fail = (e: unknown) => {
    close()
    useStore.setState({ error: String(e) })
  }
  const pick = (found: SpotifyList[]) => {
    setLists(found.map((l) => (l.id === LIKED ? { ...l, name: tr('Liked Songs') } : l)))
    setStep('pick')
  }
  const exportify = () => {
    setStep('export')
    api.spotifyExportOpen().catch(fail)
  }
  const signIn = usePageRead<'export' | 'failed'>(step, setStep, {
    open: api.spotifyWebOpen,
    signedIn: api.spotifyWebStatus,
    read: api.spotifyLists,
    found: (found) => pick([{ id: LIKED, name: '', cover: null, songs: null }, ...found]),
    fail,
  })
  const readPage = () => {
    void api.spotifyExportClose().catch(() => {})
    if (firstPageStep(AGREED) === 'rules') setStep('rules')
    else signIn()
  }

  useEffect(() => {
    if (step !== 'export') return
    let taken = false
    const off = api.onSpotifyExport(({ lists: found, trouble }) => {
      if (taken) return
      taken = true
      if (trouble === 'closed') return close()
      if (trouble) {
        setTrouble(trouble)
        return setStep('failed')
      }
      setStep(undefined)
      const picks = found.map((l) => ({ id: l.id, name: l.id === LIKED ? tr('Liked Songs') : l.name }))
      void useStore.getState().importSpotifyLists(() => api.spotifyExportImport(picks))
    })
    return () => void off.then((f) => f())
  }, [step])

  const start = (picks: SpotifyPick[]) => {
    setStep(undefined)
    void useStore.getState().importSpotifyLists(() => api.spotifyImport(picks))
  }

  return (
    <>
      <Button className={className} onClick={exportify}>
        {label}
      </Button>
      {step === 'export' && (
        <Dialog title={tr('Connect Spotify')} onClose={close}>
          <p className="text-sm text-ink-2">{tr('Exportify, a free open-source tool, reads your lists in a window. If Spotify’s page asks, sign in and accept: everything else happens by itself.')}</p>
          <ExportifyGuide />
          <p role="status" className="text-sm text-ink-3">
            {tr('Waiting for your lists…')}
          </p>
          <Button variant="ghost" className="self-end" onClick={readPage}>
            {tr('Read Spotify’s page instead')}
          </Button>
        </Dialog>
      )}
      {step === 'failed' && (
        <Dialog title={tr('Connect Spotify')} onClose={close}>
          <p role="alert" className="text-sm text-ink-2">
            {tr(TROUBLES[trouble])}
          </p>
          <p className="text-sm text-ink-3">{tr('Your library didn’t change. Try again later, or read Spotify’s page instead.')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={readPage}>
              {tr('Read Spotify’s page instead')}
            </Button>
            <Button onClick={exportify}>{tr('Try again')}</Button>
          </div>
        </Dialog>
      )}
      <PageReadDialogs
        step={step}
        rulesKey={AGREED}
        words={{
          title: tr('Connect Spotify'),
          reads: tr('Legato opens Spotify’s own page and reads your lists as they appear on it. Your password stays with Spotify, and each song is then found on YouTube.'),
          rules: tr('Spotify’s rules forbid collecting its data with a tool and allow it to close an account that does. We know of no such case, but we can’t rule it out: the choice is yours.'),
          signIn: tr('Sign in on Spotify’s page. The next step comes by itself.'),
          reading: tr('Reading your library on Spotify…'),
          pick: tr('Your Spotify lists'),
        }}
        lists={lists}
        signIn={signIn}
        start={start}
        close={close}
      />
    </>
  )
}

/** Spotify's own data export (its privacy settings, days to come) or an Exportify file kept from before: its lists ticked, then the same import as Exportify's window (src-tauri/src/spotify_export.rs). */
function SpotifyFile() {
  const [lists, setLists] = useState<SpotifyList[]>()
  const [busy, setBusy] = useState(false)
  const close = () => {
    setLists(undefined)
    void api.spotifyExportClose().catch(() => {})
  }
  const pick = async () => {
    const path = await pickFile({ title: tr('Spotify data export'), filters: [{ name: tr('Spotify data export'), extensions: ['zip', 'json', 'csv'] }] }).catch((e) => void useStore.setState({ error: String(e) }))
    if (!path) return
    setBusy(true)
    try {
      const found = await api.spotifyExportFile(path)
      setLists(found.map((l) => (l.id === LIKED ? { ...l, name: tr('Liked Songs') } : l)))
    } catch (e) {
      useStore.setState({ error: String(e) })
    } finally {
      setBusy(false)
    }
  }
  const start = (picks: SpotifyPick[]) => {
    setLists(undefined)
    void useStore.getState().importSpotifyLists(() => api.spotifyExportImport(picks))
  }
  return (
    <>
      <Button variant="ghost" disabled={busy} onClick={() => void pick()} title={tr('Spotify sends it a few days after you ask for your data in its privacy settings. An Exportify file works too.')}>
        {busy ? tr('Reading the file…') : phoneApp ? tr('Choose the Exportify file…') : tr('Open Spotify’s data export…')}
      </Button>
      {lists && <ListPick title={tr('Your Spotify lists')} lists={lists} onClose={close} onStart={start} />}
    </>
  )
}

/** What Exportify's way gives, said wherever it is offered. */
export const ANY_ACCOUNT = msg('Import your playlists and Liked Songs, private ones too, with any free account.')

/** A phone's Exportify way: a window of the app for it would cover the app with no way back (FromPc), so it opens in the
 *  browser, and the file saved there is picked here. */
function PhoneExportify({ className = '' }: { className?: string }) {
  return (
    <>
      <span className={`flex flex-wrap gap-2 ${className}`}>
        <Button onClick={() => void openUrl(EXPORTIFY).catch(notifyError)}>{tr('Open Exportify')}</Button>
        <SpotifyFile />
      </span>
      <p className="text-xs text-ink-3">{tr('Exportify is a free open-source tool, not ours. It opens in your browser: sign in with Spotify there, export your lists to a file, then come back here and choose that file.')}</p>
      <ExportifyGuide />
    </>
  )
}

/** A phone's Spotify row in Settings › Accounts, not connected: Exportify first (any account), then your own key. */
export function PhoneSpotifyWays({ ownKey, onOwnKey }: { ownKey: string; onOwnKey: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <PhoneExportify />
      <p className="text-xs text-ink-2">{ownKey}</p>
      <Button variant="ghost" onClick={onOwnKey}>
        {tr('Connect')}
      </Button>
    </div>
  )
}

export function SpotifyConnect() {
  return (
    <Card icon={SpotifyLogo} title={tr('Connect Spotify')} sub={tr(ANY_ACCOUNT)}>
      {phoneApp ? (
        <PhoneExportify className="mt-auto" />
      ) : (
        <span className="mt-auto flex flex-wrap gap-2">
          <SpotifyImport label={tr('Connect')} />
          <SpotifyFile />
        </span>
      )}
    </Card>
  )
}
