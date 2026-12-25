import { PageBoundary } from '../../app/PageBoundary'
import { RoomPillButton } from '../../app/pages'
import { emoji, inRoom, useRoom } from './room'

/** In a room: a small pill in the player (`RoomPillButton`, loaded on the first room). */
export function RoomPill(look: { className?: string; compact?: boolean }) {
  const shown = useRoom((x) => inRoom(x.status))
  return (
    shown && (
      <PageBoundary fallback={null}>
        <RoomPillButton {...look} />
      </PageBoundary>
    )
  )
}

/** The room's reactions, floating a moment over the cover they're placed on (its parent positioned). */
export function RoomFloats({ big = false }: { big?: boolean }) {
  const floats = useRoom((x) => x.floats)
  if (!floats.length) return null
  return (
    <span aria-live="polite" className="pointer-events-none absolute inset-0 z-10">
      {floats.map((f) => (
        <span key={f.id} className={`room-float absolute bottom-[8%] leading-none ${big ? 'text-5xl' : 'text-2xl'}`} style={{ left: `${12 + ((f.id * 37) % 66)}%` }}>
          {emoji(f.reaction)}
          <span className="sr-only">{f.from}</span>
        </span>
      ))}
    </span>
  )
}
