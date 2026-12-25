import { Play } from '@phosphor-icons/react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useSettings } from '../../app/settings'
import { FADE_CURVES, type FadeCurve, type FadeSettings } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, Toggle, barFill } from '../../shared/ui/controls'
import { curveHints, curveLabels, curvePath, DEMO_GAP, demoLength, effectiveFade, shape, type Fade } from '../player/fade'
import { usePlayer } from '../player/store'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { labelOf } from './catalog'
import { Row } from './SettingsRows'
import { phoneApp } from '../../shared/platform'

// Graph geometry (viewBox units: pixels at a text size of 100 %, so the labels read the same at every width). One time
// line, 0 = end of the song; the next one starts as the fade out does (X).
const H = 240
const TOP = 40
const BASE = H - 30
const L0 = 44
const MAX = 12
const y = (g: number) => BASE - g * (BASE - TOP)
/** Units a second takes in a graph `width` wide. */
const secondWidth = (width: number) => (width - 16 - L0) / (2 * MAX)
const snap = (s: number) => Math.min(MAX, Math.max(0, Math.round(s * 2) / 2))
const pct = (g: number) => `${Math.round(g * 100)} %`
// Loudness as audio tools show it.
const db = (g: number) => (g >= 0.999 ? '0 dB' : g <= 0.001 ? '−∞ dB' : `${Math.round(20 * Math.log10(g))} dB`.replace('-', '−'))

/** Both curves `t` seconds from the song's end: the volume of each song (out = ending, in = next). */
function probe(t: number, f: Fade): { t: number; out: number; in: number } | null {
  if (t < -MAX || t > MAX) return null
  const from = t + f.out
  return { t, out: t >= 0 ? 0 : f.out > 0 ? shape(f.outCurve, -t / f.out) : 1, in: from < 0 ? 0 : f.in > 0 ? shape(f.inCurve, from / f.in) : 1 }
}

/** Volume over time around a song change, with drag handles for both lengths. playhead = preview time, seconds. */
export function FadeGraph({ fade, onChange, playhead }: { fade: Fade; onChange: (patch: Partial<FadeSettings>) => void; playhead: number | null }) {
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<'out' | 'in' | null>(null)
  const [hover, setHover] = useState<ReturnType<typeof probe>>(null)

  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const graph = svg.current!
    const read = () => setWidth(graph.clientWidth / (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16) || 640)
    read()
    const watch = new ResizeObserver(read)
    watch.observe(graph)
    return () => watch.disconnect()
  }, [])
  const k = secondWidth(width)
  const x = (t: number) => L0 + (t + MAX) * k
  // Seconds between two labels: what leaves each its place.
  const step = [2, 4, 6].find((seconds) => seconds * k >= 30) ?? MAX
  const narrow = width < 480

  // Full volume until the fade starts, then down to the song's end; next song up from that start, then full.
  const start = x(-fade.out)
  const outLine = `M${x(-MAX)},${y(1)}` + (fade.out > 0 ? curvePath(fade.outCurve, start, x(0), y(0), y(1), 32, true).replace('M', 'L') : `L${x(0)},${y(1)}L${x(0)},${y(0)}`)
  const inLine = (fade.in > 0 ? curvePath(fade.inCurve, start, x(fade.in - fade.out), y(0), y(1)) : `M${start},${y(0)}L${start},${y(1)}`) + `L${x(MAX)},${y(1)}`

  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const t = (((e.clientX - r.left) / r.width) * width - L0) / k - MAX
    if (drag === 'out') return onChange({ out: snap(-t) })
    if (drag === 'in') return onChange({ in: snap(t + fade.out) })
    setHover(probe(t, fade))
  }
  const keys = (side: 'out' | 'in') => (e: KeyboardEvent<SVGGElement>) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.5 : 0
    if (!d) return
    e.preventDefault()
    // Left on the fade-out handle = longer fade (handle moves away from the change).
    onChange(side === 'out' ? { out: snap(fade.out - d) } : { in: snap(fade.in + d) })
  }

  // Preview time → x. One song can't overlap itself: the preview plays the fade out, then the fade in from its start.
  const head = playhead === null ? null : x(playhead < fade.out ? playhead - fade.out : Math.max(0, playhead - fade.out - DEMO_GAP) - fade.out)
  const grab = (side: 'out' | 'in') => (e: ReactPointerEvent) => {
    e.stopPropagation()
    svg.current?.setPointerCapture(e.pointerId)
    setDrag(side)
    setHover(null)
  }
  const handle = (side: 'out' | 'in', hx: number, value: number) => (
    <g
      role="slider"
      tabIndex={0}
      aria-label={side === 'out' ? tr('Fade out length') : tr('Fade in length')}
      aria-valuemin={0}
      aria-valuemax={MAX}
      aria-valuenow={value}
      aria-valuetext={trn(value, '{n} second', '{n} seconds')}
      onKeyDown={keys(side)}
      onPointerDown={grab(side)}
      className="cursor-ew-resize outline-none [&:focus-visible>circle:last-child]:stroke-ink"
    >
      {/* Side by side, never on each other: the fade in's dot is at the fade out's or after it. Inside the card at its end. */}
      <text x={hx} y={y(1) - 12} textAnchor={side === 'out' || hx > width - 40 ? 'end' : 'start'} fontSize={12} className="fill-ink font-mono font-semibold">
        {value} s
      </text>
      <circle cx={hx} cy={y(1)} r={14} fill="transparent" />
      <circle cx={hx} cy={y(1)} r={drag === side ? 8 : 6.5} className={`${side === 'out' ? 'fill-accent' : 'fill-ink'} stroke-raised transition-[r]`} strokeWidth={2.5} />
    </g>
  )

  return (
    <div className="relative mt-3" style={{ direction: 'ltr' }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${H}`}
        // Time goes left to right in every language: a right-to-left page would turn the labels' anchors around.
        className="block w-full touch-pan-y overflow-visible select-none"
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => !drag && setHover(null)}
        role="group"
        aria-label={tr('Volume of both songs around a song change')}
      >
        {/* Grid: volume lines, second ticks. */}
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line x1={L0} x2={width - 16} y1={y(g)} y2={y(g)} className="stroke-line-soft" strokeDasharray={g === 0 ? undefined : '3 4'} />
            <text x={L0 - 5} y={y(g) + 3.5} textAnchor="end" fontSize={12} className="fill-ink-3 font-mono">
              {g === 0 ? '0' : pct(g)}
            </text>
          </g>
        ))}
        {Array.from({ length: (2 * MAX) / step + 1 }, (_, i) => i * step - MAX).map((s) => (
          <text key={s} x={x(s)} y={BASE + 16} textAnchor="middle" fontSize={12} className="fill-ink-3 font-mono">
            {s < 0 ? `−${-s}` : s ? `+${s}` : '0'}
          </text>
        ))}
        {/* Text twice as large on a phone: no room for both, the cards under the graph name the two colours. */}
        {width >= 240 && (
          <>
            <text x={L0} y={12} fontSize={12} className="fill-ink-3">
              {tr('Song ends')}
            </text>
            <text x={width - 16} y={12} textAnchor="end" fontSize={12} className="fill-ink-3">
              {tr('Next song')}
            </text>
          </>
        )}
        {/* End of the song. */}
        <line x1={x(0)} x2={x(0)} y1={TOP} y2={BASE} className="stroke-ink-3" strokeDasharray="2 3" />

        {/* Curves: filled under, lines on top. */}
        <path d={`${outLine}L${x(0)},${y(0)}L${x(-MAX)},${y(0)}Z`} className="fill-accent" fillOpacity={0.14} />
        <path d={`${inLine}L${x(MAX)},${y(0)}L${start},${y(0)}Z`} className="fill-ink" fillOpacity={0.08} />
        <path d={outLine} fill="none" className="stroke-accent" strokeWidth={2.5} strokeLinejoin="round" />
        <path d={inLine} fill="none" className="stroke-ink" strokeWidth={2.5} strokeLinejoin="round" />

        {hover && !drag && (
          <g pointerEvents="none">
            <line x1={x(hover.t)} x2={x(hover.t)} y1={TOP} y2={BASE} className="stroke-ink-3" strokeDasharray="2 3" />
            <circle cx={x(hover.t)} cy={y(hover.out)} r={4} className="fill-accent" />
            <circle cx={x(hover.t)} cy={y(hover.in)} r={4} className="fill-ink" />
            <text x={narrow ? width / 2 : x(hover.t) + (hover.t < 0 ? 8 : -8)} y={TOP + 14} textAnchor={narrow ? 'middle' : hover.t < 0 ? 'start' : 'end'} fontSize={12} strokeWidth={4} className="fill-ink stroke-raised font-mono [paint-order:stroke]">
              {[`${hover.t < 0 ? '−' : '+'}${Math.abs(hover.t).toFixed(1)} s`, ...[hover.out, hover.in].map((gain) => (narrow ? pct(gain) : `${pct(gain)} (${db(gain)})`))].join(' · ')}
            </text>
          </g>
        )}
        {head !== null && <line x1={head} x2={head} y1={TOP - 6} y2={BASE} className="stroke-accent" strokeWidth={2} pointerEvents="none" />}

        {handle('out', start, fade.out)}
        {handle('in', x(fade.in - fade.out), fade.in)}
      </svg>
      {/* The dots again, for a finger: nothing drawn inside an SVG can keep the page from scrolling (touch-action). */}
      {(['out', 'in'] as const).map((side) => (
        <span key={side} aria-hidden onPointerDown={grab(side)} style={{ insetInlineStart: `${((side === 'out' ? start : x(fade.in - fade.out)) / width) * 100}%`, top: `${(y(1) / H) * 100}%` }} className="absolute size-9 -translate-1/2 cursor-ew-resize touch-none rounded-full" />
      ))}
    </div>
  )
}

/** Tiny picture of a curve for its button. */
function CurveIcon({ curve, falling }: { curve: FadeCurve; falling: boolean }) {
  return (
    <svg viewBox="0 0 24 16" className="h-4 w-6" aria-hidden>
      <path d={curvePath(curve, 2, 22, 14, 2, 16, falling)} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
    </svg>
  )
}

function Side({ side, fade, set }: { side: 'out' | 'in'; fade: FadeSettings; set: (p: Partial<FadeSettings>) => void }) {
  const secs = side === 'out' ? fade.out : fade.in
  const curve = side === 'out' ? fade.outCurve : fade.inCurve
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4">
      <div className="flex items-baseline justify-between">
        <p className="flex items-center gap-2 text-[0.8125rem] font-medium">
          <span className={`size-2.5 rounded-full ${side === 'out' ? 'bg-accent' : 'bg-ink'}`} />
          {side === 'out' ? tr('Fade out') : tr('Fade in')}
        </p>
        <span className="font-mono text-xs text-ink-2">{secs ? `${secs} s` : tr('No fade')}</span>
      </div>
      <input
        type="range"
        aria-label={side === 'out' ? tr('Fade out length') : tr('Fade in length')}
        min={0}
        max={MAX}
        step={0.5}
        value={secs}
        onChange={(e) => set(side === 'out' ? { out: +e.target.value } : { in: +e.target.value })}
        className="bar handle w-full"
        style={barFill((secs / MAX) * 100)}
      />
      <div role="radiogroup" aria-label={side === 'out' ? tr('Fade out shape') : tr('Fade in shape')} className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-1">
        {FADE_CURVES.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={c === curve}
            title={`${tr(curveLabels[c])} · ${tr(curveHints[c])}`}
            onClick={() => set(side === 'out' ? { outCurve: c } : { inCurve: c })}
            className={`flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-[0.6875rem] font-medium transition ${c === curve ? 'bg-ink text-bg' : 'text-ink-2 hover:bg-bg hover:text-ink'}`}
          >
            <CurveIcon curve={c} falling={side === 'out'} />
            <span className="max-w-full text-center leading-tight hyphens-auto wrap-anywhere">{tr(curveLabels[c])}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-ink-3">{tr(curveHints[curve])}</p>
    </div>
  )
}

// Ready-made fades: shapes people know from radio, DJ mixers and audio editors.
const PRESETS: { label: string; fade: Partial<FadeSettings> }[] = [
  { label: msg('Smooth'), fade: { out: 5, in: 5, outCurve: 'scurve', inCurve: 'scurve' } },
  { label: msg('DJ mix'), fade: { out: 8, in: 8, outCurve: 'equal', inCurve: 'equal' } },
  { label: msg('Radio'), fade: { out: 3, in: 1, outCurve: 'exp', inCurve: 'log' } },
  { label: msg('Quick'), fade: { out: 1.5, in: 1.5, outCurve: 'linear', inCurve: 'linear' } },
  { label: msg('Long tail'), fade: { out: 12, in: 2, outCurve: 'exp', inCurve: 'scurve' } },
]

/** Settings › Advanced: the whole fade, with its graph. */
export function FadeEditor() {
  const { settings: s, update } = useSettings()
  const f = s.fade
  const set = (patch: Partial<FadeSettings>) => update({ fade: { ...f, ...patch } })
  const now = usePlayer((p) => p.now)
  const playing = usePlayer((p) => p.playing)
  const fade = effectiveFade({ crossfade: s.crossfade, fade: { ...f, advanced: true } })
  const [head, setHead] = useState<number | null>(null)
  const raf = useRef(0)
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const preview = () => {
    cancelAnimationFrame(raf.current)
    if (now && playing) usePlayer.getState().previewFade()
    const start = performance.now()
    const length = demoLength(fade)
    const tick = () => {
      const t = (performance.now() - start) / 1000
      setHead(t < length ? t : null)
      if (t < length) raf.current = requestAnimationFrame(tick)
    }
    tick()
  }
  const preset = PRESETS.find((p) => Object.entries(p.fade).every(([key, v]) => f[key as keyof FadeSettings] === v))

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-line bg-raised px-4 pt-3 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={tr('Fade presets')} className="flex flex-1 flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <Button key={p.label} role="radio" variant={preset === p ? 'primary' : 'ghost'} aria-checked={preset === p} onClick={() => set(p.fade)} className="px-3! py-1! text-xs!">
                {tr(p.label)}
              </Button>
            ))}
          </div>
          <Button variant="accent" onClick={preview} title={now && playing ? tr('Plays a song change on the current song') : tr('Play a song to hear it; the graph shows it meanwhile')} className="px-3.5! py-1! text-xs!">
            <Play size={12} weight="fill" /> {now && playing ? tr('Try on this song') : tr('Preview')}
          </Button>
        </div>
        <FadeGraph fade={fade} onChange={set} playhead={head} />
        <p className="pb-1 text-xs text-ink-3">{phoneApp ? tr('Drag the dots to change the lengths.') : tr('Drag the dots to change the lengths. Hover a curve to read the volume.')}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 phone:grid-cols-1">
        <Side side="out" fade={f} set={set} />
        <Side side="in" fade={f} set={set} />
      </div>
      <div className="rounded-xl border border-line bg-raised">
        <Row label={msg('Fade in after a skip')} sub={tr('Songs you pick yourself fade in too, not only the ones that follow on their own')}>
          <Toggle label={tr(labelOf('Fade in after a skip'))} checked={f.skip} onChange={(skip) => set({ skip })} />
        </Row>
        <Row label={msg('Fade on pause and play')} sub={tr('Volume glides down before a pause and back up after')}>
          <Segmented
            label={tr(labelOf('Fade on pause and play'))}
            value={String(f.pause)}
            onChange={(v) => set({ pause: +v })}
            options={[
              { value: '0', label: tr('No fade') },
              { value: '200', label: '0.2 s' },
              { value: '500', label: '0.5 s' },
              { value: '1000', label: '1 s' },
            ]}
          />
        </Row>
      </div>
    </div>
  )
}
