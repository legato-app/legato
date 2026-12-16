import { RUN } from '../../app/shortcuts'
import { useSettings } from '../../app/settings'
import { usePlayer } from '../player/store'

/**
 * What `theme.action(id)` does (plan-v2 "Theme code", slice 8). Rust already checked the id against `THEME_ACTIONS`
 * and its permission; the same doings as the app's own shortcuts.
 */
export function runThemeAction(id: unknown) {
  const player = usePlayer.getState()
  switch (id) {
    case 'search':
      return RUN.search()
    case 'nowPlaying':
      return RUN.nowPlaying()
    case 'sidebar': {
      const { settings, update } = useSettings.getState()
      return update({ libraryWide: !settings.libraryWide })
    }
    case 'play':
      if (!player.playing) player.toggle()
      return
    case 'pause':
      if (player.playing) player.toggle()
      return
    case 'toggle':
      return RUN.playPause()
    case 'next':
      return RUN.next()
    case 'previous':
      return RUN.previous()
  }
  throw new Error(`Unknown action: ${String(id)}`)
}
