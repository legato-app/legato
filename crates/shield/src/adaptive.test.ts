import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Adaptive Sound's measure in live.js (the block between lv:begin and lv:end), with live.js' own `lufs`.
const src = readFileSync(new URL('./live.js', import.meta.url), 'utf8')
const lv = src.slice(src.indexOf('// lv:begin'), src.indexOf('// lv:end'))
const lufsLine = src.split('\n').find((l) => l.includes('const lufs = ')) ?? ''
type State = { elapsed: number; momentary: number; short: number; gated: number; gatedS: number }
const { smooth, gate, lufs, headStart } = new Function(`${lufsLine}; ${lv}; return { smooth, gate, lufs, headStart }`)() as {
  smooth: (g: State, ms: number, span: number) => void
  gate: (g: State, span: number) => void
  lufs: (ms: number) => number
  headStart: (g: State, known: number | null) => boolean
}

const TICK = 1 / 30
/** What Adaptive Sound wants at each tick of a song whose mean square is `at(t)`, to -14 LUFS. */
function wants(at: (t: number) => number, secs: number, known: number | null = null) {
  const g: State = { elapsed: 0, momentary: 0, short: 0, gated: 0, gatedS: 0 }
  headStart(g, known)
  const out: number[] = []
  for (let t = 0; t < secs; t += TICK) {
    smooth(g, at(t), TICK)
    gate(g, TICK)
    out.push(g.gatedS > 0 ? -14 - lufs(g.gated / g.gatedS) : NaN)
  }
  return out
}
// Verses 12 dB under the choruses, 8 s each.
const song = (t: number) => (Math.floor(t / 8) % 2 ? 0.16 : 0.01)

describe('Adaptive Sound (live.js)', () => {
  it('one gain for the song: it hardly moves once the song has started, so verses stay under choruses', () => {
    const w = wants(song, 80).slice(24 / TICK)
    // Following the last 3 s, it swung about 12 dB with each chorus.
    expect(Math.max(...w) - Math.min(...w)).toBeLessThan(1.5)
  })
  it('songs of different loudness both land on the level asked', () => {
    for (const ms of [0.01, 0.16]) expect(wants(() => ms, 20).at(-1)! + lufs(ms)).toBeCloseTo(-14, 1)
  })
  it('silence and quiet passages are not measured', () => {
    const g: State = { elapsed: 0, momentary: 0, short: 0, gated: 0, gatedS: 0 }
    for (let t = 0; t < 10; t += TICK) {
      smooth(g, 0, TICK)
      gate(g, TICK)
    }
    expect(g.gatedS).toBe(0)
    const loud = wants((t) => (t < 20 ? 0.16 : 0.0001), 40).at(-1)!
    expect(loud).toBeCloseTo(-14 - lufs(0.16), 0)
  })
  it('a song whose loudness is known keeps its quiet intro quiet (the head start)', () => {
    // 8 s of an intro 18 dB under the song.
    const intro = (t: number) => (t < 8 ? 0.0025 : 0.16)
    const span = (w: number[]) => Math.max(...w) - Math.min(...w)
    expect(span(wants(intro, 38).filter(Number.isFinite))).toBeGreaterThan(6)
    // The song's own loudness, as a whole play measured it.
    const whole = -14 - wants(intro, 38).at(-1)!
    expect(span(wants(intro, 38, whole))).toBeLessThan(1.5)
  })
  it('a head start counts in the song’s first seconds only, and only a real loudness', () => {
    const g: State = { elapsed: 4, momentary: 0, short: 0, gated: 0, gatedS: 0 }
    expect(headStart(g, -14)).toBe(false)
    expect(headStart({ ...g, elapsed: 0 }, null)).toBe(false)
    expect(headStart({ ...g, elapsed: 0 }, -80)).toBe(false)
    const fresh = { ...g, elapsed: 0 }
    expect(headStart(fresh, -14)).toBe(true)
    expect(lufs(fresh.gated / fresh.gatedS)).toBeCloseTo(-14, 5)
  })
})
