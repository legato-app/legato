import { ArrowCounterClockwise, ArrowSquareOut, Compass } from '@phosphor-icons/react'
import { useState } from 'react'
import { useStore } from '../../app/store'
import { api, type YtmMoodGroup } from '../../shared/api'
import { region } from '../../shared/format'
import { compareText, locale, tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu } from '../../shared/ui/ContextMenu'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FIELD } from '../../shared/ui/Field'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Section } from '../../shared/ui/Section'
import { useSeen } from '../../shared/ui/useSeen'
import { NoAnswer, useAnswer } from './answer'
import { moodName, shelfName } from './words'
import { YouTubeShelf } from './YouTubeShelf'

/** Moods or genres, each a tile that opens its playlists. */
function Moods({ group }: { group: YtmMoodGroup }) {
  const go = useStore((s) => s.go)
  return (
    <Section title={shelfName(group) || tr('Moods')}>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(10rem,45%),1fr))] gap-2.5">
        {group.moods.map((mood) => {
          const title = moodName(mood.title)
          const open = () => go({ name: 'ytmMore', title, more: { id: 'FEmusic_moods_and_genres_category', params: mood.params } })
          return (
            <li key={mood.params} className="min-w-0" onContextMenu={onMenu(() => [{ label: tr('Open'), icon: <ArrowSquareOut size={16} />, onSelect: open }])}>
              <button onClick={open} className="h-12 w-full truncate rounded-md bg-raised px-4 text-start text-sm font-medium transition-colors hover:bg-line">
                {title}
              </button>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/** The country picked, until the app closes: a chart opened, then back, shows it again. */
let lastCountry: string | undefined

/** What a country listens to: the listener's own first, by the interface's region, never by an address. */
function Charts() {
  const [country, setCountry] = useState(() => lastCountry ?? region())
  const [countries, setCountries] = useState<string[]>([])
  const { answer, error, retry } = useAnswer(country, () => api.ytmCharts(country).then((charts) => (setCountries(charts.countries), charts)))
  // Nothing to show and nothing to pick: left out.
  if (!countries.length && (error || (answer && !answer.shelves.length))) return null
  const names = new Intl.DisplayNames([locale()], { type: 'region' })
  const nameOf = (code: string) => (code === 'ZZ' ? tr('Worldwide') : (names.of(code) ?? code))
  const listed = countries.map((code) => ({ code, name: nameOf(code) })).sort((a, b) => Number(b.code === 'ZZ') - Number(a.code === 'ZZ') || compareText(a.name, b.name))
  const pick = (code: string) => setCountry((lastCountry = code))
  const select = listed.length > 1 && (
    <select aria-label={tr('Country')} value={answer?.country ?? country} onChange={(event) => pick(event.target.value)} className={`${FIELD} max-w-48`}>
      {listed.map(({ code, name }) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </select>
  )
  return (
    <Section title={tr('Charts')} action={select}>
      {error ? (
        <NoAnswer error={error} retry={retry} />
      ) : !answer ? (
        <div className="flex h-72 flex-col">
          <LoadingMark kind="ytm" />
        </div>
      ) : answer.shelves.length ? (
        <div className="flex flex-col gap-8 pt-2">
          {answer.shelves.map((shelf, at) => (
            <YouTubeShelf key={at} shelf={shelf} source={false} />
          ))}
        </div>
      ) : (
        <p className="text-[0.8125rem] text-ink-2">{tr('YouTube Music shows nothing here for now.')}</p>
      )}
    </Section>
  )
}

/** YouTube Music's new releases, moods and genres, and charts by country (view `explore`). The same signed out. */
export function ExploreView() {
  const explore = useAnswer('explore', api.ytmExplore)
  const moods = useAnswer('moods', api.ytmMoods)
  const { place, seen } = useSeen()
  const retry = () => {
    if (!explore.answer?.shelves.length) explore.retry()
    if (!moods.answer?.length) moods.retry()
  }
  // The new releases stand above the moods: nothing is drawn before they are known, or they would push it down.
  const first = !!(explore.answer || explore.error)
  const answered = first && !!(moods.answer || moods.error)
  const nothing = !explore.answer?.shelves.length && !moods.answer?.length
  const error = explore.error ?? moods.error
  if (!first || nothing)
    return (
      <>
        <PageHeader kicker={tr('From YouTube Music')} title={tr('Explore')} />
        {!answered ? (
          <LoadingMark kind="ytm" />
        ) : error ? (
          <NoAnswer error={error} retry={retry} />
        ) : (
          <EmptyState icon={Compass} text={tr('YouTube Music shows nothing here for now.')}>
            <Button variant="ghost" onClick={retry}>
              <ArrowCounterClockwise size={14} /> {tr('Try again')}
            </Button>
          </EmptyState>
        )}
      </>
    )
  return (
    <>
      <PageHeader kicker={tr('From YouTube Music')} title={tr('Explore')} />
      <div className="-mx-3 flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-3 pb-8">
        {explore.answer?.shelves.map((shelf, at) => (
          <YouTubeShelf key={at} shelf={shelf} source={false} />
        ))}
        {moods.answer?.map((group, at) => (
          <Moods key={at} group={group} />
        ))}
        {/* Asked once it is in view, and only when what stands above it is there. */}
        {answered && <div ref={place}>{seen && <Charts />}</div>}
      </div>
    </>
  )
}
