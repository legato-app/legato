import { expect, it } from 'vitest'
import { loadLang, useLang } from '../../shared/i18n/i18n'
import { moodName, shelfName } from './words'

it('says the names it knows in the interface’s language, the others as they come', async () => {
  await loadLang('fr')
  useLang.setState({ lang: 'fr' })
  const more = { id: 'FEmusic_new_releases_albums' }
  expect([moodName('Feel Good'), moodName('Shoegaze')]).toEqual([moodName('Feel good'), 'Shoegaze'])
  expect([shelfName({ title: 'New albums & singles', more }), shelfName({ title: 'Renamed one day', more })]).toEqual(['Nouveaux albums et singles', 'Nouveaux albums et singles'])
  expect([shelfName({ title: 'Trending' }), shelfName({ title: 'Harbour songs', more: null })]).toEqual(['Tendances', 'Harbour songs'])
  useLang.setState({ lang: 'en' })
})
