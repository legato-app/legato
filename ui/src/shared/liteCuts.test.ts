import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Cut } from './liteCuts'

// One build per `load`: the cuts are worked out when the modules are first imported.
async function load(lite: boolean, linux = false) {
  vi.resetModules()
  vi.doMock('./edition', () => ({ LITE: lite }))
  vi.doMock('./platform', async () => ({ ...(await vi.importActual<typeof import('./platform')>('./platform')), linuxApp: linux }))
  return {
    cuts: await import('./liteCuts'),
    keys: await import('../app/keys'),
    catalog: await import('../features/settings/catalog'),
    search: await import('../features/settings/search'),
    menus: await import('./ui/menuShape'),
    theme: await import('./theme/theme'),
    platform: await import('./platform'),
    books: await import('../features/books/books'),
  }
}

type Edition = Awaited<ReturnType<typeof load>>

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const listed = (edition: Edition, list: (cut: Cut) => readonly string[] | undefined) => Object.values<Cut>(edition.cuts.LITE_CUTS).flatMap((cut) => list(cut) ?? [])

describe('Legato Lite', () => {
  let lite: Edition
  beforeAll(async () => {
    lite = await load(true)
  })

  it('has no cut page: each is a stub in pages.ts, and no other page is', () => {
    const wrapped = [...source('../app/pages.ts').matchAll(/unlessCut\('(\w+)'/g)].map((match) => match[1])
    expect(wrapped.sort()).toEqual(listed(lite, (cut) => cut.pages).sort())
    expect(wrapped.every(lite.cuts.isCutPage)).toBe(true)
  })

  it('binds and lists no cut shortcut', () => {
    const cut = listed(lite, (entry) => entry.shortcuts)
    const offered = lite.keys.OFFERED_ACTIONS.map((action) => action.id as string)
    expect(cut.length).toBeGreaterThan(0)
    for (const id of cut) {
      expect(lite.keys.ACTIONS.some((action) => action.id === id), id).toBe(true)
      expect(offered, id).not.toContain(id)
    }
    expect(offered).toHaveLength(lite.keys.ACTIONS.length - cut.length)
  })

  it('shows and finds no cut setting', () => {
    const found = new Set(lite.search.SETTINGS_INDEX.map((entry) => entry.label))
    for (const id of listed(lite, (cut) => cut.settings)) {
      expect(lite.catalog.categoryOf(id) ?? lite.catalog.groupDef(id), id).toBeDefined()
      expect(found.has(id), id).toBe(false)
      expect(lite.cuts.isCutSetting(id), id).toBe(true)
    }
    for (const kept of ['Equalizer per output device', 'Volume normalisation', 'Voice search', 'Cast to speakers']) expect(found.has(kept), kept).toBe(true)
  })

  it('draws no cut right-click item, and keeps it in a saved layout', () => {
    const known = new Set(Object.values(lite.menus.MENU_ITEMS).flatMap((items) => items.map((item) => item.id)))
    for (const id of listed(lite, (cut) => cut.menuItems)) {
      expect(known.has(id), id).toBe(true)
      const drawn = lite.menus.shapeMenu('player', [{ id }, { id: 'playNext' }], lite.menus.DEFAULT_MENU_LAYOUT, (items) => ({ id: 'more', items }))
      expect(JSON.stringify(drawn), id).not.toContain(`"${id}"`)
    }
    for (const kind of listed(lite, (cut) => cut.menuKinds)) expect(kind in lite.menus.MENU_ITEMS, kind).toBe(true)
    // Karaoke sits between Full screen and Cover display: moving the last one up passes both, Karaoke kept.
    const moved = lite.menus.moveItem(lite.menus.DEFAULT_MENU_LAYOUT, 'player', 'coverDisplay', -1).order.player!
    expect(moved).toContain('karaoke')
    expect(moved.indexOf('coverDisplay')).toBeLessThan(moved.indexOf('fullScreen'))
  })

  it('starts nothing that was cut', () => {
    const starts = [...source('../app/deferred.ts').matchAll(/^ {4}\['([^']+)',/gm)].map((match) => match[1])
    for (const name of listed(lite, (cut) => cut.starters)) {
      expect(starts, name).toContain(name)
      expect(lite.cuts.isCutStarter(name), name).toBe(true)
    }
    for (const kept of ['Sync Mode', 'Auto sync', 'Alarm']) expect(lite.cuts.isCutStarter(kept), kept).toBe(false)
  })

  it('shows an audiobook among the music, having no Audiobooks page', () => {
    const tracks = [{ audiobook: true, musicness: 'notMusic' }] as Parameters<Edition['books']['withoutBooks']>[0]
    expect(lite.books.withoutBooks(tracks)).toBe(tracks)
  })

  it('keeps what a full app saved: its switches and the keys of cut actions', () => {
    const saved = lite.theme.sanitize({ visualizer: true, podcasts: true, livingRoom: true, editor: true, shortcuts: { karaoke: { keys: 'KeyJ' } } })
    expect(saved).toMatchObject({ visualizer: true, podcasts: true, livingRoom: true, editor: true })
    expect(saved.shortcuts.karaoke?.keys).toBe('KeyJ')
  })
})

describe('Legato on Linux', () => {
  let linux: Edition
  beforeAll(async () => {
    linux = await load(false, true)
  })

  it('shows, finds and binds nothing that is missing there, and keeps the rest', () => {
    const missing = Object.values<Cut>(linux.platform.MISSING_ON_LINUX)
    const found = linux.search.SETTINGS_INDEX
    for (const id of missing.flatMap((cut) => cut.settings ?? [])) {
      expect(linux.catalog.categoryOf(id) ?? linux.catalog.groupDef(id), id).toBeDefined()
      expect(linux.cuts.isCutSetting(id), id).toBe(true)
      expect(found.some((entry) => entry.label === id), id).toBe(false)
    }
    for (const section of missing.flatMap((cut) => cut.sections ?? [])) {
      expect(linux.catalog.CATEGORIES.some((category) => category.id === section), section).toBe(true)
      expect(found.some((entry) => entry.section === section), section).toBe(false)
    }
    expect(linux.keys.OFFERED_ACTIONS.map((action) => action.id)).not.toContain('voice')
    for (const feature of Object.keys(linux.platform.MISSING_ON_LINUX)) expect(linux.cuts.offered(feature as 'watchPage'), feature).toBe(false)
    expect(linux.cuts.offered('podcasts')).toBe(true)
    expect(found.some((entry) => entry.label === 'Podcasts')).toBe(true)
  })

  it('leaves no heading over nothing', async () => {
    const { isCutGroup, GROUPS } = linux.catalog
    expect(GROUPS.filter((group) => isCutGroup(group.id)).map((group) => group.id)).toEqual(['Headphones and calls'])
    const windows = await load(false)
    expect(windows.catalog.GROUPS.filter((group) => windows.catalog.isCutGroup(group.id))).toEqual([])
  })

  it('adds up with Lite', async () => {
    const both = await load(true, true)
    expect(both.catalog.isCutGroup('Voice and recognition')).toBe(true)
    expect(both.cuts.offered('podcasts')).toBe(false)
    expect(both.cuts.offered('voiceSearch')).toBe(false)
  })

  it('is told by the build, never by the user agent', async () => {
    // GNOME Web, a WebKitGTK browser on Linux: the website's demo keeps everything.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15' })
    vi.resetModules()
    const platform = await vi.importActual<typeof import('./platform')>('./platform')
    vi.unstubAllGlobals()
    expect(platform.linuxApp).toBe(false)
    const config = readFileSync(new URL('../../../vite.config.ts', import.meta.url), 'utf8')
    expect(config).toContain("__LINUX__: JSON.stringify(env.TAURI_ENV_PLATFORM === 'linux')")
  })
})

describe('the A–B loop', () => {
  it('is in the Live Editor’s panel, not the menu; in Lite, which has no panel, in the menu', async () => {
    const full = await load(false)
    expect([full.cuts.offered('liveEditor'), full.cuts.isCutMenuItem('abLoop')]).toEqual([true, true])
    const lite = await load(true)
    expect([lite.cuts.offered('liveEditor'), lite.cuts.isCutMenuItem('abLoop')]).toEqual([false, false])
    expect(lite.menus.MENU_ITEMS.player.map((item) => item.id)).toContain('abLoop')
  })
})

describe('Legato, the full app', () => {
  it('cuts nothing', async () => {
    const full = await load(false)
    expect(full.keys.OFFERED_ACTIONS).toEqual(full.keys.ACTIONS)
    expect(full.books.withoutBooks([{ audiobook: true, musicness: 'notMusic' }] as Parameters<Edition['books']['withoutBooks']>[0])).toEqual([])
    expect(full.search.SETTINGS_INDEX.map((entry) => entry.label)).toContain('Podcasts')
    for (const page of listed(full, (cut) => cut.pages)) expect(full.cuts.isCutPage(page), page).toBe(false)
    for (const id of listed(full, (cut) => cut.menuItems)) expect(full.cuts.isCutMenuItem(id), id).toBe(false)
    for (const feature of Object.keys(full.cuts.LITE_CUTS)) expect(full.cuts.offered(feature as keyof typeof full.cuts.LITE_CUTS), feature).toBe(true)
  })
})
