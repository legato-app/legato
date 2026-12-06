import { describe, expect, it, vi } from 'vitest'
import { CARD_SIZES, markBox, mirrored, PICTURE, sceneRoom, type CardShape, type Foot, rowsHeight } from './recapCardLayout'
import { paintEmblem, paintMeter, paintShine } from './recapCardObjects'
import type { RecapCard, RecapScene } from './recapCards'
import { EMBLEMS } from './story/emblems'
import { boxInRoom, CARD_PARTS, drawnBounds, EMBLEM_GAP, GROUND, hasGround, partBox, SCENES } from './story/scenes'

/** The ten cards' scenes: every slide but the opening. */
const CARDS: RecapScene[] = ['time', 'day', 'artist', 'songs', 'album', 'months', 'clock', 'discoveries', 'personality', 'share']

interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

const overlap = (one: Edges, other: Edges) => one.left < other.right - 0.5 && other.left < one.right - 0.5 && one.top < other.bottom - 0.5 && other.top < one.bottom - 0.5

/** What a card's scene really covers, in the picture's pixels, with its words ending at `copyBottom` over `foot`. */
function objectsOf(scene: RecapScene, shape: CardShape, copyBottom: number, foot: Foot, rtl: boolean): Edges[] {
  const parts = CARD_PARTS[scene]
  const { x, y, side } = boxInRoom(parts, sceneRoom(shape, copyBottom, foot, mirrored(rtl, PICTURE[shape].width)))
  const ground = { left: GROUND.inset, top: 1 - GROUND.height, right: 1 - GROUND.inset, bottom: 1 }
  const all = [...(hasGround(parts) ? [ground] : []), ...parts.map(drawnBounds)]
  return all.map((bounds) => ({ left: x + bounds.left * side, top: y + bounds.top * side, right: x + bounds.right * side, bottom: y + bounds.bottom * side }))
}

/** Where a card's words are drawn: the copy, the foot's rows and figures, the mark. */
function wordsOf(shape: CardShape, copyBottom: number, foot: Foot, rtl: boolean): Edges[] {
  const { pad, copyWidth } = CARD_SIZES[shape]
  const { width, height } = PICTURE[shape]
  const side = mirrored(rtl, width)
  const places = [
    { left: pad, top: pad, right: pad + copyWidth, bottom: copyBottom },
    { left: pad, top: foot.top, right: foot.right, bottom: height - pad },
    markBox(shape),
  ]
  return places.map((place) => {
    const left = side.left(place.left, place.right - place.left)
    return { ...place, left, right: left + place.right - place.left }
  })
}

/** A foot with the mark alone, with figures running past a square's column, with a list of three, and with the
 *  profile's two lists side by side, five rows high. */
function feetOf(shape: CardShape): Foot[] {
  const { pad, copyWidth, listWidth, logo, footGap, row, profileRow, listColumns } = CARD_SIZES[shape]
  const { width, height } = PICTURE[shape]
  const bottom = height - pad - logo - footGap
  return [
    { top: bottom, right: pad },
    { top: bottom - 120, right: pad + copyWidth + 160 },
    { top: bottom - 3 * row, right: pad + listWidth },
    { top: bottom - 3 * row, right: width - pad },
    { top: bottom - rowsHeight([5, 3], listColumns === 2, profileRow), right: width - pad },
  ]
}

describe('recap card objects', () => {
  it('has a scene for every card', () => {
    for (const scene of CARDS) expect(CARD_PARTS[scene].length).toBeGreaterThan(0)
    // The profile card shows sleeves, not itself.
    expect(CARD_PARTS.share.map((part) => part.kind)).not.toContain('card')
  })

  it('keeps every card’s scene off its copy and its foot, inside the frame, both shapes and reading sides', () => {
    const faults: string[] = []
    for (const shape of ['story', 'square'] as CardShape[])
      for (const foot of feetOf(shape))
        for (const copyBottom of [480, 700])
          for (const rtl of [false, true])
            for (const scene of CARDS)
              for (const object of objectsOf(scene, shape, copyBottom, foot, rtl)) {
                const { width, height } = PICTURE[shape]
                const said = `${shape} ${scene} ${copyBottom} ${rtl ? 'rtl' : 'ltr'}`
                if (object.left < 0 || object.top < 0 || object.right > width || object.bottom > height) faults.push(`${said}: out of the frame`)
                if (wordsOf(shape, copyBottom, foot, rtl).some((words) => overlap(object, words))) faults.push(`${said}: on the words`)
              }
    expect(faults).toEqual([])
  })

  it('mirrors a card’s places right to left, and leaves them left to right', () => {
    const [rightToLeft, leftToRight] = [mirrored(true, 1080), mirrored(false, 1080)]
    expect([rightToLeft.point(96), rightToLeft.left(96, 200)]).toEqual([984, 784])
    expect([leftToRight.point(96), leftToRight.left(96, 200)]).toEqual([96, 96])
  })

  /** A canvas that notes where each circle and cell goes, and how many fills glow. */
  const noting = () => {
    const arcs: number[] = []
    const glows: string[] = []
    const g = { shadowBlur: 0, fillStyle: '', getTransform: () => ({ a: 1 }), arc: (x: number) => arcs.push(x), roundRect: () => {}, beginPath: () => {}, moveTo: () => {}, fillRect: () => {}, fillText: () => {}, fill: () => g.shadowBlur && glows.push(g.fillStyle) }
    return { g: g as unknown as CanvasRenderingContext2D, arcs, glows }
  }
  const card = (more: Partial<RecapCard>): RecapCard => ({ id: 'one', scene: 'clock', kicker: '', title: '', ...more })

  it('draws an emblem’s dots left to right, whatever the language, in one glow', () => {
    const { g, arcs, glows } = noting()
    paintEmblem(g, card({ emblem: 'explorer' }), 300, 3, '#abcdef')
    const gap = EMBLEM_GAP * 3
    const dot = (300 - 11 * gap) / 12
    // The unlit dots first, then the lit ones, each where its column in the table is.
    const places = (on: boolean) => EMBLEMS.explorer.flatMap((line) => [...line].flatMap((mark, column) => ((mark === '#') === on ? [column * (dot + gap) + dot / 2] : [])))
    expect(arcs).toEqual([...places(false), ...places(true)])
    expect(glows).toEqual(['#abcdef'])
  })

  it('lights a meter with one glow for each colour', () => {
    const { g, glows } = noting()
    paintMeter(g, card({ meter: { values: [3, 9, 5], top: 1, topName: '', labels: ['', '', ''] } }), 300, 3, '#abcdef', false)
    expect(glows.sort()).toEqual(['#FFFFFF', '#abcdef'])
  })

  it('stands a card’s wall without titles or ground, so it is shorter than the slide’s', () => {
    expect(partBox(CARD_PARTS.months[0]).height).toBeLessThan(partBox(SCENES.months[0]).height)
    expect(hasGround(CARD_PARTS.months)).toBe(false)
    expect(hasGround(SCENES.months)).toBe(true)
  })

  /** A canvas that only notes what is asked of it. */
  const canvas = (conic: boolean) => {
    const calls: string[] = []
    const note = (name: string) => vi.fn(() => calls.push(name))
    const g = { fillRect: note('fillRect'), beginPath: note('beginPath'), ellipse: note('ellipse'), stroke: note('stroke'), createConicGradient: conic ? vi.fn(() => (calls.push('conic'), { addColorStop: () => {} })) : undefined }
    paintShine(g as unknown as CanvasRenderingContext2D, 100, 120)
    return calls
  }

  it('sweeps a record’s shine, and draws two arcs where the canvas has no conic gradient', () => {
    expect(canvas(true)).toContain('conic')
    expect(canvas(false).filter((call) => call === 'stroke')).toHaveLength(2)
  })
})
