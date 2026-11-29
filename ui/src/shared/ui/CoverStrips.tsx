import { Cover } from './Cover'

/** Up to six covers cut into equal upright strips, each centred in its own: the playlist's barcode. */
export function CoverStrips({ arts, size, className = '' }: { arts: string[][]; size: number; className?: string }) {
  // Inside the 1 px border.
  const inside = size - 2
  return (
    <span aria-hidden className={`flex shrink-0 gap-px overflow-hidden rounded-cover border border-line-soft bg-recess ${className}`} style={{ width: size, height: size }}>
      {arts.slice(0, 6).map((art, strip) => (
        <span key={strip} className="flex h-full min-w-0 flex-1 justify-center overflow-hidden">
          <Cover title="" art={art} size={inside} className="rounded-none! border-0!" />
        </span>
      ))}
    </span>
  )
}
