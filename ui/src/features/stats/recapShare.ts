// What the story's end slide offers to take away. Pure.
import { tr } from '../../shared/i18n/i18n'
import type { CardShape } from './recapCardLayout'
import type { RecapCard } from './recapCards'

export type ShareLook = 'light' | 'dark'

/** The cards on offer: every slide but the opening, the one the end slide is made of (the profile) first. */
export const shareCards = (slides: RecapCard[]) => [...slides.filter((slide) => slide.scene === 'share'), ...slides.filter((slide) => slide.scene !== 'share' && slide.scene !== 'opening')]

/** The card picked when Share is pressed on `from`: its own; the opening has none, so the first on offer. */
export const pickedFrom = (slides: RecapCard[], from: RecapCard) => (from.scene === 'opening' ? shareCards(slides)[0]?.id : from.id)

/** Until one is chosen, the cards look as the app does. */
export const shareLook = (chosen: ShareLook | null, themeDark: boolean): ShareLook => chosen ?? (themeDark ? 'dark' : 'light')

/** A saved card's file name, without its extension; `shape` keeps the two shapes of one card apart. */
export const recapPictureName = (period: string, id: string, shape?: CardShape) => ['Legato', period, id, shape].filter(Boolean).join(' ')

/** The line naming the user's Last.fm page, where anyone can look. The address is not translated. */
export const lastfmLine = (user: string) => tr('Also on Last.fm · {address}', { address: `last.fm/user/${user}` })

/**
 * The small lines at the foot of a picture to share: the check only when it passed (nothing says it failed), the Last.fm
 * page only when the user ticked it (`lastfmUser`: null otherwise).
 */
export const pictureNotes = (passed: boolean | null, lastfmUser: string | null) => [...(passed ? [tr('Checked by Legato: no impossible plays')] : []), ...(lastfmUser ? [lastfmLine(lastfmUser)] : [])]
