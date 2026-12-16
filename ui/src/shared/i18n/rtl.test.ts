import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { arrowStep, isRtl } from './i18n'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
// The player bar and the seek bar keep their physical sides, as media controls do in every language.
const KEPT = [join(ROOT, 'features', 'player', 'PlayerBar.tsx'), join(ROOT, 'features', 'player', 'Progress.tsx')]

function tsx(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (KEPT.includes(path)) return []
    if (statSync(path).isDirectory()) return tsx(path)
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : []
  })
}

// A physical side in a class name: ml- mr- pl- pr- left- right- text-left text-right rounded-l rounded-r border-l border-r.
const PHYSICAL = /(?<![\w/.-])(?:[a-z0-9[\]=&>*()_-]+:)*-?(?:(?:ml|mr|pl|pr|left|right)-(?=[\d[]|px\b|auto\b|full\b)|text-(?:left|right)(?![\w-])|rounded-(?:tl|tr|bl|br|l|r)(?=[-\s"'`}\]]|$)|border-(?:l|r)(?=[-\s"'`}\]]|$))/g

// A physical side set from a style: an offset, a margin, a padding, a border or a corner by name, a gradient or text
// pushed one way.
const PHYSICAL_STYLE = /\b(?:left|right|(?:margin|padding|border)(?:Left|Right)\w*|border(?:Top|Bottom)(?:Left|Right)Radius)\s*[:,}]|\bto (?:left|right)\b|textAlign: ['"](?:left|right)/
// Class names that keep a physical side, by file: part of the line, and why it must not mirror.
const KEPT_CLASSES: Record<string, string[]> = {
  // The resize grip sits on whichever corner of the floating card faces the window's middle.
  'features/player/MiniPlayer.tsx': ['grip.left ?'],
}
// Lines that keep a physical side from a style, the same way.
const KEPT_STYLES: Record<string, string[]> = {
  // The floating card and its grip, where they were dragged on screen.
  'features/player/MiniPlayer.tsx': ['left: pos.x', 'left: grip.left'],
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
  // A copy laid exactly over a box measured on screen.
  'shared/ui/LoadingMark.tsx': ['left: `${left}px`'],
  // Reactions floating at scattered places: no side to speak of.
  'features/rooms/RoomPill.tsx': ['room-float'],
  // A progress bar drawn small: a time axis.
  'features/settings/previews.tsx': ["wave ? 'transparent'"],
  // A recap slide is one composed picture.
  'features/stats/story/StoryScene.tsx': ['recap-in absolute'],
}

/** Each `style={…}` on its opening line, its line breaks put after it: the lines below keep their numbers. */
function joinStyles(source: string) {
  let joined = source
  for (let start = joined.indexOf('style={'); start >= 0; start = joined.indexOf('style={', start + 1)) {
    let end = start + 'style='.length
    let depth = 0
    do {
      depth += joined[end] === '{' ? 1 : joined[end] === '}' ? -1 : 0
      end++
    } while (depth && end < joined.length)
    const block = joined.slice(start, end)
    joined = joined.slice(0, start) + block.replaceAll('\n', ' ') + '\n'.repeat(block.split('\n').length - 1) + joined.slice(end)
  }
  return joined
}

/** The physical side a line sets from a style, as a list of none or one. */
function styledSides(line: string) {
  // Comments set nothing.
  if (/^\s*(\/\/|\/?\*)/.test(line)) return []
  return /style|linear-gradient\(/.test(line) && PHYSICAL_STYLE.test(line) ? [line.trim().slice(0, 80)] : []
}

/** The physical sides `sidesOf` reads on lines no reason keeps, and the kept parts that match no line any more. */
function physicalSides(kept: Record<string, string[]>, sidesOf: (line: string) => string[]) {
  const found: string[] = []
  const unused = new Set(Object.entries(kept).flatMap(([file, parts]) => parts.map((part) => `${file}: ${part}`)))
  for (const file of tsx(ROOT)) {
    // ROOT ends with its separator.
    const name = file.slice(ROOT.length).replaceAll('\\', '/')
    joinStyles(readFileSync(file, 'utf8'))
      .split('\n')
      .forEach((line, i) => {
        const sides = sidesOf(line)
        if (!sides.length) return
        const reason = kept[name]?.find((part) => line.includes(part))
        if (reason) unused.delete(`${name}: ${reason}`)
        else found.push(...sides.map((side) => `${name}:${i + 1} ${side}`))
      })
  }
  return { found, unused: [...unused] }
}

/** Class names that make one element a flex box and cut its text: a flex box's text is never cut with an ellipsis, and
 *  right to left a Latin title spills out of its start and loses its first words (seen 2026-12-05 on the phone's search
 *  rows). The text goes in its own `truncate` child instead. */
export function cutFlexBoxes(source: string): string[] {
  const flex = /(?:^|\s)(?:inline-)?flex(?=\s|$)/
  const cut = /(?:^|\s)truncate(?=\s|$)/
  return [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].map((match) => match[1] ?? match[2]).filter((classes) => flex.test(classes) && cut.test(classes))
}

// Tailwind's `rtl:` / `ltr:` variants. Not the `[&:dir(rtl)]:` form: its parenthesis closes before the colon.
const PAGE_VARIANT = /(?<![\w-])(?:rtl|ltr):(?=[\w[!*-])/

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

  it('reads a style written over several lines as one', () => {
    const lines = joinStyles('<div\n  style={{\n    top: 0,\n    left: at.x,\n  }}\n/>\n').split('\n')
    expect(lines.flatMap(styledSides)).toHaveLength(1)
    expect(lines).toHaveLength(7)
  })

  it('files whose sides are kept use no variant that follows the page’s direction', () => {
    // `rtl:` is also true under the page's `dir="rtl"`, so it fires inside a `dir="ltr"` island.
    expect(['hover:rtl:origin-right', 'ltr:-ml-1', '[&:dir(rtl)]:origin-right', '{ rtl: true }'].map((text) => PAGE_VARIANT.test(text))).toEqual([true, true, false, false])
    const found = KEPT.filter((file) => PAGE_VARIANT.test(readFileSync(file, 'utf8')))
    expect(found, 'rtl: / ltr: match the page, not a dir island: write [&:dir(rtl)]: instead').toEqual([])
  })

  it('never cuts the text of a flex box, which would lose its first words right to left', () => {
    expect(cutFlexBoxes('<p className="flex items-center gap-2 truncate">{title}</p>')).toHaveLength(1)
    expect(cutFlexBoxes('<p className="flex-1 truncate">a</p><p className={`inline-flex ${x}`}><span className="truncate">a</span></p>')).toEqual([])
    const found = [ROOT].flatMap(tsx).flatMap((file) => cutFlexBoxes(readFileSync(file, 'utf8')).map((classes) => `${file.slice(ROOT.length)}: ${classes}`))
    expect(found).toEqual([])
  })

  it('nothing sets a physical side from a style, but the lines kept with their reason', () => {
    expect(physicalSides(KEPT_STYLES, styledSides)).toEqual({ found: [], unused: [] })
  })

  it('class names use logical sides, so `dir` mirrors them, but the lines kept with their reason', () => {
    // Centered (left-1/2 pulled back by half its width): no side to mirror; start-1/2 would put it off center.
    const centered = (line: string, side: RegExpExecArray) => side[0].endsWith('left-') && line.slice(side.index).startsWith(`${side[0]}1/2`) && line.includes('-translate-x-1/2')
    const named = (line: string) => [...line.matchAll(PHYSICAL)].filter((side) => !centered(line, side)).map((side) => side[0])
    expect(physicalSides(KEPT_CLASSES, named)).toEqual({ found: [], unused: [] })
  })
})
