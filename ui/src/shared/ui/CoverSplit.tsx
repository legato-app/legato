import { Cover } from './Cover'

// Under this size the cut's line only jags.
const LINED = 32

/**
 * Two covers in one square, cut along its diagonal from the top left corner: the first above, the second below, each
 * drawn whole and clipped (never squeezed). The diagonal stays that way in right-to-left languages: a picture, not text.
 */
export function CoverSplit({ arts, size, className = '' }: { arts: string[][]; size: number; className?: string }) {
  // Inside the 1 px border.
  const inside = size - 2
  const halves = ['polygon(0 0, 100% 0, 100% 100%)', 'polygon(0 0, 0 100%, 100% 100%)']
  return (
    <span aria-hidden className={`relative block shrink-0 overflow-hidden rounded-cover border border-line-soft bg-recess ${className}`} style={{ width: size, height: size }}>
      {halves.map((clipPath, half) => (
        <span key={half} className="absolute inset-0" style={{ clipPath }}>
          <Cover title="" art={arts[half]} size={inside} className="rounded-none! border-0!" />
        </span>
      ))}
      {size >= LINED && (
        <svg className="absolute inset-0 size-full">
          <line x1="0" y1="0" x2="100%" y2="100%" stroke="var(--color-bg)" strokeWidth={size >= 120 ? 1.5 : 1} />
        </svg>
      )}
    </span>
  )
}
