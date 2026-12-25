import { useSyncExternalStore } from 'react'

/** A media query read in render: its state (a page drawn to text, in a test, asks it too), and who to tell when it changes. */
function media(q: string) {
  const query = typeof window === 'undefined' ? undefined : window.matchMedia(q)
  return {
    get: () => !!query?.matches,
    listen: (on: () => void) => {
      query?.addEventListener('change', on)
      return () => query?.removeEventListener('change', on)
    },
  }
}

/** Phone layout: narrower than 640 px, as the `phone:` variant (styles.css). Never a desktop window. */
export const PHONE = '(width < 640px)'
const phone = media(PHONE)
export const isPhone = phone.get

/** For what CSS can't switch (a list for a grid, other controls): re-renders when the width crosses 640 px. */
export const usePhone = () => useSyncExternalStore(phone.listen, phone.get, phone.get)

/** Low window, not a phone (the smallest one, a small laptop), as the `low:` variant (styles.css): a page's band is smaller. */
export const LOW = '(width >= 640px) and (height <= 700px)'
const low = media(LOW)
export const isLow = low.get
export const useLow = () => useSyncExternalStore(low.listen, low.get, low.get)

/** Low screen (a phone on its side), as the `short:` variant (styles.css). Never a desktop window. */
export const SHORT = '(height < 420px)'
const short = media(SHORT)
export const isShort = short.get
export const useShort = () => useSyncExternalStore(short.listen, short.get, short.get)

/**
 * Narrow window, not a phone (640 to 1200 px: the smallest window, a small laptop, a big interface size): the right panel
 * steps aside so the page keeps its room (SidePanel: beside it the page had 200 to 600 px), its mini player floats.
 */
const narrow = media('(640px <= width < 1200px)')
export const useNarrow = () => useSyncExternalStore(narrow.listen, narrow.get)
