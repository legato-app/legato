import type { ComponentType, ReactNode } from 'react'

/** What YouTube Music puts beside the song playing: the third tab with Up next and Lyrics (`sidePanel` 'related'). Not built yet. */
export const RelatedPanel: ComponentType<{ heading?: ReactNode; onHide: () => void; className?: string }> = () => null
