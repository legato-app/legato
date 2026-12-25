import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const styles = readFileSync(join(__dirname, '../styles.css'), 'utf8')

// A transform left after the entrance, even one that moves nothing, becomes the window of every `fixed` box inside: a
// dialog opened by a page was centred on the page, its veil cut at the page's edges.
it('leaves no transform on what a page or a dialog is drawn in, once it came in', () => {
  for (const holder of ['.page-in', '.dialog-in', '.sheet-in', '.slide-in', '.stagger > *']) {
    const animation = styles.split(`\n${holder} {`)[1]?.match(/animation: ([^;]+);/)?.[1]
    expect(animation, holder).toMatch(/ backwards$/)
  }
})
