// The recap cards' objects: the story's scenes (story/scenes.ts, one look for both) drawn on a canvas. No filter, and
// pictures through the art scheme or bundled only, so the canvas can still be saved and copied.
import { RECAP_ASSETS } from './recapAssets'
import { mirrored } from './recapCardLayout'
import type { RecapCard } from './recapCards'
import { cover, picture } from './recapImages'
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

const MONO_FONT = "'Geist Mono Variable', ui-monospace, monospace"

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

/** A picture filling its place (cut at the sides it overflows); a faint fill without one. */
function paintCover(g: Canvas, image: HTMLImageElement | null, x: number, y: number, width: number, height: number, empty: string) {
  if (!image) {
    g.fillStyle = empty
    g.fillRect(x, y, width, height)
    return
  }
  // Placed bigger and clipped, no source rectangle: an SVG without a size of its own ignores one.
  const [natural, tall] = [image.naturalWidth || width, image.naturalHeight || height]
  const scale = Math.max(width / natural, height / tall)
  g.save()
  g.beginPath()
  g.rect(x, y, width, height)
  g.clip()
  g.drawImage(image, x + (width - natural * scale) / 2, y + (height - tall * scale) / 2, natural * scale, tall * scale)
  g.restore()
}

/** A record's shine: a conic sweep, or two lighter arcs where the canvas has none (an older Android WebView). */
export function paintShine(g: Canvas, width: number, height: number) {
  if (typeof g.createConicGradient === 'function') {
    const sweep = g.createConicGradient(0, width / 2, height / 2)
    const stops = [RECORD.face, '#4A4A4A', RECORD.face, RECORD.face, '#3C3C3C', RECORD.face, RECORD.face]
    stops.forEach((color, at) => sweep.addColorStop(at / (stops.length - 1), color))
    g.fillStyle = sweep
    g.fillRect(0, 0, width, height)
    return
  }
  g.fillStyle = RECORD.face
  g.fillRect(0, 0, width, height)
  g.strokeStyle = '#2E2E2E'
  g.lineWidth = width * 0.2
  for (const from of [0.9, 1.9]) {
    g.beginPath()
    g.ellipse(width / 2, height / 2, width * 0.34, height * 0.34, 0, from * Math.PI, (from + 0.3) * Math.PI)
    g.stroke()
  }
}

function paintRing(g: Canvas, width: number, height: number, share: number) {
  g.beginPath()
  g.ellipse(width / 2, height / 2, width * share, height * share, 0, 0, Math.PI * 2)
}

/** A black disc, its grooves, in the middle a label (a colour, or a single's own cover) and the hole. */
function paintRecord(g: Canvas, place: Place, label: string, image: HTMLImageElement | null) {
  const { width, height } = place
  paintPlane(g, place, 'round', PLANE_EDGE, () => {
    paintShine(g, width, height)
    g.strokeStyle = '#2E2E2E'
    g.lineWidth = Math.max(1, width * 0.004)
    for (const share of [0.44, 0.39, 0.29]) {
      paintRing(g, width, height, share)
      g.stroke()
    }
    g.save()
    paintRing(g, width, height, 0.5 - RECORD.label)
    g.clip()
    paintCover(g, image, width * RECORD.label, height * RECORD.label, width * (1 - 2 * RECORD.label), height * (1 - 2 * RECORD.label), label)
    g.restore()
    paintRing(g, width, height, 0.5 - RECORD.spindle)
    g.fillStyle = RECORD.face
    g.fill()
  })
}

/** Fills the current path as a lit cell: the colour, glowing. */
function light(g: Canvas, color: string, glow: number) {
  g.shadowColor = color
  g.shadowBlur = glow
  g.fillStyle = color
  g.fill()
  g.shadowBlur = 0
}

/** The meter's columns, the tallest white with its mark, the labels under them. `unit`: a hundredth of the box. */
function paintMeter(g: Canvas, card: RecapCard, width: number, unit: number, lit: string, rtl: boolean) {
  if (!card.meter) return
  const { values, top, labels } = card.meter
  const rows = meterRows(card)
  const rowGap = METER.cellGap * unit
  const cell = ((METER.cells - (rows - 1) * METER.cellGap) / rows) * unit
  const columnGap = METER.columnGap * unit
  const column = (width - (values.length - 1) * columnGap) / values.length
  const side = mirrored(rtl, width)
  const block = (x: number, y: number, height: number) => {
    g.beginPath()
    g.roundRect(x, y, column, height, unit * 0.3)
  }
  g.font = `500 ${unit * 2.4}px ${MONO_FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  values.forEach((value, at) => {
    const x = side.left(at * (column + columnGap), column)
    const count = litCells(value, values[top], rows)
    const own = at === top ? '#FFFFFF' : lit
    for (let row = 0; row < rows; row++) {
      block(x, (rows - 1 - row) * (cell + rowGap), cell)
      if (row < count) light(g, own, unit * 1.4)
      else {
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
  g.textAlign = 'start'
  g.textBaseline = 'top'
}

/** The personality in 12 × 12 dots. */
function paintEmblem(g: Canvas, card: RecapCard, width: number, unit: number, lit: string, rtl: boolean) {
  if (!card.emblem) return
  const gap = EMBLEM_GAP * unit
  const dot = (width - 11 * gap) / 12
  const side = mirrored(rtl, width)
  EMBLEMS[card.emblem].forEach((line, row) =>
    [...line].forEach((mark, column) => {
      g.beginPath()
      g.arc(side.left(column * (dot + gap), dot) + dot / 2, row * (dot + gap) + dot / 2, dot / 2, 0, Math.PI * 2)
      if (mark === '#') light(g, lit, unit * 1.4)
      else {
        g.fillStyle = CELL_OFF
        g.fill()
      }
    }),
  )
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
    g.font = `500 ${unit * 2.2}px ${MONO_FONT}`
    card.tiles?.forEach((month, at) => {
      const x = side.left((at % 4) * (tile + columnGap), tile)
      const y = Math.floor(at / 4) * step
      if (month.track) paintCover(g, images[at], x, y, tile, tile, `${palette.text}1f`)
      else {
        g.strokeStyle = `${palette.text}40`
        g.lineWidth = 2
        g.strokeRect(x, y, tile, tile)
      }
      g.fillStyle = palette.secondText
      // The month starts where its cover does, on the reading side.
      g.fillText((month.label ?? '').toLocaleUpperCase(), rtl ? x + tile : x, y + tile + WALL.gap * unit * 2)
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
      return paintSlab(g, place, unit, (width) => paintEmblem(g, card, width, unit, look.lit, rtl))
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
