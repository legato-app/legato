import { ClockCounterClockwise, MagnifyingGlass, X } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { tr, trn } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Section } from '../../shared/ui/Section'
import { groupStats, type ArtistGroup } from '../library/filter'
import { OneRow } from './OneRow'
import { clearRecent, forgetRecent, useRecent } from './recent'
import { CARD, ResultCard } from './ResultCard'

/** Artists on the phone's row; a wide page shows as many as fit. */
const LATELY = 12

/** Before anything is searched: what was looked for and who was played lately, from this device alone. */
export function BeforeSearch({ artists }: { artists: ArtistGroup[] }) {
  const recent = useRecent((s) => s.list)
  const remembers = useSettings((s) => s.settings.rememberSearches)
  const stats = useStore((s) => s.stats)
  const lately = useMemo(() => {
    const dated = artists.map((artist) => ({ artist, last: groupStats({ name: artist.artist, tracks: artist.tracks }, stats).last }))
    return dated.filter(({ last }) => last > 0).sort((a, b) => b.last - a.last).slice(0, LATELY).map(({ artist }) => artist)
  }, [artists, stats])
  const searches = remembers ? recent : []
  if (!searches.length && !lately.length) return <EmptyState icon={MagnifyingGlass} title={tr('What do you want to play?')} text={tr('A song, an artist, an album, a playlist, or a line you remember.')} />
  return (
    <div className="flex flex-col gap-7 pb-8 phone:gap-6">
      {searches.length > 0 && (
        <Section title={tr('Recent searches')}>
          <ul className="-mx-2 grid grid-cols-1 gap-x-6 @3xl/results:grid-cols-2">
            {searches.map((q) => (
              <li key={q} onContextMenu={onMenu(() => [{ label: tr('Remove'), icon: <X size={16} />, onSelect: () => forgetRecent(q) }, { label: tr('Clear all'), onSelect: clearRecent }])} className="flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-raised">
                <button data-result onClick={() => useStore.getState().searchFor(q)} className="flex min-w-0 flex-1 items-center gap-3 self-stretch text-start text-sm">
                  <ClockCounterClockwise size={18} className="shrink-0 text-ink-3" />
                  <span className="truncate">{q}</span>
                </button>
                <RoundButton label={tr('Remove “{q}” from recent searches', { q })} kind="plain" size="xs" onClick={() => forgetRecent(q)}>
                  <X size={13} />
                </RoundButton>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {lately.length > 0 && (
        <Section title={tr('Artists played lately')}>
          <OneRow label={tr('Artists played lately')} items={lately} width={CARD} render={(artist) => <ResultCard key={artist.artist} card={{ artist }} sub={trn(artist.count, '{n} song', '{n} songs')} />} />
        </Section>
      )}
    </div>
  )
}
