// The story's poster title: its size, and where it may break. Pure.

/** The size of a Roboto 900 letter's width, near enough, against its height (tracking -4 %). */
const LETTER_WIDTH = 0.58

/** The most of the window's height a title takes: room is left for what the slide shows under it. */
const HEIGHT_SHARE = 44

const letters = (word: string) => [...word].length

/** How many lines of `width` letters the words take, in their order. */
const linesTaken = (words: string[], width: number) =>
  words.reduce(([lines, used], word) => (used + 1 + letters(word) > width ? [lines + 1, letters(word)] : [lines, used + 1 + letters(word)]), [1, -1])[0]

/** How many letters a line must hold for the words to stand in `lines` lines: at least the longest word's. */
function lineLetters(words: string[], lines: number): number {
  let width = Math.max(1, ...words.map(letters))
  while (linesTaken(words, width) > lines) width++
  return width
}

/** The same rule for a box measured in pixels (a card's canvas). */
export const titlePixels = (title: string, cap: number, boxWidth: number, lines = 2) => Math.min(cap, boxWidth / (LETTER_WIDTH * lineLetters(title.split(' '), lines)))

/**
 * The format's `cap`, or less so the title fits its box in `lines` lines (the longest word's width when that is
 * enough) and a low window. In `cqw`: the box is a size container. Words are cut at normal spaces only, so a pair held by a no-break space counts
 * as one.
 */
export function posterSize(title: string, cap: number, lines = 2): string {
  const words = title.split(' ')
  const width = lineLetters(words, lines)
  return `min(${cap}px, ${(100 / (LETTER_WIDTH * width)).toFixed(2)}cqw, ${(HEIGHT_SHARE / linesTaken(words, width)).toFixed(2)}vh)`
}

/** A duration never breaks inside a pair: "412 h 30 min" breaks between "412 h" and "30 min" only. */
export const keepPairs = (duration: string) => duration.replace(/(\p{Nd}) (?=\p{L})/gu, '$1\u00a0')
