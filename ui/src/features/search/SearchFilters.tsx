import { CaretDown, SlidersHorizontal } from '@phosphor-icons/react'
import { useEffect, useRef } from 'react'
import type { Origin } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { LedChip, RoundButton } from '../../shared/ui/controls'
import { errorOf, type Kind } from './results'
import { lookIn, openKind, setHideCovers, useSearchPage, type From } from './searchPage'

const KINDS: [Kind, string][] = [['all', msg('All')], ['songs', msg('Songs')], ['artists', msg('Artists')], ['albums', msg('Albums')], ['playlists', msg('Playlists')], ['videos', msg('Videos')]]
const SERVICES: [Origin, string][] = [['ytmusic', 'YouTube Music'], ['youtube', 'YouTube'], ['apple', 'Apple Music']]

/** What is shown, one chip a kind, and where it is looked for, in a menu at the end of the line. `errors`: the services that gave no answer. */
export function SearchFilters({ shown, errors = [] }: { shown: Kind; errors?: string[] }) {
  const { scope, only, hideCovers } = useSearchPage()
  const phone = usePhone()
  const chips = useRef<HTMLDivElement>(null)
  // A section's Show all picks a chip the phone's row may have scrolled away.
  useEffect(() => {
    chips.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [shown])
  const from: From = scope === 'library' ? 'library' : (only ?? 'all')
  const place = from === 'all' ? tr('Everywhere') : from === 'library' ? tr('Your library') : SERVICES.find(([service]) => service === from)![1]
  const openPlaces = (e: React.MouseEvent) => {
    const placeEntry = (of: From, label: string): MenuEntry => ({ label, checked: from === of, onSelect: () => lookIn(of) })
    openMenu(
      e,
      [
        placeEntry('all', tr('Everywhere')),
        placeEntry('library', tr('Your library')),
        '-',
        ...SERVICES.map(([of, service]) => placeEntry(of, errorOf(errors, of) ? tr('{service}: no answer', { service }) : service)),
        '-',
        { label: tr('Hide covers and karaoke'), checked: hideCovers, onSelect: () => setHideCovers(!hideCovers) },
      ],
      { place: 'below' },
    )
  }
  return (
    <div className="flex shrink-0 items-center gap-4 pb-4 phone:gap-1 phone:pb-3">
      <div ref={chips} role="tablist" aria-label={tr('Search results')} className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
        {KINDS.filter(([kind]) => scope === 'everywhere' || kind !== 'videos').map(([kind, name]) => (
          <LedChip key={kind} on={shown === kind} label={tr(name)} onClick={() => openKind(kind)} />
        ))}
      </div>
      {phone ? (
        <RoundButton label={`${tr('Search in')}: ${place}`} aria-haspopup="menu" kind={from === 'all' ? 'plain' : 'soft'} size="sm" onClick={openPlaces}>
          <SlidersHorizontal size={18} />
        </RoundButton>
      ) : (
        <button aria-haspopup="menu" aria-label={`${tr('Search in')}: ${place}`} title={tr('Search in')} onClick={openPlaces} className="flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-medium text-ink-2 hover:text-ink">
          {place} <CaretDown size={12} weight="bold" />
        </button>
      )}
    </div>
  )
}
