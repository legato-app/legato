import { ArrowCounterClockwise, LinkBreak, LinkSimple, MagnifyingGlass } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore, type VersionPick } from '../../app/store'
import { api, type LibraryTrack, type SearchHit } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { Section } from '../../shared/ui/Section'
import { filterTracks } from '../library/filter'
import { HiddenExplicit, HiddenFold } from '../library/HiddenVideos'
import { TrackTable } from '../library/TrackTable'
import { playSong } from '../player/playSong'
import { inFull, playWhenReady } from '../player/playWhenReady'
import { remoteTrack } from '../player/store'
import { NoAnswer } from '../ytm/answer'
import { AllResults, IdentifiedSong, lyricsRow, songRow, videoCard, type Acts } from './AllResults'
import { BeforeSearch } from './BeforeSearch'
import { parseCriteria } from './criteria'
import { EndlessGrid } from './EndlessGrid'
import { moveOnArrows } from './moves'
import { cardKey, type Found } from './rank'
import { CARD, ResultCard, VIDEO } from './ResultCard'
import { SearchFilters } from './SearchFilters'
import { again, answerRequest, lookIn, readMore, trackOf, useSearchPage } from './searchPage'
import { useAnswers, type Answers } from './useAnswers'
import { Correction, KindEnd } from './YouTubeMusicResults'

/** How far from its end a kind's list asks for its next page, in px. */
const NEAR_END = 600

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

function NothingFound({ q, everywhere }: { q: string; everywhere: boolean }) {
  return (
    <EmptyState icon={MagnifyingGlass} title={tr('Nothing found for “{q}”', { q })} text={everywhere ? tr('Check the spelling, or try fewer words: a title and its artist are enough.') : tr('Not in your library.')}>
      {!everywhere && (
        <Button variant="ghost" onClick={() => lookIn('all')}>
          {tr('Search everywhere')}
        </Button>
      )}
    </EmptyState>
  )
}

/** The reason is said over the page (App's Alerts) or in a notice: here, what to do. */
function LinkLost({ canceled, retry }: { canceled?: boolean; retry: () => void }) {
  const said = canceled
    ? { icon: LinkSimple, title: tr('Import canceled') }
    : { icon: LinkBreak, title: tr('This link brought nothing'), text: tr('Check that it’s complete and that its page is public, then try again. Or search for the song by its title and artist.') }
  return (
    <EmptyState {...said}>
      <Button variant="ghost" onClick={retry}>
        <ArrowCounterClockwise size={14} /> {tr('Try again')}
      </Button>
    </EmptyState>
  )
}

/** Results of the top bar's search (the only search field): your library and the catalogs as one list a kind, the answer first. Your library alone = no network. */
export function SearchView() {
  const request = useStore((s) => s.search)
  const rememberSearches = useSettings((s) => s.settings.rememberSearches)
  const { scope, kind, found, canceled } = useSearchPage()
  const answers = useAnswers()
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const everywhere = scope === 'everywhere'

  // Before the paint: the last search's results never show on a new one. The page stays as it was for a request already answered.
  const arriving = useRef(true)
  useLayoutEffect(() => {
    if (request) answerRequest(request, { arriving: arriving.current, remember: rememberSearches })
    arriving.current = false
  }, [request?.n]) // once per ask

  if (!request)
    return (
      <div onKeyDown={moveOnArrows} className="@container/results -mx-3 min-h-0 flex-1 overflow-y-auto px-3">
        <BeforeSearch artists={answers.artists} />
      </div>
    )

  const { q, pick } = request
  const { whole, explicit, notMusic, results, beyond, corrected } = answers
  const acts: Acts = { play: (one) => playFound(one, answers, !!pick), pick: pick && pickFor(pick) }
  const shown = kind === 'videos' && !everywhere ? 'all' : kind
  const cards = shown === 'artists' || shown === 'albums' || shown === 'playlists' ? [...whole.cards[shown].yours, ...whole.cards[shown].theirs] : []
  const listed = { all: 1, songs: whole.songs.length + whole.lines.length, videos: whole.videos.length, artists: cards.length, albums: cards.length, playlists: cards.length }[shown]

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

  return (
    <>
      <SearchFilters shown={shown} errors={results?.errors} />
      {pick && (
        <div className="mb-4 flex shrink-0 items-center justify-between gap-4 rounded-lg border border-line bg-raised px-4 py-3">
          <p className="min-w-0 text-[0.8125rem] text-ink-2">{tr('Pick the version of “{title}” by {artist}: the playlists that hold it will play it.', { title: pick.title, artist: artistName(pick.artist) })}</p>
          <Button variant="ghost" className="shrink-0" onClick={endPick}>
            {tr('Cancel')}
          </Button>
        </div>
      )}
      {said && !answers.late && !answers.nothing && (
        <div role="status" className="-mt-1 mb-3 flex shrink-0 text-[0.8125rem] text-ink-2">
          {said}
        </div>
      )}
      <HiddenExplicit tracks={filterTracks(answers.hiddenExplicit, q, 'all')} />
      {!everywhere && shown === 'songs' && !answers.nothing ? (
        <TrackTable tracks={answers.library.songs} empty={tr('No results.')} />
      ) : answers.loading ? (
        <LoadingMark kind="link" />
      ) : (
        <div
          key={`${shown} ${request.n}`}
          ref={setScroller}
          onKeyDown={moveOnArrows}
          onScroll={({ currentTarget: box }) => box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END && void readMore(shown)}
          className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3 pb-8"
        >
          <div className="@container/results">
            {answers.nothing && (answers.lost ? <LinkLost canceled={canceled} retry={again} /> : answers.failure ? <NoAnswer error={answers.failure} retry={again} /> : <NothingFound q={q} everywhere={everywhere} />)}
            {/* Your library alone is read in a blink: shown whole, it needs no places kept. */}
            {shown === 'all' && !answers.nothing && (everywhere || answers.decided) && (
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
                {whole.lines.length > 0 && (
                  <Section title={tr('In the lyrics')}>
                    <ul className="-mx-2">{whole.lines.map((sung) => lyricsRow(acts, sung))}</ul>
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
