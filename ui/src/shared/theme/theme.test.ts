import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FIELD } from '../ui/Field'
import { barFill } from '../ui/controls'
import { contrast, contrastReport, duplicateTheme, coverGlow, cssVars, DEFAULTS, glowVars, HIDEABLE_PARTS, HOME_SECTIONS, lookOf, MAX_THEME_SCRIPT, MAX_THEME_SCRIPT_CODE, mix, moveHome, placeHome, onAccentFor, paletteFrom, pickTheme, PRESETS, resolveTheme, sanitize, sanitizeHome, sanitizeTheme, importedTheme, themeWithNewCode, withKeptScripts, trackOf } from './theme'
import { PAGE_PARTS } from './layout'

describe('sanitize', () => {
  it('falls back to defaults on junk', () => {
    expect(sanitize(null)).toEqual(DEFAULTS)
    expect(sanitize({ theme: 'nope', covers: 'hexagon', zoom: 'big', columns: ['album', 'evil', 'album'] })).toEqual({ ...DEFAULTS, columns: ['album'] })
    expect(sanitize({ theme: 'papier' }).theme).toBe('paper')
  })

  it("defaults to Windows' light or dark with the theme's accent, keeps the Windows accent when picked", () => {
    expect(DEFAULTS).toMatchObject({ theme: 'system', accent: null })
    expect(sanitize({ accent: null }).accent).toBeNull()
    expect(sanitize({ accent: 'system', defaultsVersion: 8 }).accent).toBe('system')
    expect(sanitize({ accent: 'red' }).accent).toBeNull()
  })

  it('clamps zoom and keeps valid values', () => {
    const s = sanitize({ theme: 'studio', accent: '#2f6feb', zoom: 300, density: 'compact', readout: false })
    expect(s).toMatchObject({ theme: 'studio', accent: '#2F6FEB', zoom: 125, density: 'compact', readout: false })
  })

  it('keeps the hidden parts it knows: ones a theme may hide too', () => {
    expect(sanitize({ hiddenParts: ['next', 'title', 'from', 'next'] }).hiddenParts).toEqual(['from', 'next'])
    expect(sanitize({ hiddenParts: 'next' }).hiddenParts).toEqual([])
    const hideable = PAGE_PARTS.nowPlaying.filter((part) => !('fixed' in part)).map((part) => part.id)
    for (const id of HIDEABLE_PARTS) expect(hideable).toContain(id)
  })

  it('keeps custom themes only with full palette', () => {
    const good = { ...PRESETS[1], id: 'custom-night', name: 'Yellow night', accent: '#F2B705' }
    const s = sanitize({ theme: 'custom-night', customThemes: [good, { ...good, bg: 'red' }] })
    expect(s.customThemes).toHaveLength(1)
    expect(s.theme).toBe('custom-night')
    expect(sanitizeTheme({ ...good, id: '../etc' })?.id).toMatch(/^custom-/)
  })
})

describe('duplicateTheme', () => {
  it('a clean copy: the preset’s own parts only, a new id every time, even within one millisecond', () => {
    const pastel = PRESETS.find((t) => t.id === 'pastel')!
    const a = duplicateTheme(pastel, 'Pastel custom')!
    const b = duplicateTheme(pastel, 'Pastel custom', { radius: 'sharp' })!
    expect(a.id).not.toBe(b.id)
    expect(a.id).not.toBe(pastel.id)
    expect([a.css, a.background, a.radius, b.radius, a.accent]).toEqual([undefined, undefined, 'round', 'sharp', pastel.accent])
    expect(duplicateTheme(PRESETS.find((t) => t.id === 'terminal')!, 'T')!.css).toContain('monospace')
  })
})

describe('contrast', () => {
  it('matches WCAG reference values', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21)
    expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 1)
  })

  it('every preset passes AA for readable text', () => {
    for (const t of PRESETS) expect(contrastReport(t).filter((c) => !c.ok), t.id).toEqual([])
  })

  it('draws the edge of fields and outlined buttons at 3:1 on every ground of every theme', () => {
    const styles = readFileSync(join(__dirname, '../../styles.css'), 'utf8')
    const share = Number(styles.match(/--color-edge: color-mix\(in srgb, var\(--ink-3\) (\d+)%/)?.[1]) / 100
    for (const t of PRESETS) for (const ground of [t.bg, t.panel, t.raised]) expect(contrast(mix(t.bg, t.ink3, share), ground), `${t.id} on ${ground}`).toBeGreaterThanOrEqual(3)
  })

  it('draws the empty part of a bar at 3:1 on every ground of every theme, and the filled part at 3:1 on it', () => {
    for (const t of PRESETS) {
      const track = trackOf(t)
      for (const ground of [t.bg, t.panel, t.raised, t.recess]) expect(contrast(track, ground), `${t.id} on ${ground}`).toBeGreaterThanOrEqual(3)
      expect(contrast(t.ink, track), t.id).toBeGreaterThanOrEqual(3)
    }
    // A line that is already seen both ways stays the theme's own.
    const strong = PRESETS.find((t) => t.id === 'high-contrast')!
    expect(trackOf(strong)).toBe(strong.line)
    // A theme of one's own whose text is too pale for both: still two parts one can tell apart, each as seen as can be.
    const pale = { ...PRESETS[0], ink: '#8A8A8A' }
    expect(contrast(pale.ink, trackOf(pale))).toBeGreaterThan(1.5)
    expect(contrast(trackOf(pale), pale.recess)).toBeGreaterThan(1.5)
  })

  it('has the bars drawn in it from the first frame, before the settings are read', () => {
    const styles = readFileSync(join(__dirname, '../../styles.css'), 'utf8')
    const first = [...styles.matchAll(/--track: (#\w{6});/g)].map((m) => m[1].toUpperCase())
    expect(first).toEqual(['modern', 'modern-dark'].map((id) => trackOf(PRESETS.find((t) => t.id === id)!)))
    expect(cssVars(PRESETS[0], DEFAULTS)['--track']).toBe(first[0])
    expect(barFill(40).backgroundImage).toContain('var(--track)')
  })

  it('keeps the keyboard ring on fields', () => {
    expect(FIELD).not.toContain('outline')
  })

  it('draws the search field at the top with the edge every field has', () => {
    const field = readFileSync(join(__dirname, '../../features/search/SearchBar.tsx'), 'utf8').match(/`group\/search [^`]*`/)?.[0]
    expect(field).toContain("'border-ink' : 'border-edge")
  })

  it('the whole styles read on every surface the components draw (rows on raised, wells on recess, labels on accent)', () => {
    const styles = ['terminal', 'pastel', 'high-contrast', 'high-contrast-light', 'midnight', 'sepia', 'glass', 'neon']
    for (const t of PRESETS.filter((p) => styles.includes(p.id))) {
      for (const ink of [t.ink, t.ink2, t.ink3]) for (const bg of [t.bg, t.panel, t.raised, t.recess]) expect(contrast(ink, bg), `${t.id} ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.onAccent, t.accent), t.id).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('resolveTheme', () => {
  it('takes the cover’s accent while one plays, the theme’s own without', () => {
    const t = resolveTheme({ ...DEFAULTS, accent: 'cover' }, false, null, '#C2410C')
    expect([t.accent, t.onAccent]).toEqual(['#C2410C', onAccentFor('#C2410C')])
    expect(resolveTheme({ ...DEFAULTS, accent: 'cover' }, false).accent).toBe(resolveTheme(DEFAULTS, false).accent)
    expect(sanitize({ accent: 'cover' }).accent).toBe('cover')
  })
  it('follows system and accent override', () => {
    expect(resolveTheme({ ...DEFAULTS, theme: 'system' }, true).id).toBe('modern-dark')
    expect(resolveTheme({ ...DEFAULTS, theme: 'system' }, false).id).toBe('modern')
    const t = resolveTheme({ ...DEFAULTS, accent: '#F2B705' }, false)
    expect([t.accent, t.onAccent]).toEqual(['#F2B705', '#171614'])
  })

  it('uses the Windows accent variant matching theme brightness', () => {
    const win = { light: '#005fb8', dark: '#60CDFF' }
    const light = resolveTheme({ ...DEFAULTS, accent: 'system' }, false, win)
    const dark = resolveTheme({ ...DEFAULTS, accent: 'system' }, true, win)
    expect([light.id, light.accent, light.onAccent]).toEqual(['modern', '#005FB8', '#FFFFFF'])
    expect([dark.id, dark.accent, dark.onAccent]).toEqual(['modern-dark', '#60CDFF', '#171614'])
    // No Windows accent (other OS, error): theme's own.
    expect(resolveTheme({ ...DEFAULTS, accent: 'system' }, true, null).accent).toBe('#7CB8FF')
    expect(resolveTheme(DEFAULTS, false, win).accent).toBe('#7CB8FF')
  })

  it('text on any accent reaches AA 4.5', () => {
    for (let v = 0; v < 0x1000; v += 7) {
      const hex = '#' + [8, 4, 0].map((s) => ((v >> s) & 15).toString(16).repeat(2)).join('')
      expect(contrast(onAccentFor(hex), hex), hex).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('maps layout settings to CSS variables', () => {
    const paper = PRESETS.find((t) => t.id === 'paper')!
    const v = cssVars(paper, { ...DEFAULTS, covers: 'vinyl', density: 'compact' })
    expect(v).toMatchObject({ '--bg': '#F3F1EC', '--line-soft': '#E4E0D7', '--ink-2': '#5C5852', '--cover-radius': '999px', '--row-h': '40px' })
    expect(v['--font-ui']).toContain('Schibsted')
    // Sky blue as text on white darkens until AA.
    const modern = cssVars(PRESETS[0], DEFAULTS)['--accent-ink']
    expect(contrast(modern, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    expect(cssVars(paper, { ...DEFAULTS, font: 'modern' })['--font-ui']).toContain('Roboto')
  })

  it('sanitizes the new options', () => {
    expect(sanitize({ font: 'comic', clickToPlay: 'triple', startView: 'settings', motion: 'no' })).toMatchObject({ font: 'theme', clickToPlay: 'single', startView: 'home', motion: true })
    expect(sanitize({ font: 'neutral', clickToPlay: 'double', startView: 'mixes', listCovers: false, defaultsVersion: 4 })).toMatchObject({ font: 'neutral', clickToPlay: 'double', startView: 'mixes', listCovers: false })
    expect(sanitize({ stage: 'cover', miniSpot: 'tl', crossfade: 40, resume: false, youtubeControls: true, defaultsVersion: 3 })).toMatchObject({ stage: 'cover', miniSpot: 'tl', crossfade: 12, resume: false, youtubeControls: true })
    expect(sanitize({ stage: 'radio', miniSpot: 'center', crossfade: -3, defaultsVersion: 3 })).toMatchObject({ stage: 'auto', miniSpot: 'br', crossfade: 0 })
  })

  it('keeps the update channel to Stable or Beta, Stable unless Beta was picked', () => {
    expect(DEFAULTS.updateChannel).toBe('stable')
    expect(sanitize({ updateChannel: 'beta' }).updateChannel).toBe('beta')
    expect(sanitize({ updateChannel: 'nightly' }).updateChannel).toBe('stable')
    expect(sanitize({ autoUpdate: false }).updateChannel).toBe('stable')
  })

  it('the visualizer opens on LED bars; other looks stay, the old default moves once', () => {
    expect(sanitize({}).visualizerStyle).toBe('led')
    expect(sanitize({ visualizerStyle: 'bars', defaultsVersion: 8 }).visualizerStyle).toBe('led')
    expect(sanitize({ visualizerStyle: 'wave', defaultsVersion: 8 }).visualizerStyle).toBe('wave')
    for (const look of ['radial', 'particles', 'vu', 'ppm', 'spectrogram', 'terrain', 'scope', 'vectorscope', 'loudness']) expect(sanitize({ visualizerStyle: look, defaultsVersion: 9 }).visualizerStyle).toBe(look)
    expect(sanitize({ visualizerStyle: 'bars', defaultsVersion: 9 }).visualizerStyle).toBe('bars')
    expect(sanitize({ visualizerStyle: 'nonsense', defaultsVersion: 9 }).visualizerStyle).toBe('led')
  })

  it('glows softly by default; the moon leaves the player bar once (v10), a later pick stays', () => {
    expect(sanitize({}).glow).toBe('soft')
    expect(sanitize({ glow: 'strong' }).glow).toBe('strong')
    expect(sanitize({ glow: 'neon' }).glow).toBe('soft')
    expect(sanitize({ sleepButton: true, defaultsVersion: 9 }).sleepButton).toBe(false)
    expect(sanitize({ sleepButton: true, defaultsVersion: 10 }).sleepButton).toBe(true)
  })

  it('keeps a theme’s layout, checked; a theme without one stays without', () => {
    const base = PRESETS[0]
    expect(sanitizeTheme({ ...base })).not.toHaveProperty('layout')
    const arranged = sanitizeTheme({ ...base, layout: { v: 1, regions: { right: ['sidebar'] }, extra: 1 } })!
    expect(arranged.layout).toEqual({ v: 1, regions: { right: ['sidebar'] } })
    expect(sanitizeTheme(JSON.parse(JSON.stringify(arranged)))!.layout).toEqual(arranged.layout)
    expect(sanitizeTheme({ ...base, layout: 'right' })).not.toHaveProperty('layout')
  })

  it('brings a theme’s Home order when picked, never turning a section that sends something on or off', () => {
    const order = [{ id: 'releases', on: true }, { id: 'added', on: true }, { id: 'quick', on: false }]
    const theme = sanitizeTheme({ ...PRESETS[0], look: { homeSections: order } })!
    const kept = theme.look!.homeSections!
    expect(kept.slice(0, 2).map((x) => x.id)).toEqual(expect.arrayContaining(['added']))
    const own = sanitize({}).homeSections
    const picked = pickTheme(theme, { homeSections: own })
    expect(picked.theme).toBe(theme.id)
    expect(picked.homeSections!.map((x) => x.id)).toEqual(kept.map((x) => x.id))
    expect(picked.homeSections!.find((x) => x.id === 'releases')!.on).toBe(false)
    expect(picked.homeSections!.find((x) => x.id === 'quick')!.on).toBe(false)
    const on = own.map((x) => (x.id === 'releases' ? { ...x, on: true } : x))
    expect(pickTheme(theme, { homeSections: on }).homeSections!.find((x) => x.id === 'releases')!.on).toBe(true)
    // Written into the settings: the user's later order wins.
    const later = [...picked.homeSections!].reverse()
    expect(sanitize({ ...picked, homeSections: later, defaultsVersion: 12 }).homeSections.map((x) => x.id)).toEqual(later.map((x) => x.id))
    expect(pickTheme(PRESETS[0], { homeSections: own })).not.toHaveProperty('homeSections')
  })

  it('lets themes arrange the app unless turned off', () => {
    expect(sanitize({}).themeLayouts).toBe(true)
    expect(sanitize({ themeLayouts: false }).themeLayouts).toBe(false)
    expect(sanitize({ themeLayouts: 'no' }).themeLayouts).toBe(true)
  })

  it('mix covers are varied by default; the old default grid moves once (v12), a pick of one’s own stays', () => {
    expect(sanitize({}).mixCovers).toBe('varied')
    expect(sanitize({ mixCovers: 'grid', defaultsVersion: 11 }).mixCovers).toBe('varied')
    expect(sanitize({ mixCovers: 'template', defaultsVersion: 11 }).mixCovers).toBe('template')
    expect(sanitize({ mixCovers: 'single', defaultsVersion: 2 }).mixCovers).toBe('single')
    expect(sanitize({ mixCovers: 'grid', defaultsVersion: 12 }).mixCovers).toBe('grid')
  })

  it('settings saved before v2 get the new defaults once, later choices stay', () => {
    const old = sanitize({ volume: 'knob', tuner: true, clickToPlay: 'double', zoom: 110 })
    expect(old).toMatchObject({ volume: 'bar', tuner: false, clickToPlay: 'single', stage: 'auto', zoom: 110, startView: 'home', defaultsVersion: 13 })
    // Saved at v2: only v3's change applies.
    expect(sanitize({ volume: 'knob', stage: 'video', defaultsVersion: 2 })).toMatchObject({ volume: 'knob', stage: 'auto' })
    // Home opens first once (v4), then the user's pick stays.
    expect(sanitize({ startView: 'albums', defaultsVersion: 3 }).startView).toBe('home')
    expect(sanitize({ startView: 'albums', defaultsVersion: 4 }).startView).toBe('albums')
    // 2 s fades once (v5), only where the old 5 s defaults were never changed.
    expect(sanitize({ crossfade: 5, fade: { out: 5, in: 5 }, defaultsVersion: 4 })).toMatchObject({ crossfade: 2, fade: { out: 2, in: 2 } })
    expect(sanitize({ crossfade: 8, fade: { out: 8, in: 3 }, defaultsVersion: 4 })).toMatchObject({ crossfade: 8, fade: { out: 8, in: 3 } })
    expect(sanitize({ crossfade: 5, fade: { out: 5, in: 5 }, defaultsVersion: 5 })).toMatchObject({ crossfade: 5, fade: { out: 5, in: 5 } })
    // Releases off once (v6); Your playlists on once (v11, the banners carousel), and off again for good when the user turns it off.
    const on = (x: ReturnType<typeof sanitize>, id: string) => x.homeSections.find((h) => h.id === id)?.on
    const saved = [{ id: 'playlists', on: false }, { id: 'releases', on: true }]
    expect(on(sanitize({ homeSections: saved, defaultsVersion: 5 }), 'releases')).toBe(false)
    expect(on(sanitize({ homeSections: saved, defaultsVersion: 5 }), 'playlists')).toBe(true)
    expect(on(sanitize({ homeSections: saved, defaultsVersion: 10 }), 'playlists')).toBe(true)
    expect(on(sanitize({ homeSections: saved, defaultsVersion: 10 }), 'releases')).toBe(true)
    expect(on(sanitize({ homeSections: saved, defaultsVersion: 11 }), 'playlists')).toBe(false)
    // App v2 (v8): old defaults move once (Windows accent → sky blue, compact rows, square covers, flat Now Playing);
    // covers stay on the rows.
    expect(sanitize({ accent: 'system', density: 'comfort', listCovers: true, covers: 'rounded', immersive: true, defaultsVersion: 7 })).toMatchObject({ accent: null, density: 'compact', listCovers: true, covers: 'net', immersive: false })
    expect(sanitize({}).listCovers).toBe(true)
    expect(sanitize({ miniPlace: 'sidebar', defaultsVersion: 7 }).miniPlace).toBe('panel')
    expect(sanitize({ miniPlace: 'float', defaultsVersion: 7 }).miniPlace).toBe('float')
    expect(sanitize({ miniPlace: 'sidebar', defaultsVersion: 8 }).miniPlace).toBe('panel')
    expect(sanitize({ miniPlace: 'sidebar' }).miniPlace).toBe('panel')
    expect(sanitize({ upNext: true, defaultsVersion: 7 }).upNext).toBe(false)
    expect(sanitize({ upNext: true, sidePanel: 'lyrics', defaultsVersion: 8 })).toMatchObject({ upNext: true, sidePanel: 'lyrics' })
    expect(sanitize({ sidePanel: 'editor' }).sidePanel).toBe('upNext')
    expect(sanitize({ sidePanel: 'related' }).sidePanel).toBe('related')
    expect(sanitize({ accent: '#2F6FEB', density: 'airy', listCovers: true, covers: 'vinyl', defaultsVersion: 7 })).toMatchObject({ accent: '#2F6FEB', density: 'airy', listCovers: true, covers: 'vinyl' })
    expect(sanitize({ accent: 'system', immersive: true, defaultsVersion: 8 })).toMatchObject({ accent: 'system', immersive: true })
    // Plays column once (v7), only for the old default columns.
    expect(sanitize({ columns: ['album', 'sources', 'duration'], defaultsVersion: 6 }).columns).toEqual(['album', 'sources', 'plays', 'duration'])
    expect(sanitize({ columns: ['album'], defaultsVersion: 6 }).columns).toEqual(['album'])
    // Chosen again after migration: kept.
    expect(sanitize({ ...old, volume: 'knob', clickToPlay: 'double' })).toMatchObject({ volume: 'knob', clickToPlay: 'double' })
  })
})

describe('themes v2', () => {
  const base = { ...PRESETS[1], id: 'custom-x', name: 'Mine' }

  it('keeps a background, a look and CSS, drops bad ones', () => {
    const t = sanitizeTheme({ ...base, radius: 'round', background: { image: 'bg-0123456789abcdef.jpg', fit: 'tile', dim: 500, blur: 10, panels: 10 }, look: { covers: 'vinyl', density: 'huge', zoom: 125 }, css: '.a{color:red} @import url(x.css);' })!
    expect(t.radius).toBe('round')
    expect(t.background).toEqual({ image: 'bg-0123456789abcdef.jpg', fit: 'tile', dim: 90, blur: 10, panels: 40 })
    // Known look keys only; a bad value falls back to its default.
    expect(t.look).toEqual({ covers: 'vinyl', density: DEFAULTS.density })
    expect(t.css).toBe('.a{color:red}')
    const bad = sanitizeTheme({ ...base, background: { image: '../library.db' }, look: 'x', css: 7, radius: 'blob' })!
    expect([bad.background, bad.look, bad.css, bad.radius]).toEqual([undefined, undefined, undefined, 'soft'])
    expect(sanitizeTheme({ ...base, css: 'x'.repeat(30_000) })!.css!.length).toBe(20_000)
  })

  it('a picture behind makes surfaces see-through; corners follow the theme', () => {
    const plain = cssVars({ ...base, radius: 'sharp' }, DEFAULTS)
    expect(plain['--bg']).toBe(base.bg)
    expect(plain['--radius-lg']).toBe('3px')
    const pic = cssVars({ ...base, background: { image: 'bg-0123456789abcdef.png', fit: 'cover', dim: 30, blur: 0, panels: 70 } }, DEFAULTS)
    expect(pic['--bg']).toBe(`color-mix(in srgb, ${base.bg} 70%, transparent)`)
    expect(pic['--raised']).toContain('80%')
    expect(pic['--bg-solid']).toBe(base.bg)
  })

  it('a palette from one color passes the contrast checks', () => {
    for (const accent of ['#FF5A1F', '#2F6FEB', '#F2B705', '#1F7A4D', '#9B5DE5', '#111111', '#FFFFFF'])
      for (const dark of [false, true]) {
        const p = paletteFrom(accent, dark)
        expect(contrastReport(p).filter((c) => !c.ok && c.label !== 'Icon on accent'), `${accent} ${dark}`).toEqual([])
        expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5)
      }
  })

  it('lookOf takes the look settings only', () => {
    const look = lookOf({ ...DEFAULTS, covers: 'vinyl' })
    expect(look.covers).toBe('vinyl')
    expect('zoom' in look).toBe(false)
  })
})

describe('Home sections', () => {
  it('keeps the saved order, adds new sections where they belong, drops unknown and repeated ones', () => {
    expect(sanitizeHome(undefined).map((x) => x.id)).toEqual([...HOME_SECTIONS])
    expect(sanitizeHome(undefined).find((x) => x.id === 'playlists')?.on).toBe(true)
    expect(sanitizeHome(undefined).find((x) => x.id === 'releases')?.on).toBe(false)
    const saved = [{ id: 'added', on: true }, { id: 'quick', on: false }, { id: 'nope', on: true }, { id: 'added', on: false }]
    const got = sanitizeHome(saved)
    // releases comes right after added, week and mixes after quick: their neighbors in the default order.
    expect(got.slice(0, 3)).toEqual([{ id: 'added', on: true }, { id: 'releases', on: false }, { id: 'quick', on: false }])
    expect(got.map((x) => x.id).sort()).toEqual([...HOME_SECTIONS].sort())
    expect(got.slice(3, 5)).toEqual([{ id: 'week', on: true }, { id: 'mixes', on: true }])
  })
  it('moves a section up or down, not past the ends', () => {
    const l = sanitizeHome(undefined)
    expect(moveHome(l, 'week', -1).map((x) => x.id).slice(0, 2)).toEqual(['week', 'quick'])
    expect(moveHome(l, 'quick', -1)).toBe(l)
    // Dragged: dropped before the section at the slot, or last.
    expect(placeHome(l, 'quick', 3).map((x) => x.id).slice(0, 3)).toEqual([l[1].id, l[2].id, 'quick'])
    expect(placeHome(l, l[3].id, 0)[0].id).toBe(l[3].id)
    expect(placeHome(l, 'quick', 1)).toBe(l)
    expect(placeHome(l, 'quick', l.length).at(-1)?.id).toBe('quick')
    expect(moveHome(l, 'releases', 1)).toBe(l)
  })
})

describe('glow', () => {
  const dark = PRESETS.find((t) => t.id === 'modern-dark')!
  const light = PRESETS[0]
  const blur = (v: string) => Number(/ (\d+)px/.exec(v)?.[1])
  it('off means none at all, the cover too', () => {
    for (const t of [dark, light]) for (const v of Object.values(glowVars(t, 'off'))) expect(v).toBe('none')
    expect(cssVars(dark, { ...DEFAULTS, glow: 'off' })['--glow']).toBe('none')
    expect(coverGlow('#336699', 'off', true)).toBeUndefined()
    expect(coverGlow(null, 'strong', true)).toBeUndefined()
  })
  it('strong reaches further than soft, dark themes further than light ones', () => {
    expect(blur(glowVars(dark, 'strong')['--glow'])).toBeGreaterThan(blur(glowVars(dark, 'soft')['--glow']))
    expect(blur(glowVars(dark, 'soft')['--glow'])).toBeGreaterThan(blur(glowVars(light, 'soft')['--glow']))
    expect(glowVars(dark, 'soft')['--glow']).toContain(dark.accent)
    expect(coverGlow('#336699', 'strong', true)).toMatch(/#336699[0-9A-F]{2}$/)
  })
  it('no ink halo on a light theme; a theme without LED glow keeps its LEDs plain', () => {
    expect(glowVars(light, 'strong')['--glow-on']).toBe('none')
    expect(glowVars(dark, 'soft')['--glow-on']).not.toBe('none')
    expect(glowVars({ ...dark, glow: false }, 'soft')['--led-glow']).toBe('none')
  })
})

describe('a theme’s script', () => {
  // As a version before theme code saved one.
  const older = { id: 'custom-older', name: 'Older', dark: true, font: 'modern', glow: false, radius: 'soft', bg: '#101014', panel: '#17171C', raised: '#1F1F26', recess: '#0B0B0E', line: '#2A2A33', lineSoft: '#202028', ink: '#F4F4F6', ink2: '#B6B6C0', ink3: '#82828E', ink4: '#4A4A55', accent: '#3AA8FF', onAccent: '#06121F', ledOff: '#35353F', css: '.kicker { letter-spacing: 0.2em; }', layout: { v: 1, hidden: ['sidePanel'] } }
  const script = { api: 1, permissions: ['theme:events'], code: 'theme.vars({ "--glow": "1" })', later: { anything: [1, 2] } }
  const kept = (given: unknown) => sanitizeTheme({ ...older, script: given })!

  it('leaves a theme without one as it was', () => {
    expect(sanitizeTheme(older)).toEqual(older)
  })

  it('is kept as it came, keys this version doesn’t know too, through a save and a copy', () => {
    expect(kept(script).script).toEqual(script)
    expect(sanitizeTheme(JSON.parse(JSON.stringify(kept(script))))!.script).toEqual(script)
    expect(duplicateTheme(kept(script), 'Copy')!.script).toEqual(script)
    expect(kept({ api: 9, code: '' }).script).toEqual({ api: 9, code: '' })
  })

  it('is left out, the theme kept, when it isn’t one or is too big', () => {
    const tooLong = 'x'.repeat(MAX_THEME_SCRIPT_CODE + 1)
    const tooBig = { api: 1, code: 'x', notes: 'x'.repeat(MAX_THEME_SCRIPT) }
    for (const bad of ['run()', 7, null, [script], { code: 'x' }, { api: 0, code: 'x' }, { api: 1.5, code: 'x' }, { api: '1', code: 'x' }, { api: 1 }, { api: 1, code: ['x'] }, { api: 1, code: tooLong }, tooBig]) {
      const theme = kept(bad)
      expect([theme.name, theme.css, 'script' in theme], JSON.stringify(bad)?.slice(0, 40)).toEqual([older.name, older.css, false])
    }
    expect(kept({ api: 1, code: 'x'.repeat(MAX_THEME_SCRIPT_CODE) }).script).toBeDefined()
  })

  it('counts its limits in bytes, what saving it costs', () => {
    // Two bytes each in UTF-8.
    const half = MAX_THEME_SCRIPT_CODE / 2
    expect(kept({ api: 1, code: 'é'.repeat(half) }).script).toBeDefined()
    expect(kept({ api: 1, code: 'é'.repeat(half + 1) })).not.toHaveProperty('script')
    expect(kept({ api: 1, code: 'x', notes: 'é'.repeat(MAX_THEME_SCRIPT / 2) })).not.toHaveProperty('script')
  })

  it('comes back to a theme an older app sent without it, and to no other', () => {
    const held = [kept(script), sanitizeTheme({ ...older, id: 'custom-plain' })!]
    // The older app renamed the theme as it dropped the block.
    const stripped = { ...held[0], name: 'Renamed' }
    delete stripped.script
    const added = sanitizeTheme({ ...older, id: 'custom-new' })!
    expect(withKeptScripts([stripped, held[1], added], held)).toEqual([{ ...stripped, script }, held[1], added])
    // One that arrives with a script keeps its own, an emptied one included.
    const emptied = [kept({ api: 1, code: '' })]
    expect(withKeptScripts(emptied, held)).toBe(emptied)
    // A theme deleted elsewhere stays deleted.
    expect(withKeptScripts([], held)).toEqual([])
  })
  it('comes in from a file or a paste whole, or is refused with what is wrong', () => {
    const theme = importedTheme({ ...older, script })
    expect([theme.script, theme.id === older.id]).toEqual([script, false])
    expect(importedTheme(older)).not.toHaveProperty('script')
    expect(() => importedTheme({ ...older, script: { api: 1, code: 'x'.repeat(MAX_THEME_SCRIPT_CODE + 1) } })).toThrow('64 KB')
    expect(() => importedTheme({ ...older, script: 'run()' })).toThrow('64 KB')
    expect(() => importedTheme({ ...older, ink: 'red' })).toThrow('13 colors')
    expect(() => importedTheme(null)).toThrow('13 colors')
  })

  it('is said after a sync only when the picked theme brings code that wasn’t on screen', () => {
    const withCode = kept(script)
    const plain = sanitizeTheme({ ...older, id: 'custom-plain' })!
    const state = (theme: string, customThemes = [withCode, plain]) => ({ theme, customThemes })
    expect(themeWithNewCode(state('custom-plain'), state(older.id))).toBe(withCode)
    expect(themeWithNewCode(state(older.id), state(older.id))).toBeUndefined()
    expect(themeWithNewCode(state(older.id), state('custom-plain'))).toBeUndefined()
    const changed = { ...withCode, script: { ...script, code: 'theme.vars({})' } }
    expect(themeWithNewCode(state(older.id), state(older.id, [changed]))).toBe(changed)
    // A preset has none.
    expect(themeWithNewCode(state(older.id), state('paper'))).toBeUndefined()
  })

  it('may run by default, a saved choice kept', () => {
    expect(DEFAULTS.themeCode).toBe(true)
    expect(sanitize({ themeCode: false }).themeCode).toBe(false)
    expect(sanitize({ themeCode: 'no' }).themeCode).toBe(true)
  })
})
