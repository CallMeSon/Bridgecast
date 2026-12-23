// Window lifecycle of the Tauri app during a show (Windows, Tauri only).
// Run: npm run test:e2e:tauri -- tauri-live
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-live-'))
const OUTPUT_ID = 515151
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}

const launch = async () => {
  const app = await launchApp({
    backend: 'tauri',
    env: { PPT_SHARE_USER_DATA: userData, PPT_SKIP_TOUR: '1', PPT_SKIP_HOME: '1' }
  })
  await installConsoleGuard(app)
  return app
}

/** The real primary screen, and a simulated second display in one of its corners. */
const fakeDisplays = async (app) => {
  const p = (await app.getDisplays()).primaryDisplay
  const b = p.bounds
  const primary = {
    id: p.id,
    label: p.label || 'Display 1',
    width: b.width,
    height: b.height,
    primary: true,
    bounds: b
  }
  const second = {
    id: OUTPUT_ID,
    label: 'E2E OUTPUT',
    width: 1920,
    height: 1080,
    primary: false,
    bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
  }
  return { primary, second }
}

/** Waits for `what()` to turn true. (`waitForFunction` does not wait for an async predicate.) */
const until = async (what) => {
  for (let i = 0; i < 50; i++) {
    if (await what()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

const waitHdmi = (page, state) =>
  until(() => page.evaluate(async (s) => (await window.api.getHdmiStatus()).state === s, state))

const outputWindow = async (app) => (await app.listWindowsByTitle('Bridgecast HDMI'))[0]

let app = await launch()
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const { primary, second } = await fakeDisplays(app)
  await app.setFakeDisplays([primary, second])
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  check(await waitHdmi(page, 'showing'), 'the output shows on the second display')

  await app.setFakeDisplays([primary])
  check(await waitHdmi(page, 'hidden'), 'unplugging the display hides the output')
  check(
    await until(async () => (await outputWindow(app))?.visible === false),
    'the hidden output is not on any screen'
  )

  await app.setFakeDisplays([primary, second])
  check(await waitHdmi(page, 'showing'), 'plugging the display back shows the output again')
  check(
    await until(async () => (await outputWindow(app))?.visible === true),
    'the output window is visible again'
  )

  const closed = await app.closeMainWindowAndWait()
  check(closed.exited, 'closing the main window with the output on ends the app')
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).hdmi
  check(
    saved.enabled && saved.displayId === OUTPUT_ID,
    'the output setting is still saved after closing'
  )
} finally {
  await app.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
