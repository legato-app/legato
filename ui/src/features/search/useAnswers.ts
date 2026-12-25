import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type LyricHit, type SearchHit } from '../../shared/api'
import { explain } from '../../shared/errors'
import { unofficial, videoKind } from '../add/kind'
import { withoutBooks } from '../books/books'
import { useExplicit } from '../library/useExplicit'
import { isTextQuery } from '../welcome/firstRun'
import { parseCriteria } from './criteria'
import { groupsOf } from './prepare'
import { certainTop, isAmong, keepOrder, knownAsTyped, newIn, obviousSongs, rankSongs, same, sameCard, topOfAll, type Card, type Found, type Sung } from './rank'
import { allFailed, beyondLibrary, errorOf, hitOf, isSong, isVideo, libraryMatches, type LibraryMatches } from './results'
import { cardsOf, foundNothing, inYouTubeMusic, keepDecision, useSearchPage, type Decision } from './searchPage'

/** How long the page waits for YouTube Music's artists, albums and top result once the songs are in, ms: shown together, nothing moves. */
const TOGETHER = 400
const NONE: LibraryMatches = { songs: [], artists: [], albums: [], playlists: [] }
export type CardKind = 'artists' | 'albums' | 'playlists'
/** The cards of one kind: your library's, then YouTube Music's. */
export interface CardList {
  yours: Card[]
  theirs: Card[]
}

/** Your music that matches; its songs whose cached lyrics hold the text, none said while they are read. All of it local. */
function useLibrarySide(q: string) {
  const { tracks: every, playlists, orders, stats, pick } = useStore(useShallow(({ tracks, playlists, orders, stats, search }) => ({ tracks, playlists, orders, stats, pick: search?.pick })))
  const { added, lyrics: read } = useSearchPage()
  const clean = useExplicit(every)
  const tracks = useMemo(() => withoutBooks(clean.kept), [clean])
  const groups = useMemo(() => groupsOf(tracks), [tracks])
  const matches = useMemo(() => {
    const linked = added?.q === q ? tracks.find((t) => t.id === added.id) : undefined
    if (linked) return { ...NONE, songs: [linked] }
    const found = libraryMatches(tracks, playlists, q, groups, stats, orders)
    // Another version of one song is looked for: neither that song nor a list is one.
    return pick ? { ...NONE, corrected: found.corrected, songs: found.songs.filter((t) => t.id !== pick.id) } : found
  }, [tracks, playlists, orders, q, groups, stats, added, pick])

  // Lyrics know nothing of a song's playlist or year: with criteria typed, they are left out.
  const asked = !!q.trim() && isTextQuery(q) && !parseCriteria(q).found
  useEffect(() => {
    if (!asked) return
    let live = true
    const land = (hits: LyricHit[]) => live && useSearchPage.setState({ lyrics: { q, hits } })
    api.searchLyrics(q).then(land, () => land([]))
    return () => void (live = false)
  }, [q, asked])
  const lyrics = asked ? (read?.q === q ? read.hits : undefined) : NO_LYRICS
  const sung = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]))
    return lyrics?.flatMap(({ trackId, line }): Sung[] => (byId.has(trackId) ? [{ own: byId.get(trackId)!, line }] : []))
  }, [lyrics, tracks])
  return { tracks, artists: groups.artists, hidden: clean.hidden, matches, sung }
}
const NO_LYRICS: LyricHit[] = []

/** What the catalogs brought, sorted by what the page does with it: music, clear non-music, explicit songs set aside. `next`: the songs or videos of the kind opened, page after page. */
function useCatalogSide(q: string, hidden: { id: number }[]) {
  const tracks = useStore((s) => s.tracks)
  const hideExplicit = useSettings((s) => s.settings.hideExplicit)
  const { scope, kind, only, hideCovers, results: answer, youtubeMusic } = useSearchPage()
  const results = answer?.q === q ? answer.r : undefined
  const beyond = youtubeMusic?.q === q && inYouTubeMusic({ scope, only }) ? youtubeMusic : undefined
  const pages = kind === 'songs' || kind === 'videos' ? beyond?.lists[kind]?.items : undefined
  const sorted = useMemo(() => {
    const hiddenIds = new Set(hidden.map((t) => t.id))
    const isExplicit = (hit: SearchHit) => (hit.libraryId ? hiddenIds.has(hit.libraryId) : hideExplicit && !!hit.explicit)
    const wanted = (hit: SearchHit) => !(hideCovers && hit.ids.youtube && !hit.ids.apple && unofficial(videoKind(hit.title)))
    const isListed = (hit: SearchHit) => (kind === 'videos' ? isVideo(hit) : isSong(hit)) || hit.musicness === 'notMusic' || isExplicit(hit)
    const hits = scope === 'everywhere' ? (results?.hits ?? []).filter((hit) => (!only || hit.from.includes(only)) && wanted(hit)) : []
    const listed = new Set(hits.filter(isListed).map((hit) => hit.ids.youtube))
    const owned = new Map(pages?.length ? tracks.flatMap((t) => (t.ids.youtube ? [[t.ids.youtube, t.id] as const] : [])) : [])
    const next = (pages ?? []).flatMap(({ track }): SearchHit[] => (track ? [{ ...track, libraryId: owned.get(track.ids.youtube!) ?? null, from: ['ytmusic'] }] : [])).filter((hit) => wanted(hit) && !listed.has(hit.ids.youtube))
    const kept = hits.filter((hit) => !isExplicit(hit))
    return {
      music: kept.filter((hit) => hit.musicness !== 'notMusic'),
      notMusic: kept.filter((hit) => hit.musicness === 'notMusic'),
      explicit: [...hits, ...next].filter(isExplicit),
      next: next.filter((hit) => !isExplicit(hit) && hit.musicness !== 'notMusic'),
    }
  }, [results, pages, scope, only, hideCovers, kind, hideExplicit, hidden, tracks])
  return { results, beyond, ...sorted }
}

/** True once `wait` has lasted `ms` for the request `n`. */
function useLasted(wait: boolean, ms: number, n?: number) {
  const [lasted, setLasted] = useState<number>()
  useEffect(() => {
    if (!wait) return
    const timer = setTimeout(() => setLasted(n), ms)
    return () => clearTimeout(timer)
  }, [wait, ms, n])
  return lasted === n
}

/**
 * What the last search found, in the page's order: your library and the catalogs together, each song once. The order is
 * decided once, when every answer is in or was waited for long enough, and kept (`Decision`): nothing shown moves after it.
 */
export function useAnswers() {
  const request = useStore((s) => s.search)
  const q = request?.q ?? ''
  const { scope, kind, only, hideCovers, busy, answered, added, adding, failed, found, decision: last } = useSearchPage()
  const everywhere = scope === 'everywhere'
  const { tracks, artists, hidden, matches, sung } = useLibrarySide(q)
  const { results, beyond, music, notMusic, explicit, next } = useCatalogSide(q, hidden)
  const mixed = beyond?.mixed

  const landed = answered === request?.n && !busy && !!sung
  // A typo fixed in your library is a guess: the catalogs tell first whether they know the words as typed.
  const guess = everywhere && !!matches.corrected
  const misread = useMemo(() => guess && knownAsTyped(q, music.filter(isSong)), [guess, q, music])
  // A catalog alone: your library's matches step aside.
  const mine = only || misread || (guess && !landed) ? NONE : matches
  const complete = landed && !beyond?.busy
  const lasted = useLasted(landed && !complete, TOGETHER, request?.n)
  const ready = complete || (landed && lasted)

  const ranked = useMemo(() => {
    if (!landed) return []
    const theirs = [mixed?.top, ...(mixed?.sections.find((section) => section.scope === 'songs')?.items ?? [])]
    return rankSongs(q, mine, music.filter(isSong), theirs.flatMap((item) => item?.track?.ids.youtube ?? []))
  }, [landed, q, mine, music, mixed])
  // The clips asked for before the karaoke ones, as the songs.
  const clips = useMemo(() => rankSongs(q, NONE, music.filter((hit) => !isSong(hit))), [q, music])

  // A song named apart is the answer: no top result beside it, nor the same song again under it.
  const certain = useMemo(() => (found ? undefined : certainTop(q, mine)), [found, q, mine])
  const obvious = useMemo(() => (everywhere ? obviousSongs(q, mine) : []), [everywhere, q, mine])
  const key = [request?.n, scope, only, hideCovers, added?.id].join(' ')
  const kept = last?.key === key ? last : undefined
  // Your songs shown while the rest was on its way, before anybody could tell the top result.
  const [early, setEarly] = useState<string>()
  const guessed = !ready && !kept && !certain && obvious.length > 0
  useEffect(() => {
    if (guessed) setEarly(key)
  }, [guessed, key])
  const decide = (): Decision => {
    const top = found ? undefined : topOfAll(q, mine, { sung: only ? [] : (sung ?? []), songs: ranked, videos: clips, remoteTop: mixed?.top })
    return { key, top, songs: ranked, mine, late: !complete, repeated: early === key && isAmong(top, obvious) }
  }
  const decision = kept ?? (ready ? decide() : undefined)
  useLayoutEffect(() => {
    if (decision && decision !== kept) keepDecision(decision)
  })

  const order = decision?.songs
  const songs = useMemo(() => (order ? keepOrder(ranked, order) : obvious), [ranked, obvious, order])
  // The same top result, as it is now: a song added since has its tick.
  const top = useMemo(() => {
    const chosen = decision ? decision.top : certain
    return chosen && 'song' in chosen ? { ...chosen, song: [...songs, ...clips].find((found) => same(found, chosen.song)) ?? chosen.song } : chosen
  }, [decision, certain, songs, clips])
  const topSong = top && 'song' in top ? top.song : undefined
  // The top result isn't said twice, unless its row was there first.
  const above = found ? { hit: hitOf(found, results?.hits) ?? found } : decision?.repeated ? undefined : topSong
  const listed = above ? songs.filter((song) => !same(song, above)) : songs
  const lines = useMemo(() => {
    const named = new Set(songs.map((found) => found.own?.id))
    return only ? [] : (sung ?? []).filter(({ own }) => !named.has(own.id))
  }, [songs, sung, only])

  // Decided with the rest: an artist who joins the library with a song added here doesn't push the page down.
  const library = decision?.mine ?? mine
  const theirsOf = (of: CardKind) => (everywhere && decision ? beyondLibrary(cardsOf(beyond, of, kind), library).map((item): Card => ({ item })) : [])
  const cards = {
    artists: { yours: library.artists.map((artist): Card => ({ artist })), theirs: theirsOf('artists') },
    albums: { yours: library.albums.map((album): Card => ({ album })), theirs: theirsOf('albums') },
    playlists: { yours: library.playlists.map((playlist): Card => ({ playlist })), theirs: theirsOf('playlists') },
  }

  // Offline, or every catalog refused: "Nothing found" would be a lie.
  const silent = everywhere && ready && !results?.hits.length && (results ? allFailed(results.errors, only) : !!beyond?.error)
  const failure = silent ? (beyond?.error ?? explain(errorOf(results!.errors, only ?? 'ytmusic')!).text) : undefined
  const blank = !found && !top && !songs.length && !lines.length && !clips.length && !notMusic.length && !explicit.length && adding !== q && Object.values(cards).every(({ yours, theirs }) => !yours.length && !theirs.length)

  const text = isTextQuery(q)
  return {
    top,
    /** Under the top result: the songs, the lines of your lyrics, the clips no catalog has as a song, the cards. */
    below: {
      songs: listed,
      lines: lines.filter(({ own }) => own.id !== topSong?.own?.id),
      clips: topSong ? clips.filter((found) => !same(found, topSong)) : clips,
      cards: (of: CardKind): CardList => {
        const { yours, theirs } = cards[of]
        const others = (list: Card[]) => (top ? list.filter((card) => !sameCard(top, card)) : list)
        return { yours: others(yours), theirs: others(theirs) }
      },
    },
    /** One kind alone, with the pages read since. */
    whole: { songs: [...songs, ...newIn(next, songs)], lines, videos: kind === 'videos' ? [...rankSongs(q, NONE, music.filter(isVideo)), ...next.map((hit): Found => ({ hit }))] : [], cards },
    notMusic,
    explicit,
    results,
    /** YouTube Music's own answer, where it is looked in. */
    beyond,
    tracks,
    artists,
    hiddenExplicit: hidden,
    library: matches,
    ready,
    /** The order is known: until then, what is at hand may still move. */
    decided: !!decision,
    /** Places are kept for what is on its way. */
    waiting: everywhere && !decision && text,
    /** YouTube Music's artists, albums and playlists came after the rest was shown. */
    late: !!decision?.late,
    loading: adding === q || (busy && !text),
    /** A pasted link, and nothing came of it. */
    lost: blank && failed === q,
    corrected: mine.corrected,
    failure,
    nothing: ready && blank && (!!failure || failed === q || foundNothing(q, scope, results)),
  }
}

export type Answers = ReturnType<typeof useAnswers>
