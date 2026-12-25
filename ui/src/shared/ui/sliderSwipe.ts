import { putValue } from './fieldValue'

/**
 * Chromium moves a slider under the finger at the press itself, also when the finger then scrolls the page: a swipe over
 * Settings or the Live Editor changed whatever slider it began on. The browser ends such a press with `pointercancel`:
 * the slider gets back the value it had. CSS can't do it without losing the tap on the bar. Returns cleanup.
 */
export function startSliderSwipe(page: EventTarget = document): () => void {
  let pressed: { slider: HTMLInputElement; value: string } | null = null
  const down = (event: Event) => {
    const slider = event.target as HTMLInputElement
    pressed = (event as PointerEvent).pointerType === 'touch' && slider.type === 'range' ? { slider, value: slider.value } : null
  }
  const cancel = () => {
    if (!pressed) return
    const { slider, value } = pressed
    pressed = null
    if (slider.value === value) return
    putValue(slider, value)
  }
  page.addEventListener('pointerdown', down, { capture: true })
  page.addEventListener('pointercancel', cancel, { capture: true })
  return () => {
    page.removeEventListener('pointerdown', down, { capture: true })
    page.removeEventListener('pointercancel', cancel, { capture: true })
  }
}
