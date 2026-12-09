// Windows only, REAL web-bridge helper: a canvas larger than the screen (2250x1080 on a
// 1920x1080 display) must still give a page window of the canvas size, so the captured
// picture is the whole page and Interact clicks land where the operator clicked.
// Run: npx electron-vite build && node e2e/web-bridge-canvas-real.mjs [width height [resize]]
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-diag-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const clicks = []
const failures = []
const page = `<!doctype html><html><body style="margin:0;width:100vw;height:100vh;background:#204080">
<script>addEventListener('mousedown', e => fetch('/click?x=' + e.clientX + '&y=' + e.clientY + '&w=' + innerWidth + '&h=' + innerHeight + '&dpr=' + devicePixelRatio))</script></body></html>`
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/click'))
    clicks.push(Object.fromEntries(new URL(req.url, 'http://x').searchParams))
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(page)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const W = Number(process.argv[2] || 2250),
  H = Number(process.argv[3] || 1080)
const resizeAfter = process.argv[4] === 'resize'

const app = await electron.launch({
  args: [root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: tmp,
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
app.process().stdout?.on('data', (c) => {
  if (/\[web\]|warn/i.test(String(c))) process.stdout.write('[main] ' + c)
})
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  console.log(
    'displays',
    JSON.stringify(
      await app.evaluate(({ screen }) =>
        screen.getAllDisplays().map((d) => ({ b: d.bounds, s: d.scaleFactor }))
      )
    )
  )
  if (!resizeAfter)
    await win.evaluate(([w, h]) => window.api.setDefaultCanvas({ width: w, height: h }), [W, H])
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Diag')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Diag' }).waitFor()
  const eventId = (await win.evaluate(() => window.api.getSession())).eventId
  const deck = await win.evaluate(([e, u]) => window.api.addWebDeck(e, u), [eventId, base + '/'])
  for (let i = 0; i < 20; i++) {
    const s = (await app.evaluate(() => globalThis.__pptWeb))?.[deck.id]
    if (s?.status === 'ready' || s?.ready) break
    await sleep(500)
  }
  console.log('status', JSON.stringify((await app.evaluate(() => globalThis.__pptWeb))?.[deck.id]))
  if (resizeAfter) {
    await win.evaluate(([w, h]) => window.api.setDefaultCanvas({ width: w, height: h }), [W, H])
    await sleep(1500)
  }
  const frame = await win.evaluate(
    async ([id, w, h]) => {
      const source = await window.api.webSourceId(id)
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: source.id,
            maxWidth: w,
            maxHeight: h,
            maxFrameRate: 30
          }
        }
      })
      const v = document.createElement('video')
      v.muted = true
      v.srcObject = stream
      await v.play().catch(() => undefined)
      await new Promise((r) => setTimeout(r, 1000))
      const out = { kind: source.kind, w: v.videoWidth, h: v.videoHeight }
      stream.getTracks().forEach((t) => t.stop())
      return out
    },
    [deck.id, W, H]
  )
  console.log('capture frame', JSON.stringify(frame), 'canvas', W, H)
  for (const [x, y] of [
    [0.5, 0.5],
    [0.9, 0.9]
  ]) {
    for (const type of ['mouseDown', 'mouseUp'])
      await win.evaluate(
        ([id, inp]) => window.api.webInput(id, inp),
        [deck.id, { kind: 'mouse', type, x, y, button: 'left', clickCount: 1 }]
      )
    await sleep(600)
    const got = clicks.at(-1)
    console.log('sent', x, y, 'page got', JSON.stringify(got))
    if (!got || Number(got.x) !== Math.round(x * Number(got.w))) failures.push(`click ${x},${y}`)
  }
  if (frame.w !== W || frame.h !== H)
    failures.push(`capture ${frame.w}x${frame.h} is not the canvas ${W}x${H}`)
  console.log(failures.length ? 'FAIL: ' + failures.join('; ') : 'PASS')
  process.exitCode = failures.length ? 1 : 0
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
