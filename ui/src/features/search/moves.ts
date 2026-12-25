/** Enter held since the search was sent is no second press: it must not play what just took the focus. */
export function pressedOnce(e: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>) {
  if (e.key === 'Enter' && e.repeat) e.preventDefault()
}
