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

/** A simulated second display (a corner of the real screen) with HDMI switched on. */
const startOutput = async (app, page) => {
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
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await page.waitForFunction(async () => (await window.api.getHdmiStatus()).state === 'showing')
}

let app = await launch()
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  await startOutput(app, page)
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
