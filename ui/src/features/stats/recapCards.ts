import type { LibraryTrack } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { formatCount } from '../../shared/format'
import { lang, locale, msg, tr, trn } from '../../shared/i18n/i18n'
import type { BiggestDay, Personality, Recap, RecapSpan } from './recap'
import { hours, weekdayName, type Stats } from './stats'

/** The story's slides, as far as their pictures go: which objects a card is drawn with. */
export type RecapScene = 'opening' | 'time' | 'day' | 'artist' | 'songs' | 'album' | 'months' | 'clock' | 'discoveries' | 'personality' | 'share'

export interface RecapRow {
  track?: LibraryTrack
  title: string
  sub?: string
  rank?: number
  /** Said at the row's end: a time, a count of listens. */
  value?: string
  /** An artist: its picture is a disc. */
  round?: boolean
}

/** A card's words in one line: what its picture says to a screen reader. */
export const cardWords = ({ kicker, title, sub, rows, figures }: RecapCard) => [kicker, title, sub, ...(rows ?? []).map(rowTitle), ...(figures ?? []).map((figure) => `${figure.value} ${figure.label}`)].filter(Boolean).join(' · ')

/** One card of a recap: drawn on screen and as a picture alike (`recapDraw.ts`). */
export interface RecapCard {
  /** Key and the picture's file name. */
  id: string
  scene: RecapScene
  kicker: string
  title: string
  sub?: string
  cover?: LibraryTrack
  rows?: RecapRow[]
  /** Numbers drawn big, each over its label. */
  figures?: { value: string; label: string }[]
  /** The display's columns: a value each, the tallest one and its name, a label under some of them ('' under the
   *  others). */
  meter?: { values: number[]; top: number; topName: string; labels: string[] }
  /** Covers set out as objects: the twelve months of the wall, the sleeves of the opening. */
  tiles?: { track?: LibraryTrack; label?: string; title?: string }[]
  /** The personality drawn on the display. */
  emblem?: Personality
}

type Playlists = { name: string; songs: number }[]

export const rowTitle = (row: RecapRow) => (row.rank ? `${row.rank}. ${row.title}` : row.title)

/** "2026", "October 2026". */
export const spanLabel = (s: RecapSpan) => (s.month === null ? String(s.year) : new Date(s.year, s.month, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }))

const monthName = (year: number, month: number, style: 'long' | 'short' | 'narrow') => new Date(year, month, 1).toLocaleDateString(locale(), { month: style })

// An English interface writes hours as the system's English region does: "17:00" in en-GB, "5 PM" in en-US.
const hourLocale = (system: string) => (lang() === 'en' && /^en\b/i.test(system) ? system : locale())

// "12 AM" on one line. Where the hour alone is a bare "17" (en-GB, es, ru…), it reads as a number: said "17:00".
export function hourName(hour: number, system = globalThis.navigator?.language ?? '') {
  const at = new Date(2026, 0, 1, hour)
  const language = hourLocale(system)
  const alone = at.toLocaleTimeString(language, { hour: 'numeric' })
  const named = /^\p{Nd}+$/u.test(alone) ? at.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' }) : alone
  return named.replace(/ /g, '\u00a0')
}

/** `name`: what the tallest column is called, said to screen readers. */
function meterOf(values: number[], label: (column: number) => string, name: (column: number) => string) {
  const top = values.indexOf(Math.max(...values))
  return { values, top, topName: name(top), labels: values.map((_, column) => label(column)) }
}

const hoursMeter = (byHour: number[]) => meterOf(byHour, (hour) => (hour % 6 ? '' : hourName(hour)), (hour) => hourName(hour))

const listensText = (listens: number) => trn(listens, '{n} listen', '{n} listens')

const totalsText = (s: Stats) => [listensText(s.listens), trn(s.songs, '{n} song', '{n} songs'), trn(s.artists, '{n} artist', '{n} artists')].join(' · ')

/** Each personality: its name, and why (the share behind it). */
const PERSONALITY: Record<Personality, [string, string]> = {
  onRepeat: [msg('On repeat'), msg('{title} was {share} of your listens')],
  loyal: [msg('Loyal'), msg('{artist} was {share} of your listening time')],
  explorer: [msg('Explorer'), msg('{share} of your artists were new to you')],
  nightOwl: [msg('Night owl'), msg('{share} of your music late at night')],
  earlyBird: [msg('Early bird'), msg('{share} of your music early in the morning')],
  eclectic: [msg('Eclectic'), msg('{n} artists, none above {share} of your time')],
}

/** A year's time by month, or a month's by day (every seventh day named). */
function timeSlide({ stats: s, span }: Recap): RecapCard {
  const wholeYear = span.month === null
  const dayName = (column: number) => new Date(span.year, span.month ?? 0, column + 1).toLocaleDateString(locale(), { month: 'long', day: 'numeric' })
  const meter = meterOf(
    s.timeline.ms,
    (column) => (wholeYear ? monthName(span.year, column, 'narrow') : column % 7 ? '' : formatCount(column + 1)),
    (column) => (wholeYear ? monthName(span.year, column, 'long') : dayName(column)),
  )
  const figures = wholeYear
    ? [
        { value: monthName(span.year, meter.top, 'long'), label: tr('Your biggest month') },
        { value: hours(meter.values[meter.top]), label: tr('of music that month') },
      ]
    : [
        { value: formatCount(s.daysWithMusic), label: tr('Days with music') },
        // The days without any don't count.
        { value: hours(s.ms / (s.daysWithMusic || 1)), label: tr('A day, on average') },
      ]
  return { id: 'time', scene: 'time', kicker: tr('You listened for'), title: hours(s.ms), sub: totalsText(s), meter, figures }
}

function daySlide(day: BiggestDay): RecapCard {
  return {
    id: 'day',
    scene: 'day',
    kicker: tr('Your biggest day'),
    title: new Date(day.date).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' }),
    sub: `${tr('{time} of music', { time: hours(day.ms) })} · ${listensText(day.listens)}`,
    cover: day.songs[0]?.item,
    rows: day.songs.map((song) => ({ track: song.item, title: song.item.title, sub: artistName(song.item.artist), value: listensText(song.listens) })),
    meter: hoursMeter(day.byHour),
  }
}

/** The story's slides, in order; a slide without enough to say is left out. The last one shares: the profile card, all
 *  of it as one picture, no account (Against Liner 7: top artists, the time, `playlists`). */
export function recapSlides(r: Recap, playlists: Playlists = []): RecapCard[] {
  const s = r.stats
  const percent = (x: number) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(x)
  const [artist, ...artists] = s.topArtists
  const [song, ...songs] = s.topSongs
  const [album, ...albums] = s.topAlbums
  const sleeves = s.topAlbums.slice(0, 3).map((a) => ({ track: a.item.cover }))
  const opening = r.span.month === null ? tr('A year of your music, counted on this device. Nothing leaves it.') : tr('A month of your music, counted on this device. Nothing leaves it.')
  const time = timeSlide(r)
  const slides: RecapCard[] = [{ id: 'opening', scene: 'opening', kicker: tr('Your recap'), title: spanLabel(r.span), sub: opening, tiles: sleeves }, time]
  if (r.biggestDay) slides.push(daySlide(r.biggestDay))
  if (artist) {
    const rows = artists.slice(0, 4).map((a, i) => ({ track: a.item.cover, rank: i + 2, title: artistName(a.item.name), value: hours(a.ms), round: true }))
    slides.push({ id: 'artist', scene: 'artist', kicker: tr('Your top artist'), title: artistName(artist.item.name), sub: tr('{time} together', { time: hours(artist.ms) }), cover: artist.item.cover, rows })
  }
  if (song) {
    const rows = songs.slice(0, 4).map((x, i) => ({ track: x.item, rank: i + 2, title: x.item.title, sub: artistName(x.item.artist) }))
    slides.push({ id: 'songs', scene: 'songs', kicker: tr('Your top songs'), title: song.item.title, sub: `${artistName(song.item.artist)} · ${listensText(song.listens)}`, cover: song.item, rows })
  }
  if (album) {
    const rows = albums.slice(0, 2).map((a, i) => ({ track: a.item.cover, rank: i + 2, title: a.item.album, sub: artistName(a.item.artist) }))
    slides.push({ id: 'album', scene: 'album', kicker: tr('Your top album'), title: album.item.album, sub: `${artistName(album.item.artist)} · ${hours(album.ms)}`, cover: album.item.cover, rows })
  }
  if (r.months.filter(Boolean).length >= 2) {
    const tiles = r.months.map((top, month) => ({ label: monthName(r.span.year, month, 'short'), track: top?.item, title: top?.item.title }))
    slides.push({ id: 'months', scene: 'months', kicker: tr('A song for each month'), title: tr('Month by month'), sub: tr('The song you played most, each month.'), tiles })
  }
  slides.push({
    id: 'habits',
    scene: 'clock',
    kicker: tr('How you listened'),
    title: tr('Mostly around {hour}', { hour: hourName(r.topHour) }),
    sub: tr('Your music, hour by hour.'),
    meter: hoursMeter(s.byHour),
    figures: [
      { value: weekdayName(s.byWeekday.indexOf(Math.max(...s.byWeekday)), locale(), 'long'), label: tr('Your day of the week') },
      { value: formatCount(s.bestStreak), label: tr('Days in a row') },
    ],
  })
  const [newcomer, ...newcomers] = s.newArtistsRanked
  // With nothing heard before, every artist is new: nothing to tell.
  if (s.heardBefore && s.newArtists >= 3) {
    // Three coins: the cover's and two rows. In a month's recap every first play is in that month: not said.
    const firstHeard = (at: number) => (r.span.month === null ? tr('First heard in {month}', { month: monthName(r.span.year, new Date(at).getMonth(), 'long') }) : undefined)
    const rows = newcomers.slice(0, 2).map((a) => ({ track: a.item.cover, title: artistName(a.item.name), sub: firstHeard(a.firstPlay), value: hours(a.ms), round: true }))
    slides.push({ id: 'discoveries', scene: 'discoveries', kicker: tr('New to you'), title: trn(s.newArtists, '{n} new artist', '{n} new artists'), sub: tr('You stayed longest with {artist}.', { artist: artistName(newcomer.item.name) }), cover: newcomer.item.cover, rows })
  }
  const [name, why] = PERSONALITY[r.personality]
  const vars = { share: percent(r.share), title: song ? tr('“{title}”', { title: song.item.title }) : '', artist: artist ? artistName(artist.item.name) : '', n: formatCount(s.artists) }
  slides.push({ id: 'personality', scene: 'personality', kicker: tr('Your listening personality'), title: tr(name), sub: tr(why, vars), emblem: r.personality })
  if (artist) {
    const tops = s.topArtists.slice(0, 3).map((a, i) => ({ track: a.item.cover, rank: i + 1, title: artistName(a.item.name), value: hours(a.ms), round: true }))
    const lists = playlists.slice(0, 3).map((p) => ({ title: p.name, sub: trn(p.songs, '{n} song', '{n} songs') }))
    slides.push({ id: 'profile', scene: 'share', kicker: tr('My music profile'), title: tr('{time} of music', { time: hours(s.ms) }), sub: time.sub, rows: [...tops, ...lists], tiles: sleeves })
  }
  return slides
}

/** Today's cards (`RecapView`, until the story replaces it): the slides it already had, in the words it had. */
export function recapCards(r: Recap, playlists: Playlists = []): RecapCard[] {
  const s = r.stats
  const months = r.months.flatMap((top, month) => (top ? [{ track: top.item, title: top.item.title, sub: monthName(r.span.year, month, 'long') }] : []))
  const asBefore: Record<string, Partial<RecapCard>> = {
    time: { kicker: tr('Your {span} in music', { span: spanLabel(r.span) }), title: tr('{time} of music', { time: hours(s.ms) }), figures: undefined },
    album: { rows: undefined },
    months: { title: spanLabel(r.span), sub: undefined, rows: months },
    habits: {
      sub: undefined,
      figures: [
        { value: formatCount(s.bestStreak), label: tr('Days in a row') },
        { value: formatCount(s.newArtists), label: tr('New artists') },
      ],
    },
  }
  return recapSlides(r, playlists)
    .filter((slide) => !['opening', 'day', 'discoveries'].includes(slide.id))
    .map((slide) => ({ ...slide, ...asBefore[slide.id] }))
}
