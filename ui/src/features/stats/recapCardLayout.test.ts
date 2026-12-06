import { describe, expect, it } from 'vitest'
import { balancedLines, CARD_SIZES, PICTURE, rowLists, rowsHeight, rowsShown, rowsThatFit, titleFit } from './recapCardLayout'
import { keepPairs } from './recapPoster'

/** Every letter 10 px wide. */
const measure = (s: string) => s.length * 10

describe('recap card layout', () => {
  it('gives each shape the rows that stand over its foot, three at most', () => {
    const footTop = (shape: 'story' | 'square', height: number) => height - CARD_SIZES[shape].pad - CARD_SIZES[shape].logo - CARD_SIZES[shape].footGap
    // Under a two-line title: a story has room to spare, a square holds two rows; under a one-line title, three.
    expect(rowsThatFit(690, footTop('story', 1920), CARD_SIZES.story.row, CARD_SIZES.story.rows)).toBe(3)
    expect(rowsThatFit(645, footTop('square', 1080), CARD_SIZES.square.row, CARD_SIZES.square.rows)).toBe(2)
    expect(rowsThatFit(480, footTop('square', 1080), CARD_SIZES.square.row, CARD_SIZES.square.rows)).toBe(3)
    expect(rowsThatFit(900, 800, 116, 3)).toBe(0)
  })

  it('parts the profile’s artists from its playlists', () => {
    expect(rowLists([{ title: 'A', rank: 1 }, { title: 'List' }]).map((list) => list.length)).toEqual([1, 1])
    expect(rowLists([{ title: 'Song' }, { title: 'Other' }])).toHaveLength(1)
  })

  it('serves the artists first, in whole rows', () => {
    // One under the other, room for six: the five artists, then one playlist.
    expect(rowsShown([5, 3], false, 0, 640, 100, Infinity)).toEqual([5, 1])
    expect(rowsShown([5, 3], false, 0, 480, 100, Infinity)).toEqual([4, 0])
    // Side by side, each list has the height to itself.
    expect(rowsShown([5, 3], true, 0, 450, 88, Infinity)).toEqual([5, 3])
    // Another card's list keeps its three.
    expect(rowsShown([4], false, 0, 900, 128, 3)).toEqual([3])
  })

  it('holds five artists and three playlists on the profile card, over a one-line title', () => {
    for (const shape of ['story', 'square'] as const) {
      const { pad, logo, footGap, gap, copyTop, kicker, sub, profileRow, profileObjects, listColumns } = CARD_SIZES[shape]
      const rows = rowsHeight([5, 3], listColumns === 2, profileRow)
      // The shortest words: the kicker, a title at its smallest, one line under it.
      const words = copyTop + kicker * 1.33 + gap + sub * 1.8 * 0.9 + gap + sub * 1.36
      expect(words + gap + rows + profileObjects).toBeLessThan(PICTURE[shape].height - pad - logo - footGap)
    }
  })

  it('never breaks a duration inside a pair', () => {
    expect(balancedLines(keepPairs('412 h 30 min'), 80, 2, measure)).toEqual(['412\u00a0h', '30\u00a0min'])
  })

  it('evens out the lines', () => {
    // Greedy would leave "Out" alone under "Pier Lights Right".
    expect(balancedLines('Pier Lights Right Out', 180, 2, measure)).toEqual(['Pier Lights', 'Right Out'])
    expect(balancedLines('Terminus', 180, 2, measure)).toEqual(['Terminus'])
  })

  it('sizes the title to its cap, or to its box over the longest line', () => {
    expect(titleFit('2026', 256, 888, 2, 42)).toMatchObject({ size: 256, lines: 2 })
    expect(titleFit('Everything Is Everything', 190, 540, 2, 30).size).toBeCloseTo(540 / (0.58 * 13))
  })

  it('gives a very long name more lines before it reads like body text', () => {
    const long = 'The Extraordinarily Long-Winded Orchestra of Northern Harbours and Their Friends'
    const { size, lines, floor } = titleFit(long, 256, 888, 2, 42)
    expect(lines).toBe(4)
    expect(size).toBeGreaterThanOrEqual(floor)
  })
})
