import { isRtl, lang } from '../../shared/i18n/i18n'
import { LOGO_MARK } from '../../shared/ui/logoMark'
import { hue, type Rgb } from '../player/ambient'
import { wrapText } from '../share/shareCard'
import { RECAP_ASSETS } from './recapAssets'
import { balancedLines, CARD_SIZES, mirrored, PICTURE, rowLists, rowsThatFit, sceneRoom, titleFit, type CardShape, type Foot, type Mirror } from './recapCardLayout'
import { paintCardScene, type CardLook } from './recapCardObjects'
import { rowTitle, type RecapCard, type RecapRow } from './recapCards'
import { cover, picture } from './recapImages'
import type { Pool, RecapPalette } from './recapPalette'
import { keepPairs } from './recapPoster'

/** A card's background, top and bottom: the cover's hue, deep enough for white text (4.5:1 at the top); blue-grey
 *  without a cover or for a grey one. */
export function cardColors(rgb: Rgb | null): [string, string] {
  if (!rgb || Math.max(...rgb) - Math.min(...rgb) < 20) return ['hsl(220 22% 24%)', 'hsl(220 28% 9%)']
  const [h, s] = hue(rgb)
  const sat = Math.round(Math.min(70, Math.max(40, s * 100)))
  return [`hsl(${Math.round(h)} ${sat}% 26%)`, `hsl(${Math.round(h)} ${sat}% 9%)`]
}

/** One line of the current font, cut with an ellipsis. */
const fitLine = (g: CanvasRenderingContext2D, text: string, width: number) => wrapText(text, width, 1, (s) => g.measureText(s).width)[0] ?? ''

/** A square cover, its middle cut out of a video frame. A faint square (`empty`) without one. */
function square(g: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, size: number, radius: number, empty = 'rgba(255, 255, 255, 0.12)') {
  g.save()
  g.beginPath()
  g.roundRect(x, y, size, size, radius)
  g.clip()
  // A square one drawn whole: an SVG without a size of its own (the demo's covers) ignores a source rectangle.
  if (img && img.naturalWidth === img.naturalHeight) g.drawImage(img, x, y, size, size)
  else if (img) {
    const s = Math.min(img.naturalWidth, img.naturalHeight)
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, x, y, size, size)
  } else {
    g.fillStyle = empty
    g.fillRect(x, y, size, size)
  }
  g.restore()
}

/** The card as a 1080 × 1920 picture: shown as it is on screen, saved as PNG. `font`: the theme's family. */
export async function drawCard(card: RecapCard, colors: [string, string], font: string): Promise<HTMLCanvasElement> {
  const { width: W, height: H } = PICTURE.story
  const P = 96
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')
  if (!g) throw new Error('No canvas')
  const bg = g.createLinearGradient(0, 0, 0, H)
  bg.addColorStop(0, colors[0])
  bg.addColorStop(1, colors[1])
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  g.fillStyle = '#fff'
  g.textBaseline = 'top'
  const measure = (s: string) => g.measureText(s).width
  const fit = (s: string, width: number) => fitLine(g, s, width)
  type Block = { text: string; size: number; weight: number; alpha: number; max: number; gap: number }
  const linesOf = (b: Block) => {
    g.font = `${b.weight} ${b.size}px ${font}`
    return wrapText(b.text, W - 2 * P, b.max, measure)
  }
  let y = P
  const text = (b: Block) => {
    const lines = linesOf(b)
    g.globalAlpha = b.alpha
    for (const line of lines) {
      g.fillText(line, P, y)
      y += b.size * 1.2
    }
    g.globalAlpha = 1
    y += b.gap
  }
  const rows = card.rows ?? []
  const figures = card.figures ?? []
  const FIGURE = 180
  const kicker: Block = { text: card.kicker.toLocaleUpperCase(), size: 34, weight: 600, alpha: 0.8, max: 2, gap: 40 }
  const below: Block[] = [
    ...(card.title ? [{ text: card.title, size: card.cover ? 72 : 96, weight: 700, alpha: 1, max: card.cover ? 2 : 3, gap: card.figures?.length && !card.sub ? 56 : 12 }] : []),
    ...(card.sub ? [{ text: card.sub, size: 40, weight: 400, alpha: 0.85, max: 3, gap: 32 }] : []),
  ]
  // Text and numbers alone (time, habits, personality): in the middle of the card.
  if (!card.cover && !rows.length) y = Math.max(P, (H - [kicker, ...below].reduce((h, b) => h + linesOf(b).length * b.size * 1.2 + b.gap, 0) - figures.length * FIGURE) / 2)
  text(kicker)
  if (card.cover) {
    const size = rows.length ? 560 : W - 2 * P
    square(g, await cover(card.cover), P, y, size, 28)
    y += size + 56
  }
  below.forEach(text)
  const rowH = rows.length > 6 ? 104 : 128
  const thumb = rowH - 24
  for (const row of rows) {
    if (y + rowH > H - P - 80) break
    const x = row.track ? P + thumb + 28 : P
    if (row.track) square(g, await cover(row.track), P, y, thumb, 12)
    g.font = `600 40px ${font}`
    const sub = row.sub ?? row.value
    g.fillText(fit(rowTitle(row), W - P - x), x, y + (sub ? 4 : (thumb - 40) / 2))
    if (sub) {
      g.font = `400 32px ${font}`
      g.globalAlpha = 0.75
      g.fillText(fit(sub, W - P - x), x, y + 54)
      g.globalAlpha = 1
    }
    y += rowH
  }
  for (const f of figures) {
    g.font = `700 88px ${font}`
    g.fillText(fit(f.value, W - 2 * P), P, y)
    g.font = `400 36px ${font}`
    g.globalAlpha = 0.75
    g.fillText(fit(f.label, W - 2 * P), P, y + 108)
    g.globalAlpha = 1
    y += FIGURE
  }
  g.font = `700 40px ${font}`
  g.globalAlpha = 0.75
  g.fillText('Legato', P, H - P - 40)
  g.globalAlpha = 1
  return c
}

// The recap story's cards: their words here, their objects in recapCardObjects.ts.

const POSTER_FONT = "'Roboto Variable', Roboto, sans-serif"
const MONO_FONT = "'Geist Mono Variable', ui-monospace, monospace"

interface CardPen {
  g: CanvasRenderingContext2D
  palette: RecapPalette
  sizes: (typeof CARD_SIZES)[CardShape]
  /** The theme's family: every text but the poster title and the monospaced ones. */
  font: string
  /** The reading side: every x below is reckoned left to right and goes through it. */
  side: Mirror
}

function setType({ g, side }: CardPen, weight: number, size: number, family: string, tracking = 0) {
  g.font = `${weight} ${size}px ${family}`
  // Arabic and Hebrew are never tracked: spaced letters come apart.
  g.letterSpacing = `${side.rtl ? 0 : size * tracking}px`
}

/** One pool of light: a disc fading out round its middle. */
function paintPool({ g }: CardPen, { color, alpha }: Pool, x: number, y: number, radius: number) {
  const light = g.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`)
  light.addColorStop(1, `${color}00`)
  g.fillStyle = light
  g.fillRect(0, 0, g.canvas.width, g.canvas.height)
}

/** The flat field, its two pools where the story has them, and the grain over all. */
async function paintField(pen: CardPen) {
  const { g, palette, sizes } = pen
  const { width, height } = g.canvas
  g.fillStyle = palette.field
  g.fillRect(0, 0, width, height)
  paintPool(pen, palette.pools[0], width * 0.85, height * 0.12, sizes.pools[0])
  paintPool(pen, palette.pools[1], width * 0.08, height * 0.9, sizes.pools[1])
  const grain = await picture(RECAP_ASSETS.grain)
  const tiles = grain && g.createPattern(grain, 'repeat')
  if (!tiles) return
  g.fillStyle = tiles
  g.fillRect(0, 0, width, height)
}

/** A paragraph from `top` down, `leading` × `size` a line. Where it ends. */
function paintLines({ g, side }: CardPen, lines: string[], x: number, top: number, size: number, leading: number): number {
  lines.forEach((line, at) => g.fillText(line, side.point(x), top + at * size * leading))
  return top + lines.length * size * leading
}

/** The span, kicker, poster title and line under it. The title shrinks so the whole ends by `limit`. Where it ends. */
function paintCopy(pen: CardPen, card: RecapCard, label: string, limit: number): number {
  const { g, palette, sizes, font, side } = pen
  const { pad, copyWidth, gap } = sizes
  const measure = (s: string) => g.measureText(s).width
  g.fillStyle = palette.secondText
  setType(pen, 500, sizes.span, MONO_FONT, 0.04)
  g.fillText(fitLine(g, label.toLocaleUpperCase(), copyWidth), side.point(pad), pad)

  setType(pen, 700, sizes.kicker, font, 0.08)
  const kickerBottom = paintLines(pen, wrapText(card.kicker.toLocaleUpperCase(), copyWidth, 2, measure), pad, sizes.copyTop, sizes.kicker, 1.33)

  setType(pen, 500, sizes.sub, font)
  const sub = card.sub ? wrapText(card.sub, copyWidth, 3, measure) : []
  const subHeight = sub.length ? gap + sub.length * sizes.sub * 1.36 : 0

  // Durations are the titles of these two.
  const title = card.scene === 'time' || card.scene === 'share' ? keepPairs(card.title) : card.title
  const titleTop = kickerBottom + gap
  // The hour is a sentence: three lines, set smaller.
  const long = card.scene === 'clock'
  const fit = titleFit(title, long ? sizes.longTitleCap : sizes.titleCap, copyWidth, long ? 3 : 2, sizes.sub)
  let { size, lines: most } = fit
  const widestWord = () => Math.max(...title.split(' ').map(measure))
  const wrap = () => (setType(pen, 900, size, POSTER_FONT, -0.04), balancedLines(title, copyWidth, most, measure))
  let lines = wrap()
  // A word wider than reckoned: smaller, whatever the floor (one word can't take more lines).
  while (size > sizes.sub && widestWord() > copyWidth) {
    size *= 0.95
    lines = wrap()
  }
  // Too tall over what the foot holds: smaller down to the floor, then a line less.
  while (titleTop + lines.length * size * 0.9 + subHeight > limit && (size > fit.floor || most > 1)) {
    if (size > fit.floor) size = Math.max(fit.floor, size * 0.95)
    else most--
    lines = wrap()
  }
  g.fillStyle = palette.text
  const titleBottom = paintLines(pen, lines, pad, titleTop, size, 0.9)

  if (!sub.length) return titleBottom
  g.fillStyle = palette.secondText
  setType(pen, 500, sizes.sub, font)
  return paintLines(pen, sub, pad, titleBottom + gap, sizes.sub, 1.36)
}

/** The mark and the name, at the bottom. */
function paintBrand(pen: CardPen) {
  const { g, palette, sizes, font, side } = pen
  const top = g.canvas.height - sizes.pad - sizes.logo
  g.save()
  g.translate(side.left(sizes.pad, sizes.logo), top)
  g.scale(sizes.logo / LOGO_MARK.side, sizes.logo / LOGO_MARK.side)
  g.fillStyle = LOGO_MARK.blue
  g.beginPath()
  g.roundRect(0, 0, LOGO_MARK.side, LOGO_MARK.side, LOGO_MARK.radius)
  g.fill()
  g.fillStyle = LOGO_MARK.ink
  g.fill(new Path2D(LOGO_MARK.path))
  g.restore()
  g.fillStyle = palette.text
  setType(pen, 700, sizes.brand, font)
  g.textBaseline = 'middle'
  g.fillText('Legato', side.point(sizes.pad + sizes.logo * 1.4), top + sizes.logo / 2)
  g.textBaseline = 'top'
}

/** A row: rank, cover (a disc for an artist), up to two lines of name with the line under it, a value at the end. */
async function paintRow(pen: CardPen, row: RecapRow, x: number, top: number, width: number, height: number) {
  const { g, palette, sizes, font, side } = pen
  const middle = top + height / 2
  let left = x
  if (row.rank) {
    g.fillStyle = palette.secondText
    setType(pen, 500, sizes.rowValue, MONO_FONT)
    g.textBaseline = 'middle'
    g.fillText(String(row.rank), side.point(left), middle)
    left += sizes.rowValue + sizes.rowGap
  }
  square(g, await cover(row.track), side.left(left, sizes.rowCover), middle - sizes.rowCover / 2, sizes.rowCover, row.round ? sizes.rowCover / 2 : 9, `${palette.text}1f`)
  left += sizes.rowCover + sizes.rowGap

  let right = x + width
  if (row.value) {
    g.fillStyle = palette.secondText
    setType(pen, 500, sizes.rowValue, MONO_FONT)
    g.textBaseline = 'middle'
    g.textAlign = 'end'
    g.fillText(row.value, side.point(right), middle)
    right -= g.measureText(row.value).width + sizes.rowGap
    g.textAlign = 'start'
  }
  g.textBaseline = 'top'

  // Two lines before a name is cut; smaller then when a line stands under them, so rows don't touch. A low row has no
  // room for both: its name stays on one line.
  let nameSize = sizes.rowName
  const nameLines = row.sub && height < sizes.row ? 1 : 2
  const wrap = () => (setType(pen, 700, nameSize, font), wrapText(row.title, right - left, nameLines, (s) => g.measureText(s).width))
  let name = wrap()
  if (name.length > 1 && row.sub) {
    nameSize *= 0.85
    name = wrap()
  }
  // The line under a one-line name may take two.
  setType(pen, 500, sizes.rowLine, font)
  const sub = row.sub ? wrapText(row.sub, right - left, name.length > 1 || nameLines === 1 ? 1 : 2, (s) => g.measureText(s).width) : []
  const wordsHeight = name.length * nameSize * 1.15 + sub.length * sizes.rowLine * 1.25
  setType(pen, 700, nameSize, font)
  g.fillStyle = palette.text
  const nameBottom = paintLines(pen, name, left, middle - wordsHeight / 2, nameSize, 1.15)
  setType(pen, 500, sizes.rowLine, font)
  g.fillStyle = palette.secondText
  paintLines(pen, sub, left, nameBottom + sizes.rowLine * 0.12, sizes.rowLine, 1.25)
}

/** The numbers side by side, each over what it counts. */
function paintFigures(pen: CardPen, figures: NonNullable<RecapCard['figures']>, top: number) {
  const { g, palette, sizes, font, side } = pen
  const room = (g.canvas.width - 2 * sizes.pad - (figures.length - 1) * sizes.figureGap) / figures.length
  let x = sizes.pad
  for (const figure of figures) {
    g.fillStyle = palette.text
    setType(pen, 700, sizes.figure, font)
    const value = fitLine(g, figure.value, room)
    g.fillText(value, side.point(x), top)
    const valueWidth = g.measureText(value).width
    g.fillStyle = palette.secondText
    setType(pen, 500, sizes.figureLabel, font)
    const label = fitLine(g, figure.label, room)
    g.fillText(label, side.point(x), top + sizes.figure * 1.2)
    x += Math.max(valueWidth, g.measureText(label).width) + sizes.figureGap
  }
  return x - sizes.figureGap
}

/**
 * Rows and figures, standing on `bottom`: only as many rows as fit under `top`, never a cut one. Where they start and
 * how far right they reach.
 */
async function paintFoot(pen: CardPen, card: RecapCard, top: number, bottom: number): Promise<Foot> {
  const { g, sizes } = pen
  const taken: Foot = { top: bottom, right: sizes.pad }
  let foot = bottom
  if (card.figures) {
    foot -= sizes.figure * 1.2 + sizes.figureLabel * 1.3
    taken.top = foot
    taken.right = paintFigures(pen, card.figures, foot)
    foot -= sizes.footGap
  }
  const lists = rowLists(card.rows ?? [])
  if (!lists.length) return taken
  const columns = Math.min(sizes.listColumns, lists.length)
  const stacked = lists.length / columns
  const rowHeight = stacked > 1 ? sizes.stackedRow : sizes.row
  const each = rowsThatFit(top + sizes.gap, foot, rowHeight * stacked, sizes.rows)
  const full = g.canvas.width - 2 * sizes.pad
  // Side by side, the ranked list is the wider: its rows hold a rank and a value too.
  const widths = columns === 2 ? [(full - sizes.rowGap) * 0.58, (full - sizes.rowGap) * 0.42] : [sizes.listWidth]
  for (const [at, list] of lists.entries()) {
    const column = at % columns
    const x = sizes.pad + (column ? widths[0] + sizes.rowGap : 0)
    // The first of two stacked lists stands over the second.
    const under = columns === 1 ? lists.slice(at + 1).reduce((rows, next) => rows + Math.min(each, next.length), 0) : 0
    const shown = list.slice(0, each)
    const listTop = foot - (under + shown.length) * rowHeight
    if (shown.length) {
      taken.top = Math.min(taken.top, listTop)
      taken.right = Math.max(taken.right, x + widths[column])
    }
    for (const [place, row] of shown.entries()) await paintRow(pen, row, x, listTop + place * rowHeight, widths[column], rowHeight)
  }
  return taken
}

/**
 * A slide of the story as a card to share, in one of the two shapes: the field, its words at the top, rows and figures
 * at the foot, the mark, and its objects where the words leave room. `label`: "Your 2026 in music"; `font`: the
 * theme's family.
 */
export async function drawStoryCard(card: RecapCard, look: CardLook, shape: CardShape, font: string, label: string): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, PICTURE[shape])
  const g = canvas.getContext('2d')
  if (!g) throw new Error('No canvas')
  const side = mirrored(isRtl(lang()), canvas.width)
  g.direction = side.rtl ? 'rtl' : 'ltr'
  const pen: CardPen = { g, palette: look.palette, sizes: CARD_SIZES[shape], font, side }
  const { sizes } = pen
  await Promise.all([document.fonts.load(`900 100px ${POSTER_FONT}`), document.fonts.load(`500 28px ${MONO_FONT}`), document.fonts.load(`700 36px ${font}`)])
  await paintField(pen)
  g.textAlign = 'start'
  g.textBaseline = 'top'
  const footBottom = canvas.height - sizes.pad - sizes.logo - sizes.footGap
  // What the title must leave under it: the figures, or two rows.
  const kept = card.figures ? sizes.figure * 1.2 + sizes.figureLabel * 1.3 + sizes.gap : card.rows?.length ? 2 * sizes.row + sizes.gap : 0
  const copyBottom = paintCopy(pen, card, label, footBottom - kept)
  paintBrand(pen)
  const foot = await paintFoot(pen, card, copyBottom, footBottom)
  const room = sceneRoom(shape, copyBottom, foot)
  await paintCardScene(g, card, { ...room, x: side.left(room.x, room.width) }, look, side.rtl)
  return canvas
}
