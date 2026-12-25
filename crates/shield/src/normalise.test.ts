import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Volume normalisation in live.js (the block between lv:begin and lv:end), with live.js' own `lufs`.
const src = readFileSync(new URL('./live.js', import.meta.url), 'utf8')
const lv = src.slice(src.indexOf('// lv:begin'), src.indexOf('// lv:end'))
const lufsLine = src.split('\n').find((l) => l.includes('const lufs = ')) ?? ''
type State = { elapsed: number; momentary: number; short: number; gated: number; gatedS: number; known: number | null; gainDb: number; fresh: boolean; hurry: number }
type Wish = { adaptive: boolean; targetLufs: number; ending: boolean }
const { smooth, gate, newSong, learn, steer, youtubeCut, power, LIMITER_MAKEUP_DB } = new Function(`${lufsLine}; ${lv}; return { smooth, gate, newSong, learn, steer, youtubeCut, power, LIMITER_MAKEUP_DB }`)() as {
  smooth: (g: State, ms: number, span: number) => void
  gate: (g: State, span: number) => void
  newSong: () => Partial<State>
  learn: (g: State, known: number) => void
  steer: (g: State, wish: Wish, own: number, span: number) => void
  youtubeCut: (element: number, app: number, last: number) => number
  power: (l: number) => number
  LIMITER_MAKEUP_DB: number
}

const TICK = 1 / 30
const fresh = () => ({ elapsed: 0, momentary: 0, short: 0, ...newSong() }) as State
const on = (targetLufs = -14): Wish => ({ adaptive: true, targetLufs, ending: false })
/** The gain at each tick of a song as loud as `at(t)` LUFS, its loudness known from `knownAt` s on. */
function gains(at: (t: number) => number, secs: number, { known, knownAt = 0, wish = () => on(), own = 0 }: { known?: number; knownAt?: number; wish?: (t: number) => Wish; own?: number } = {}) {
  const g = fresh()
  const out: number[] = []
  for (let t = 0; t < secs; t += TICK) {
    if (known !== undefined && t >= knownAt) learn(g, known)
    if (t === 0) steer(g, wish(0), own, 0)
    smooth(g, at(t) <= -120 ? 0 : power(at(t)), TICK)
    gate(g, TICK)
    steer(g, wish(t), own, TICK)
    out.push(g.gainDb)
  }
  return out
}
const from = (list: number[], s: number) => list.slice(Math.round(s / TICK))
const span = (list: number[]) => Math.max(...list) - Math.min(...list)
/** The quickest the gain moves over a second, dB. */
const quickest = (list: number[]) => Math.max(...list.slice(30).map((x, i) => Math.abs(x - list[i])))
// 8 s of an intro 18 dB under the song.
const intro = (body: number) => (t: number) => (t < 8 ? body - 18 : body)

describe('Volume normalisation (live.js)', () => {
  it('songs whose loudness is known land on the level from their first moment, and the gain never moves', () => {
    for (const target of [-20, -14, -11])
      for (const loud of [-6, -9, -14, -20]) {
        const list = gains(() => loud, 30, { known: loud, wish: () => on(target) })
        expect(loud + list[0], `${loud} to ${target}`).toBeCloseTo(target, 5)
        expect(span(list)).toBe(0)
      }
  })
  it('a known song keeps its quiet intro quiet, its verses under its choruses', () => {
    expect(span(gains(intro(-9), 60, { known: -9.2 }))).toBe(0)
  })
  it('an unknown song: no move a listener can hear after its first seconds', () => {
    for (const song of [() => -7, () => -14, () => -22, intro(-9), (t: number) => (Math.floor(t / 8) % 2 ? -8 : -20)]) expect(quickest(from(gains(song, 80), 4))).toBeLessThanOrEqual(0.51)
  })
  it('an unknown song: a usual master is within 2.5 dB in 3 s, and a quiet intro is not brought up', () => {
    for (const loud of [-6, -8]) expect(Math.abs(loud + gains(() => loud, 20)[Math.round(3 / TICK)] + 14)).toBeLessThan(1.5)
    for (const loud of [-8, -10, -12, -14]) expect(Math.abs(loud + gains(() => loud, 20)[Math.round(3 / TICK)] + 14)).toBeLessThan(2.5)
    expect(Math.max(...gains(intro(-9), 8))).toBeLessThan(0.5)
  })
  it('a loudness that comes a moment late is reached in the first seconds, later without a jump', () => {
    const soon = gains(() => -7, 12, { known: -7, knownAt: 0.5 })
    expect(soon[Math.round(4 / TICK)]).toBeCloseTo(-7, 1)
    const late = gains(() => -20, 60, { known: -20, knownAt: 10 })
    expect(quickest(from(late, 4))).toBeLessThanOrEqual(0.21)
    expect(late.at(-1)).toBeCloseTo(6, 1)
  })
  it('silence before the music does not use up its first seconds', () => {
    const list = gains((t) => (t < 6 ? -120 : -7), 12)
    expect(list[Math.round(5.9 / TICK)]).toBeCloseTo(-3, 5)
    expect(list[Math.round(9 / TICK)]).toBeLessThan(-4)
  })
  it('off: exactly the element, YouTube turning down included; switched off, back to it in a few seconds', () => {
    const off: Wish = { adaptive: false, targetLufs: -14, ending: false }
    expect(gains(() => -7, 5, { own: -7, wish: () => off }).every((x) => x === -7)).toBe(true)
    const g = fresh()
    learn(g, -20)
    steer(g, on(), 0, 0)
    expect(g.gainDb).toBeCloseTo(6, 5)
    // live.js `apply`: the setting moved.
    g.hurry = 3
    for (let t = 0; t < 3.1; t += TICK) steer(g, off, 0, TICK)
    expect(g.gainDb).toBe(0)
  })
  it('a boost stops at 9 dB (the peak is not known), a cut at 24', () => {
    expect(gains(() => -40, 1, { known: -40 })[0]).toBe(9)
    expect(gains(() => 0, 1, { known: 0, wish: () => on(-30) })[0]).toBe(-24)
  })
  it('the fade out holds a gain still settling', () => {
    const list = gains(() => -20, 40, { wish: (t) => ({ ...on(), ending: t > 20 }) })
    expect(span(from(list, 20.1))).toBe(0)
  })
  it('counts what YouTube takes off once', () => {
    // A -7 LUFS video at the app's volume 80 %: YouTube sets its element 7 dB lower.
    const element = 0.8 * 10 ** (-7 / 20)
    expect(youtubeCut(element, 0.8, 0)).toBeCloseTo(-7, 5)
    // Silent (a fade in's start): the last one stays.
    expect(youtubeCut(0, 0, -7)).toBe(-7)
    // Before: its volume and our gain both, 7 dB under the level.
    expect(-7 + 20 * Math.log10(element) - 7 - 20 * Math.log10(0.8)).toBeCloseTo(-21, 5)
    expect(-7 + gains(() => -7, 1, { known: -7 })[0]).toBeCloseTo(-14, 5)
  })
  it("takes off the limiter's own make-up gain", () => {
    // Web Audio's curve at full scale, threshold -1 dB, ratio 20, then its 0.6 power.
    expect(LIMITER_MAKEUP_DB).toBeCloseTo((1 - 1 / 20) * 0.6, 5)
  })
})
