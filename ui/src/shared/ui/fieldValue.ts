/** Changes a field the way the page's own typing does: the value set natively (React's own setter would hide it), then an input event the page hears. */
export function putValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
