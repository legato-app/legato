// The recap story's cards: their words here, their objects in recapCardObjects.ts.
import { isRtl, lang } from '../../shared/i18n/i18n'
import { initialsOf } from '../../shared/format'
import { LOGO_MARK } from '../../shared/ui/logoMark'
import { wrapText } from '../share/shareCard'
import { RECAP_ASSETS } from './recapAssets'
import { balancedLines, CARD_SIZES, markBox, mirrored, PICTURE, rowLists, rowsHeight, rowsShown, sceneRoom, titleFit, type CardShape, type Foot, type Mirror } from './recapCardLayout'
import { MONO_FONT, paintCardScene, type CardLook } from './recapCardObjects'
import type { RecapCard, RecapRow } from './recapCards'
import { cover, paintCover, picture } from './recapImages'
import type { Pool, RecapPalette } from './recapPalette'
import { keepPairs } from './recapPoster'

/** One line of the current font, cut with an ellipsis. */
const fitLine = (g: CanvasRenderingContext2D, text: string, width: number) => wrapText(text, width, 1, (s) => g.measureText(s).width)[0] ?? ''

/** A square cover with round corners, its middle cut out of a video frame. A faint square (`empty`) without one. */
function square(g: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, size: number, radius: number, empty: string) {
  g.save()
  g.beginPath()
  g.roundRect(x, y, size, size, radius)
  g.clip()
  paintCover(g, img, x, y, size, size, empty)
  g.restore()
}

const POSTER_FONT = "'Roboto Variable', Roboto, sans-serif"

interface CardPen {
  g: CanvasRenderingContext2D
  palette: RecapPalette
  shape: CardShape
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
function paintPool({ g, shape }: CardPen, { color, alpha }: Pool, x: number, y: number, radius: number) {
  const light = g.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`)
  light.addColorStop(1, `${color}00`)
  g.fillStyle = light
  g.fillRect(0, 0, PICTURE[shape].width, PICTURE[shape].height)
}

/** The flat field, its two pools where the story has them, and the grain over all. */
async function paintField(pen: CardPen) {
  const { g, palette, sizes, shape } = pen
  const { width, height } = PICTURE[shape]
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

/** The mark and the name, at the bottom. The mark in one colour: a card's ground may be any hue, the sky blue's too. */
function paintBrand(pen: CardPen) {
  const { g, palette, sizes, font, side } = pen
  const { top } = markBox(pen.shape)
  const { width, height, standing, lying } = LOGO_MARK.master
  const scale = sizes.logo / height
  g.save()
  g.translate(side.left(sizes.pad, width * scale), top)
  g.scale(scale, scale)
  g.fillStyle = palette.text
  g.fill(new Path2D(standing))
  g.fill(new Path2D(lying))
  g.restore()
  g.fillStyle = palette.text
  setType(pen, 700, sizes.brand, font)
  g.textBaseline = 'middle'
  g.fillText('Legato', side.point(sizes.pad + sizes.logo * 1.1), top + sizes.logo / 2)
  g.textBaseline = 'top'
}

/** Small lines in the margin under the mark, where no object reaches: the check, the Last.fm address. */
function paintNotes(pen: CardPen, notes: string[]) {
  const { g, palette, sizes, font, side, shape } = pen
  const { width, height } = PICTURE[shape]
  const line = sizes.note * 1.3
  setType(pen, 500, sizes.note, font)
  g.fillStyle = palette.secondText
  const top = height - sizes.pad + (sizes.pad - notes.length * line) / 2
  notes.forEach((note, at) => g.fillText(fitLine(g, note, width - 2 * sizes.pad), side.point(sizes.pad), top + at * line))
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
  const image = await cover(row.track)
  // A low row has a smaller cover, so two never touch.
  const coverSize = Math.min(sizes.rowCover, height - 16)
  const coverLeft = side.left(left, coverSize)
  square(g, image, coverLeft, middle - coverSize / 2, coverSize, row.round ? coverSize / 2 : 9, `${palette.text}1f`)
  // Without a picture, the letters the story shows in its place (Cover).
  if (!image) {
    g.fillStyle = palette.secondText
    setType(pen, 500, coverSize * 0.3, MONO_FONT)
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(initialsOf(row.title), coverLeft + coverSize / 2, middle)
    g.textAlign = 'start'
  }
  left += coverSize + sizes.rowGap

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
  const room = (PICTURE[pen.shape].width - 2 * sizes.pad - (figures.length - 1) * sizes.figureGap) / figures.length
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
  const { sizes } = pen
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
  const profile = card.scene === 'share'
  const rowHeight = profile ? sizes.profileRow : sizes.row
  const counts = rowsShown(lists.map((list) => list.length), columns === 2, top + sizes.gap, foot, rowHeight, profile ? Infinity : sizes.rows)
  const full = PICTURE[pen.shape].width - 2 * sizes.pad
  // Side by side, the ranked list is the wider: its rows hold a rank and a value too.
  const widths = columns === 2 ? [(full - sizes.rowGap) * 0.58, (full - sizes.rowGap) * 0.42] : [sizes.listWidth]
  for (const [at, list] of lists.entries()) {
    const column = at % columns
    const x = sizes.pad + (column ? widths[0] + sizes.rowGap : 0)
    // The first of two stacked lists stands over the second.
    const under = columns === 1 ? counts.slice(at + 1).reduce((sum, count) => sum + count, 0) : 0
    const shown = list.slice(0, counts[at])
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
 * theme's family. `width`: a smaller picture of the same card (the end slide's strip), drawn at that size. `notes`:
 * the small lines under the mark, at most two.
 */
export async function drawStoryCard(card: RecapCard, look: CardLook, shape: CardShape, font: string, label: string, width: number = PICTURE[shape].width, notes: string[] = []): Promise<HTMLCanvasElement> {
  const full = PICTURE[shape]
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round((width * full.height) / full.width)
  const g = canvas.getContext('2d')
  if (!g) throw new Error('No canvas')
  g.scale(width / full.width, width / full.width)
  const side = mirrored(isRtl(lang()), full.width)
  g.direction = side.rtl ? 'rtl' : 'ltr'
  const pen: CardPen = { g, palette: look.palette, shape, sizes: CARD_SIZES[shape], font, side }
  const { sizes } = pen
  await Promise.all([document.fonts.load(`900 100px ${POSTER_FONT}`), document.fonts.load(`500 28px ${MONO_FONT}`), document.fonts.load(`700 36px ${font}`)])
  await paintField(pen)
  g.textAlign = 'start'
  g.textBaseline = 'top'
  const footBottom = full.height - sizes.pad - sizes.logo - sizes.footGap
  // What the title must leave under it: the figures, or two rows; the profile card, all its rows and its sleeves.
  const lists = rowLists(card.rows ?? [])
  const listsHeight = card.scene === 'share' ? rowsHeight(lists.map((list) => list.length), sizes.listColumns === 2, sizes.profileRow) + sizes.profileObjects : 2 * sizes.row
  const kept = card.figures ? sizes.figure * 1.2 + sizes.figureLabel * 1.3 + sizes.gap : lists.length ? listsHeight + sizes.gap : 0
  const copyBottom = paintCopy(pen, card, label, footBottom - kept)
  paintBrand(pen)
  paintNotes(pen, notes)
  const foot = await paintFoot(pen, card, copyBottom, footBottom)
  await paintCardScene(g, card, sceneRoom(shape, copyBottom, foot, side), look, side.rtl)
  return canvas
}
