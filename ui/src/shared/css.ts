/** Passes after which text still changing is nobody's theme: refused whole. */
const CLEAN_PASSES = 10

/** An escape that spells a plain letter or a hyphen (`\75 ` is u, `\r` is r): written as it is, so the rules below read the CSS as
 *  the browser does. Other escapes stay as they are. */
const plainLetters = (css: string) =>
  css.replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|([g-zG-Z-]))/g, (escape, code: string | undefined, letter: string | undefined) => {
    const read = letter ?? String.fromCodePoint(Math.min(parseInt(code!, 16), 0x10ffff))
    return /^[a-zA-Z-]$/.test(read) ? read : escape
  })

const ADDRESS_IN_QUOTES = /["']\s*(?:[a-z][a-z0-9+.-]*:(?!image\/)|\/\/)/i

/** A function whose value is written elsewhere: what it puts in an `image-set()` can't be read there. */
const FROM_ELSEWHERE = /(?:\b(?:var|attr|env|if|inherit)|--[^\s(),"']+)\(/i

/** Every escape read, then what an address leaves out or reads as a slash: only to look for one, never written back. */
const asAddress = (css: string) =>
  css
    .replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))/g, (_, code: string | undefined, character: string | undefined) => character ?? String.fromCodePoint(Math.min(parseInt(code!, 16), 0x10ffff)))
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\\/g, '/')

/** Where the function whose arguments start at `from` ends; nothing closes it: the end of the text, as the browser reads it. */
function endOfFunction(css: string, from: number) {
  let depth = 1
  let quote = ''
  for (let i = from; i < css.length; i++) {
    const character = css[i]
    if (character === '\\') i++
    else if (quote) quote = character === quote ? '' : quote
    else if (character === '"' || character === "'") quote = character
    else if (character === '(') depth++
    else if (character === ')' && --depth === 0) return i + 1
  }
  return css.length
}

/** `image-set()` takes a bare address too: one naming anything but a data: picture goes, like url(). */
function withoutImageSets(css: string) {
  const opening = /(?:-webkit-)?image-set\(/gi
  let kept = ''
  let from = 0
  for (let found = opening.exec(css); found; found = opening.exec(css)) {
    const end = endOfFunction(css, opening.lastIndex)
    const set = css.slice(found.index, end)
    kept += css.slice(from, found.index) + (ADDRESS_IN_QUOTES.test(asAddress(set)) || FROM_ELSEWHERE.test(set) ? 'none' : set)
    from = opening.lastIndex = end
  }
  return kept + css.slice(from)
}

/** A url() that names a data: picture, kept: anything else in it goes, closed or left open to the end. */
const URL_BUT_DATA = /url\(\s*(['"]?)(?!data:image\/)[^)]*(?:\)|$)/gi
/** The same, keeping too the app's own local pictures (`art.ts`: the user's covers/, a local song's cover, a plugin's
 *  picture), whole to the parenthesis, on Windows' and Linux's way of writing the scheme. Never a remote one: its address
 *  would go to the art cache's host (`remoteArt`). */
const URL_BUT_DATA_OR_LOCAL_ART = /url\(\s*(?!(['"]?)(?:data:image\/|(?:http:\/\/art\.localhost|art:\/\/localhost)\/(?:cover|local|plugin)(?:%2F|\/)[\w.~-]+(?:\?s=\d{1,4})?\1\s*\)))[^)]*(?:\)|$)/gi

const cleanOnce = (css: string, localArt: boolean) =>
  withoutImageSets(
    plainLetters(css)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@import[^;]*;?/gi, '')
      .replace(localArt ? URL_BUT_DATA_OR_LOCAL_ART : URL_BUT_DATA, 'none'),
  )
    .replace(/expression\s*\(|-moz-binding|behavior\s*:/gi, '')
    // One character, escaped as CSS reads it: no removal that could join its neighbors into the tag again.
    .replace(/<(?=\/?style)/gi, '\\3C ')

/**
 * CSS from outside the app (plugins, themes): comments, @import, links (url(), except data: images, and the app's
 * own image scheme when allowed) and old script hooks taken out, a `<` that would open or close a <style> escaped. Again
 * until nothing changes: a removal can join the pieces around it into a banned one. Set as text, never parsed as HTML. Pure.
 */
export function cleanCss(raw: unknown, max = 100_000, { localArt = false } = {}): string {
  let css = typeof raw === 'string' ? raw.slice(0, max) : ''
  for (let pass = 0; pass < CLEAN_PASSES; pass++) {
    const cleaned = cleanOnce(css, localArt)
    if (cleaned === css) return css
    css = cleaned
  }
  return ''
}

/**
 * Legato's name, logo and legal notices (marked `data-brand`) stay as they are, whatever a theme's or a plugin's
 * CSS says. Goes after their styles.
 */
export const BRAND_GUARD = `:root [data-brand][data-brand][data-brand], :root [data-brand][data-brand][data-brand] *:not([data-brand-drawing] *) { visibility: visible !important; opacity: 1 !important; filter: none !important; clip-path: none !important; transform: none !important; mask: none !important; }
:root [data-brand][data-brand][data-brand] { display: revert-layer !important; }
:root [data-brand][data-brand][data-brand]::before, :root [data-brand][data-brand][data-brand]::after, :root [data-brand][data-brand][data-brand] *::before, :root [data-brand][data-brand][data-brand] *::after { content: none !important; }
:root [data-brand-name][data-brand-name][data-brand-name] { font-size: 15px !important; letter-spacing: normal !important; color: var(--ink) !important; }
:root [data-brand-name=story][data-brand-name][data-brand-name] { font-size: 17px !important; }
:root [data-brand-mark][data-brand-mark][data-brand-mark] { color: var(--ink) !important; }
:root [data-brand-drawing][data-brand-drawing][data-brand-drawing] * { visibility: visible !important; filter: none !important; mask: none !important; }`
