import { useStore } from '../../app/store'

/** Out of Settings, back to the page one came from, as it was; Home when there is none (the app opened on Settings). */
export function leaveSettings() {
  const { back, go, goBack } = useStore.getState()
  // A history kept by an older version holds each section visited.
  const from = back.findLastIndex((view) => view.name !== 'settings')
  if (from < 0) return go({ name: 'home' })
  useStore.setState({ back: back.slice(0, from + 1) })
  goBack()
}

/** Whether a key leaves Settings: Escape alone, unless a text field, a shortcut being recorded or something open over the
 *  page takes it. */
export function escapeLeaves(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing'>, taken: { typing: boolean; recording: boolean; covered: boolean }): boolean {
  const alone = event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && !event.isComposing
  return alone && !taken.typing && !taken.recording && !taken.covered
}
