/**
 * A plugin's visualizer picture (docs/plugins.md › Visualizer shapes): shapes as data, checked here, drawn by the app
 * (vizPaint.ts). Positions are shares of the box (0..1, x right, y down), a circle's radius a share of its shorter side,
 * widths and text sizes CSS px. Unknown shapes and bad values are dropped; MAX_OPS shapes and MAX_POINTS points at most.
 */
export type DrawOp =
  | { op: 'rect'; x: number; y: number; w: number; h: number; color: string; alpha: number }
  | { op: 'line' | 'shape'; points: number[]; width: number; color: string; alpha: number }
  | { op: 'circle'; x: number; y: number; r: number; width: number; color: string; alpha: number }
  | { op: 'text'; x: number; y: number; text: string; size: number; color: string; alpha: number; align: 'left' | 'center' | 'right' }

/** 'warn': the visualizer's alarm red. */
export const WARN = '#d93a2b'

export const MAX_OPS = 1000
export const MAX_POINTS = 8000

const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt)
/** 'warn' (the visualizer's alarm red), #rgb, #rrggbb or #rrggbbaa; anything else is 'ink', the visualizer's colour. */
const colorOf = (v: unknown) => (v === 'warn' || (typeof v === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) ? v : 'ink')
const ALIGNS = ['left', 'center', 'right'] as const

export function cleanOps(list: unknown): DrawOp[] {
  if (!Array.isArray(list)) return []
  const out: DrawOp[] = []
  let points = 0
  for (const o of list.slice(0, MAX_OPS)) {
    if (!o || typeof o !== 'object') continue
    const r = o as Record<string, unknown>
    const color = colorOf(r.color)
    const alpha = num(r.alpha, 0, 1, 1)
    const x = num(r.x, -1, 2, 0)
    const y = num(r.y, -1, 2, 0)
    const op = r.op
    if (op === 'rect') out.push({ op, x, y, w: num(r.w, -2, 2, 0), h: num(r.h, -2, 2, 0), color, alpha })
    else if (op === 'circle') out.push({ op, x, y, r: num(r.r, 0, 2, 0), width: num(r.width, 0, 40, 0), color, alpha })
    else if (op === 'text' && typeof r.text === 'string' && r.text) {
      const align = ALIGNS.find((a) => a === r.align) ?? 'left'
      out.push({ op, x, y, text: r.text.slice(0, 100), size: num(r.size, 6, 120, 14), color, alpha, align })
    } else if ((op === 'line' || op === 'shape') && Array.isArray(r.points)) {
      const pts = r.points.slice(0, 2 * Math.max(0, MAX_POINTS - points)).map((v) => num(v, -1, 2, 0))
      if (pts.length % 2) pts.pop()
      if (pts.length < 4) continue
      points += pts.length / 2
      out.push({ op, points: pts, width: num(r.width, 0.5, 40, 1.5), color, alpha })
    }
  }
  return out
}

/** A plugin's look's name: its own few words, or the plugin's name. */
export const cleanLookName = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : fallback)

/**
 * Draws `ops` on a `width` × `height` canvas (device px, `dpr` of them a CSS px): positions are the box's shares, a
 * radius its shorter side's, widths and text sizes CSS px; 'ink' and 'warn' are the colours given.
 */
export function paintOps(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, ops: DrawOp[], width: number, height: number, dpr: number, ink: string, warn: string) {
  const side = Math.min(width, height)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.textBaseline = 'middle'
  for (const o of ops) {
    const color = o.color === 'ink' ? ink : o.color === 'warn' ? warn : o.color
    ctx.globalAlpha = o.alpha
    ctx.fillStyle = color
    ctx.strokeStyle = color
    if (o.op === 'rect') ctx.fillRect(o.x * width, o.y * height, o.w * width, o.h * height)
    else if (o.op === 'circle') {
      ctx.beginPath()
      ctx.arc(o.x * width, o.y * height, o.r * side, 0, Math.PI * 2)
      if (o.width > 0) {
        ctx.lineWidth = o.width * dpr
        ctx.stroke()
      } else ctx.fill()
    } else if (o.op === 'text') {
      ctx.font = `${Math.round(o.size * dpr)}px system-ui, sans-serif`
      ctx.textAlign = o.align
      ctx.fillText(o.text, o.x * width, o.y * height)
    } else {
      ctx.beginPath()
      for (let i = 0; i + 1 < o.points.length; i += 2) ctx.lineTo(o.points[i] * width, o.points[i + 1] * height)
      if (o.op === 'shape') {
        ctx.closePath()
        ctx.fill()
      } else {
        ctx.lineWidth = o.width * dpr
        ctx.stroke()
      }
    }
  }
  ctx.globalAlpha = 1
}
