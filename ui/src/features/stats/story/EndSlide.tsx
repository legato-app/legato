import { ArrowCounterClockwise, Copy, DownloadSimple, ShareNetwork, Warning } from '@phosphor-icons/react'
import { useEffect, useState, type ReactNode } from 'react'
import type { LibraryTrack } from '../../../shared/api'
import { trackArt } from '../../../shared/art'
import { tr } from '../../../shared/i18n/i18n'
import { canShareOut } from '../../../shared/phoneShare'
import { Button } from '../../../shared/ui/Button'
import { Segmented } from '../../../shared/ui/controls'
import { radioArrows } from '../../../shared/ui/radio'
import { averageColor } from '../../player/ambient'
import { useLastfm } from '../../sources/lastfm'
import { copyPicture, savePictureAs, sharePicture } from '../../share/pictureOut'
import { PICTURE, type CardShape } from '../recapCardLayout'
import type { RecapCard } from '../recapCards'
import { drawStoryCard } from '../recapDraw'
import { recapHue, recapLight, recapPalette } from '../recapPalette'
import { lastfmLine, pictureNotes, recapPictureName, shareCards, shareLook, type ShareLook } from '../recapShare'

/** What every card of one drawing shares. */
interface Drawing {
  shape: CardShape
  dark: boolean
  /** "Your 2026 in music", on each card. */
  label: string
  /** Colours the cards without a cover: the top song. */
  tint: LibraryTrack | undefined
}

/** A card, coloured by its own cover; `width`: smaller than full size. `notes`: one line each, none in the strip. */
async function drawShareCard(card: RecapCard, { shape, dark, label, tint }: Drawing, width?: number, notes = '') {
  const track = card.cover ?? tint
  const src = track && trackArt(track)[0]
  const color = src ? await averageColor(src) : null
  return drawStoryCard(card, { palette: recapPalette(recapHue(color), dark), lit: recapLight(color), dark }, shape, getComputedStyle(document.body).fontFamily, label, width, notes ? notes.split('\n') : [])
}

/** The strip's small pictures, each drawn once and kept as long as its card is; a failed one is not kept. */
const thumbnails = new WeakMap<RecapCard, Map<string, Promise<string>>>()
const THUMBNAIL_WIDTH = 120

function thumbnail(card: RecapCard, drawing: Drawing): Promise<string> {
  const kept = thumbnails.get(card) ?? new Map<string, Promise<string>>()
  thumbnails.set(card, kept)
  const key = `${drawing.shape} ${drawing.dark} ${drawing.label}`
  const before = kept.get(key)
  if (before) return before
  const url = drawShareCard(card, drawing, THUMBNAIL_WIDTH).then((small) => small.toDataURL('image/jpeg', 0.85))
  kept.set(key, url)
  url.catch(() => kept.delete(key))
  return url
}

/** `picked` and `attempt` draw a failed one again. */
function Thumbnail({ card, shape, dark, label, tint, picked, attempt }: Drawing & { card: RecapCard; picked: boolean; attempt: number }) {
  /** Null: it could not be drawn. */
  const [url, setUrl] = useState<string | null>()
  useEffect(() => {
    let live = true
    thumbnail(card, { shape, dark, label, tint }).then(
      (drawn) => live && setUrl(drawn),
      () => live && setUrl(null),
    )
    return () => {
      live = false
    }
  }, [card, shape, dark, label, tint, picked, attempt])
  const box = { aspectRatio: `${PICTURE[shape].width} / ${PICTURE[shape].height}` }
  if (url) return <img src={url} alt="" draggable={false} className="w-full rounded-md" style={box} />
  if (url === undefined) return <span className="block w-full rounded-md bg-current opacity-15" style={box} />
  return (
    <span className="grid w-full place-items-center rounded-md border border-current/35" style={box}>
      <Warning size={16} aria-hidden />
    </span>
  )
}

/** The end slide's choices and the picked card drawn: what its controls and its standing plane both show. Nothing is
 *  drawn until the end slide is on screen (`shown`). */
export function useShareCard(slides: RecapCard[], themeDark: boolean, label: string, tint: LibraryTrack | undefined, shown: boolean, passed: boolean | null) {
  const cards = shareCards(slides)
  const [pickedId, setPicked] = useState<string>()
  const [shape, setShape] = useState<CardShape>('story')
  const [chosen, setLook] = useState<ShareLook | null>(null)
  const look = shareLook(chosen, themeDark)
  const dark = look === 'dark'
  const card = cards.find((one) => one.id === pickedId) ?? cards[0]
  const [attempt, setAttempt] = useState(0)
  // Unticked each time the story opens: the name goes on a picture only when asked for, this time.
  const [withLastfm, setWithLastfm] = useState(false)
  const lastfmUser = useLastfm((state) => state.user)
  useEffect(() => {
    if (shown) void useLastfm.getState().refresh()
  }, [shown])
  const notes = pictureNotes(passed, withLastfm ? lastfmUser : null).join('\n')
  /** The last drawing asked for; no picture: it failed. */
  const [drawn, setDrawn] = useState<{ card: RecapCard; shape: CardShape; dark: boolean; notes: string; attempt: number; picture: { canvas: HTMLCanvasElement; url: string } | null }>()
  useEffect(() => {
    if (!card || !shown) return
    let live = true
    drawShareCard(card, { shape, dark, label, tint }, undefined, notes)
      .then((canvas) => ({ canvas, url: canvas.toDataURL('image/jpeg', 0.92) }))
      .catch(() => null)
      .then((picture) => live && setDrawn({ card, shape, dark, notes, attempt, picture }))
    return () => {
      live = false
    }
  }, [card, shape, dark, label, tint, shown, notes, attempt])
  // The choice on screen, once it is drawn: never the one before it.
  const current = drawn && drawn.card === card && drawn.shape === shape && drawn.dark === dark && drawn.notes === notes && drawn.attempt === attempt ? drawn : undefined
  const ready = current?.picture ? { ...current.picture, card: current.card, shape: current.shape } : undefined
  const failed = current?.picture === null
  const retry = () => setAttempt((count) => count + 1)
  return { cards, card, shape, setShape, look, setLook, setPicked, lastfmUser, withLastfm, setWithLastfm, ready, failed, retry, attempt, drawing: { shape, dark, label, tint } }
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
  const { cards, card, shape, setShape, look, setLook, setPicked, lastfmUser, withLastfm, setWithLastfm, ready, failed, retry, attempt, drawing } = share
  return (
    <div className="recap-in flex w-full min-w-0 flex-col gap-4">
      <div role="radiogroup" aria-label={tr('Pictures')} onKeyDown={radioArrows} className="no-scrollbar order-1 flex w-full flex-wrap gap-2 p-1 phone:order-2 phone:flex-nowrap phone:overflow-x-auto">
        {cards.map((one) => (
          <button key={one.id} type="button" role="radio" aria-checked={one === card} tabIndex={one === card ? 0 : -1} aria-label={`${one.kicker}: ${one.title}`} onClick={() => setPicked(one.id)} className={`shrink-0 rounded-md outline-offset-2 ${shape === 'story' ? 'w-10 phone:w-14' : 'w-12 phone:w-16'} ${one === card ? 'outline-2 outline-current outline-solid' : ''}`}>
            <Thumbnail card={one} picked={one === card} attempt={attempt} {...drawing} />
          </button>
        ))}
      </div>
      <div className="order-2 flex w-full items-center gap-4 phone:order-1">
        <div className="flex flex-wrap gap-4 phone:flex-col">
          <Choice name={tr('Shape')}>
            <Segmented arrows label={tr('Shape')} className={OUTLINE} value={shape} onChange={setShape} options={[{ value: 'story', label: tr('Story') }, { value: 'square', label: tr('Square') }]} />
          </Choice>
          <Choice name={tr('Look')}>
            <Segmented arrows label={tr('Look')} className={OUTLINE} value={look} onChange={setLook} options={[{ value: 'light', label: tr('Light') }, { value: 'dark', label: tr('Dark') }]} />
          </Choice>
        </div>
        {plane}
      </div>
      {lastfmUser && (
        <label className="order-3 flex items-center gap-2 text-xs phone:min-h-11">
          <input type="checkbox" className="size-3.5 accent-current" checked={withLastfm} onChange={(event) => setWithLastfm(event.target.checked)} />
          <span className="min-w-0 break-words">{lastfmLine(lastfmUser)}</span>
        </label>
      )}
      {failed && (
        <div role="alert" className="order-3 flex flex-wrap items-center gap-3 text-sm">
          <Warning size={16} aria-hidden />
          {tr('The picture could not be drawn')}
          <Button variant="ghost" className={OUTLINE} onClick={retry}>
            {tr('Try again')}
          </Button>
        </div>
      )}
      {/* A phone: Save across, the others under it; their words never wrap. */}
      <div className="order-3 flex flex-wrap gap-2 whitespace-nowrap">
        <Button className="phone:w-full" disabled={!ready} onClick={() => ready && void savePictureAs(ready.canvas, recapPictureName(period, ready.card.id, ready.shape))}>
          <DownloadSimple size={14} />
          {tr('Save picture…')}
        </Button>
        {canShareOut() && (
          <Button variant="ghost" className={`${OUTLINE} phone:flex-1`} disabled={!ready} onClick={() => ready && void sharePicture(ready.canvas)}>
            <ShareNetwork size={14} />
            {tr('Share…')}
          </Button>
        )}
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
