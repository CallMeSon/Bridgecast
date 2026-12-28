// A web page on air follows the Canvas (#225), with the real web helper (Windows): 2560x1080 to
// 1920x1080 and back. The page is red at its left edge, green at its right edge and still, so an old
// strip, a cut or a stretched picture shows. Looked at: the HDMI output (every picture it shows on
// the way), the pictures given to OMT, the Program monitor, Prepare, and a click with Interact.
// Then another address, typed in Prepare on air: the output keeps the page until Resume web.
// Run: node e2e/web-canvas.mjs --backend=tauri --show-windows
// The Electron app does not pass: it shows cut pictures on the way, and a still page can stay cut.
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { launchApp, skipIfQuiet, waitForAnswer } from './driver/index.mjs'
import { decodePng } from './driver/png.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helper = path.join(root, 'native/web-bridge/bin/Release/net48/web-bridge.exe')
if (process.platform !== 'win32' || !fs.existsSync(helper)) {
  console.log('skip - web-canvas needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-canvas opens a real web page window')

const HDMI = 'Bridgecast HDMI'
const OUTPUT_ID = 515151
const WIDE = { width: 2560, height: 1080 }
const NORMAL = { width: 1920, height: 1080 }
/** The coloured edges, as a part of the page's width. */
const EDGE = 0.08
/** The button's centre, in page pixels from the right and the top: another place at each size. */
const BUTTON = { right: 400, top: 150 }

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${what}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(ask, ms = 20_000, every = 100) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const answer = await ask()
    if (answer) return answer
  }
  return null
}

const clicks = []
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/click')) clicks.push(Number(req.url.split('?')[1]))
  const [left, right] = req.url === '/swapped' ? ['#0f0', '#f00'] : ['#f00', '#0f0']
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(`<!doctype html><title>Edges</title><style>
body { margin: 0; background: #00f }
div { position: fixed; top: 0; bottom: 0; width: ${EDGE * 100}vw }
button { position: fixed; right: ${BUTTON.right - 50}px; top: ${BUTTON.top - 50}px;
  width: 100px; height: 100px; border: 0; background: #00f }
</style><div style="left: 0; background: ${left}"></div><div style="right: 0; background: ${right}"></div>
<button onclick="fetch('/click?' + innerWidth)"></button>`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

/** The page as it is in `png`, read on one row and one column through it, below the button. */
function pageIn(png) {
  const { width, height, data } = decodePng(png)
  const is = (x, y, wanted) => {
    const i = (y * width + x) * 4
    return [0, 1, 2].every((c) => Math.abs(data[i + c] - wanted[c]) < 60)
  }
  const run = (length, hit) => Array.from({ length }, (_, i) => i).filter(hit)
  const y = Math.floor(height * 0.7)
  const lit = run(width, (x) => !is(x, y, [0, 0, 0]))
  const red = run(width, (x) => is(x, y, [255, 0, 0]))
  const green = run(width, (x) => is(x, y, [0, 255, 0]))
  const middle = Math.floor(width / 2)
  const tall = run(height, (row) => is(middle, row, [0, 0, 255])).length
  return {
    swapped: green[0] < red[0],
    ratio: lit.length / tall,
    red: red.length / lit.length,
    green: green.length / lit.length,
    // Two pixels: a scaled picture ends in a mixed one.
    edges: red[0] - lit[0] <= 2 && lit.at(-1) - green.at(-1) <= 2
  }
}
/** The whole page of that Canvas: both edges there and as wide as they should be, not stretched. */
const whole = (p, canvas) =>
  p.edges &&
  Math.abs(p.red - EDGE) < 0.015 &&
  Math.abs(p.green - EDGE) < 0.015 &&
  Math.abs(p.ratio - canvas.width / canvas.height) < 0.1
const text = (p) =>
  p && `ratio ${p.ratio.toFixed(3)}, red ${p.red.toFixed(3)}, green ${p.green.toFixed(3)}`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-canvas-'))
const app = await launchApp({
  env: {
    PPT_WEB_REAL: '1',
    PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_OMT_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Web canvas')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web canvas' }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  const setCanvas = (canvas) =>
    win.evaluate(([e, c]) => window.api.setEventCanvas(e, c), [eventId, canvas])
  await setCanvas(WIDE)

  const deck = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Edges'),
    [eventId, `${base}/`]
  )
  const ready = await until(
    async () => (await app.getWebDebug())?.[deck.id]?.status === 'ready',
    60_000
  )
  check(ready, 'the page is Ready from its real capture')

  const { primaryDisplay: p } = await app.getDisplays()
  const b = p.bounds
  await app.setFakeDisplays([
    { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width + 200, y: b.y, width: 960, height: 540 }
    }
  ])
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deck.id)
  await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await win.evaluate(() => window.api.setNetworkContentOnly(false))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Web canvas', fps: 30 }))
  await win.evaluate((id) => window.api.openPrepare(id), deck.id)
  const prepare = await until(() => app.windows().find((w) => w.url().includes('#/prepare')))

  const onHdmi = async () => {
    const png = await app.captureWindowPng(HDMI)
    return png && pageIn(png)
  }
  /** The last picture given to OMT: its size, and its left edge, middle and right edge. */
  const onOmt = async () => {
    const omt = (await app.getNetDebug())?.targets?.find((t) => t.id === 'omt')
    return omt?.last && omt.lastPx ? omt : null
  }
  const omtShows = (omt, { width, height }) =>
    omt?.last.width === width &&
    omt.last.height === height &&
    omt.lastPx.every((px, i) =>
      px.every((v, c) => Math.abs(v - (c === [0, 2, 1][i] ? 255 : 0)) < 60)
    )

  /** Every place that shows the page shows all of it, at this Canvas. */
  async function shownEverywhere(canvas) {
    const size = `${canvas.width}x${canvas.height}`
    const places = {
      HDMI: onHdmi,
      'the Program monitor': async () =>
        pageIn(await win.locator('.screen .stream-layer').first().screenshot()),
      Prepare: async () => pageIn(await prepare.locator('.prepare-page').screenshot())
    }
    for (const [place, look] of Object.entries(places)) {
      let last = null
      const ok = await until(async () => whole((last = await look()), canvas), 10_000)
      check(ok, `${size}: ${place} shows the whole page (${text(last)})`)
    }
    const omt = await until(async () => omtShows(await onOmt(), canvas), 10_000)
    check(omt, `${size}: OMT gets the whole page (${JSON.stringify(await onOmt())})`)
  }

  /** A click on the page's button, on the Program monitor with Interact on. */
  async function clickButton({ width, height }) {
    const interact = win.locator('.pgm-interact-btn')
    if ((await interact.getAttribute('aria-pressed')) !== 'true') await interact.click()
    await win.waitForSelector('.pgm-capture')
    const box = await win.locator('.screen .stream-layer').first().boundingBox()
    clicks.length = 0
    await win.mouse.click(
      box.x + (box.width * (width - BUTTON.right)) / width,
      box.y + (box.height * BUTTON.top) / height
    )
    await until(() => clicks.length, 5000)
    check(clicks[0] === width, `${width}x${height}: a click with Interact lands on the button`)
  }

  await shownEverywhere(WIDE)
  await clickButton(WIDE)
  for (const [from, to] of [
    [WIDE, NORMAL],
    [NORMAL, WIDE]
  ]) {
    const name = `${from.width}x${from.height} to ${to.width}x${to.height}`
    const stop = await app.castWindow(HDMI)
    const begin = Date.now()
    await setCanvas(to)
    let omtAt = null
    await until(async () => omtShows(await onOmt(), to) && (omtAt = Date.now()), 10_000, 20)
    await sleep(1000)
    const pictures = (await stop()).map((png) => ({ ms: png.at - begin, page: pageIn(png) }))
    const right = pictures.find((x) => x.ms > 0 && whole(x.page, to))
    console.log(
      `${name}: first right picture after ${right?.ms.toFixed(0)} ms on HDMI, ` +
        `${omtAt && omtAt - begin} ms on OMT`
    )
    for (const x of pictures) console.log(`  ${x.ms.toFixed(0)} ms: ${text(x.page)}`)
    check(right, `${name}: HDMI gets the page at its new size`)
    check(
      pictures.every((x) => whole(x.page, from) || whole(x.page, to)),
      `${name}: HDMI shows only whole pictures on the way`
    )
    await shownEverywhere(to)
    await clickButton(to)
  }

  const state = () => win.evaluate(() => window.api.getSession().then((s) => s.state))
  await prepare.fill('#prepare-url', `${base}/swapped`)
  await prepare.press('#prepare-url', 'Enter')
  check(await until(async () => (await state()).webHold), 'a typed address on air: HOLD')
  const loaded = () => prepare.locator('.prepare-page').screenshot().then(pageIn)
  check(await until(async () => (await loaded()).swapped), 'the typed page loads in Prepare')
  check(whole(await onHdmi(), WIDE), 'HDMI keeps the page before it until Resume web')
  await until(async () => (await app.getWebDebug())?.[deck.id]?.status === 'ready')
  await win.evaluate(() => window.api.dispatch({ type: 'resumeWeb' }))
  check(await until(async () => (await onHdmi()).swapped), 'Resume web puts the typed page on HDMI')
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
