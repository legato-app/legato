/** What the visitor's computer or phone runs, as far as a download goes. `other`: none we know of (ChromeOS, a TV). */
export type System = 'windows' | 'linux' | 'android' | 'mac' | 'iphone' | 'other'

/** What the browser tells. An iPad says it is a Mac: its touch screen tells them apart. */
export function systemOf({ userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): System {
  if (/Android/i.test(userAgent)) return 'android'
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iphone'
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? 'iphone' : 'mac'
  if (/Windows/.test(userAgent)) return 'windows'
  if (/Linux|X11/.test(userAgent) && !/CrOS|Tizen|Web0S/.test(userAgent)) return 'linux'
  return 'other'
}
