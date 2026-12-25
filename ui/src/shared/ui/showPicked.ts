/** Longer words than the panel (other languages, a large text): the tabs scroll sideways, the picked one in sight. */
export function showPicked(tabs: HTMLElement | null) {
  tabs?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
