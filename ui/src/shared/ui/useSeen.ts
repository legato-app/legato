import { useEffect, useState } from 'react'

/** Whether what `place` was given to has been in view, once: what stands far down a page is asked for only then. */
export function useSeen() {
  const [element, place] = useState<HTMLElement | null>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!element || seen) return
    const watch = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setSeen(true))
    watch.observe(element)
    return () => watch.disconnect()
  }, [element, seen])
  return { place, seen }
}
