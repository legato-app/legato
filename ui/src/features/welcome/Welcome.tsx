import { ArrowSquareOut, ShieldCheck } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { tr, trn } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { PRIVACY_PAGE } from '../../shared/links'
import { Button } from '../../shared/ui/Button'
import { Dialog, DialogFoot } from '../../shared/ui/Dialog'
import { Logo } from '../../shared/ui/Logo'
import { WaysIn } from './WaysIn'

/**
 * First launch (firstRun.ts shouldWelcome), one screen: what Legato is, the ways music comes in (YouTube Music first), what
 * it keeps private. Closed any way (Escape, the backdrop, a card opening a page), it's seen: settings welcomed.
 */
export function Welcome({ onClose }: { onClose: () => void }) {
  const songs = useStore((s) => s.tracks.length)
  const done = () => {
    useSettings.getState().update({ welcomed: true })
    onClose()
  }
  // A card's import has its own screen: the welcome steps aside for it.
  const importing = useStore((s) => !!s.importRun && !s.importRun.hidden)
  useEffect(() => {
    if (!importing) return
    useSettings.getState().update({ welcomed: true })
    onClose()
  }, [importing, onClose])
  // Not the link's field, where Dialog puts the focus (and scrolls to on a small screen): nothing is asked for first.
  useEffect(() => {
    const start = document.querySelector<HTMLElement>('[role=dialog] [data-default]')
    start?.focus({ preventScroll: true })
    start?.closest('[role=dialog]')?.scrollTo(0, 0)
  }, [])
  return (
    <Dialog title={tr('Welcome to Legato')} onClose={done} wide>
      <div className="-mt-1 flex items-center gap-3.5">
        <span data-brand className="[&>svg]:size-11">
          <Logo />
        </span>
        <p className="text-[0.9375rem] text-ink-2">{tr('One library and one player for YouTube Music, Spotify, Apple Music and your own files.')}</p>
      </div>
      <WaysIn onLeave={done} />
      <p className="flex items-start gap-2 text-xs text-ink-2">
        <ShieldCheck size={16} className="shrink-0" />
        {phoneApp ? tr('No server, no account of ours: your library, history and settings stay on this phone.') : tr('No server, no account of ours: your library, history and settings stay on this PC.')}
      </p>
      <DialogFoot className="flex-wrap items-center justify-between gap-3">
        <Button variant="link" onClick={() => void openUrl(PRIVACY_PAGE).catch(() => {})}>
          <ArrowSquareOut size={14} /> {phoneApp ? tr('What leaves your phone') : tr('What leaves your PC')}
        </Button>
        <span className="flex items-center gap-3">
          {songs > 0 && <span className="text-xs text-ink-2 tabular-nums">{trn(songs, '{n} song in your library', '{n} songs in your library')}</span>}
          <Button data-default onClick={done}>
            {tr('Start listening')}
          </Button>
        </span>
      </DialogFoot>
    </Dialog>
  )
}
