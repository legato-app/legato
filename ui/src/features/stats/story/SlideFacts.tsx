import type { RecapCard } from '../recapCards'
import { Figures } from './Figures'
import { Rows } from './Rows'

/** A slide's numbers and lists: under the words in a window, at the foot of a phone. */
export function SlideFacts({ slide, secondText }: { slide: RecapCard; secondText: string }) {
  const { rows, figures } = slide
  if (!figures && !rows) return null
  return (
    <div className="flex w-full flex-col gap-4">
      {figures && <Figures figures={figures} secondText={secondText} />}
      {rows && <Rows rows={rows} secondText={secondText} />}
    </div>
  )
}
