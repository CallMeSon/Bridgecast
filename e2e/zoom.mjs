// Interface zoom and where a pop-out with no saved position opens, with the same expected values on
// Electron and Tauri. Run: npm run test:e2e:zoom
// Tauri's zoom keys are pressed. Electron's are accelerators of its hidden default menu, which a
// test's synthetic key never reaches, so the menu item is clicked there.
// The centring part needs real windows: it runs on GitHub, or with --show-windows.
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { getBackend, isQuietMode, launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const TAURI = getBackend() === 'tauri'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))
const OUTPUT_ID = 515151
/** Chromium's zoom factor for a zoom level; Electron's menu moves half a level a step. */
const factor = (level) => 1.2 ** level

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

async function until(what, fn, ms = 15_000) {
  const end = Date.now() + ms
  let value = await fn()
  while (!value && Date.now() < end) {
    await sleep(100)
    value = await fn()
  }
  if (!value) throw new Error(`ASSERT: timed out waiting for ${what}`)
  return value
}

const server = http.createServer((_, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<h1>web deck</h1>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

const userData = tmp('zoom-user-')
const errors = []
let app = null
let win = null

async function launch(quiet) {
  app = await launchApp({
    quiet,
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: tmp('zoom-dump-'),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      PPT_ENGINE_FAKE: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  app.on('window', (p) => p.on('pageerror', (e) => errors.push(String(e))))
  win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
    timeout: 30_000
  })
}

/** An HDMI output, a network output and a Prepare window; returns their pages. */
async function openOutputs(deckId) {
  const p = (await app.getDisplays()).primaryDisplay
  const b = p.bounds
  await app.setFakeDisplays([
    {
      id: p.id,
      label: p.label || 'Display 1',
      width: b.width,
      height: b.height,
      primary: true,
      bounds: b
    },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  await win.evaluate(async (displayId) => {
    await window.api.setHdmi({ enabled: true, displayId })
    await window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 })
  }, OUTPUT_ID)
  await win.evaluate((d) => window.api.openPrepare(d), deckId)
  const find = (test) => () => app.windows().find((w) => test(w.url()))
  return {
    HDMI: await until(
      'the HDMI window',
      find((u) => u.includes('#/output') && !u.includes('role=omt'))
    ),
    network: await until(
      'the network output window',
      find((u) => u.includes('role=omt'))
    ),
    Prepare: await until(
      'the Prepare window',
      find((u) => u.includes('#/prepare'))
    )
  }
}

const ratio = (page) => page.evaluate(() => window.devicePixelRatio)

/** The page closes after its answer: an answer from a page that is already gone never comes. */
const closeItself = (page) => page.evaluate(() => void setTimeout(() => window.close()))

async function zoomed(page, base, level, what) {
  let got = 0
  const end = Date.now() + 8000
  do {
    got = (await ratio(page)) / base
    if (Math.abs(got - factor(level)) < 0.01) return check(true, what)
    await sleep(100)
  } while (Date.now() < end)
  check(false, `${what} (factor ${got.toFixed(3)}, not ${factor(level).toFixed(3)})`)
}

async function unzoomed(outputs, bases, what) {
  await sleep(500)
  for (const [name, page] of Object.entries(outputs)) {
    await zoomed(page, bases[name], 0, `${name} window is not zoomed ${what}`)
  }
}

const ROLES = { in: 'zoomin', out: 'zoomout', reset: 'resetzoom' }
const KEYS = { in: 'Control+Shift+Equal', out: 'Control+Minus', reset: 'Control+Digit0' }

async function zoom(page, way, times = 1) {
  for (let i = 0; i < times; i++) {
    if (TAURI) await page.keyboard.press(KEYS[way])
    else {
      await app.raw.evaluate(
        ({ Menu, BrowserWindow }, [role, url]) => {
          const target = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url)
          const all = (menu) =>
            menu.items.flatMap((item) => [item, ...(item.submenu ? all(item.submenu) : [])])
          const item = all(Menu.getApplicationMenu()).find((x) => x.role?.toLowerCase() === role)
          item.click(undefined, target, target.webContents)
        },
        [ROLES[way], page.url()]
      )
    }
    await sleep(50)
  }
}

/** A pop-out asked for without `left` and `top`, as when no position was saved. */
async function popoutWithoutPosition() {
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 10_000 }),
    win.evaluate(() => {
      window.open('/popout.html?id=noplace', 'noplace', 'width=640,height=480')
    })
  ])
  await page.waitForLoadState()
  await sleep(1000)
  return page
}

try {
  // First: once a quiet launch has started the screen guard, it kills any window on a display.
  if (!isQuietMode() || process.env.GITHUB_ACTIONS) {
    await launch(false)
    const area = await win.evaluate(() => [
      screen.availLeft,
      screen.availTop,
      screen.availWidth,
      screen.availHeight
    ])
    const page = await popoutWithoutPosition()
    // Electron's page reports the window, Tauri's its own area below the title bar: 20 px of slack.
    const [x, y, w, h] = await page.evaluate(() => [screenX, screenY, outerWidth, outerHeight])
    const off = [x + w / 2 - (area[0] + area[2] / 2), y + h / 2 - (area[1] + area[3] / 2)]
    check(
      Math.abs(off[0]) <= 20 && Math.abs(off[1]) <= 20,
      `a pop-out with no saved position is centred (off by ${off}; box ${[x, y, w, h]}, area ${area})`
    )
    await app.quitAndWait()
  } else {
    console.log('skip - centring of a new pop-out (re-run with --show-windows)')
  }
  await launch(isQuietMode())
  const base = await ratio(win)
  const deckId = await win.evaluate(async (url) => {
    const event = await window.api.createEvent('Zoom')
    return (await window.api.addWebDeck(event.id, url)).id
  }, `http://127.0.0.1:${server.address().port}/`)
  let outputs = await openOutputs(deckId)
  const bases = {}
  for (const [name, page] of Object.entries(outputs)) bases[name] = await ratio(page)

  await zoom(win, 'in')
  await zoomed(win, base, 0.5, 'Ctrl + zooms the console half a level in')
  await zoom(win, 'in')
  await zoomed(win, base, 1, 'a second Ctrl + adds another half level')
  await zoom(win, 'out')
  await zoomed(win, base, 0.5, 'Ctrl - takes half a level off')
  await zoom(win, 'reset')
  await zoomed(win, base, 0, 'Ctrl 0 resets the zoom')
  await zoom(win, 'in', 2)
  await zoomed(win, base, 1, 'zoomed for the output checks')
  await unzoomed(outputs, bases, 'with the console')

  await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())
  const [popout] = await Promise.all([
    app.waitForEvent('window', { timeout: 10_000 }),
    win.getByRole('button', { name: 'Pop out Notes', exact: true }).click()
  ])
  await popout.waitForLoadState()
  await sleep(1000)
  await zoomed(popout, base, 1, "a new pop-out has the console's zoom")
  await zoom(popout, 'in')
  await zoomed(popout, base, 1.5, 'Ctrl + in a pop-out zooms it')
  await zoomed(win, base, 1.5, 'Ctrl + in a pop-out zooms the console too')

  await win.mouse.move(200, 200)
  await win.keyboard.down('Control')
  await win.mouse.wheel(0, -300)
  await win.keyboard.up('Control')
  await sleep(800)
  await zoomed(win, base, 1.5, 'Ctrl + mouse wheel does not zoom the console')

  const max = Math.log(5) / Math.log(1.2)
  const min = Math.log(0.25) / Math.log(1.2)
  await zoom(win, 'in', 20)
  await zoomed(win, base, max, 'zoom stops at 500%')
  await zoom(win, 'out')
  await zoomed(win, base, max - 0.5, 'one step back from 500% is half a level')
  await zoom(win, 'out', 40)
  await zoomed(win, base, min, 'zoom stops at 25%')
  await zoom(win, 'in')
  await zoomed(win, base, min + 0.5, 'one step back from 25% is half a level')
  await unzoomed(outputs, bases, 'at any step')

  await zoom(win, 'reset')
  await zoom(win, 'in', 2)
  await zoomed(win, base, 1, 'zoomed before the restart')
  // Its panel docks again: the restart below opens its own pop-out.
  await closeItself(popout)
  await sleep(1000)
  await app.quitAndWait()

  await launch(isQuietMode())
  await zoomed(win, base, 1, 'the zoom is kept after a restart')
  outputs = await openOutputs(deckId)
  await unzoomed(outputs, bases, 'after a restart')
  await zoom(win, 'reset')
  await zoomed(win, base, 0, 'reset after the restart')

  if (isQuietMode()) {
    const page = await popoutWithoutPosition()
    const box = await page.evaluate(() => [screenX, screenY, outerWidth])
    check(box[0] + box[2] <= 0, `a quiet run keeps a new pop-out off screen (${box})`)
    await closeItself(page)
  }
  await app.quitAndWait()

  check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  server.close()
}
