// Windows only: the REAL web-bridge helper (WebView2) behind the output, on the Tauri app.
// Run: node e2e/web-engine-real.mjs --backend=tauri --show-windows
// Needs the WebView2 runtime and `npm run build:web-bridge`. The helper window is parked off
// every display; the fake output display sits to the RIGHT of every real display. No mouse or
// keyboard input: the Interact click is injected into the page by the helper.
// On Tauri the real web helper is off under test unless PPT_WEB_REAL=1, which this suite sets.
//
// Covered: the page becomes Ready from real capture frames, take puts it on air, the output
// shows the page (never black), Interact reaches the page, the helper killed while on air gives
// HOLD (the last frame stays), the supervisor restarts it, the page reopens at its address and
// Resume web ends the HOLD.
// NOT covered: the page's sound, Google sign-in.
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp, skipIfQuiet } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

skipIfQuiet('web-engine-real opens a real WebView2 page window')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const HDMI_TITLE = 'Bridgecast HDMI'
const PROBE_ID = 515152
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}
if (process.platform !== 'win32') {
  console.log('Windows only.')
  process.exit(2)
}

let clicks = 0
const page = `<!doctype html><html><head><title>Real Page</title></head>
<body style="margin:0;background:#204080"><button style="position:fixed;inset:0;width:100%;height:100%;border:0;background:#204080" onclick="fetch('/clicked')"></button></body></html>`
const server = http.createServer((req, res) => {
  if (req.url === '/clicked') {
    clicks++
    res.writeHead(204, { connection: 'close' })
    res.end()
    return
  }
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(page)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'web-real-engine-'))
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'dump-')),
    PPT_WEB_REAL: '1',
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()
win.on('pageerror', (e) => console.log('PAGEERROR', String(e)))
win.on('console', (m) => ['warning', 'error'].includes(m.type()) && console.log('[renderer]', m.type(), m.text()))
await win.waitForSelector('.app')
const api = (fn, arg) => win.evaluate(fn, arg)
const state = async () => (await api(() => window.api.getSession())).state
const dispatch = async (a) => {
  await api((x) => window.api.dispatch(x), a)
  return state()
}
async function until(fn, pred, what, t = 30000) {
  const end = Date.now() + t
  let v
  while (Date.now() < end) {
    v = await fn()
    if (pred(v)) return v
    await sleep(150)
  }
  throw new Error(`TIMEOUT ${what}: ${JSON.stringify(v)}`)
}
const web = async () => (await app.getWebDebug()) ?? {}
/** The HDMI window: the brightest channel and the blue/red balance over a few pixels. */
const hdmi = async () => {
  const f = await app.sampleWindowPixels(
    HDMI_TITLE,
    [
      [20, 20],
      [50, 50],
      [80, 80],
      [20, 80]
    ],
    100,
    100
  )
  if (!f) return null
  const px = f.px
  return {
    bright: Math.max(...px.flat()),
    blue: px.every((p) => p[2] > 90 && p[0] < 100)
  }
}

try {
  const ev = await api(() => window.api.createEvent('Web real'))
  await api((e) => window.api.selectEvent(e), ev.id)
  const deck = await api(([e, u]) => window.api.addWebDeck(e, u), [ev.id, `${base}/`])
  check(deck.source === 'web', 'web deck added')

  const eng = await app.getWebEngine()
  check(!!eng, 'the app runs the real page helper (PPT_WEB_REAL)')

  const ready = await until(
    async () => (await web())[deck.id],
    (d) => d?.status === 'ready',
    'page ready from real frames',
    60000
  )
  check(ready.status === 'ready', 'the page becomes Ready from real capture frames')

  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  await app.setFakeDisplays([
    { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: PROBE_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width + 200, y: b.y, width: 960, height: 540 }
    }
  ])
  await api((id) => window.api.setHdmi({ enabled: true, displayId: id }), PROBE_ID)
  await until(
    () => api(() => window.api.getHdmiStatus()),
    (s) => s.state === 'showing',
    'HDMI',
    20000
  )

  let st = await dispatch({ type: 'selectDeck', deckId: deck.id })
  check(st.shown?.web?.deckId === deck.id, 'take puts the page on air')
  const live = await until(hdmi, (h) => h?.blue, 'the output shows the page', 30000).catch(
    () => null
  )
  check(!!live, 'the output shows the real page (blue), not black')

  // Interact: the click is injected into the page by the helper; the page tells the server.
  await api((d) => window.api.setWebInteract(d, true), deck.id)
  const click = (type) => ({
    kind: 'mouse',
    type,
    x: 0.5,
    y: 0.5,
    button: 'left',
    clickCount: 1
  })
  for (const t of ['mouseMoved', 'mouseDown', 'mouseUp']) {
    await api(([d, i]) => window.api.webInput(d, i), [deck.id, click(t)])
  }
  await until(async () => clicks, (n) => n >= 1, 'the page got the click', 10000).catch(() => null)
  check(clicks >= 1, 'Interact: a click reaches the real page')
  await api((d) => window.api.setWebInteract(d, false), deck.id)

  // The helper dies while the page is on air: HOLD, the picture stays, then it comes back.
  await app.killWebEngine()
  st = await until(state, (s) => s.webHold === true, 'HOLD after the helper died', 15000).catch(
    () => null
  )
  check(!!st?.webHold, 'helper killed while on air: HOLD')
  const held = await hdmi()
  check(!!held?.blue, 'the output keeps the last page picture while held (never black)')
  const back = await until(
    async () => (await web())[deck.id],
    (d) => d?.status === 'ready',
    'page ready again',
    90000
  ).catch(() => null)
  check(back?.status === 'ready', 'the supervisor restarted the helper and the page is Ready again')
  st = await dispatch({ type: 'resumeWeb' })
  check(st.webHold === false && st.shown?.web?.deckId === deck.id, 'Resume web ends HOLD')
  const after = await until(hdmi, (h) => h?.blue, 'the output shows the page again', 20000).catch(
    () => null
  )
  check(!!after, 'the output shows the page again after Resume')
} catch (e) {
  console.log('FAIL - exception:', e?.message ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  server.close()
  try {
    fs.rmSync(userData, { recursive: true, force: true })
  } catch {
    // The app may still hold a file; the temp folder is disposable.
  }
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
