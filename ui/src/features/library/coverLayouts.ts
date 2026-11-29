import { create } from 'zustand'
import { notifyError } from '../../app/notifyError'
import { api } from '../../shared/api'
import type { PlaylistCover } from '../../shared/theme/theme'

/** The layouts this version draws, in the Cover menu's order. */
export const COVER_LAYOUTS = ['split', 'stack', 'strips', 'aura'] as const
export type CoverLayout = (typeof COVER_LAYOUTS)[number]

/**
 * The layout a playlist's cover takes, if any: only over a `grid` cover (what choosing a layout saves, so an older
 * version shows the grid). One that switches the playlist to the first song wins, and the layout comes back with the
 * grid. A value from a newer version reads as the grid.
 */
export function layoutOf(pick: PlaylistCover | undefined, layouts: Record<string, string>, key: string): CoverLayout | undefined {
  if (pick?.mode !== 'grid') return undefined
  return COVER_LAYOUTS.find((layout) => layout === layouts[key])
}

/** The library's row of layouts, asked once, and again when a sync brings settings. */
export const useCoverLayouts = create<{ layouts: Record<string, string>; asked: boolean; load: () => Promise<void> }>((set) => ({
  layouts: {},
  asked: false,
  load: () => {
    set({ asked: true })
    return api.coverLayouts().then(
      (layouts) => set({ layouts }),
      () => {},
    )
  },
}))

/** Sets or takes off one playlist's layout. */
export const setCoverLayout = (key: string, layout: CoverLayout | null) => api.setCoverLayout(key, layout).then((layouts) => useCoverLayouts.setState({ layouts }), notifyError)
