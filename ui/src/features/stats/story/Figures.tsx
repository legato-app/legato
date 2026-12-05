import type { RecapCard } from '../recapCards'
import { enterAfter, PICTURE_MS } from './lights'

/** A slide's numbers drawn big, each over what it counts. */
export function Figures({ figures, secondText }: { figures: NonNullable<RecapCard['figures']>; secondText: string }) {
  return (
    <ul className="flex flex-wrap gap-x-10 gap-y-3 data-gone:sr-only" data-gives="3">
      {figures.map((figure, at) => (
        <li key={figure.label} className="recap-in flex flex-col" style={enterAfter(PICTURE_MS + at * 30)}>
          <span className="text-[1.75rem] leading-tight font-bold phone:text-[1.375rem]">{figure.value}</span>
          <span className="text-sm phone:text-xs" style={{ color: secondText }}>
            {figure.label}
          </span>
        </li>
      ))}
    </ul>
  )
}
