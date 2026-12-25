/** What the open panel says itself: under the song's name, and only while no panel is open. */
const PEEKS: readonly string[] = ['lyrics', 'next']
/** Short enough to share a line when they follow one another. */
const DETAILS: readonly string[] = ['artists', 'album', 'readout']

/**
 * Now Playing's title block in the theme's order, as the PC draws it. `head`: line by line, always there, over the tabs.
 * `foot`: the peeks at the end of the order, in the panel's place. A peek a theme puts before another part stays there.
 */
export function titleLines(parts: readonly string[]): { head: string[][]; foot: string[] } {
  const headEnd = parts.findLastIndex((part) => !PEEKS.includes(part)) + 1
  const head: string[][] = []
  for (const part of parts.slice(0, headEnd)) {
    const line = head.at(-1)
    if (line && DETAILS.includes(part) && DETAILS.includes(line[0])) line.push(part)
    else head.push([part])
  }
  return { head, foot: parts.slice(headEnd) }
}
