import { describe, expect, it } from 'vitest'
import type { RecapCard } from './recapCards'
import { pickedFrom, pictureNotes, recapPictureName, shareCards, shareLook } from './recapShare'

const slide = (id: string, scene: RecapCard['scene']): RecapCard => ({ id, scene, kicker: id, title: id })
const slides = [slide('opening', 'opening'), slide('time', 'time'), slide('artist', 'artist'), slide('profile', 'share')]

describe('recap share', () => {
  it('offers every slide’s card but the opening’s, the profile first', () => {
    expect(shareCards(slides).map((card) => card.id)).toEqual(['profile', 'time', 'artist'])
  })

  it('picks the card of the slide Share was pressed on, the first on offer from the opening', () => {
    expect(pickedFrom(slides, slides[2])).toBe('artist')
    expect(pickedFrom(slides, slides[0])).toBe('profile')
  })

  it('follows the app’s theme until a look is chosen', () => {
    expect([shareLook(null, true), shareLook(null, false), shareLook('light', true)]).toEqual(['dark', 'light', 'light'])
  })

  it('names a saved card by its period, card and shape', () => {
    expect(recapPictureName('2026', 'artist', 'square')).toBe('Legato 2026 artist square')
    expect(recapPictureName('2026', 'artist')).toBe('Legato 2026 artist')
  })
})

describe('the lines at the foot of a shared picture', () => {
  it('say the check only when it passed, and name the Last.fm page only when ticked', () => {
    expect(pictureNotes(true, null)).toEqual(['Checked by Legato: no impossible plays'])
    expect(pictureNotes(false, null)).toEqual([])
    expect(pictureNotes(null, null)).toEqual([])
    expect(pictureNotes(true, 'someone')).toEqual(['Checked by Legato: no impossible plays', 'Also on Last.fm · last.fm/user/someone'])
    expect(pictureNotes(false, 'someone')).toEqual(['Also on Last.fm · last.fm/user/someone'])
  })
})
