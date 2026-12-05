import { ArrowCounterClockwise, Copy, DownloadSimple } from '@phosphor-icons/react'
import { useEffect, useState, type ReactNode } from 'react'
import type { LibraryTrack } from '../../../shared/api'
import { trackArt } from '../../../shared/art'
import { tr } from '../../../shared/i18n/i18n'
import { Button } from '../../../shared/ui/Button'
import { Segmented } from '../../../shared/ui/controls'
import { averageColor } from '../../player/ambient'
import { copyPicture, savePictureAs } from '../../share/pictureOut'
import { PICTURE, type CardShape } from '../recapCardLayout'
import type { RecapCard } from '../recapCards'
import { drawStoryCard } from '../recapDraw'
import { recapHue, recapLight, recapPalette } from '../recapPalette'
import { recapPictureName, shareCards, shareLook, type ShareLook } from '../recapShare'

/** What every card of one drawing shares. */
interface Drawing {
  shape: CardShape
  dark: boolean
  /** "Your 2026 in music", on each card. */
  label: string
  /** Colours the cards without a cover: the top song. */
  tint: LibraryTrack | undefined
}

/** A card at full size, coloured by its own cover. */
async function drawShareCard(card: RecapCard, { shape, dark, label, tint }: Drawing) {
  const track = card.cover ?? tint
  const src = track && trackArt(track)[0]
  const color = src ? await averageColor(src) : null
  return drawStoryCard(card, { palette: recapPalette(recapHue(color), dark), lit: recapLight(color), dark }, shape, getComputedStyle(document.body).fontFamily, label)
}

/** The strip's small pictures, each drawn once and kept as long as its card is. */
const thumbnails = new WeakMap<RecapCard, Map<string, Promise<string>>>()
const THUMBNAIL_WIDTH = 120

function thumbnail(card: RecapCard, drawing: Drawing): Promise<string> {
  const kept = thumbnails.get(card) ?? new Map<string, Promise<string>>()
  thumbnails.set(card, kept)
  const key = `${drawing.shape} ${drawing.dark} ${drawing.label}`
  const url =
    kept.get(key) ??
    drawShareCard(card, drawing).then((full) => {
      const small = document.createElement('canvas')
      small.width = THUMBNAIL_WIDTH
      small.height = (THUMBNAIL_WIDTH * full.height) / full.width
      small.getContext('2d')?.drawImage(full, 0, 0, small.width, small.height)
      return small.toDataURL('image/jpeg', 0.85)
    })
  kept.set(key, url)
  return url
}

function Thumbnail({ card, shape, dark, label, tint }: Drawing & { card: RecapCard }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    let live = true
    void thumbnail(card, { shape, dark, label, tint }).then((drawn) => live && setUrl(drawn))
    return () => {
      live = false
    }
  }, [card, shape, dark, label, tint])
  const box = { aspectRatio: `${PICTURE[shape].width} / ${PICTURE[shape].height}` }
  return url ? <img src={url} alt="" draggable={false} className="w-full rounded-md" style={box} /> : <span className="block w-full rounded-md bg-current opacity-15" style={box} />
}

/** The end slide's choices and the picked card drawn: what its controls and its standing plane both show. */
export function useShareCard(slides: RecapCard[], themeDark: boolean, label: string, tint: LibraryTrack | undefined) {
  const cards = shareCards(slides)
  const [pickedId, setPicked] = useState<string>()
  const [shape, setShape] = useState<CardShape>('story')
  const [chosen, setLook] = useState<ShareLook | null>(null)
  const look = shareLook(chosen, themeDark)
  const dark = look === 'dark'
  const card = cards.find((one) => one.id === pickedId) ?? cards[0]
  const [drawn, setDrawn] = useState<{ card: RecapCard; shape: CardShape; dark: boolean; canvas: HTMLCanvasElement; url: string }>()
  useEffect(() => {
    if (!card) return
    let live = true
    void drawShareCard(card, { shape, dark, label, tint }).then((canvas) => live && setDrawn({ card, shape, dark, canvas, url: canvas.toDataURL('image/jpeg', 0.92) }))
    return () => {
      live = false
    }
  }, [card, shape, dark, label, tint])
  // The picture of the choice on screen, once it is drawn: never the one before it.
  const ready = drawn && drawn.card === card && drawn.shape === shape && drawn.dark === dark ? drawn : undefined
  return { cards, card, shape, setShape, look, setLook, setPicked, ready, drawing: { shape, dark, label, tint } }
}

/** The theme's hairline is lost on the story's colours: outlines take the text's. */
const OUTLINE = 'border-current/35!'

const Choice = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-col items-start gap-1.5 text-xs">
    <span aria-hidden>{name}</span>
    {children}
  </div>
)

/** The end slide's controls: the strip of cards, Shape, Look, Save, Copy, Replay. `plane`: on a phone the picked card
 *  stands beside the two choices. */
export function EndControls({ share, period, plane, onReplay }: { share: ReturnType<typeof useShareCard>; period: string; plane?: ReactNode; onReplay: () => void }) {
  const { cards, card, shape, setShape, look, setLook, setPicked, ready, drawing } = share
  return (
    <div className="recap-in flex w-full min-w-0 flex-col gap-4">
      <div role="radiogroup" aria-label={tr('Your recap')} className="no-scrollbar order-1 flex w-full flex-wrap gap-2 p-1 phone:order-2 phone:flex-nowrap phone:overflow-x-auto">
        {cards.map((one) => (
          <button key={one.id} type="button" role="radio" aria-checked={one === card} aria-label={`${one.kicker}: ${one.title}`} onClick={() => setPicked(one.id)} className={`shrink-0 rounded-md outline-offset-2 ${shape === 'story' ? 'w-10 phone:w-14' : 'w-12 phone:w-16'} ${one === card ? 'outline-2 outline-current outline-solid' : ''}`}>
            <Thumbnail card={one} {...drawing} />
          </button>
        ))}
      </div>
      <div className="order-2 flex w-full items-center gap-4 phone:order-1">
        <div className="flex flex-wrap gap-4 phone:flex-col">
          <Choice name={tr('Shape')}>
            <Segmented label={tr('Shape')} className={OUTLINE} value={shape} onChange={setShape} options={[{ value: 'story', label: tr('Story') }, { value: 'square', label: tr('Square') }]} />
          </Choice>
          <Choice name={tr('Look')}>
            <Segmented label={tr('Look')} className={OUTLINE} value={look} onChange={setLook} options={[{ value: 'light', label: tr('Light') }, { value: 'dark', label: tr('Dark') }]} />
          </Choice>
        </div>
        {plane}
      </div>
      {/* A phone: Save across, the two others under it; their words never wrap. */}
      <div className="order-3 flex flex-wrap gap-2 whitespace-nowrap">
        <Button className="phone:w-full" disabled={!ready} onClick={() => ready && void savePictureAs(ready.canvas, recapPictureName(period, ready.card.id, ready.shape))}>
          <DownloadSimple size={14} />
          {tr('Save picture…')}
        </Button>
        <Button variant="ghost" className={`${OUTLINE} phone:flex-1`} disabled={!ready} onClick={() => ready && void copyPicture(ready.canvas)}>
          <Copy size={14} />
          {tr('Copy picture')}
        </Button>
        <Button variant="ghost" className={`${OUTLINE} phone:flex-1`} onClick={onReplay}>
          <ArrowCounterClockwise size={14} />
          {tr('Replay')}
        </Button>
      </div>
    </div>
  )
}
