import { Fragment, type ReactNode } from 'react'
import { useStore } from '../../app/store'
import { api, type SearchHit } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Section } from '../../shared/ui/Section'
import { AddToPlaylist } from '../library/AddToPlaylist'
import { OneRow } from './OneRow'
import { cardKey, keyOf, type Found, type Sung } from './rank'
import { CARD, ResultCard, VIDEO, VideoCard } from './ResultCard'
import { markFoundAdded, openKind, trackOf } from './searchPage'
import { PickButton, SongRow, WaitingRow } from './SongRow'
import { TopResult, WaitingTop } from './TopResult'
import type { Answers, CardKind, CardList } from './useAnswers'

/** Songs in one column of the page; a wide one has two. */
const FEW = 5
const LYRICS = 3
/** Songs beside the top result's card that leave room under them. */
const SHORT = 2

/** What a result does, for the page and for one kind alone. */
export interface Acts {
  play: (found: Found) => void
  /** Songs not found › Find this song. */
  pick?: (found: Found) => () => Promise<void>
}

export const songRow = ({ play, pick }: Acts, found: Found) => <SongRow key={keyOf(found)} found={found} onPlay={() => play(found)} onPick={pick?.(found)} />
export const lyricsRow = ({ play, pick }: Acts, { own, line }: Sung) => <SongRow key={keyOf({ own })} found={{ own }} onPlay={() => play({ own })} onPick={pick?.({ own })} sub={`${tr('“{line}”', { line })} · ${artistName(own.artist)}`} />
export const videoCard = ({ play, pick }: Acts, found: Found) => found.hit && <VideoCard key={keyOf(found)} hit={found.hit} onPlay={() => play(found)} onPick={pick?.(found)} />

/** The song Music Detector named, or the one a pasted link led to: first, whatever else the search finds. */
export function IdentifiedSong({ found, results, title, onPlay }: { found: SearchHit; results?: SearchHit[]; title: string; onPlay: (found: Found) => void }) {
  const hit = results?.find((h) => (found.isrc && h.isrc === found.isrc) || (found.ids.apple && h.ids.apple === found.ids.apple))
  const song = hit ? { ...hit, libraryId: hit.libraryId ?? found.libraryId } : found
  // Its row in the library, made on the way when it has none (Add to playlist).
  const rows = async () => {
    if (song.libraryId) return [song.libraryId]
    const id = await api.addTrack(trackOf(song))
    markFoundAdded(id)
    await useStore.getState().refreshChanged()
    return [id]
  }
  return (
    <Section title={title}>
      <ul className="-mx-2">
        <SongRow found={{ hit: song }} onAdded={markFoundAdded} onPlay={() => onPlay({ hit: song })} extra={<AddToPlaylist trackIds={rows} label={tr('Add {title} to a playlist', { title: song.title })} />} />
      </ul>
    </Section>
  )
}

const CARD_KINDS = ['artists', 'albums', 'playlists'] as const

/**
 * Every kind at once: the answer, the songs, then a row of each. While the catalogs answer, your songs stand in their
 * places and grey ones keep the others; what comes late goes to the end: nothing shown moves. `first`: a song apart, above all;
 * `folds`: what is hidden until asked.
 */
export function AllResults({ answers, acts, again, first, folds }: { answers: Answers; acts: Acts; again: () => void; first?: ReactNode; folds: ReactNode }) {
  const { top, below, waiting, late, failure } = answers
  const names: Record<CardKind, string> = { artists: tr('Artists'), albums: tr('Albums'), playlists: tr('Playlists') }
  const cardRows = (pick: (list: CardList) => CardList['yours'], when: string) =>
    CARD_KINDS.map((kind) => {
      const cards = pick(below.cards(kind))
      return {
        key: `${kind} ${when}`,
        block: cards.length > 0 && (
          <Section title={names[kind]} onAll={() => openKind(kind)}>
            <OneRow label={names[kind]} items={cards} width={CARD} render={(card) => <ResultCard key={cardKey(card)} card={card} />} />
          </Section>
        ),
      }
    })

  const { songs, lines, clips } = below
  const columns = waiting || songs.length > FEW ? '@6xl/results:grid-flow-col @6xl/results:grid-cols-2 @6xl/results:grid-rows-5 @6xl/results:gap-x-4 @max-6xl/results:*:nth-[n+6]:hidden' : ''
  const songsBlock = {
    key: 'songs',
    block: (waiting || songs.length > 0) && (
      <Section title={tr('Songs')} onAll={songs.length > FEW ? () => openKind('songs') : undefined}>
        <ul className={`-mx-2 grid grid-cols-1 ${columns}`}>
          {songs.slice(0, 2 * FEW).map((found) => songRow(acts, found))}
          {waiting && Array.from({ length: Math.max(0, 2 * FEW - songs.length) }, (_, at) => <WaitingRow key={`wait ${at}`} />)}
        </ul>
      </Section>
    ),
  }
  const lyricsBlock = {
    key: 'lyrics',
    block: lines.length > 0 && (
      <Section title={tr('In the lyrics')} onAll={lines.length > LYRICS ? () => openKind('songs') : undefined}>
        <ul className="-mx-2">{lines.slice(0, LYRICS).map((sung) => lyricsRow(acts, sung))}</ul>
      </Section>
    ),
  }
  const videosBlock = {
    key: 'videos',
    block: clips.length > 0 && (
      <Section title={tr('Videos')} onAll={() => openKind('videos')}>
        <OneRow label={tr('Videos')} items={clips} width={VIDEO} render={(found) => videoCard(acts, found)} />
      </Section>
    ),
  }
  // The words are a line of a song: what sings it too comes before what is only called so.
  const lineFirst = !!top && 'line' in top
  const blocks = (waiting ? [songsBlock] : [...(lineFirst ? [lyricsBlock, songsBlock] : [songsBlock, lyricsBlock]), ...cardRows(({ yours, theirs }) => (late ? yours : [...yours, ...theirs]), ''), videosBlock]).filter(({ block }) => block)
  // Two songs beside a tall card leave a hole: the next block fills it. Never a late one, it would stretch the card under the pointer.
  const besideTop = !waiting && (lineFirst ? lines : songs).length <= SHORT ? 2 : 1
  const draw = (list: typeof blocks) => list.map(({ key, block }) => <Fragment key={key}>{block}</Fragment>)
  const pickTop = top && 'song' in top && acts.pick?.(top.song)
  return (
    <div className="flex flex-col gap-7 phone:gap-6">
      {first}
      {(top || blocks.length > 0) && (
        <div className={`flex flex-col gap-5 ${top || waiting ? '@4xl/results:grid @4xl/results:grid-cols-[18.75rem_minmax(0,1fr)] @4xl/results:gap-6' : ''}`}>
          {top ? <TopResult top={top} onPlay={acts.play} pickButton={pickTop && <PickButton onPick={pickTop} />} /> : waiting && <WaitingTop />}
          <div className="flex min-w-0 flex-col gap-7 empty:hidden phone:gap-6">{draw(blocks.slice(0, besideTop))}</div>
        </div>
      )}
      {failure && (
        <p className="flex items-center gap-4 text-[0.8125rem] text-ink-2">
          {failure}
          <Button variant="link" className="shrink-0" onClick={again}>
            {tr('Try again')}
          </Button>
        </p>
      )}
      {draw(blocks.slice(besideTop))}
      {folds}
      {late && draw(cardRows(({ theirs }) => theirs, 'late'))}
    </div>
  )
}
