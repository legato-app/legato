// Injected by the app into every frame; only YouTube embeds act.
// While Google limits a network (many requests from it: an import's searches), it answers some of the player's requests
// with its "Sorry…" page (403, after about 7 s) or 429. The embed then waits for good, black and silent, with no event
// (2026-11-01: a third of the starts, for hours after an import's 1840 searches). Said at once to the app that loaded
// it, which loads the video again. Read from resource timings: YouTube's own code (fetch) stays untouched.
// Dec 2026: WebKit (Linux) has no `responseStatus` in its timings: the refusal went unsaid there, the embed sat at
// state -1 with no code, was blocked as a refused video and another upload was searched (more searches, more refusals).
// There the answers are read as they pass: the same promise and request go back to YouTube's code, nothing changed.
;(() => {
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname) || !location.pathname.startsWith('/embed/')) return
  // Only the app that loaded it (its origin is in the embed URL) hears it.
  const app = new URLSearchParams(location.search).get('origin')
  if (!app) return
  const stringify = JSON.stringify
  const PLAYER = /\/youtubei\/v1\/player(\?|$)/
  const heard = (address, status) => {
    if ((status === 403 || status === 429) && PLAYER.test(address)) parent.postMessage(stringify({ legato: 'refused', status }), app)
  }
  const timings = typeof PerformanceObserver === 'function' && typeof PerformanceResourceTiming === 'function' && 'responseStatus' in PerformanceResourceTiming.prototype
  if (timings) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) heard(entry.name, entry.responseStatus)
    }).observe({ type: 'resource' })
    return
  }
  const fetchFirst = window.fetch
  if (typeof fetchFirst === 'function') {
    window.fetch = function (...args) {
      const answer = fetchFirst.apply(this, args)
      answer.then((response) => heard(response.url, response.status)).catch(() => {})
      return answer
    }
  }
  if (typeof XMLHttpRequest === 'function') {
    const sendFirst = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('loadend', () => heard(this.responseURL, this.status))
      return sendFirst.apply(this, args)
    }
  }
})()
