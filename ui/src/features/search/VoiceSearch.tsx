import { Microphone, Waveform } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PageBoundary } from '../../app/PageBoundary'
import { VoiceDialog } from '../../app/pages'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import type { VoiceStep } from './VoiceDialog'
import { runVoice, useVoiceAsk } from './voiceRun'
import { offered } from '../../shared/liteCuts'
import { popupLeft } from '../../shared/ui/popup'

/**
 * Mic inside the search bar's pill. Two choices: say it and it searches (or a command said alone runs: next, pause,
 * "play my running playlist", voiceCommand.ts) (src-tauri speech.rs, Windows' speech
 * recognition; asked once before the first use: the voice goes to Microsoft's service through Windows while the mic
 * listens), or name the song playing around you (Music Detector, Add music).
 */
export function VoiceSearch() {
  const agreed = useSettings((s) => s.settings.voiceSearch)
  const [step, setStep] = useState<VoiceStep | null>(null)
  const [menu, setMenu] = useState<DOMRect | null>(null)
  // Bumped per listen: a late answer from a stopped one is ignored.
  const run = useRef(0)

  const listen = async () => {
    const n = ++run.current
    setStep({ name: 'listening', heard: '' })
    const off = await api.onSpeech((heard) => run.current === n && setStep({ name: 'listening', heard }))
    try {
      const r = await api.voiceListen()
      if (run.current !== n) return
      if (r.kind === 'text') {
        setStep(null)
        const { voiceCommand } = await import('./voiceCommand')
        const cmd = voiceCommand(r.text, useStore.getState().playlists, tr)
        if (cmd) return void runVoice(cmd, r.text)
        useStore.getState().setQuery(r.text)
        useStore.getState().searchFor(r.text)
      } else setStep(r.miss === 'canceled' ? null : { name: 'miss', miss: r.miss })
    } catch {
      if (run.current === n) setStep({ name: 'miss', miss: 'failed' })
    } finally {
      off()
    }
  }
  const close = () => {
    run.current++
    setStep(null)
    void api.voiceStop()
  }
  // The shortcut (Settings › Shortcuts › Search by voice): listens, after the one-time ask.
  useEffect(
    () =>
      useVoiceAsk.subscribe(() => {
        if (useSettings.getState().settings.voiceSearch) void listen()
        else setStep({ name: 'ask' })
      }),
    [],
  )
  // Leaving the app's window with the dialog open (Escape is handled by the dialog).
  useEffect(() => () => void api.voiceStop(), [])

  return (
    <>
      <button
        type="button"
        aria-label={!offered('musicDetector') ? tr('Search by voice') : offered('voiceSearch') ? tr('Microphone: search by voice or identify a song') : tr('Identify a song')}
        title={!offered('musicDetector') ? tr('Search by voice') : offered('voiceSearch') ? tr('Search by voice or identify a song') : tr('Identify a song')}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}
        className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-raised hover:text-ink"
      >
        <Microphone size={17} />
      </button>
      {/* In body: the search pill moves with a transform (over the cover), which would carry a fixed menu off its button. */}
      {menu &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
            <div role="menu" onKeyDown={(e) => e.key === 'Escape' && setMenu(null)} className="fixed z-50 flex w-64 flex-col gap-1 rounded-xl border border-line bg-raised p-1.5 shadow-pop" style={{ top: menu.bottom + 6, left: popupLeft(menu, 256, document.documentElement.dir === 'rtl', innerWidth, 'end') }}>
              {[
                ...(offered('voiceSearch') ? [{ icon: <Microphone size={18} />, label: tr('Search by voice'), note: tr('Say a song, an artist…'), run: () => (agreed ? void listen() : setStep({ name: 'ask' })) }] : []),
                ...(offered('musicDetector') ? [{ icon: <Waveform size={18} />, label: tr('Identify a song'), note: tr('Name the music playing around you'), run: () => useStore.getState().identifySong() }] : []),
              ].map((o, i) => (
                <button
                  key={i}
                  role="menuitem"
                  autoFocus={i === 0}
                  onClick={() => {
                    setMenu(null)
                    o.run()
                  }}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-start hover:bg-bg focus-visible:bg-bg"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-bg text-ink-2">{o.icon}</span>
                  <span className="flex flex-col">
                    <span className="text-[0.8125rem] font-semibold">{o.label}</span>
                    <span className="text-[0.6875rem] text-ink-2">{o.note}</span>
                  </span>
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
      {/* In body too: held in the shifted pill, only its title showed. */}
      {step &&
        createPortal(
          <PageBoundary fallback={null}>
            <VoiceDialog
              step={step}
              onAgree={() => {
                useSettings.getState().update({ voiceSearch: true })
                void listen()
              }}
              onListen={() => void listen()}
              onClose={close}
            />
          </PageBoundary>,
          document.body,
        )}
    </>
  )
}
