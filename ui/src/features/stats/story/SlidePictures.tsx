import type { RecapCard } from '../recapCards'
import { Emblem } from './Emblem'
import { Figures } from './Figures'
import { Meter } from './Meter'
import { MonthTiles } from './MonthTiles'
import { Rows } from './Rows'

/** A day's 24 hours stand lower than the other meters, over its songs. */
const meterRows = (slide: RecapCard) => (slide.scene === 'day' ? 5 : 8)

/**
 * A slide's pictures, flat: its scene (meter, emblem, month wall) and its facts (rows, figures). Text never lies on
 * them. Desktop: the facts right under the words; the phone: the scene there and the facts at the foot.
 */
export function SlidePictures({ slide, lit, secondText, phone }: { slide: RecapCard; lit: string; secondText: string; phone: boolean }) {
  const { meter, emblem, rows, figures } = slide
  // The opening's and the profile's tiles are sleeves: objects, not drawn yet.
  const months = slide.scene === 'months' ? slide.tiles : undefined
  return (
    <>
      {(figures || rows) && (
        <div className="order-1 flex w-full flex-col gap-4 phone:order-2 phone:mt-auto">
          {figures && <Figures figures={figures} secondText={secondText} />}
          {rows && <Rows rows={rows} secondText={secondText} />}
        </div>
      )}
      {(meter || emblem) && (
        // The display's black, until it is an object of its own.
        <div className={`recap-in order-2 rounded-2xl bg-[#0F0F0F] p-4 phone:order-1 phone:p-3 ${meter ? 'w-full' : ''}`}>
          {meter && <Meter meter={meter} rows={meterRows(slide)} color={lit} />}
          {emblem && <Emblem personality={emblem} color={lit} />}
        </div>
      )}
      {months && (
        <div className="order-2 w-full phone:order-1">
          <MonthTiles tiles={months} size={phone ? 74 : 84} secondText={secondText} />
        </div>
      )}
    </>
  )
}
