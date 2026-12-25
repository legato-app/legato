import { LinkSimple, MagnifyingGlass } from '@phosphor-icons/react'
import { ArrowRight } from '../../shared/ui/directional'
import { useState } from 'react'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { RoundButton } from '../../shared/ui/controls'
import { LinkBrand } from '../../shared/ui/SourceIcon'
import { AddFolder, FromPc, PhoneMusic } from '../add/AddView'
import { Card } from '../add/Card'
import { GoogleConnect } from '../add/GoogleConnect'
import { SpotifyConnect } from '../add/SpotifyConnect'
import { openLink } from '../share/openLink'
import { linkBrand, linkKind } from './firstRun'
import { FIELD } from '../../shared/ui/Field'

/** A public Spotify, Deezer, Apple Music or YouTube playlist or album (imported whole, played from YouTube), or one song's link. */
function LinkCard({ onLeave }: { onLeave?: () => void }) {
  const [text, setText] = useState('')
  const link = text.trim()
  const kind = linkKind(link)
  return (
    <Card icon={LinkSimple} title={tr('Paste a link')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!kind) return
          onLeave?.()
          openLink(link)
        }}
        className="mt-auto flex gap-2"
      >
        <div className="relative min-w-0 flex-1">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={phoneApp ? tr('Paste a link') : tr('A playlist, album or song link, from any service')} aria-label={tr('Paste a link')} spellCheck={false} className={`${FIELD} w-full`} style={kind ? { paddingInlineEnd: '2.25rem' } : undefined} />
          {/* The service the pasted link comes from. */}
          {kind && (
            <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-ink-2">
              {linkBrand(kind) ? <LinkBrand kind={linkBrand(kind)!} /> : <LinkSimple size={14} />}
            </span>
          )}
        </div>
        <RoundButton label={tr('Import')} kind="ink" size="sm" type="submit" disabled={!kind}>
          <ArrowRight size={14} />
        </RoundButton>
      </form>
    </Card>
  )
}

/** YouTube, YouTube Music and Apple Music at once: the results page, a song plays in one click. A row of its own under the others. */
function SearchCard({ onLeave }: { onLeave?: () => void }) {
  const [q, setQ] = useState('')
  return (
    <Card icon={MagnifyingGlass} title={tr('Search and play')} sub={tr('YouTube, YouTube Music and Apple Music, no account needed.')} className="col-span-full">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!q.trim()) return
          onLeave?.()
          useStore.getState().searchFor(q.trim())
        }}
        className="mt-auto flex gap-2"
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Song, artist or album')} aria-label={tr('Search')} className={`${FIELD} flex-1`} />
        <RoundButton label={tr('Search')} kind="ink" size="sm" type="submit" disabled={!q.trim()}>
          <ArrowRight size={14} />
        </RoundButton>
      </form>
    </Card>
  )
}

/**
 * The ways music comes in, as cards (Add music has them all): the welcome, and Home while the library is empty.
 * YouTube Music and Spotify side by side first: playlists and likes, each in one go. The phone: their sign-ins are the
 * PC's (FromPc), its own songs (PhoneMusic), a link and the search work there.
 * onLeave: a card is about to open another page (the welcome closes first).
 */
export function WaysIn({ onLeave }: { onLeave?: () => void }) {
  return (
    <div className="stagger grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-3">
      {phoneApp ? (
        <>
          <FromPc onLeave={onLeave} />
          <PhoneMusic />
        </>
      ) : (
        <>
          <GoogleConnect />
          <SpotifyConnect />
          <AddFolder />
        </>
      )}
      <LinkCard onLeave={onLeave} />
      <SearchCard onLeave={onLeave} />
    </div>
  )
}
