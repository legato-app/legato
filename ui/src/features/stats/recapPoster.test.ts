import { describe, expect, it } from 'vitest'
import { keepPairs, posterSize } from './recapPoster'

describe('recap poster title', () => {
  it('takes the cap, or the box over 0.58 × the longest word', () => {
    expect(posterSize('On repeat', 280)).toBe('min(280px, 28.74cqw, 22.00vh)')
    // One line: twice the height.
    expect(posterSize('Eclectic', 132)).toBe('min(132px, 21.55cqw, 44.00vh)')
  })

  it('shrinks a title of many words until it fits its lines', () => {
    // Two lines: "Everything Is" (13 letters) and "Everything". Three: a word a line.
    expect(posterSize('Everything Is Everything', 280)).toBe('min(280px, 13.26cqw, 22.00vh)')
    expect(posterSize('Everything Is Everything', 280, 3)).toBe('min(280px, 17.24cqw, 14.67vh)')
  })

  it('keeps a duration’s pairs together and counts each as one word', () => {
    const title = keepPairs('412 h 30 min')
    expect(title.split(' ')).toEqual(['412\u00a0h', '30\u00a0min'])
    expect(posterSize(title, 280)).toBe('min(280px, 28.74cqw, 22.00vh)')
    expect([keepPairs('412時間30分'), keepPairs('412 ч 30 мин')]).toEqual(['412時間30分', '412\u00a0ч 30\u00a0мин'])
  })
})
