import type { CSSProperties } from 'react'
import type { LibraryTrack } from '../../../shared/api'
import { RECAP_ASSETS } from '../recapAssets'
import type { RecapCard } from '../recapCards'
import { Emblem } from './Emblem'
import { enterAfter, PICTURE_MS } from './lights'
import { Meter } from './Meter'
import { MonthTiles } from './MonthTiles'
import { CardPlane, Coin, DisplaySlab, GroundShadow, MonthWall, Record, Sleeve } from './objects'
import { partBox, SCENES, type Part } from './scenes'

/** A day's 24 hours stand lower than the other meters, over its songs. */
const meterRows = (slide: RecapCard) => (slide.scene === 'day' ? 5 : 8)

/** The covers a slide's objects show, in the order the scene table counts them. */
function sceneCovers({ scene, cover, rows, tiles }: RecapCard): (LibraryTrack | undefined)[] {
  if (scene === 'opening' || scene === 'share') return (tiles ?? []).map((tile) => tile.track)
  if (scene === 'discoveries') return [cover, ...(rows ?? []).map((row) => row.track)]
  return [cover]
}

interface Look {
  slide: RecapCard
  /** The cover's vivid colour: what lights, and the records' labels. */
  lit: string
  dark: boolean
  secondText: string
}

/** One object, or nothing when the slide has nothing for it. */
function SceneObject({ part, slide, lit, dark, secondText }: Look & { part: Part }) {
  const covers = sceneCovers(slide)
  const track = covers[part.cover ?? 0]
  switch (part.kind) {
    case 'sleeve':
      return track ? <Sleeve track={track} /> : null
    case 'record':
      // Only a single wears its cover on the label.
      return <Record label={lit} track={slide.scene === 'songs' ? track : undefined} />
    case 'coin':
      return track ? <Coin track={track} /> : null
    case 'card':
      return <CardPlane track={covers[0]} />
    case 'display':
      return (
        <DisplaySlab>
          {slide.meter && (
            // Its columns stand as high whatever their rows: 36 % of the box.
            <div style={{ '--cell': `${36 / meterRows(slide)}cqw` } as CSSProperties}>
              <Meter meter={slide.meter} rows={meterRows(slide)} color={lit} />
            </div>
          )}
          {slide.emblem && <Emblem personality={slide.emblem} color={lit} />}
        </DisplaySlab>
      )
    case 'wall':
      return <MonthWall>{slide.tiles && <MonthTiles tiles={slide.tiles} secondText={secondText} />}</MonthWall>
    case 'note':
      return <img src={RECAP_ASSETS.note} alt="" draggable={false} className="size-full" />
    case 'headphones':
      return <img src={RECAP_ASSETS.headphones[dark ? 'dark' : 'light']} alt="" draggable={false} className="size-full" />
  }
}

/**
 * A slide's objects, in the biggest square its room holds (the right half of a window, the middle of a phone). They
 * float together. Text never lies on them.
 */
export function StoryScene({ className, ...look }: Look & { className: string }) {
  return (
    <div className={`grid place-items-center [container-type:size] ${className}`}>
      {/* 16 px kept for the float. */}
      <div className="@container relative aspect-square" style={{ width: 'min(100cqw, calc(100cqh - 16px))' }}>
        <GroundShadow />
        <div className="recap-float absolute inset-0">
          {SCENES[look.slide.scene].map((part, at) => {
            const box = partBox(part)
            // The display and the wall are as tall as what they hold.
            const sized = part.kind !== 'display' && part.kind !== 'wall'
            return (
              <div key={at} className="recap-in absolute" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: sized ? `${box.height * 100}%` : undefined, ...enterAfter(PICTURE_MS + at * 30) }}>
                <SceneObject part={part} {...look} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
