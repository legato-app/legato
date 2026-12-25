import type { Shelf } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'

// YouTube Music answers in English (requests use hl=en): the names it often gives, in the interface's language. Another one is shown as it comes.
const MOODS: Record<string, string> = {
  chill: msg('Chill'),
  commute: msg('Commute'),
  energize: msg('Energize'),
  'feel good': msg('Feel good'),
  focus: msg('Focus'),
  gaming: msg('Gaming'),
  party: msg('Party'),
  relax: msg('Relax'),
  romance: msg('Romance'),
  sad: msg('Sad'),
  sleep: msg('Sleep'),
  workout: msg('Workout'),
}

/** A mood's or a genre's name. */
export const moodName = (title: string) => tr(MOODS[title.toLowerCase()] ?? title)

export const NEW_ALBUMS = 'FEmusic_new_releases_albums'

const PAGES: Record<string, string> = {
  [NEW_ALBUMS]: msg('New albums and singles'),
  FEmusic_new_releases_videos: msg('New music videos'),
}

const SHELVES: Record<string, string> = {
  albums: msg('Albums'),
  genres: msg('Genres'),
  'moods & moments': msg('Moods'),
  playlists: msg('Playlists'),
  singles: msg('Singles'),
  'top artists': msg('Top artists'),
  trending: msg('Trending'),
  videos: msg('Videos'),
}

/** The title of a shelf or a group of moods; by the page it leads to first, as YouTube Music renames them. */
export const shelfName = ({ title, more }: Pick<Shelf, 'title'> & Partial<Pick<Shelf, 'more'>>) => tr(PAGES[more?.id ?? ''] ?? SHELVES[title.toLowerCase()] ?? title)

const DAYS: Record<string, string> = {
  today: msg('Today'),
  yesterday: msg('Yesterday'),
  'this week': msg('This week'),
  'last week': msg('Last week'),
}

/** A day, or a longer while, of the account's history. */
export const dayName = (title: string) => tr(DAYS[title.toLowerCase()] ?? title)
