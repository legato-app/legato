import { useSettings } from '../../app/settings'
import { useCodeClasses } from '../../app/themeCodeOutput'
import { useNarrow, usePhone } from '../../shared/phone'
import { trackArt } from '../../shared/art'
import { tr } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { LedChip } from '../../shared/ui/controls'
import { playerMenu } from '../menusLater'
import { LyricsPanel, RelatedPanel } from '../../app/pages'
import { PageBoundary } from '../../app/PageBoundary'
import { VideoSlot } from './VideoSlot'
import { useNowVideo } from './relatedSong'
import { useNowTrack, usePlayer } from './store'
import { MiniViz } from './MiniViz'
import { UpNext } from './UpNext'
import { panelCard } from './miniRule'

const LOOK = 'rounded-lg bg-panel p-3'

/**
 * Mini player on top of the right panel (setting miniPlace 'panel', user's pick 2026-10-29: the sidebar shows the library
 * only). YouTube: its video, 200 px tall (YouTube's minimum, sides cut), shown even with the panel hidden. Other sources:
 * the cover, when the mini player is on. Click: play / pause.
 */
function Stage({ width }: { width: number }) {
  const now = usePlayer((s) => s.now)!
  const playing = usePlayer((s) => s.playing)
  const toggle = usePlayer((s) => s.toggle)
  const track = useNowTrack()
  return (
    <section aria-label={tr('Mini player')} onContextMenu={onMenu(playerMenu)} className={`shrink-0 ${LOOK}`}>
      {now.via === 'youtube' ? (
        <VideoSlot fill onClick={toggle} className="h-50 w-full" />
      ) : (
        <button onClick={toggle} title={playing ? tr('Pause') : tr('Play')} className="block">
          {/* The panel less its padding. */}
          <Cover title={now.title} art={track ? trackArt(track) : undefined} size={width - 24} />
        </button>
      )}
      <MiniViz className="mt-2" />
    </section>
  )
}

/** Longer words than the panel (other languages): the tabs scroll sideways, the picked one in sight. */
const showPicked = (tabs: HTMLElement | null) => tabs?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

/**
 * Right panel of the main window (docs/design.md): Up next, the lyrics or what is related to what plays, beside every page (setting
 * sidePanel; Now Playing keeps its own panels). Tabs on top switch between them, as in the mockups.
 */
export function SidePanel({ width = 300 }: { width?: number }) {
  const codeClasses = useCodeClasses('sidePanel')
  const now = usePlayer((s) => s.now)
  const playing = usePlayer((s) => s.playing)
  const full = usePlayer((s) => s.full)
  const panel = useSettings((s) => s.settings.sidePanel)
  const here = useSettings((s) => s.settings.miniPlace === 'panel')
  const on = useSettings((s) => s.settings.miniPlayer)
  const update = useSettings((s) => s.update)
  // A narrow window: the page keeps the room. Now Playing has Up next and the lyrics; the video floats (MiniPlayer).
  const narrow = useNarrow()
  // A phone has no right panel: the floating card's hidden slot keeps its video (dockedOf).
  const phone = usePhone()
  const video = useNowVideo()
  if (!now || narrow || phone) return null
  // Not under Now Playing: its own video slot takes the video. Nothing playing (paused, restored): no player here
  // (user's pick 2026-10-30).
  const what = panelCard({ here, full, playing, video: now.via === 'youtube', on })
  const stage = what === 'stage'
  // A video not shown (mini player off, or paused) is kept unseen: without a slot it would show as the floating card.
  const parked = what === 'parked' && <VideoSlot hidden className="fixed start-0 top-0 size-0" />
  if (!stage && panel === 'none') return parked || null
  const tabs = (
    <span role="tablist" aria-label={tr('Show')} ref={showPicked} className="no-scrollbar -my-2 -ms-2 flex min-w-0 gap-1 overflow-x-auto p-2 [&>button]:px-2.5">
      <LedChip on={panel === 'upNext'} label={tr('Up next')} onClick={() => update({ sidePanel: 'upNext' })} />
      <LedChip on={panel === 'lyrics'} label={tr('Lyrics')} onClick={() => update({ sidePanel: 'lyrics' })} />
      {(video || panel === 'related') && <LedChip on={panel === 'related'} label={tr('Related')} onClick={() => update({ sidePanel: 'related' })} />}
    </span>
  )
  const look = `slide-in min-h-0 flex-1 ${LOOK}`
  return (
    // Phone layout: none (Now Playing has Up next and the lyrics).
    <div data-surface="sidePanel" className={`flex shrink-0 flex-col gap-2 phone:hidden ${codeClasses}`} style={{ width }}>
      {stage && <Stage width={width} />}
      {parked}
      {panel === 'lyrics' && (
        <PageBoundary fallback={null}>
          <LyricsPanel heading={tabs} onHide={() => update({ sidePanel: 'none' })} className={look} />
        </PageBoundary>
      )}
      {/* Not under Now Playing: unseen, it asks nothing. */}
      {panel === 'related' && !full && (
        <PageBoundary fallback={null}>
          <RelatedPanel heading={tabs} onHide={() => update({ sidePanel: 'none' })} className={look} />
        </PageBoundary>
      )}
      {panel === 'upNext' && <UpNext heading={tabs} onHide={() => update({ sidePanel: 'none' })} className={look} />}
    </div>
  )
}
