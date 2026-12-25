import { expect, it } from 'vitest'
import { loadLang, useLang } from '../../shared/i18n/i18n'
import { dayName, moodName, shelfName } from './words'

it('says the names it knows in the interface’s language, the others as they come', async () => {
  await loadLang('fr')
  useLang.setState({ lang: 'fr' })
  const more = { id: 'FEmusic_new_releases_albums' }
  expect([moodName('Feel Good'), moodName('Shoegaze')]).toEqual([moodName('Feel good'), 'Shoegaze'])
  expect([shelfName({ title: 'New albums & singles', more }), shelfName({ title: 'Renamed one day', more })]).toEqual(['Nouveaux albums et singles', 'Nouveaux albums et singles'])
  expect([shelfName({ title: 'Trending' }), shelfName({ title: 'Harbour songs', more: null })]).toEqual(['Tendances', 'Harbour songs'])
  // The months of a history, but nothing that only starts like one.
  expect(['Last week', 'December 2025', 'March', 'May the fourth', 'June 20'].map(dayName)).toEqual(['La semaine dernière', 'décembre 2025', 'mars', 'May the fourth', 'June 20'])
  useLang.setState({ lang: 'en' })
})
