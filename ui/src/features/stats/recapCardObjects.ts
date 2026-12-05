// The recap cards' objects: the story's scenes (story/scenes.ts, one look for both) drawn on a canvas. No filter, and
// pictures through the art scheme or bundled only, so the canvas can still be saved and copied.
import { RECAP_ASSETS } from './recapAssets'
import { mirrored } from './recapCardLayout'
import type { RecapCard } from './recapCards'
import { cover, paintCover, picture } from './recapImages'
import type { RecapPalette } from './recapPalette'
import { EMBLEMS } from './story/emblems'
import { litCells } from './story/lights'
import { boxInRoom, CARD_PARTS, CELL_OFF, COIN_EDGE, EDGE_DEPTH, EDGE_DROP, EMBLEM_GAP, GROUND, hasGround, METER, meterRows, partBox, PLANE_EDGE, RECORD, sceneCovers, SHEEN, SKEW, SLAB, WALL, wallRow, type Part, type Room } from './story/scenes'

/** What a card is coloured with: its palette, what lights on the display (the cover's vivid colour), its side. */
export interface CardLook {
  palette: RecapPalette
  lit: string
  dark: boolean
}

/** A room too small for objects anyone could make out stays empty. */
const SMALLEST_SIDE = 160

export const MONO_FONT = "'Geist Mono Variable', ui-monospace, monospace"

type Canvas = CanvasRenderingContext2D
type Outline = 'rounded' | 'round'

interface Place {
  x: number
  y: number
  width: number
  height: number
}

/** Draws in a box leaning like every plane, about its middle (as the CSS transform does), from its own top corner. */
function leaning(g: Canvas, { x, y, width, height }: Place, draw: () => void) {
  g.save()
  g.translate(x + width / 2, y + height / 2)
  g.transform(1, SKEW, 0, 1, 0, 0)
  g.translate(-width / 2, -height / 2)
  draw()
  g.restore()
}

function trace(g: Canvas, width: number, height: number, outline: Outline, corner = width * 0.03) {
  g.beginPath()
  if (outline === 'round') g.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
  else g.roundRect(0, 0, width, height, corner)
}

/** The light across a plane, as a CSS linear gradient of the same angle would lay it. */
function paintSheen(g: Canvas, width: number, height: number, strength = 1) {
  const angle = (SHEEN.angle * Math.PI) / 180
  const [across, down] = [Math.sin(angle), -Math.cos(angle)]
  const half = (Math.abs(width * across) + Math.abs(height * down)) / 2
  const light = g.createLinearGradient(width / 2 - across * half, height / 2 - down * half, width / 2 + across * half, height / 2 + down * half)
  for (const [at, color] of SHEEN.stops) light.addColorStop(at, color)
  g.globalAlpha = strength
  g.fillStyle = light
  g.fillRect(0, 0, width, height)
  g.globalAlpha = 1
}

/** A plane: a darker copy just behind is its edge, its face is clipped to its outline, the sheen lies on top. */
function paintPlane(g: Canvas, place: Place, outline: Outline, edge: string, face: () => void) {
  const { width, height } = place
  leaning(g, place, () => {
    g.save()
    g.translate(-EDGE_DEPTH * width, 0)
    trace(g, width, height, outline)
    g.fillStyle = edge
    g.fill()
    g.restore()
    trace(g, width, height, outline)
    g.clip()
    face()
    paintSheen(g, width, height)
  })
}

/** A record's shine: a conic sweep, or two lighter arcs where the canvas has none (an older Android WebView). */
export function paintShine(g: Canvas, width: number, height: number) {
  if (typeof g.createConicGradient === 'function') {
    const sweep = g.createConicGradient(0, width / 2, height / 2)
    RECORD.shine.forEach((color, at) => sweep.addColorStop(at / (RECORD.shine.length - 1), color))
    g.fillStyle = sweep
    g.fillRect(0, 0, width, height)
    return
  }
  g.fillStyle = RECORD.face
  g.fillRect(0, 0, width, height)
  g.strokeStyle = RECORD.groove
  g.lineWidth = width * 0.2
  for (const from of [0.9, 1.9]) {
    g.beginPath()
    g.ellipse(width / 2, height / 2, width * 0.34, height * 0.34, 0, from * Math.PI, (from + 0.3) * Math.PI)
    g.stroke()
  }
}

/** Traces the ellipse of `share` of the disc round its middle, to stroke, fill or clip. */
function traceRing(g: Canvas, width: number, height: number, share: number) {
  g.beginPath()
  g.ellipse(width / 2, height / 2, width * share, height * share, 0, 0, Math.PI * 2)
}

/** A black disc, its grooves, in the middle a label (a colour, or a single's own cover) and the hole. */
function paintRecord(g: Canvas, place: Place, label: string, image: HTMLImageElement | null) {
  const { width, height } = place
  paintPlane(g, place, 'round', PLANE_EDGE, () => {
    paintShine(g, width, height)
    g.strokeStyle = RECORD.groove
    g.lineWidth = Math.max(1, width * 0.004)
    for (const radius of RECORD.grooves) {
      traceRing(g, width, height, radius)
      g.stroke()
    }
    g.save()
    traceRing(g, width, height, 0.5 - RECORD.label)
    g.clip()
    paintCover(g, image, width * RECORD.label, height * RECORD.label, width * (1 - 2 * RECORD.label), height * (1 - 2 * RECORD.label), label)
    g.restore()
    traceRing(g, width, height, 0.5 - RECORD.spindle)
    g.fillStyle = RECORD.face
    g.fill()
  })
}

/** Fills every shape `trace` adds as one lit path: one blur for the colour, however many cells it lights. */
function light(g: Canvas, color: string, glow: number, traceCells: () => void) {
  g.beginPath()
  traceCells()
  g.shadowColor = color
  // A blur is counted in the picture's own pixels, whatever the context's scale (a small card).
  g.shadowBlur = glow * g.getTransform().a
  g.fillStyle = color
  g.fill()
  g.shadowBlur = 0
}

/** The meter's columns, the tallest white with its mark, the labels under them. `unit`: a hundredth of the box. */
export function paintMeter(g: Canvas, card: RecapCard, width: number, unit: number, lit: string, rtl: boolean) {
  if (!card.meter) return
  const { values, top, labels } = card.meter
  const rows = meterRows(card)
  const rowGap = METER.cellGap * unit
  const cell = ((METER.cells - (rows - 1) * METER.cellGap) / rows) * unit
  const columnGap = METER.columnGap * unit
  const column = (width - (values.length - 1) * columnGap) / values.length
  const side = mirrored(rtl, width)
  const traceCell = (x: number, y: number) => g.roundRect(x, y, column, cell, unit * 0.3)
  const glowing: { x: number; y: number; color: string }[] = []
  g.font = `500 ${unit * 2.4}px ${MONO_FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  values.forEach((value, at) => {
    const x = side.left(at * (column + columnGap), column)
    const count = litCells(value, values[top], rows)
    const own = at === top ? '#FFFFFF' : lit
    for (let row = 0; row < rows; row++) {
      const y = (rows - 1 - row) * (cell + rowGap)
      if (row < count) glowing.push({ x, y, color: own })
      else {
        g.beginPath()
        traceCell(x, y)
        g.fillStyle = CELL_OFF
        g.fill()
      }
    }
    const markTop = rows * (cell + rowGap)
    if (at === top) {
      g.fillStyle = '#FFFFFF'
      g.fillRect(x, markTop, column, METER.mark * unit)
    }
    g.fillStyle = at === top ? '#FFFFFF' : 'rgba(255, 255, 255, 0.6)'
    g.fillText(labels[at], x + column / 2, markTop + (METER.mark + METER.cellGap + METER.label / 2) * unit)
  })
  for (const color of new Set(glowing.map((one) => one.color))) light(g, color, unit * 1.4, () => glowing.filter((one) => one.color === color).forEach((one) => traceCell(one.x, one.y)))
  g.textAlign = 'start'
  g.textBaseline = 'top'
}

/** The personality in 12 × 12 dots. A picture: the same way round in every language. */
export function paintEmblem(g: Canvas, card: RecapCard, width: number, unit: number, lit: string) {
  if (!card.emblem) return
  const gap = EMBLEM_GAP * unit
  const dot = (width - 11 * gap) / 12
  const dots = EMBLEMS[card.emblem].flatMap((line, row) => [...line].map((mark, column) => ({ x: column * (dot + gap) + dot / 2, y: row * (dot + gap) + dot / 2, on: mark === '#' })))
  const traceDots = (on: boolean) => () =>
    dots
      .filter((one) => one.on === on)
      .forEach((one) => {
        // Each its own circle: no line from the one before.
        g.moveTo(one.x + dot / 2, one.y)
        g.arc(one.x, one.y, dot / 2, 0, Math.PI * 2)
      })
  g.beginPath()
  traceDots(false)()
  g.fillStyle = CELL_OFF
  g.fill()
  light(g, lit, unit * 1.4, traceDots(true))
}

/** The display as a thing: a black slab, what it shows inside its padding. */
function paintSlab(g: Canvas, place: Place, unit: number, inside: (width: number) => void) {
  const { width, height } = place
  const padding = METER.pad * unit
  leaning(g, place, () => {
    g.save()
    g.translate(-EDGE_DEPTH * width, EDGE_DROP * height)
    trace(g, width, height, 'rounded', padding)
    g.fillStyle = SLAB.edge
    g.fill()
    g.restore()
    trace(g, width, height, 'rounded', padding)
    g.fillStyle = SLAB.face
    g.fill()
    g.save()
    g.translate(padding, padding)
    inside(width - 2 * padding)
    g.restore()
    trace(g, width, height, 'rounded', padding)
    g.clip()
    paintSheen(g, width, height, SLAB.sheen)
  })
}

/** The months' wall: each one's cover or an empty place, its month under it, in reading order. */
function paintWall(g: Canvas, card: RecapCard, place: Place, unit: number, images: (HTMLImageElement | null)[], { palette }: CardLook, rtl: boolean) {
  const columnGap = WALL.columnGap * unit
  const tile = (place.width - 3 * columnGap) / 4
  const step = (wallRow(tile / unit, true) + WALL.rowGap) * unit
  const side = mirrored(rtl, place.width)
  leaning(g, place, () => {
    g.font = `500 ${unit * WALL.type}px ${MONO_FONT}`
    card.tiles?.forEach((month, at) => {
      const x = side.left((at % 4) * (tile + columnGap), tile)
      const y = Math.floor(at / 4) * step
      if (month.track) paintCover(g, images[at], x, y, tile, tile, `${palette.text}1f`)
      else {
        g.strokeStyle = palette.text
        g.lineWidth = unit * WALL.line
        g.globalAlpha = WALL.emptyOpacity
        g.beginPath()
        g.roundRect(x, y, tile, tile, unit * WALL.corner)
        g.stroke()
        g.globalAlpha = 1
      }
      g.fillStyle = palette.secondText
      // The month starts where its cover does, on the reading side.
      g.fillText((month.label ?? '').toLocaleUpperCase(), rtl ? x + tile : x, y + tile + WALL.gap * unit)
    })
  })
}

/** The soft ellipse the objects stand over. */
function paintGround(g: Canvas, x: number, y: number, side: number) {
  const radius = (side * (1 - 2 * GROUND.inset)) / 2
  g.save()
  g.translate(x + side / 2, y + side * (1 - GROUND.height / 2))
  g.scale(1, (side * GROUND.height) / 2 / radius)
  const shade = g.createRadialGradient(0, 0, 0, 0, 0, radius)
  shade.addColorStop(0, GROUND.shade)
  shade.addColorStop(1, 'rgb(0 0 0 / 0)')
  g.fillStyle = shade
  g.fillRect(-radius, -radius, 2 * radius, 2 * radius)
  g.restore()
}

/** The pictures a part needs: one cover, the wall's twelve, or a render. */
function picturesOf(part: Part, card: RecapCard, dark: boolean): Promise<(HTMLImageElement | null)[]> {
  const track = sceneCovers(card)[part.cover ?? 0]
  switch (part.kind) {
    case 'wall':
      return Promise.all((card.tiles ?? []).map((month) => cover(month.track)))
    case 'note':
      return Promise.all([picture(RECAP_ASSETS.note)])
    case 'headphones':
      return Promise.all([picture(RECAP_ASSETS.headphones[dark ? 'dark' : 'light'])])
    case 'record':
      // Only a single wears its cover on the label.
      return Promise.all([card.scene === 'songs' ? cover(track) : null])
    case 'sleeve':
    case 'coin':
      return Promise.all([cover(track)])
    case 'card':
    case 'display':
    case 'emblem':
      return Promise.resolve([])
  }
}

/** One object in its place; a sleeve or a coin with no song is left out, as on the slide. */
function paintPart(g: Canvas, part: Part, card: RecapCard, place: Place, unit: number, images: (HTMLImageElement | null)[], look: CardLook, rtl: boolean) {
  const empty = `${look.palette.text}1f`
  const art = () => paintCover(g, images[0], 0, 0, place.width, place.height, empty)
  switch (part.kind) {
    case 'sleeve':
    case 'coin':
      if (sceneCovers(card)[part.cover ?? 0]) paintPlane(g, place, part.kind === 'coin' ? 'round' : 'rounded', part.kind === 'coin' ? COIN_EDGE : PLANE_EDGE, art)
      return
    case 'record':
      return paintRecord(g, place, look.lit, images[0])
    case 'display':
      return paintSlab(g, place, unit, (width) => paintMeter(g, card, width, unit, look.lit, rtl))
    case 'emblem':
      return paintSlab(g, place, unit, (width) => paintEmblem(g, card, width, unit, look.lit))
    case 'wall':
      return paintWall(g, card, place, unit, images, look, rtl)
    case 'note':
    case 'headphones':
      if (images[0]) g.drawImage(images[0], place.x, place.y, place.width, place.height)
      return
    // The share slide's standing card: never part of a card.
    case 'card':
      return
  }
}

/** The card's scene, as big as `room` holds it, back to front. `rtl`: what reads in columns runs from the right, as on
 *  the slide; the objects stand as they do there. */
export async function paintCardScene(g: Canvas, card: RecapCard, room: Room, look: CardLook, rtl: boolean) {
  const parts = CARD_PARTS[card.scene]
  const { x, y, side } = boxInRoom(parts, room)
  if (side < SMALLEST_SIDE) return
  const pictures = await Promise.all(parts.map((part) => picturesOf(part, card, look.dark)))
  if (hasGround(parts)) paintGround(g, x, y, side)
  parts.forEach((part, at) => {
    const box = partBox(part)
    const place = { x: x + box.x * side, y: y + box.y * side, width: box.width * side, height: box.height * side }
    paintPart(g, part, card, place, side / 100, pictures[at], look, rtl)
  })
}
