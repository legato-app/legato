// How many songs of a list can be seen at once (a short screen once left it no height). Layout needs a real browser:
// start the demo (`node node_modules/vite/bin/vite.js --config site/demo/vite.config.ts`), open a playlist, pick a
// viewport, then in the page's console: (await import('/@fs/<repository>/site/demo/listRows.ts')).listRows('200%')

/** Counts the rows wholly in sight, the page scrolled to its end, or as it opens (`atOpen`). `textSize`: the root font
 *  size to try, '' = the app's. */
export async function listRows(textSize = '', { atOpen = false } = {}) {
  const page = document.querySelector<HTMLElement>('[data-page-scroll]')
  // The last one: folds of hidden songs sit above the page's own list.
  const list = [...document.querySelectorAll<HTMLElement>('[data-page-scroll] [data-list]')].pop()
  if (!page || !list) throw new Error('No song list on this page')
  const root = document.documentElement
  const ownSize = root.style.fontSize
  if (textSize) root.style.fontSize = textSize
  const frame = () => new Promise(requestAnimationFrame)
  await frame()
  await frame()
  page.scrollTop = atOpen ? 0 : page.scrollHeight
  list.scrollTop = 0
  await frame()
  await frame()
  const pageBox = page.getBoundingClientRect()
  const listBox = list.getBoundingClientRect()
  const top = Math.max(pageBox.top, listBox.top)
  const bottom = Math.min(pageBox.bottom, listBox.bottom, window.innerHeight)
  const rows = [...list.querySelectorAll('[role=row]')].filter((row) => {
    const box = row.getBoundingClientRect()
    return box.top >= top - 1 && box.bottom <= bottom + 1
  }).length
  const result = { size: `${window.innerWidth}x${window.innerHeight}`, textSize: textSize || 'app', atOpen, pageHeight: page.clientHeight, listHeight: list.clientHeight, pageScrolls: page.scrollHeight - page.clientHeight, rows, passes: rows >= (atOpen ? 1 : 3) }
  root.style.fontSize = ownSize
  return result
}
