// Its own module: drawn only by the visualizer and a theme's parts, both loaded on demand, never at launch.
import type { DrawOp } from './drawList'

/** 'warn': the visualizer's alarm red. */
export const WARN = '#d93a2b'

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
