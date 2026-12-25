import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Android's shell read from its sources: what only shows in an optimised release, or on a phone. */
const shell = new URL('../../../src-tauri/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, shell), 'utf8')
const sources = (folder: string, type: string) =>
  readdirSync(new URL(folder, shell), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith(type))
    .map((name) => read(folder + name.replaceAll('\\', '/')))

describe('the optimised release', () => {
  // R8 removes what no Kotlin calls. The update's notification was gone from every release that way until December 2026.
  const kept = new Set([...read('gen/android/app/proguard-rules.pro').matchAll(/^-keep class app\.legato\.mobile\.(\w+) \{ \*; \}/gm)].map((rule) => rule[1]))
  const kotlin = sources('gen/android/app/src/main/java/app/legato/mobile/', '.kt').filter((source) => !source.includes('AUTO-GENERATED'))

  it('keeps every Kotlin class Rust names', () => {
    const named = new Set(sources('src/', '.rs').flatMap((source) => [...source.matchAll(/"app[./]legato[./]mobile[./]([A-Z]\w*)"/g)].map((name) => name[1])))
    expect([...named]).toEqual(expect.arrayContaining(['KeystoreCrypto', 'UpdateService']))
    expect([...named].filter((name) => !kept.has(name))).toEqual([])
  })

  it('keeps every Kotlin class with a method the page calls by name', () => {
    const called = kotlin.filter((source) => source.includes('@JavascriptInterface')).flatMap((source) => [...source.matchAll(/^(?:\w+ )*(?:class|object) (\w+)/gm)].map((name) => name[1]))
    expect(called.filter((name) => !kept.has(name))).toEqual([])
  })
})

it('no change of the phone’s settings rebuilds the activity, which would stop the song', () => {
  const handled = /android:configChanges="([^"]*)"/.exec(read('gen/android/app/src/main/AndroidManifest.xml'))?.[1].split('|')
  // Not here: mcc and mnc, which never rebuild it since Android 8.
  const changes = ['assetsPaths', 'colorMode', 'density', 'fontScale', 'fontWeightAdjustment', 'grammaticalGender', 'keyboard', 'keyboardHidden', 'layoutDirection', 'locale', 'navigation', 'orientation', 'screenLayout', 'screenSize', 'smallestScreenSize', 'touchscreen', 'uiMode']
  expect(handled?.toSorted()).toEqual(changes)
})

it('Android never backs the library up to a Google account', () => {
  expect(read('gen/android/app/src/main/AndroidManifest.xml')).toContain('android:allowBackup="false"')
})

it('a phone without a widget: Android never starts the app again for one, and no song is kept', () => {
  const kotlin = (name: string) => read(`gen/android/app/src/main/java/app/legato/mobile/${name}.kt`).replaceAll('\r\n', '\n')
  const sticky = kotlin('PlaybackService').split('\n').filter((line) => /\bSTART_STICKY\b/.test(line) && !line.trim().startsWith('//'))
  expect(sticky).toEqual(['    return if (Widgets.placed(this)) START_STICKY else START_NOT_STICKY'])
  expect(/fun keep\([^]*?\n {2}\}/.exec(kotlin('LastSong'))?.[0].split('\n')[1]).toContain('if (!Widgets.placed(context)) return forget(context)')
  // The artist, never the word a call puts in its place (`MediaState.waiting`).
  expect(kotlin('LastSong')).not.toMatch(/MediaState\.(line|waiting)/)
  expect(kotlin('MediaState')).toContain('LastSong.keep(context, next, by)')
  // Each of them says when it is the first placed or the last removed.
  const widgets = [...read('gen/android/app/src/main/AndroidManifest.xml').matchAll(/android:name="\.(\w+Widget)"/g)].map((name) => name[1])
  expect(widgets).toHaveLength(3)
  for (const widget of widgets) expect(kotlin('Widgets')).toContain(`class ${widget} : SongWidget()`)
})

it('a rebuilt activity forgets the old page before it takes a link, which waits for the new one', () => {
  const start = /override fun onCreate\([^]*?\n {2}\}\n/.exec(read('gen/android/app/src/main/java/app/legato/mobile/MainActivity.kt').replaceAll('\r\n', '\n'))?.[0] ?? ''
  expect(start.indexOf('Links.newPage()')).toBeGreaterThan(0)
  expect(start.indexOf('Links.take(')).toBeGreaterThan(start.indexOf('Links.newPage()'))
})

it('a dead page process reaches the activity, which wry’s own client does not do', () => {
  const added = /^WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION = "(.*)"$/m.exec(read('../.cargo/config.toml'))?.[1]
  expect(added).toContain('override fun onRenderProcessGone(')
  expect(added).toContain('MainActivity)?.pageGone(detail.didCrash())')
  expect(read('gen/android/app/src/main/java/app/legato/mobile/MainActivity.kt')).toContain('fun pageGone(crashed: Boolean): Boolean')
})
