import { Copy, DownloadSimple } from '@phosphor-icons/react'
import { ArrowLeft, CaretLeft, CaretRight } from '../../shared/ui/directional'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../app/store'
import type { LibraryTrack, Play } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { arrowStep, tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { RoundButton } from '../../shared/ui/controls'
import { PageHeader } from '../../shared/ui/PageHeader'
import { averageColor } from '../player/ambient'
import { copyPicture, savePictureAs } from '../share/pictureOut'
import { recapOf, recapSpans, type RecapSpan } from './recap'
import { cardWords, recapCards, spanLabel, type RecapCard } from './recapCards'
import { cardColors, drawCard } from './recapDraw'
import { recapPictureName } from './recapShare'

const keyOf = (s: RecapSpan) => `${s.year}-${s.month ?? 'all'}`

/** A card drawn: its picture, and the canvas a save writes. */
async function draw(card: RecapCard, tint: LibraryTrack | undefined): Promise<HTMLCanvasElement> {
  const src = trackArt(card.cover ?? tint ?? { ids: {}, art: null })[0]
  const colors = cardColors(src ? await averageColor(src) : null)
  await document.fonts.ready
  return drawCard(card, colors, getComputedStyle(document.body).fontFamily)
}

/** Your year or month in music, card by card (Stats › Your recap); each card saved as a 1080 × 1920 picture. */
export default function RecapView({ history, tracks, sub, onClose }: { history: Play[]; tracks: LibraryTrack[]; sub: string; onClose: () => void }) {
  const spans = useMemo(() => recapSpans(history), [history])
  const [span, setSpan] = useState(spans[0])
  const recap = useMemo(() => recapOf(history, tracks, span), [history, tracks, span])
  // The profile card's few playlists: the biggest.
  const playlists = useStore((s) => s.playlists)
  const cards = useMemo(() => recapCards(recap, [...playlists].sort((a, b) => b.trackCount - a.trackCount).map((p) => ({ name: p.name, songs: p.trackCount }))), [recap, playlists])
  const [at, setAt] = useState(0)
  const card = cards[Math.min(at, cards.length - 1)]
  // Cards without a cover take the top song's colours.
  const tint = recap.stats.topSongs[0]?.item
  const [shown, setShown] = useState<{ card: RecapCard; url: string } | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    let live = true
    void draw(card, tint).then((c) => {
      if (!live) return
      canvas.current = c
      setShown({ card, url: c.toDataURL('image/jpeg', 0.92) })
    })
    return () => {
      live = false
    }
  }, [card, tint])

  // ← → between cards (turned round right to left), Esc back to Stats.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.target instanceof HTMLElement && e.target.closest('input, select, textarea'))) return
      const step = arrowStep(e.key)
      if (step === 'back') setAt((i) => Math.max(0, i - 1))
      else if (step === 'next') setAt((i) => Math.min(cards.length - 1, i + 1))
      else if (e.key === 'Escape') onClose()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cards.length, onClose])

  // The canvas of the card on screen, once it is drawn.
  const drawn = () => (shown?.card === card ? canvas.current : null)
  const save = () => {
    const picture = drawn()
    if (picture) void savePictureAs(picture, recapPictureName(spanLabel(span), card.id))
  }
  const copy = () => {
    const picture = drawn()
    if (picture) void copyPicture(picture)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 pb-6">
      <PageHeader
        title={tr('Your recap')}
        sub={sub}
        actions={
          <>
            <select
              aria-label={tr('Period')}
              value={keyOf(span)}
              onChange={(e) => {
                setSpan(spans.find((s) => keyOf(s) === e.target.value) ?? spans[0])
                setAt(0)
              }}
              className="rounded-md border border-line bg-bg px-2 py-1.5 text-[0.8125rem]"
            >
              {spans.map((s) => (
                <option key={keyOf(s)} value={keyOf(s)}>
                  {spanLabel(s)}
                </option>
              ))}
            </select>
            <Button variant="ghost" onClick={onClose}>
              <ArrowLeft size={14} />
              {tr('Back to stats')}
            </Button>
          </>
        }
      />
      <div className="flex min-h-0 flex-1 items-center justify-center gap-4">
        <RoundButton label={tr('Previous')} disabled={at === 0} onClick={() => setAt(at - 1)}>
          <CaretLeft size={18} />
        </RoundButton>
        <div className="aspect-[9/16] h-full max-h-[min(72vh,720px)] min-h-0 overflow-hidden rounded-2xl bg-raised shadow-lg">
          {shown && <img src={shown.url} alt={cardWords(card)} className="size-full" />}
        </div>
        <RoundButton label={tr('Next')} disabled={at >= cards.length - 1} onClick={() => setAt(at + 1)}>
          <CaretRight size={18} />
        </RoundButton>
      </div>
      {/* A phone in a long language: the buttons wrap whole, never their words. */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 whitespace-nowrap">
        <span className="text-xs text-ink-3 tabular-nums">
          {at + 1} / {cards.length}
        </span>
        <Button variant="ghost" onClick={copy} disabled={shown?.card !== card}>
          <Copy size={14} />
          {tr('Copy picture')}
        </Button>
        <Button onClick={save} disabled={shown?.card !== card}>
          <DownloadSimple size={14} />
          {tr('Save picture…')}
        </Button>
      </div>
    </div>
  )
}
