import type { Shelf } from '../../shared/api'
import { dateLocale, msg, tr } from '../../shared/i18n/i18n'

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

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** A day, or a longer while, of the account's history: "Today", then "Last week", then "December 2025". */
export function dayName(title: string) {
  const [word, year, ...more] = title.toLowerCase().split(' ')
  const month = MONTHS.indexOf(word)
  if (month >= 0 && !more.length && (!year || /^\d{4}$/.test(year))) return new Date(Number(year ?? 2000), month).toLocaleDateString(dateLocale(), { month: 'long', year: year ? 'numeric' : undefined })
  return tr(DAYS[title.toLowerCase()] ?? title)
}
