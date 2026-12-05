import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { arrowStep, isRtl } from './i18n'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
// The player's own controls (and the visualizers) keep their physical sides, as media controls do in every language.
const KEPT = [join(ROOT, 'features', 'player'), join(ROOT, 'features', 'viz')]

function tsx(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return KEPT.includes(path) ? [] : tsx(path)
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : []
  })
}

// A physical side in a class name: ml- mr- pl- pr- left- right- text-left text-right rounded-l rounded-r border-l border-r.
const PHYSICAL = /(?<![\w/.-])(?:[a-z0-9[\]=&>*()_-]+:)*-?(?:(?:ml|mr|pl|pr|left|right)-(?=[\d[]|px\b|auto\b|full\b)|text-(?:left|right)(?![\w-])|rounded-(?:tl|tr|bl|br|l|r)(?=[-\s"'`}\]]|$)|border-(?:l|r)(?=[-\s"'`}\]]|$))/g

// A physical side set from a style: an offset, a margin, a padding, a border or a corner by name, a gradient or text
// pushed one way.
const PHYSICAL_STYLE = /\b(?:left|right|(?:margin|padding|border)(?:Left|Right)\w*|border(?:Top|Bottom)(?:Left|Right)Radius)\s*[:,}]|\bto (?:left|right)\b|textAlign: ['"](?:left|right)/
// Lines that keep a physical side, by file: part of the line, and why it must not mirror.
const KEPT_STYLES: Record<string, string[]> = {
  // Placed on a box measured on screen, centred on it or on the side the direction picked in code.
  'features/arrange/ArrangeHeader.tsx': ['left: header.box.left + header.box.width / 2'],
  'features/arrange/ArrangeParts.tsx': ['rightToLeft ? { right:'],
  'features/arrange/ArrangeSize.tsx': ['left: (growsRight'],
  'features/arrange/ArrangeSurfaces.tsx': ['left: box.left + box.width / 2'],
  'features/arrange/handles.tsx': ['left: Math.max(EYE_REACH'],
  // A popup placed on screen coordinates, its side picked by popupLeft.
  'features/search/VoiceSearch.tsx': ['left: popupLeft('],
  'features/settings/LanguagePicker.tsx': ['left: at.x'],
  'features/settings/LookPicker.tsx': ['left: at.x'],
  'shared/ui/ContextMenu.tsx': ['el.style.left ='],
  // Reactions floating at scattered places: no side to speak of.
  'features/rooms/RoomPill.tsx': ['room-float'],
  // A progress bar drawn small: a time axis.
  'features/settings/previews.tsx': ["wave ? 'transparent'"],
  // A recap slide is one composed picture.
  'features/stats/story/StoryScene.tsx': ['recap-in absolute'],
}

describe('right-to-left layout', () => {
  it('only Arabic and Hebrew are written right to left', () => {
    expect(['ar', 'he'].every(isRtl)).toBe(true)
    expect(['en', 'fr', 'zh', 'ja'].some(isRtl)).toBe(false)
  })

  it('turns the arrow keys round with the text', () => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp']
    expect(keys.map((key) => arrowStep(key, 'en'))).toEqual(['back', 'next', null])
    expect(keys.map((key) => arrowStep(key, 'ar'))).toEqual(['next', 'back', null])
  })

  it('nothing outside the player sets a physical side from a style, but the lines kept with their reason', () => {
    const found: string[] = []
    const unused = new Set(Object.entries(KEPT_STYLES).flatMap(([file, parts]) => parts.map((part) => `${file}: ${part}`)))
    for (const file of tsx(ROOT)) {
      // ROOT ends with its separator.
      const name = file.slice(ROOT.length).replaceAll('\\', '/')
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          // Comments set nothing.
          if (/^\s*(\/\/|\/?\*)/.test(line)) return
          if (!/style|linear-gradient\(/.test(line) || !PHYSICAL_STYLE.test(line)) return
          const kept = KEPT_STYLES[name]?.find((part) => line.includes(part))
          if (kept) unused.delete(`${name}: ${kept}`)
          else found.push(`${name}:${i + 1} ${line.trim().slice(0, 80)}`)
        })
    }
    expect(found).toEqual([])
    expect([...unused]).toEqual([])
  })

  it('the shell and the shared components use logical sides, so `dir` mirrors them', () => {
    const found: string[] = []
    for (const file of tsx(ROOT)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const m of line.matchAll(PHYSICAL)) {
            // Centered (left-1/2 pulled back by half its width): no side to mirror; start-1/2 would put it off center.
            if (m[0].endsWith('left-') && line.slice(m.index).startsWith(`${m[0]}1/2`) && line.includes('-translate-x-1/2')) continue
            found.push(`${file.slice(ROOT.length + 1)}:${i + 1} ${m[0]}`)
          }
        })
    }
    expect(found).toEqual([])
  })
})
