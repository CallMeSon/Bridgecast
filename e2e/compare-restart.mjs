// What happens when a browser process dies with a slide on air: does the app come back, how long
// does it take, what is on air then, and does it restart without limit. Electron for comparison.
// Kills only processes started by this run. Windows only. Quiet.
//
// Run: BRIDGECAST_TAURI_BIN=<private copy> node e2e/compare-restart.mjs [--out=<dir>]
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { chromium } from 'playwright'
import { launchApp } from './driver/index.mjs'
import { encodeSolidPng } from './driver/png.mjs'
import { backends, outDir, processes, strayApps } from './compare-lib.mjs'

// The private copy is how a restarted app is told apart from anyone else's.
if (backends().includes('tauri') && !process.env.BRIDGECAST_TAURI_BIN) {
  throw new Error('Set BRIDGECAST_TAURI_BIN to a copy of the e2e binary used by nothing else')
}
const out = outDir('compare-restart-')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const DECK = '33333333-3333-4333-8333-333333333333'
const events = []
// Every app pid seen: one that is still exiting is not a new start.
const seen = new Set()
const newApp = () => strayApps({ kill: false }).find((p) => !seen.has(p))
const note = (backend, what) => {
  const e = { time: new Date().toISOString(), backend, what }
  events.push(e)
  console.log(`${e.time} [${backend}] ${what}`)
  fs.writeFileSync(path.join(out, 'restart.json'), JSON.stringify(events, null, 1))
}

function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-restart-data-'))
  const deck = path.join(dir, 'decks', DECK)
  fs.mkdirSync(deck, { recursive: true })
  fs.writeFileSync(path.join(deck, '001.png'), encodeSolidPng(960, 540, [40, 80, 160]))
  fs.writeFileSync(
    path.join(deck, 'deck.json'),
    JSON.stringify({
      id: DECK,
      name: 'On air',
      width: 960,
      height: 540,
      source: 'pdf',
      playback: 'images',
      slides: [{ file: '001.png', notes: '' }]
    })
  )
  fs.writeFileSync(
    path.join(dir, 'events.json'),
    JSON.stringify([
      { id: '44444444-4444-4444-8444-444444444444', name: 'Restart', deckIds: [DECK] }
    ])
  )
  return dir
}

const onAir = (win) =>
  win.evaluate(async () => {
    const [s, hdmi] = await Promise.all([window.api.getSession(), window.api.getHdmiStatus()])
    const shown = s.state.shown ? 'slide on air' : 'STANDBY, nothing on air'
    return `${shown}; event ${s.eventId ? 'selected' : 'not selected'}; HDMI ${JSON.stringify(hdmi)}`
  })

async function start(backend) {
  const app = await launchApp({
    backend,
    env: {
      PPT_SHARE_USER_DATA: seed(),
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'compare-restart-dump-')),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await win.evaluate(() => window.api.selectEvent('44444444-4444-4444-8444-444444444444'))
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
  await app.setFakeDisplays([
    { id: 1, label: 'Display 1', width: 1920, height: 1080, primary: true, bounds },
    {
      id: 2,
      label: 'Display 2',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { ...bounds, x: 1920 }
    }
  ])
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 2 }))
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), DECK)
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press('Space')
  await sleep(1500)
  note(backend, `before: ${await onAir(win)}`)
  return { app, win }
}

/** Processes started by `pid` whose command line matches. */
const children = (pid, match) =>
  processes().filter((p) => p.parent === pid && match.test(`${p.name} ${p.command ?? ''}`))
const kill = (pid) => spawnSync('taskkill', ['/PID', String(pid), '/F'])
const until = async (find, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const found = find()
    if (found) return found
  }
  return null
}

async function tauri() {
  const { app } = await start('tauri')
  const { child, cdpPort } = app.raw
  const browser = () => children(child.pid, /msedgewebview2/i)[0]
  try {
    seen.add(child.pid)
    const t0 = Date.now()
    kill(browser().pid)
    note('tauri', 'killed the WebView2 browser process of the app')
    const next = await until(newApp, 30_000)
    if (!next) return note('tauri', `no new app within 30 s; old exit code ${child.exitCode}`)
    note(
      'tauri',
      `the app restarted itself after ${Date.now() - t0} ms (old exit ${child.exitCode})`
    )
    let page = null
    let cdp = null
    for (let i = 0; i < 60 && !page; i++) {
      await sleep(500)
      cdp ??= await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`).catch(() => null)
      page = cdp
        ?.contexts()[0]
        ?.pages()
        .find((p) => p.url().includes('index.html') && !p.url().includes('#/output'))
    }
    if (!page) return note('tauri', 'the new app never showed its console')
    await page.waitForSelector('.app', { timeout: 15_000 })
    await sleep(2000)
    note('tauri', `after (${Date.now() - t0} ms): ${await onAir(page)}`)
    await cdp.close().catch(() => undefined)

    // Loop test: kill the browser of each new app as soon as it has one.
    let pid = next
    for (let n = 1; n <= 6; n++) {
      const b = await until(() => children(pid, /msedgewebview2/i)[0], 20_000)
      if (!b) return note('tauri', `loop ${n}: the app has no browser process any more`)
      seen.add(pid)
      kill(b.pid)
      const after = await until(newApp, 30_000)
      if (!after) return note('tauri', `loop ${n}: the app did not come back`)
      note('tauri', `loop ${n}: browser killed at start, the app restarted again`)
      pid = after
    }
    note('tauri', '6 restarts in a row, no limit reached')
  } finally {
    strayApps()
    await app.close().catch(() => undefined)
  }
}

async function electron() {
  const { app, win } = await start('electron')
  const pid = app.raw.process().pid
  try {
    await app.crashWindowRenderer('Bridgecast HDMI')
    await sleep(4000)
    note('electron', `after the HDMI renderer crashed: ${await onAir(win)}`)
    const gpu = children(pid, /--type=gpu-process/)[0]
    if (!gpu) return note('electron', 'no GPU process to kill')
    kill(gpu.pid)
    await sleep(4000)
    note('electron', `after the GPU process was killed: ${await onAir(win)}`)
    note('electron', 'its browser process is the app itself: if that dies the app is gone')
  } finally {
    await app.close().catch(() => undefined)
  }
}

for (const backend of backends()) {
  try {
    await (backend === 'tauri' ? tauri() : electron())
  } catch (e) {
    note(backend, `stopped: ${String(e.message ?? e).split('\n')[0]}`)
  }
}
process.exit(0)
