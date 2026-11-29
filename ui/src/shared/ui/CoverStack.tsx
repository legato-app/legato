import { Cover } from './Cover'

// From this size the covers lie tilted, as put down on a table; smaller, it reads as untidy.
const TURNED = 96

/** Up to three covers in a diagonal cascade toward the reading end, the first song's in front. */
export function CoverStack({ arts, size, className = '' }: { arts: string[][]; size: number; className?: string }) {
  const shown = arts.slice(0, 3)
  const tile = Math.round(size * 0.78)
  const step = (size - tile) / Math.max(1, shown.length - 1)
  const tilts = ['rotate-3', '', '-rotate-3']
  return (
    <span aria-hidden className={`relative block shrink-0 ${className}`} style={{ width: size, height: size }}>
      {/* Drawn back to front: the first song's last, at the end corner. */}
      {shown.map((_, fromBack) => {
        const place = shown.length - 1 - fromBack
        return (
          <span key={place} className={`absolute shadow-[0_2px_8px_var(--shadow)] rounded-cover ${size >= TURNED ? tilts[place] : ''}`} style={{ insetInlineStart: fromBack * step, top: fromBack * step }}>
            <Cover title="" art={shown[place]} size={tile} />
          </span>
        )
      })}
    </span>
  )
}
