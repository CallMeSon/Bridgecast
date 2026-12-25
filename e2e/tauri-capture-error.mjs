// OMT and NDI say so when Windows refuses to capture their picture. The e2e build refuses the
// capture on request. Windows, Tauri only: Electron paints its network output without a capture.
// Run: npm run test:e2e:tauri -- tauri-capture-error
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT_ID = 515151
const shots = process.env.E2E_SHOTS_DIR
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-capture-'))
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (await what()) return true
  }
  return false
}

const errorText = (name, verb) =>
  `${name} ${verb}: Windows refused to capture the output. Turn ${name} off and on.`

const app = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: userData, // the frames the fake senders got
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: '1'
  }
})
try {
  await installConsoleGuard(app)
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  // Every status the operator window was told, in order.
  await page.evaluate(() => {
    window.__seen = { omt: [], ndi: [] }
    window.api.onOmtStatus((s) => window.__seen.omt.push(s.state))
    window.api.onNdiStatus((s) => window.__seen.ndi.push(s.state))
  })
  const forget = () => page.evaluate(() => (window.__seen = { omt: [], ndi: [] }))
  const seen = () => page.evaluate(() => window.__seen)
  const status = () =>
    page.evaluate(async () => ({
      omt: await window.api.getOmtStatus(),
      ndi: await window.api.getNdiStatus()
    }))
  const both = async (state) => {
    const s = await status()
    return s.omt.state === state && s.ndi.state === state
  }
  const turn = (enabled) =>
    page.evaluate(async (on) => {
      await window.api.setOmt({ enabled: on, name: 'Bridgecast', fps: 30 })
      await window.api.setNdi({ enabled: on, name: 'Bridgecast' })
    }, enabled)
  const frames = async () => (await app.getOmtDebug()).frames
  const isWhite = (px) => !!px && px.every((p) => Math.min(...p) > 200)

  await page.click('.newbtn')
  await page.fill('[data-testid=new-event-name]', 'Capture')
  await page.press('[data-testid=new-event-name]', 'Enter')
  await page.locator('[role=tab][aria-selected=true]', { hasText: 'Capture' }).waitFor()
  await page.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample.pdf'))
  await page.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })
  await page.keyboard.press('Space')

  await app.refuseCapture(true)
  await turn(true)
  check(await until(() => both('error')), 'a capture refused at start is an error on OMT and NDI')
  const start = await status()
  check(
    start.omt.message === errorText('OMT', 'could not start') &&
      start.ndi.message === errorText('NDI', 'could not start'),
    `the error names the output and what to do (${start.omt.message})`
  )
  const early = await seen()
  check(
    !early.omt.includes('running') && !early.ndi.includes('running'),
    `an output without a picture never says running (${early.omt})`
  )
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    for (const id of ['omt', 'ndi']) {
      await page.getByTestId(`output-chip-${id}`).click()
      const text = page
        .getByTestId('output-popover')
        .getByText('Windows refused to capture')
        .first()
      check(await until(() => text.isVisible(), 5000), `the ${id} menu shows the error (${theme})`)
      await sleep(300)
      if (shots) await page.screenshot({ path: path.join(shots, `error-${id}-${theme}.png`) })
      await page.keyboard.press('Escape')
    }
  }

  await app.refuseCapture(false)
  check(await until(() => both('running')), 'the error clears by itself when the picture comes')
  check(
    await until(async () => isWhite((await frames())?.lastPx)),
    'the slide is sent after the error cleared'
  )

  await forget()
  await app.refuseCapture(true)
  await sleep(1000)
  await app.refuseCapture(false)
  await sleep(1500)
  const short = await seen()
  check(
    (await both('running')) && ![...short.omt, ...short.ndi].some((s) => s !== 'running'),
    `a refusal of one second changes no status (${JSON.stringify(short)})`
  )

  await page.evaluate(() => window.api.dispatch({ type: 'toggleBlack' }))
  const isBlack = async () => (await frames()).lastPx.every((p) => Math.max(...p) <= 8)
  check(await until(isBlack), 'Black is sent')
  await sleep(4000) // longer than the 3 s after which a missing picture is an error
  check(await both('running'), 'Black is a picture, not an error')
  await page.evaluate(() => window.api.dispatch({ type: 'toggleBlack' }))
  check(await until(async () => isWhite((await frames()).lastPx)), 'the slide is back after Black')

  const primary = (await app.getDisplays()).primaryDisplay
  const { x, y, width, height } = primary.bounds
  await app.setFakeDisplays([
    { ...primary, label: 'Display 1', width, height, primary: true },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: x + width - 960, y: y + height - 540, width: 960, height: 540 }
    }
  ])
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  const hdmiShowsSlide = async () => {
    const shot = await app.sampleWindowPixels('Bridgecast HDMI', [[960, 100]], 1920, 1080)
    const { state } = await page.evaluate(() => window.api.getHdmiStatus())
    return state === 'showing' && isWhite(shot?.px)
  }
  check(await until(hdmiShowsSlide), 'HDMI shows the slide')
  const before = await frames()
  await app.refuseCapture(true)
  check(await until(() => both('error')), 'a capture that ends in the show is an error')
  check(
    (await status()).omt.message === errorText('OMT', 'stopped'),
    'the error of a running output says that it stopped'
  )
  const during = await frames()
  check(
    isWhite(during.lastPx) &&
      during.count > before.count &&
      during.blackAfterContent === before.blackAfterContent,
    `the last good picture is still sent (${before.count} -> ${during.count} frames)`
  )
  check(await hdmiShowsSlide(), 'HDMI still shows the slide while the network picture is lost')

  await turn(false)
  await app.refuseCapture(false)
  await turn(true)
  check(await until(() => both('running')), 'turning the outputs off and on clears the error')
} finally {
  await app.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
