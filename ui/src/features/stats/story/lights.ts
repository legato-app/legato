// How the story's display lights up. Pure.

/** The lit cells of a column `rows` high: none for nothing, one for the least bit, all for the most. */
export const litCells = (value: number, most: number, rows: number) => (value > 0 && most > 0 ? Math.ceil((value / most) * rows) : 0)

/** The pictures come in after the words. */
export const PICTURE_MS = 120

/** When a meter's cell lights: bottom to top, column by column, the top column after all the others. */
export const cellDelay = (column: number, row: number, top: number, columns: number) => PICTURE_MS + (column === top ? columns : column) * 15 + row * 20

/** A piece's place in the enter sequence (`.recap-in`, `.recap-light` in styles.css). */
export const enterAfter = (ms: number) => ({ animationDelay: `${ms}ms` })
