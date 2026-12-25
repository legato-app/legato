import { DiscordLogo, LinkSimple, ListPlus, MagnifyingGlass, QrCode, WarningCircle } from '@phosphor-icons/react'
import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { Button } from '../../shared/ui/Button'
import { FIELD } from '../../shared/ui/Field'
import { LinkBrand } from '../../shared/ui/SourceIcon'
import { discordText } from '../library/discordDrop'
import { addUnderstood, isRefused, understand, wording, type Understood } from './understood'

function KindIcon({ found }: { found: Understood }) {
  if ((found.kind === 'song' || found.kind === 'list') && found.brand) return <LinkBrand kind={found.brand} size={16} />
  const Glyph = { words: MagnifyingGlass, songs: ListPlus, code: QrCode, shared: QrCode, discord: DiscordLogo, song: LinkSimple, list: LinkSimple, unknown: WarningCircle, several: WarningCircle }[found.kind]
  return <Glyph size={16} />
}

const EMPTY = { text: '', name: '' }

/**
 * Add music's one way in: a link, a list of songs, a friend's code or words to search, typed, pasted or dropped. The line
 * under it says what was understood; nothing is asked of anyone before its button (or Enter).
 */
export function AddField() {
  const [draft, setDraft] = useState(EMPTY)
  const [lookingForSender, setLookingForSender] = useState(false)
  const [dropping, setDropping] = useState(false)
  const ownText = useRef(false)
  const lineId = useId()
  const found = understand(draft.text)
  const words = found && wording(found)
  const ready = !!found && !isRefused(found) && !lookingForSender

  const submit = async () => {
    if (!ready) return
    const forCode = found.kind === 'code'
    setDraft(EMPTY)
    if (forCode) setLookingForSender(true)
    const added = await addUnderstood(found, draft.name)
    if (forCode) setLookingForSender(false)
    // Back to try again, unless something else was typed meanwhile.
    if (!added) setDraft((now) => (now.text ? now : draft))
  }

  // One line goes at Enter; a list goes on to its next line (Shift+Enter starts one). A phone's Enter has no Shift: always
  // a new line there. Enter that ends a Japanese or Chinese word is the keyboard's.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || phoneApp || draft.text.trim().includes('\n')) return
    e.preventDefault()
    void submit()
  }

  // Its own text dragged about inside the text box is the web view's. Files and Discord's links are the window's
  // (windowDrop.ts). Any other text joins what is there, on its own line.
  const onDrop = (e: DragEvent) => {
    setDropping(false)
    const text = (e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('text/uri-list')).trim()
    if (ownText.current || !text || e.dataTransfer.files.length || discordText(e.dataTransfer)) return
    e.preventDefault()
    setDraft((now) => ({ ...now, text: [now.text.trimEnd(), text].filter(Boolean).join('\n') }))
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onDragStart={() => (ownText.current = true)}
      onDragEnd={() => (ownText.current = false)}
      onDragOver={(e) => {
        if (ownText.current) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={onDrop}
      className={`flex flex-col rounded-2xl border bg-raised outline-offset-2 outline-ink transition-colors focus-within:border-ink has-[textarea:focus-visible]:outline-2 ${dropping ? 'border-dashed border-ink' : 'border-edge'}`}
    >
      <textarea
        value={draft.text}
        // Its height: the text's, by `field-sizing`; by `rows` where the web view has none (Linux).
        rows={Math.min(8, draft.text.split('\n').length)}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder={tr('A link, song titles, a friend’s code…')}
        aria-label={tr('Add music')}
        aria-describedby={lineId}
        aria-invalid={!!found && isRefused(found)}
        spellCheck={false}
        dir={draft.text ? 'auto' : undefined}
        className="field-sizing-content max-h-60 min-h-13 resize-none bg-transparent px-5 pt-4.5 pb-1.5 text-lg leading-[1.55] outline-none placeholder:text-ink-3 phone:px-4"
      />
      <div className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-2 ps-5 pe-2 pt-1 pb-2 text-[0.8125rem] phone:ps-4">
        <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-2.5 phone:basis-full">
          {found && !dropping && !lookingForSender && (
            <span aria-hidden className="shrink-0 text-ink-2">
              <KindIcon found={found} />
            </span>
          )}
          <p id={lineId} role="status" title={phoneApp || found ? undefined : tr('In Spotify’s app, Ctrl+A then Ctrl+C in a list copies its songs as links: they work here too, private lists and Liked Songs included.')} className={found || dropping || lookingForSender ? 'text-ink' : 'text-ink-2'}>
            {lookingForSender
              ? tr('Looking for the sender on this network…')
              : dropping
                ? tr('Drop a link, songs, a folder, a list or a picture of a QR code')
                : (words?.says ?? tr('From YouTube, Spotify, Apple Music, Deezer or SoundCloud. A list goes in whole, one title per line.'))}
          </p>
        </div>
        {found?.kind === 'songs' && <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={100} placeholder={tr('Playlist name')} aria-label={tr('Playlist name')} className={`${FIELD} w-44 phone:flex-1`} />}
        <Button type="submit" disabled={!ready} className="ms-auto">
          {words?.action ?? tr('Add')}
        </Button>
      </div>
    </form>
  )
}
