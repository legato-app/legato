import { expect, it } from 'vitest'
import { startSliderSwipe } from './sliderSwipe'

class Slider extends EventTarget {
  type = 'range'
  #value = '20'
  get value() {
    return this.#value
  }
  set value(value: string) {
    this.#value = value
  }
}

it('a slider the browser moved keeps its value when the swipe scrolled the page, and the new one when it was a tap', () => {
  const page = new EventTarget()
  const slider = new Slider()
  const heard: string[] = []
  slider.addEventListener('input', () => heard.push(slider.value))
  const stop = startSliderSwipe(page)
  // Captured on the page: the slider is the event's target.
  const send = (type: string, pointerType: string) => page.dispatchEvent(Object.defineProperties(new Event(type), { pointerType: { value: pointerType }, target: { value: slider } }))
  const press = (value: string, end: string, pointerType = 'touch') => {
    send('pointerdown', pointerType)
    slider.value = value
    send(end, pointerType)
  }
  press('68', 'pointercancel')
  expect([slider.value, heard]).toEqual(['20', ['20']])
  press('68', 'pointerup')
  expect([slider.value, heard]).toEqual(['68', ['20']])
  press('30', 'pointercancel', 'mouse')
  expect(slider.value).toBe('30')
  stop()
  press('90', 'pointercancel')
  expect(slider.value).toBe('90')
})
