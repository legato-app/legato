import { describe, expect, it } from 'vitest'
import { DEFAULTS, moveHome, pickTheme, placeHome, PRESETS, sanitize, sanitizeTheme, type HomeSection, type Settings } from './theme'

/** What v12 saved for a Home nobody touched (a file of that version, kept as it was written). */
const V12 = '{"defaultsVersion":12,"theme":"modern","homeSections":[{"id":"quick","on":true},{"id":"week","on":true},{"id":"mixes","on":true},{"id":"recent","on":true},{"id":"playlists","on":true},{"id":"youtube","on":true},{"id":"releases","on":false},{"id":"added","on":true}]}'
const saved = (): { homeSections: HomeSection[] } => JSON.parse(V12)
const week = ({ homeSections }: Pick<Settings, 'homeSections'>) => homeSections.find((section) => section.id === 'week')!.on
const withWeek = (list: HomeSection[], on: boolean) => list.map((section) => (section.id === 'week' ? { ...section, on } : section))
/** Written to disk and read at the next launch. */
const relaunched = (settings: unknown) => sanitize(JSON.parse(JSON.stringify(settings)))

describe('your week leaves Home for Stats (v13)', () => {
  it('once, on a Home still as v12 drew it; on a new install too', () => {
    expect(sanitize(saved()).homeSections).toEqual(DEFAULTS.homeSections)
    expect(week(sanitize(saved()))).toBe(false)
    expect(week(sanitize(null))).toBe(false)
    expect(week(sanitize({}))).toBe(false)
  })

  it('never on a Home the user arranged: a section moved, hidden or turned on', () => {
    const { homeSections } = saved()
    const arranged = [
      moveHome(homeSections, 'mixes', 1),
      placeHome(homeSections, 'week', homeSections.length),
      homeSections.map((section) => (section.id === 'recent' ? { ...section, on: false } : section)),
      homeSections.map((section) => (section.id === 'releases' ? { ...section, on: true } : section)),
      withWeek(homeSections, false),
    ]
    for (const own of arranged) expect(sanitize({ ...saved(), homeSections: own }).homeSections).toEqual(own)
  })

  it('never under a theme that arranges Home, nor with Stats hidden from the sidebar', () => {
    const { homeSections } = saved()
    const ordered = sanitizeTheme({ ...PRESETS[0], id: 'custom:look', look: { homeSections } })!
    const chips = sanitizeTheme({ ...PRESETS[0], id: 'custom:layout', layout: { v: 1, pages: { home: { order: ['sections', 'chips'] } } } })!
    expect(chips.layout?.pages?.home).toBeDefined()
    for (const theme of [ordered, chips]) {
      expect(sanitize({ ...saved(), theme: theme.id, customThemes: [theme] }).homeSections).toEqual(homeSections)
      // Another theme in use: this one arranges nothing here.
      expect(week(sanitize({ ...saved(), customThemes: [theme] }))).toBe(false)
    }
    expect(sanitize({ ...saved(), hiddenNav: ['stats'] }).homeSections).toEqual(homeSections)
  })

  it('put back with Customize Home, it stays: relaunched, or its settings brought to a v12 and back', () => {
    const stepped = sanitize(saved())
    const back = sanitize({ ...stepped, homeSections: withWeek(stepped.homeSections, true) })
    expect(week(back)).toBe(true)
    expect(relaunched(relaunched(back)).homeSections).toEqual(back.homeSections)
    // A v12 rewrites its own version and keeps the order it reads; updated, it runs the step on what it holds.
    expect(sanitize({ ...back, defaultsVersion: 12 }).homeSections).toEqual(back.homeSections)
  })

  it('a v12’s default Home that a sync brings to a v13 is left as it came', () => {
    // Sync Mode writes the sections, never the version (`LOCAL_SETTINGS` in syncmode.rs).
    const merged = { ...sanitize(saved()), homeSections: saved().homeSections }
    expect(relaunched(merged).homeSections).toEqual(saved().homeSections)
  })

  it('a theme shared by a v12, its default Home in its look, shows that Home when picked', () => {
    const shared = sanitizeTheme({ ...PRESETS[0], id: 'custom:shared', look: { homeSections: saved().homeSections } })!
    const settings = sanitize({ ...sanitize(saved()), customThemes: [shared] })
    expect(week(relaunched({ ...settings, ...pickTheme(shared, settings) }))).toBe(true)
  })
})
