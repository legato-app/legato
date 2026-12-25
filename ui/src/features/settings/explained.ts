import { create } from 'zustand'

/** The row explained beside the page (its `data-row`), and the box its explanation is drawn in (null: no such page open). */
export const useExplained = create<{ row: string | null; box: HTMLElement | null }>(() => ({ row: null, box: null }))

/** The first row as seen, whatever the document's order (groups are placed by CSS order); one in a closed fold isn't. */
export function firstRow<T extends Pick<HTMLElement, 'closest' | 'getBoundingClientRect'>>(rows: T[]): T | undefined {
  const top = (row: T) => row.getBoundingClientRect().top
  return rows.filter((row) => !row.closest('details:not([open])')).sort((a, b) => top(a) - top(b))[0]
}
