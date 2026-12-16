import { useEffect, useRef } from 'react'
import { useCodeSlot } from '../../app/themeCodeOutput'
import { trackArt } from '../../shared/art'
import { useNarrow } from '../../shared/phone'
import type { SlotPart } from '../../shared/theme/codeOutput'
import { Cover } from '../../shared/ui/Cover'
import type { DrawOp } from '../plugins/drawList'
import { paintOps, WARN } from '../plugins/paintOps'
import { Node } from '../plugins/PluginPanel'
import { useSungLine } from '../player/LyricsPanel'
import { ProgressLine } from '../player/Progress'
import { useNowTrack, usePlayer } from '../player/store'

/** The cover of what plays. */
function NowArt({ size }: { size: number }) {
  const now = usePlayer((state) => state.now)
  const track = useNowTrack()
  if (!now) return null
  return <Cover title={now.title} art={track ? trackArt(track) : []} size={size} />
}

function SungLine() {
  const line = useSungLine()
  return line.trim() ? <p className="line-clamp-2 text-sm text-ink-2">{line}</p> : null
}

/** The theme's shapes on a canvas of the part's width: 'ink' the text's colour, 'warn' the visualizer's red. */
function Shapes({ height, ops }: { height: number; ops: DrawOp[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      element.width = Math.round(element.clientWidth * dpr)
      element.height = Math.round(height * dpr)
      paintOps(context, ops, element.width, element.height, dpr, getComputedStyle(element).color, WARN)
    }
    draw()
    const resized = new ResizeObserver(draw)
    resized.observe(element)
    return () => resized.disconnect()
  }, [height, ops])
  return <canvas ref={canvas} aria-hidden className="w-full text-ink" style={{ height }} />
}

function Part({ part }: { part: SlotPart }) {
  switch (part.type) {
    case 'art':
      return <NowArt size={part.size} />
    case 'progress':
      return (
        <span className="relative block h-0.5">
          <ProgressLine className="absolute inset-0" />
        </span>
      )
    case 'lyrics':
      return <SungLine />
    case 'shapes':
      return <Shapes height={part.height} ops={part.ops} />
    case 'row':
      return (
        <div className="flex flex-wrap items-center gap-2">
          {part.children.map((child, index) => (
            <Part key={index} part={child} />
          ))}
        </div>
      )
    default:
      // A plugin panel's words, drawn as its are; nothing in them sends anything.
      return <Node plugin="" node={part} />
  }
}

/** A part the theme's code fills (`theme.slot`), as a column of the app where a layout names `theme:<name>`. */
export function ThemeSlot({ slot }: { slot: string }) {
  const parts = useCodeSlot(slot)
  // A narrow window: the page keeps the room, as with a plugin's panel.
  const narrow = useNarrow()
  if (!parts || narrow) return null
  return (
    <aside data-surface={`theme:${slot}`} className="flex w-75 shrink-0 flex-col gap-3 overflow-y-auto rounded-lg bg-panel p-3 phone:hidden">
      {parts.map((part, index) => (
        <Part key={index} part={part} />
      ))}
    </aside>
  )
}
