import { SlidersHorizontal } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore, type VersionPick } from '../../app/store'
import { api, type LibraryTrack, type Origin, type SearchHit } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { formatCount } from '../../shared/format'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { Button } from '../../shared/ui/Button'
import { openMenu } from '../../shared/ui/ContextMenu'
import { LedChip, RoundButton, Toggle } from '../../shared/ui/controls'
import { ArrowLeft } from '../../shared/ui/directional'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Section } from '../../shared/ui/Section'
import { filterTracks } from '../library/filter'
import { HiddenExplicit, HiddenFold } from '../library/HiddenVideos'
import { TrackTable } from '../library/TrackTable'
import { playSong } from '../player/playSong'
import { inFull, playWhenReady } from '../player/playWhenReady'
import { remoteTrack } from '../player/store'
import { NoAnswer } from '../ytm/answer'
import { AllResults, IdentifiedSong, lyricsRow, songRow, videoCard, type Acts } from './AllResults'
import { parseCriteria } from './criteria'
import { EndlessGrid } from './EndlessGrid'
import { cardKey, type Found } from './rank'
import { CARD, ResultCard, VIDEO } from './ResultCard'
import { countBy, errorOf, type Kind } from './results'
import { answerRequest, lookIn, openKind, readMore, trackOf, useSearchPage, type From } from './searchPage'
import { useAnswers, type Answers } from './useAnswers'
import { Correction, KindEnd } from './YouTubeMusicResults'

/** How far from its end a kind's list asks for its next page, in px. */
const NEAR_END = 600

/** Titles of the views behind each section's Show all. */
const KINDS: Record<Exclude<Kind, 'all'>, string> = { songs: msg('Songs'), videos: msg('Videos'), albums: msg('Albums'), artists: msg('Artists'), playlists: msg('Playlists') }

/**
 * Plays one result. Found by its words, it plays alone, songs like it after it; a search by criteria plays its list
 * (playSong). A hit with no YouTube version gets one first (one search, nothing written) so it plays in full.
 */
function playFound(found: Found, { library, tracks }: Answers, picking: boolean) {
  const { q = '' } = useStore.getState().search ?? {}
  // Another version is looked for: what is heard is that one, not the song of yours it could be.
  const own = found.own ?? (picking ? undefined : tracks.find((t) => t.id === found.hit?.libraryId))
  const start = (song: LibraryTrack) => {
    const list = own && !parseCriteria(q).words ? library.songs : [song]
    void playSong(list, list.indexOf(song), { text: q })
  }
  if (own || found.hit!.ids.youtube) return start(own ?? remoteTrack(trackOf(found.hit!)))
  void playWhenReady(inFull(trackOf(found.hit!)).then((full) => [full]), ([full]) => start(full))
}

function endPick() {
  const { search, go } = useStore.getState()
  useStore.setState({ search: search && { ...search, pick: undefined } })
  go({ name: 'notFound' })
}

/** Songs not found › Find this song: the picked result becomes that song's version (a library song merges into it). */
const pickFor = (song: VersionPick) => ({ own, hit }: Found) => async () => {
  try {
    await (hit ? api.pickVersion(song.id, trackOf(hit)) : api.mergeTracks(song.id, [own.id]))
    endPick()
    await useStore.getState().refreshChanged()
    useStore.getState().notify(tr('“{title}” plays from the version you picked', { title: song.title }))
  } catch (error) {
    useStore.setState({ error: String(error) })
  }
}

/** Results of the top bar's search (the only search field): your library and the catalogs as one list a kind, the answer first. Your library alone = no network. */
export function SearchView() {
  const request = useStore((s) => s.search)
  const rememberSearches = useSettings((s) => s.settings.rememberSearches)
  const { scope, kind, only, hideCovers, busy, found } = useSearchPage()
  const answers = useAnswers()
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const phone = usePhone()
  const everywhere = scope === 'everywhere'

  // Before the paint: the last search's results never show on a new one. The page stays as it was for a request already answered.
  const arriving = useRef(true)
  useLayoutEffect(() => {
    if (request) answerRequest(request, { arriving: arriving.current, remember: rememberSearches })
    arriving.current = false
  }, [request?.n]) // once per ask

  if (!request)
    return (
      <>
        <PageHeader kicker={tr('Search results')} title={tr('Search')} />
        <p className="py-10 text-center text-ink-2">{tr('Type in the search bar above, then press Enter.')}</p>
      </>
    )

  const { q, pick } = request
  const { whole, explicit, notMusic, results, beyond, corrected } = answers
  const acts: Acts = { play: (one) => playFound(one, answers, !!pick), pick: pick && pickFor(pick) }
  const again = () => useStore.getState().searchFor(q, request.found, pick)
  const shown = kind === 'videos' && !everywhere ? 'all' : kind
  const cards = shown === 'artists' || shown === 'albums' || shown === 'playlists' ? [...whole.cards[shown].yours, ...whole.cards[shown].theirs] : []
  const listed = { all: 1, songs: whole.songs.length + answers.below.lines.length, videos: whole.videos.length, artists: cards.length, albums: cards.length, playlists: cards.length }[shown]

  const hitRows = (hits: SearchHit[]) => <ul>{hits.map((hit) => songRow(acts, { hit }))}</ul>
  const explicitFold = (
    <HiddenFold key="explicit" count={explicit.length} text={trn(explicit.length, '{n} explicit song hidden', '{n} explicit songs hidden')}>
      {hitRows(explicit)}
    </HiddenFold>
  )
  const notMusicFold = (
    <HiddenFold key="not music" count={notMusic.length}>
      {hitRows(notMusic)}
    </HiddenFold>
  )
  // One line for the words read another way: YouTube Music's can be pressed. Come late, it is said at the page's foot.
  const theirs = beyond?.mixed?.corrected
  const said = !answers.waiting && (theirs ? <Correction corrected={theirs} /> : corrected && <p className="truncate">{tr('Showing results for “{q}”', { q: corrected })}</p>)

  const from: From = !everywhere ? 'library' : (only ?? 'all')
  const counts = countBy(results?.hits ?? [])
  const setHideCovers = (hideCovers: boolean) => useSearchPage.setState({ hideCovers })
  // A catalog's chip: its count, or why it's missing (tooltip).
  const chip = (o: Origin, name: string) => {
    const error = results && errorOf(results.errors, o)
    return <LedChip key={o} on={from === o} label={name} title={error} count={error ? tr('Failed') : results ? formatCount(counts[o]) : busy ? '…' : undefined} onClick={() => lookIn(o)} />
  }

  return (
    <>
      {/* The phone: the chips in one row scrolled sideways, the switch in a menu at its end (they took four rows). */}
      <div className="flex shrink-0 items-center justify-between gap-4 pb-4.5 phone:gap-1 phone:pb-3">
        <div role="tablist" aria-label={tr('Search in')} className="no-scrollbar flex flex-wrap items-center gap-2 phone:min-w-0 phone:flex-1 phone:flex-nowrap phone:overflow-x-auto">
          <LedChip on={from === 'all'} label={tr('All')} onClick={() => lookIn('all')} />
          <LedChip on={from === 'library'} label={tr('Library')} count={formatCount(answers.library.songs.length)} onClick={() => lookIn('library')} />
          {/* Signed out too: YouTube Music's public catalog (search_catalogs). */}
          {chip('ytmusic', 'YouTube Music')}
          {chip('youtube', 'YouTube')}
          {chip('apple', 'Apple Music')}
        </div>
        {everywhere && !phone && (
          <label className="flex shrink-0 items-center gap-2 text-xs text-ink-2">
            {tr('Hide covers and karaoke')} <Toggle label={tr('Hide covers and karaoke')} checked={hideCovers} onChange={setHideCovers} />
          </label>
        )}
        {everywhere && phone && (
          <RoundButton label={tr('Display options')} kind="plain" size="sm" onClick={(e) => openMenu(e, [{ label: tr('Hide covers and karaoke'), checked: hideCovers, onSelect: () => setHideCovers(!hideCovers) }], { place: 'below' })}>
            <SlidersHorizontal size={18} />
          </RoundButton>
        )}
      </div>
      {pick && (
        <div className="mb-4 flex shrink-0 items-center justify-between gap-4 rounded-lg border border-line bg-raised px-4 py-3">
          <p className="min-w-0 text-[0.8125rem] text-ink-2">{tr('Pick the version of “{title}” by {artist}: the playlists that hold it will play it.', { title: pick.title, artist: artistName(pick.artist) })}</p>
          <Button variant="ghost" className="shrink-0" onClick={endPick}>
            {tr('Cancel')}
          </Button>
        </div>
      )}
      {/* Behind a section's Show all: its title, and the way back. */}
      {shown !== 'all' && (
        <div className="flex shrink-0 items-center gap-2 pb-3">
          <RoundButton label={tr('Search results')} kind="plain" size="sm" className="nudge-l" onClick={() => openKind('all')}>
            <ArrowLeft size={18} />
          </RoundButton>
          <h2 className="text-[1.375rem] leading-7 font-bold">{tr(KINDS[shown])}</h2>
        </div>
      )}
      {said && !answers.late && !answers.nothing && (
        <div role="status" className="-mt-1 mb-3 flex shrink-0 text-[0.8125rem] text-ink-2">
          {said}
        </div>
      )}
      <HiddenExplicit tracks={filterTracks(answers.hiddenExplicit, q, 'all')} />
      {!everywhere && shown === 'songs' ? (
        <TrackTable tracks={answers.library.songs} empty={tr('No results.')} />
      ) : answers.loading ? (
        <LoadingMark kind="search" />
      ) : (
        <div
          key={`${shown} ${request.n}`}
          ref={setScroller}
          onScroll={({ currentTarget: box }) => box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END && void readMore(shown)}
          className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3 pb-8"
        >
          <div className="@container/results">
            {answers.nothing && (answers.failure ? <NoAnswer error={answers.failure} retry={again} /> : <p className="py-8 text-center text-ink-2">{tr('No results.')}</p>)}
            {shown === 'all' && !answers.nothing && (
              <AllResults
                answers={answers}
                acts={acts}
                again={again}
                first={found && <IdentifiedSong found={found} results={results?.hits} title={request.found ? tr('Identified by AudD') : tr('Songs')} onPlay={acts.play} />}
                folds={
                  <>
                    {notMusicFold}
                    {explicitFold}
                  </>
                }
              />
            )}
            {shown === 'songs' && scroller && (
              <div className="flex flex-col gap-6">
                {whole.songs.length > 0 && (
                  <div className="-mx-2">
                    <EndlessGrid scroller={scroller} items={whole.songs} render={(one) => songRow(acts, one)} />
                  </div>
                )}
                {answers.below.lines.length > 0 && (
                  <Section title={tr('In the lyrics')}>
                    <ul className="-mx-2">{answers.below.lines.map((sung) => lyricsRow(acts, sung))}</ul>
                  </Section>
                )}
                {explicitFold}
              </div>
            )}
            {shown === 'videos' && scroller && (
              <div className="flex flex-col gap-3">
                <div className="-mx-3">
                  <EndlessGrid scroller={scroller} items={whole.videos} cardWidth={VIDEO} render={(one) => videoCard(acts, one)} />
                </div>
                {notMusicFold}
                {explicitFold}
              </div>
            )}
            {cards.length > 0 && scroller && (
              <div className="-mx-3">
                <EndlessGrid scroller={scroller} items={cards} cardWidth={CARD} render={(card) => <ResultCard key={cardKey(card)} card={card} />} />
              </div>
            )}
            {shown !== 'all' && !answers.nothing && (beyond ? <KindEnd kind={shown} none={!listed} /> : !listed && (answers.ready ? <p className="py-8 text-center text-ink-2">{tr('No results.')}</p> : <LoadingMark kind="search" />))}
            {said && answers.late && (
              <div role="status" className="flex pt-6 text-[0.8125rem] text-ink-2">
                {said}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
