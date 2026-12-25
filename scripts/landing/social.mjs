// The picture shown when a link to the website is shared (site/assets/og.jpg, 1200×630): the name above the real
// interface, the website's demo with its invented data. Needs a Chromium browser (BROWSER, its .exe or command) and the
// demo built (`node scripts/demo.mjs` from site/).
//   node scripts/landing/social.mjs
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { Cdp, sleep, waitForPage } from '../cdp.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const DEBUG_PORT = 9477
// The size every site that shows link previews asks for. The app is drawn at its own size, then scaled into the picture.
const PICTURE = { width: 1200, height: 630 }
const APP = { width: 1500, height: 684, scale: 0.74 }

const svg = readFileSync(join(root, 'site/app/icon.svg'), 'utf8')
const font = readFileSync(join(root, 'site/app/fonts/roboto.woff2'), 'base64')
const page = (demo) => `<!doctype html><style>
  @font-face { font-family: Roboto; src: url(data:font/woff2;base64,${font}); font-weight: 100 900 }
  body { margin: 0; height: ${PICTURE.height}px; background: #131313; color: #fff; font: 900 46px/1 Roboto; letter-spacing: -0.02em; overflow: hidden }
  header { position: absolute; left: 46px; top: 22px; display: flex; align-items: center; gap: 12px }
  header svg { width: 60px; height: 60px }
  iframe { position: absolute; left: ${(PICTURE.width - APP.width * APP.scale) / 2}px; top: 98px; width: ${APP.width}px; height: ${APP.height}px; border: 0; border-radius: 12px; outline: 1px solid #2c2c2c; transform: scale(${APP.scale}); transform-origin: 0 0 }
</style><header>${svg}Legato</header><iframe src="${demo}"></iframe>`

const server = await preview({ configFile: join(root, 'site/demo/vite.config.ts'), logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } })
const demo = `http://127.0.0.1:${server.httpServer.address().port}/index.html?shot=library`
const profile = mkdtempSync(join(tmpdir(), 'legato-social-'))
const browser = spawn(process.env.BROWSER ?? 'chromium', ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--lang=en-US', 'about:blank'], { stdio: 'ignore' })
const closed = new Promise((done) => browser.once('exit', done))
try {
  const target = await waitForPage(DEBUG_PORT, { match: (t) => t.type === 'page' && t.url === 'about:blank' })
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...PICTURE, deviceScaleFactor: 1, mobile: false })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
  const { frameTree } = await cdp.send('Page.getFrameTree')
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: page(demo) })
  // The library and its covers in, the page still: the demo tells nobody but its own site when that is.
  await sleep(4000)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 })
  writeFileSync(join(root, 'site/assets/og.jpg'), Buffer.from(data, 'base64'))
  // Closed by itself, not killed: its helpers would keep files of the profile open.
  await cdp.send('Browser.close').catch(() => {})
  await closed
} finally {
  browser.kill()
  await closed
  await server.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
