import { expect, it } from 'vitest'
import { dropRepeatedPress } from './repeatedPress'

/** What the page behind hears of these clicks, each counted by the browser at its spot. */
function heard(...counts: number[]) {
  const page = new EventTarget()
  const got: string[] = []
  dropRepeatedPress(page)
  for (const type of ['mousedown', 'click', 'dblclick']) page.addEventListener(type, (event) => got.push(`${type} ${(event as CustomEvent).detail}`))
  for (const detail of counts) for (const type of detail === 2 ? ['mousedown', 'mouseup', 'click', 'dblclick'] : ['mousedown', 'mouseup', 'click']) page.dispatchEvent(new CustomEvent(type, { detail, cancelable: true }))
  return got
}

it('the rest of a double click on a closed box never reaches the page', () => {
  expect(heard(2)).toEqual([])
  expect(heard(2, 3)).toEqual([])
})

it('a click made elsewhere right after works, a double click too', () => {
  expect(heard(1)).toEqual(['mousedown 1', 'click 1'])
  expect(heard(2, 1, 2)).toEqual(['mousedown 1', 'click 1', 'mousedown 2', 'click 2', 'dblclick 2'])
})
