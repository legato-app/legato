import { Microphone } from '@phosphor-icons/react'
import { api, type VoiceMiss } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { PHRASES, PLAY_WORDS } from './voiceCommand'

/** Where a voice search is: asked for once, listening, or what went wrong. */
export type VoiceStep = { name: 'ask' } | { name: 'listening'; heard: string } | { name: 'miss'; miss: VoiceMiss }

const MISSES: Record<VoiceMiss, string> = {
  speechOff: msg('Windows’ online speech recognition is off. Turn it on in Windows settings › Privacy & security › Speech, then try again.'),
  micBlocked: msg('Windows keeps desktop apps away from the microphone. Allow them in Windows settings › Privacy & security › Microphone.'),
  noMic: msg('No microphone found.'),
  silence: msg('Nothing heard. Try again, a bit closer to the microphone.'),
  unclear: msg('Didn’t catch that. Try again.'),
  offline: msg('Voice search needs the internet.'),
  language: msg('Windows’ speech language can’t do this. Pick another in Windows settings › Time & language › Speech.'),
  canceled: '',
  failed: msg('Voice search didn’t work this time.'),
}
const FIX: Partial<Record<VoiceMiss, 'speech' | 'microphone'>> = { speechOff: 'speech', micBlocked: 'microphone' }

// A command's first phrase in the interface language, for the hint.
const first = (phrases: string) => tr(phrases).split('|')[0]

/** The window of a voice search (VoiceSearch.tsx), loaded when it opens: launch stays light. */
export function VoiceDialog({ step, onAgree, onListen, onClose }: { step: VoiceStep; onAgree: () => void; onListen: () => void; onClose: () => void }) {
  const fix = step.name === 'miss' ? FIX[step.miss] : undefined
  return (
    <Dialog title={tr('Search with your voice')} onClose={onClose}>
      {step.name === 'ask' && (
        <>
          <p className="text-sm text-ink-2">
            {tr('Voice search uses Windows’ own speech recognition: while the microphone listens, your voice goes to Microsoft’s speech service through Windows. Legato keeps nothing, and nothing goes to us.')}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {tr('Not now')}
            </Button>
            <Button onClick={onAgree}>{tr('Turn on voice search')}</Button>
          </div>
        </>
      )}
      {step.name === 'listening' && (
        <div className="flex flex-col items-center gap-5 py-4">
          <p aria-live="polite" className="min-h-7 text-center text-lg font-semibold">
            {step.heard || tr('Listening…')}
          </p>
          <p className="-mt-3 text-center text-xs text-ink-3">
            {tr('Or say “{next}”, “{pause}”, “{louder}”, or “{play}” and a playlist’s name', { next: first(PHRASES.next), pause: first(PHRASES.pause), louder: first(PHRASES.louder), play: first(PLAY_WORDS) })}
          </p>
          <span className="relative grid size-18 place-items-center">
            <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-ink opacity-30" />
            <span className="relative grid size-18 place-items-center rounded-full bg-ink text-bg">
              <Microphone size={30} weight="fill" />
            </span>
          </span>
          <Button variant="ghost" onClick={onClose}>
            {tr('Stop')}
          </Button>
        </div>
      )}
      {step.name === 'miss' && (
        <>
          <p className="text-sm text-ink-2">{tr(MISSES[step.miss])}</p>
          <div className="flex justify-end gap-2">
            {fix && (
              <Button variant="ghost" onClick={() => void api.openWindowsSettings(fix)}>
                {tr('Open Windows settings')}
              </Button>
            )}
            <Button onClick={onListen}>{tr('Try again')}</Button>
          </div>
        </>
      )}
    </Dialog>
  )
}
