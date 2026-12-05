import { RECAP_ASSETS } from '../recapAssets'
import type { RecapCard } from '../recapCards'
import { Emblem } from './Emblem'
import { enterAfter, PICTURE_MS } from './lights'
import { Meter } from './Meter'
import { MonthTiles } from './MonthTiles'
import { CardPlane, Coin, DisplaySlab, GroundShadow, MonthWall, Record, Sleeve } from './objects'
import { meterRows, partBox, sceneCovers, SCENES, type Part } from './scenes'

interface Look {
  slide: RecapCard
  /** The cover's vivid colour: what lights, and the records' labels. */
  lit: string
  dark: boolean
  secondText: string
  /** The card standing on the end slide. */
  picture?: { url: string; words: string }
}

/** One object, or nothing when the slide has nothing for it. */
function SceneObject({ part, slide, lit, dark, secondText, picture }: Look & { part: Part }) {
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
      return <CardPlane picture={picture} />
    case 'display':
      return <DisplaySlab>{slide.meter && <Meter meter={slide.meter} rows={meterRows(slide)} color={lit} />}</DisplaySlab>
    case 'emblem':
      return <DisplaySlab>{slide.emblem && <Emblem personality={slide.emblem} color={lit} />}</DisplaySlab>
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
export function StoryScene({ className, gives, parts, ...look }: Look & { className: string; gives?: number; parts?: Part[] }) {
  return (
    <div className={`grid place-items-center [container-type:size] ${className}`} data-gives={gives}>
      {/* 16 px kept for the float. */}
      <div className="@container relative aspect-square" style={{ width: 'min(100cqw, calc(100cqh - 16px))' }}>
        <GroundShadow />
        <div className="recap-float absolute inset-0">
          {(parts ?? SCENES[look.slide.scene]).map((part, at) => {
            const box = partBox(part)
            // The display and the wall are as tall as what they hold (partBox says how tall that is).
            const sized = part.kind !== 'display' && part.kind !== 'emblem' && part.kind !== 'wall'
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
