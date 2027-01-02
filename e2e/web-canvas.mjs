// A web page on air follows the Canvas (#225), with the real web helper (Windows): 2560x1080 to
// 1920x1080 and back. The page is red at its left edge, green at its right edge and still, so an old
// strip, a cut or a stretched picture shows. Looked at: the HDMI output (every picture it shows on
// the way), the pictures given to OMT, the Program monitor, Prepare, and a click with Interact.
// Then full screen inside a page (#229), and another address, typed in Prepare on air: the output
// keeps the page until Resume web.
// Run: node e2e/web-canvas.mjs --backend=tauri --show-windows
// The Electron app does not pass: it shows cut pictures on the way, and a still page can stay cut.
import { execFileSync } from 'node:child_process'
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
/** The button's centre, in pixels from the player's right and top: another place at each size. */
const BUTTON = { right: 400, top: 150 }
/** The player's part of the page `/player`, until it is full screen. */
const PLAYER = { width: 0.6, height: 0.8 }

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
const refusals = []
const prepState = { a: {}, b: {} }
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/click')) clicks.push(Number(req.url.split('?')[1]))
  if (req.url.startsWith('/refused')) refusals.push(decodeURIComponent(req.url.split('?')[1]))
  if (req.url.startsWith('/prep-state')) {
    const q = new URL(req.url, 'http://127.0.0.1').searchParams
    const who = q.get('who') === 'b' ? 'b' : 'a'
    const entry = Object.fromEntries(q.entries())
    const seq = Number(entry.seq || 0)
    const cur = prepState[who] ?? {}
    if (seq >= Number(cur.seq || 0)) prepState[who] = Object.assign(cur, entry)
    res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' })
    res.end('ok')
    return
  }
  if (req.url.startsWith('/prep')) {
    const u = new URL(req.url, 'http://127.0.0.1')
    const who = u.searchParams.get('who') || 'a'
    res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
    res.end(`<!doctype html><title>Prepare</title><style>
body { margin: 0; background: #204080; color: #fff; font: 16px sans-serif }
#btn { position: fixed; left: 80px; top: 40px; width: 160px; height: 50px; cursor: pointer }
#link { position: fixed; left: 80px; top: 110px; width: 160px; height: 50px; display: block; background: #335; color: #fff }
#email { position: fixed; left: 80px; top: 180px; width: 320px; height: 48px; font-size: 20px }
#opendlg { position: fixed; left: 80px; top: 250px; width: 160px; height: 50px }
#dialog { display: none; position: fixed; left: 500px; top: 200px; padding: 20px; background: #fff; color: #000 }
#dialog.open { display: block }
</style>
<button id="btn">Btn</button>
<a id="link" href="/prep2?who=${who}">Next</a>
<input id="email" type="text" autocomplete="off" />
<button id="opendlg">Dialog</button>
<div id="dialog" role="dialog">Dialog</div>
<script>
let seq = 0
const send = (p) => fetch('/prep-state?who=${who}&' + new URLSearchParams(p))
const report = () => {
  document.body.style.background = innerWidth < 1500 ? '#00ff00' : '#ff0000'
  send({ seq: ++seq, w: innerWidth, path: location.pathname, email: email.value, dlg: dialog.classList.contains('open') ? '1' : '0' })
}
report()
onresize = report
setTimeout(report, 600)
email.oninput = report
opendlg.onclick = () => { dialog.classList.add('open'); report() }
addEventListener('keydown', (e) => { if (e.key === 'Escape') { dialog.classList.remove('open'); report() } })
</script>`)
    return
  }
  const [left, right] = req.url === '/swapped' ? ['#0f0', '#f00'] : ['#f00', '#0f0']
  const { width, height } = req.url === '/player' ? PLAYER : { width: 1, height: 1 }
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  // The button and F of `/player` are its full screen, as on YouTube.
  res.end(`<!doctype html><title>Edges</title><style>
body { margin: 0; background: #888 }
#player { position: fixed; left: 0; top: 0; width: ${width * 100}%; height: ${height * 100}%;
  background: #00f }
#player div { position: absolute; top: 0; bottom: 0; width: ${EDGE * 100}% }
button { position: absolute; right: ${BUTTON.right - 50}px; top: ${BUTTON.top - 50}px;
  width: 100px; height: 100px; border: 0; background: #00f }
</style><div id="player"><div style="left: 0; background: ${left}"></div>
<div style="right: 0; background: ${right}"></div><button></button></div><script>
const player = document.getElementById('player')
const fullScreen = () =>
  (document.fullscreenElement ? document.exitFullscreen() : player.requestFullscreen())
    .catch((e) => fetch('/refused?' + encodeURIComponent(e)))
document.querySelector('button').onclick = () =>
  location.pathname === '/player' ? fullScreen() : fetch('/click?' + innerWidth)
if (location.pathname === '/player') onkeydown = (e) => e.key === 'f' && fullScreen()
</script>`)
})
await new Promise((r) => server.listen(0, r))
const port = server.address().port
const base = `http://127.0.0.1:${port}`
const otherOrigin = `http://localhost:${port}`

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
    lit: lit.length / width,
    swapped: green[0] < red[0],
    ratio: lit.length / tall,
    red: red.length / lit.length,
    green: green.length / lit.length,
    // Two pixels: a scaled picture ends in a mixed one.
    edges:
      Math.min(red[0], green[0]) - lit[0] <= 2 &&
      lit.at(-1) - Math.max(red.at(-1), green.at(-1)) <= 2
  }
}
/** The whole page of that Canvas: both edges there and as wide as they should be, not stretched. */
const whole = (p, canvas, swapped = false) =>
  p.edges &&
  p.swapped === swapped &&
  Math.abs(p.red - EDGE) < 0.015 &&
  Math.abs(p.green - EDGE) < 0.015 &&
  Math.abs(p.ratio - canvas.width / canvas.height) < 0.1
/** `/player` at this moment: not full screen, in a page as wide as the picture. */
const small = (p) =>
  p.lit > 0.99 &&
  !p.edges &&
  Math.abs(p.red - EDGE * PLAYER.width) < 0.015 &&
  Math.abs(p.green - EDGE * PLAYER.width) < 0.015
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
  const prepareOf = (id) =>
    until(() => app.windows().find((w) => w.url().includes(`#/prepare?deck=${id}`)))
  let prepare = await prepareOf(deck.id)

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

  const monitor = win.locator('.screen .stream-layer').first()
  const inPrepare = async () => pageIn(await prepare.locator('.prepare-page').screenshot())

  /** Every place that shows the page shows all of it, at this Canvas. */
  async function shownEverywhere(canvas, when = `${canvas.width}x${canvas.height}`) {
    const places = {
      HDMI: onHdmi,
      'the Program monitor': async () => pageIn(await monitor.screenshot()),
      Prepare: inPrepare
    }
    let all = true
    for (const [place, look] of Object.entries(places)) {
      let last = null
      const ok = await until(async () => whole((last = await look()), canvas), 10_000)
      check(ok, `${when}: ${place} shows the whole page (${text(last)})`)
      all &&= ok
    }
    const omt = await until(async () => omtShows(await onOmt(), canvas), 10_000)
    check(omt, `${when}: OMT gets the whole page (${JSON.stringify(await onOmt())})`)
    return all && omt
  }

  const interact = win.locator('.pgm-interact-btn')
  const interactIs = async (on) => (await interact.getAttribute('aria-pressed')) === String(on)
  async function interactOn() {
    if (!(await interactIs(true))) await interact.click()
    await win.waitForSelector('.pgm-capture')
  }
  /** A click on the button of a page or player this wide, where `picture` shows it. */
  async function press(page, picture, { width, height }, wide = width) {
    const box = await picture.boundingBox()
    await page.mouse.click(
      box.x + (box.width * (wide - BUTTON.right)) / width,
      box.y + (box.height * BUTTON.top) / height
    )
  }

  /** A click on the page's button, on the Program monitor with Interact on. */
  async function clickButton(canvas) {
    await interactOn()
    clicks.length = 0
    await press(win, monitor, canvas)
    await until(() => clicks.length, 5000)
    check(
      clicks[0] === canvas.width,
      `${canvas.width}x${canvas.height}: a click with Interact lands on the button`
    )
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
  const statusIs = (id, status) =>
    until(async () => (await app.getWebDebug())?.[id]?.status === status, 60_000)
  const resume = () => win.evaluate(() => window.api.dispatch({ type: 'resumeWeb' }))

  // Full screen inside a page. The player is a part of its page until then.
  const player = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Player'),
    [eventId, `${base}/player`]
  )
  await statusIs(player.id, 'ready')
  await win.evaluate((id) => window.api.openPrepare(id), player.id)
  prepare = await prepareOf(player.id)
  const stage = prepare.locator('.prepare-page')
  const shows = (look, wanted) => until(async () => wanted(await look(), WIDE), 10_000)
  const why = () => (refusals.length ? ` (the page was told: ${refusals.join(', ')})` : '')
  const pageWindows = () =>
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(root, 'e2e/driver/page-windows.ps1')
      ],
      { encoding: 'utf8' }
    )
      .trim()
      .split(/\r?\n/)
      .sort()
      .join('; ')
  const inPage = WIDE.width * PLAYER.width

  check(await shows(inPrepare, small), 'off air: the player is a part of its page')
  const windows = pageWindows()
  await press(prepare, stage, WIDE, inPage)
  check(
    await shows(inPrepare, whole),
    `off air: a click on full screen fills the Canvas in Prepare${why()}`
  )
  await prepare.keyboard.press('f')
  check(await shows(inPrepare, small), 'off air: the F key leaves full screen')

  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), player.id)
  check(await shows(onHdmi, small), 'on air: the player is a part of its page')
  await interactOn()
  await press(win, monitor, WIDE, inPage)
  check(
    await shownEverywhere(WIDE, 'full screen'),
    `a click on full screen fills the Canvas on every output${why()}`
  )
  const after = pageWindows()
  check(
    windows && after === windows && !after.includes('in front'),
    `full screen leaves the page windows where they are, never in front (${after})`
  )
  await win.keyboard.press('Escape')
  await until(() => interactIs(false))
  await sleep(1000)
  check(
    (await interactIs(false)) && (await shownEverywhere(WIDE, 'full screen, Interact off')),
    'Esc stops Interact and the page stays full screen'
  )
  await setCanvas(NORMAL)
  check(
    await shownEverywhere(NORMAL, 'full screen, 1920x1080'),
    'full screen follows a Canvas change'
  )
  await setCanvas(WIDE)
  await shownEverywhere(WIDE, 'full screen, 2560x1080 again')
  await interactOn()
  await press(win, monitor, WIDE)
  check(await shows(onHdmi, small), 'the button of the page leaves full screen')
  await win.keyboard.press('f')
  check(await shows(onHdmi, whole), 'the F key of the page fills the Canvas')
  await win.keyboard.press('f')
  check(await shows(onHdmi, small), 'the F key of the page leaves full screen')
  await win.keyboard.press('f')
  await shows(onHdmi, whole)

  const stop = await app.castWindow(HDMI)
  await win.evaluate((id) => window.api.reloadWeb(id), player.id)
  check(await until(async () => (await state()).webHold), 'a reload in full screen: HOLD')
  check(await shows(inPrepare, small), 'a reload ends full screen')
  check(whole(await onHdmi(), WIDE), 'HDMI keeps the full screen picture until Resume web')
  await statusIs(player.id, 'ready')
  await resume()
  check(await shows(onHdmi, small), 'Resume web puts the reloaded page on HDMI')
  check(
    (await stop()).every((png) => pageIn(png).lit > 0.99),
    'a reload in full screen shows no black picture'
  )
  await interactOn()
  await press(win, monitor, WIDE, inPage)
  check(await shows(onHdmi, whole), 'full screen works again after a reload')

  // Another address, typed while the page on air is in full screen.
  await prepare.fill('#prepare-url', `${base}/swapped`)
  await prepare.press('#prepare-url', 'Enter')
  check(await until(async () => (await state()).webHold), 'a typed address on air: HOLD')
  check(await until(async () => (await inPrepare()).swapped), 'the typed page loads in Prepare')
  check(whole(await onHdmi(), WIDE), 'HDMI keeps the page before it until Resume web')
  await statusIs(player.id, 'ready')
  await resume()
  check(
    await shows(onHdmi, (p, canvas) => whole(p, canvas, true)),
    'Resume web puts the typed page on HDMI'
  )

  // Real Prepare interactions and per-deck page zoom on 1920x1080 (same origin, off air).
  await setCanvas(NORMAL)
  const prepA = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Prep A'),
    [eventId, `${base}/prep?who=a`]
  )
  const prepB = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Prep B'),
    [eventId, `${base}/prep?who=b`]
  )
  await statusIs(prepA.id, 'ready')
  await statusIs(prepB.id, 'ready')
  await win.evaluate((id) => window.api.openPrepare(id), prepA.id)
  const prepWin = await prepareOf(prepA.id)
  await prepWin.waitForSelector('.prepare-page')
  const prepAt = async (x, y) => {
    const b = await prepWin.locator('.prepare-page').boundingBox()
    return { x: b.x + (b.width * x) / NORMAL.width, y: b.y + (b.height * y) / NORMAL.height }
  }
  const btnPos = await prepAt(160, 65)
  await prepWin.mouse.move(btnPos.x, btnPos.y)
  check(
    await until(
      async () => (await prepWin.$eval('.prepare-stage', (e) => e.style.cursor)) === 'pointer',
      5000
    ),
    'hovering the button gives the pointer cursor'
  )
  const linkPos = await prepAt(160, 135)
  await prepWin.mouse.click(linkPos.x, linkPos.y)
  check(
    await until(async () => (await prepWin.inputValue('#prepare-url')).includes('/prep2'), 10_000),
    'clicking a link in Prepare updates the address bar'
  )
  const backBtn = prepWin.getByRole('button', { name: 'Back', exact: true })
  check(await backBtn.isEnabled(), 'Back is enabled after the link')
  await backBtn.click()
  check(
    await until(
      async () => !(await prepWin.inputValue('#prepare-url')).includes('/prep2'),
      10_000
    ),
    'Back returns to /prep'
  )
  // 100% preview zoom: pan to the top-left corner, click the email field, type, and close a dialog with Esc.
  const zoomBtn = prepWin.getByRole('button', { name: /^Preview zoom \d+%/ })
  await zoomBtn.click()
  const interactBtn = prepWin.getByRole('button', { name: /^Interact/ })
  await interactBtn.click()
  const sc = await prepWin.$eval('.prepare-stage', (e) => {
    const r = e.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  for (let i = 0; i < 4; i++) {
    await prepWin.mouse.move(sc.x - 150, sc.y - 100)
    await prepWin.mouse.down()
    await prepWin.mouse.move(sc.x + 150, sc.y + 100, { steps: 6 })
    await prepWin.mouse.up()
  }
  await interactBtn.click()
  const emailPos = await prepAt(200, 204)
  await prepWin.mouse.click(emailPos.x, emailPos.y)
  await prepWin.keyboard.type('ann@example.com')
  check(
    await until(() => prepState.a.email === 'ann@example.com', 5000),
    'a click and typing at 100% land in the email field'
  )
  const dlgPos = await prepAt(160, 275)
  await prepWin.mouse.click(dlgPos.x, dlgPos.y)
  check(await until(() => prepState.a.dlg === '1', 5000), 'the page dialog is open')
  await prepWin.keyboard.press('Escape')
  check(await until(() => prepState.a.dlg === '0', 5000), 'Esc closed the page dialog')
  check(
    await prepWin.evaluate(() => document.activeElement?.classList.contains('prepare-interact')),
    'after Esc the focus is on the Interact button'
  )
  // Per-deck page zoom on the same origin survives Reload and navigation, leaves another deck on
  // the same origin untouched (even while on air), and never flashes 100% zoom on HDMI.
  check(
    await until(() => Number(prepState.a.w) === 1920 && Number(prepState.b.w) === 1920, 5000),
    `pages start at 100% (1920 px: a=${prepState.a.w}, b=${prepState.b.w})`
  )
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), prepB.id)
  await win.evaluate(([d, z]) => window.api.setWebZoom(d, z), [prepA.id, 1.5])
  check(
    await until(() => Number(prepState.a.w) === 1280, 5000),
    `150% page zoom gives innerWidth 1280 (${prepState.a.w})`
  )
  await sleep(500)
  check(Number(prepState.b.w) === 1920, 'a second deck on the same origin stays at 100%')

  prepState.a = {}
  await win.evaluate((d) => window.api.reloadWeb(d), prepA.id)
  check(
    await until(() => Number(prepState.a.w) === 1280, 10_000),
    `150% page zoom kept after Reload (${prepState.a.w})`
  )
  check(Number(prepState.b.w) === 1920, 'reloading the zoomed deck leaves the same-origin deck at 100%')

  prepState.a = {}
  await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [prepA.id, `${base}/prep2?who=a`])
  check(
    await until(() => Number(prepState.a.w) === 1280 && prepState.a.path === '/prep2', 10_000),
    `150% page zoom kept after same-origin navigation (${prepState.a.w})`
  )
  prepState.a = {}
  await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [prepA.id, `${otherOrigin}/prep2?who=a`])
  check(
    await until(() => Number(prepState.a.w) === 1280 && prepState.a.path === '/prep2', 10_000),
    `150% page zoom kept after cross-origin navigation (${prepState.a.w})`
  )
  check(Number(prepState.b.w) === 1920, 'same-origin deck on air stays at 100% after zoom and navigation')

  // On air at 150%: Reload and cross-origin navigation hold the last frame so HDMI never shows 100% (red).
  prepState.a = {}
  await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [prepA.id, `${base}/prep?who=a`])
  await until(() => Number(prepState.a.w) === 1280, 10_000)
  await statusIs(prepA.id, 'ready')
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), prepA.id)
  const midColor = (png) => {
    const { width, height, data } = decodePng(png)
    const i = (Math.floor(height * 0.7) * width + Math.floor(width * 0.7)) * 4
    return [data[i], data[i + 1], data[i + 2]]
  }
  const isGreen = ([r, g, b]) => g > 180 && r < 80 && b < 80
  const isRed = ([r, g, b]) => r > 180 && g < 80 && b < 80
  await until(async () => {
    const png = await app.captureWindowPng(HDMI)
    return png && isGreen(midColor(png))
  }, 10_000)
  const stopZoomCast = await app.castWindow(HDMI)
  prepState.a = {}
  await win.evaluate((d) => window.api.reloadWeb(d), prepA.id)
  await until(async () => (await state()).webHold, 5000)
  await until(() => Number(prepState.a.w) === 1280, 10_000)
  await statusIs(prepA.id, 'ready')
  await resume()
  await until(async () => !(await state()).webHold, 5000)
  await sleep(500)
  prepState.a = {}
  await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [prepA.id, `${otherOrigin}/prep2?who=a`])
  await until(async () => (await state()).webHold, 5000)
  await until(() => Number(prepState.a.w) === 1280, 10_000)
  await statusIs(prepA.id, 'ready')
  await resume()
  await until(async () => !(await state()).webHold, 5000)
  await sleep(500)
  const zoomFrames = (await stopZoomCast()).map((png) => midColor(png))
  check(
    zoomFrames.length > 0 && zoomFrames.every((c) => !isRed(c)),
    `on-air reload and cross-origin navigation never show 100% zoom on HDMI (${zoomFrames.length} frames)`
  )
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), prepB.id)
  await sleep(300)
  await win.evaluate(([d, z]) => window.api.setWebZoom(d, z), [prepA.id, 1])
  await until(() => Number(prepState.a.w) === 1920, 5000)
  await app.setContentSizeOf(prepWin.url(), 800, 560)
  await sleep(600)
  check(
    Number(prepState.a.w) === 1920,
    `the page stays 1920 wide with Prepare at 800x560 (${prepState.a.w})`
  )
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
