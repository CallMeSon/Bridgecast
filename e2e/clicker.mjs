// Global clicker: keys are claimed only while no Bridgecast window has focus, and a press steps the Program.
// Run: npm run test:e2e:clicker  (builds first)
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-clicker-'))
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const launch = async (extra = {}) => {
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: path.join(userData, 'dump.json'),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_TOUR: '1',
      PPT_SKIP_HOME: '1',
      PPT_KEY_HOOK_FAKE: '',
      ELECTRON_RENDERER_URL: '',
      ...extra
    }
  })
  await installConsoleGuard(app)
  return app
}
let app = await launch()
const hookPress = (vk) => app.pressKeyHook(vk)
const status = () => app.getClickerStatus()
const press = (k) => app.pressClicker(k)
// OS focus cannot be moved reliably from a test: force what the app reports.
const setFocus = (on) => app.setAppFocus(on)
let page
const prog = () => page.evaluate(async () => (await window.api.getSession()).state)
const index = async () => (await prog()).shown?.index
const until = async (fn, what) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  check(false, `timed out: ${what}`)
}
// A fresh library with one deck on air.
const goLive = async () => {
  page = await app.firstWindow()
  await page.waitForSelector('header')
  await page.click('.newbtn')
  await page.fill('[data-testid=new-event-name]', 'Clicker')
  await page.press('[data-testid=new-event-name]', 'Enter')
  await page.waitForSelector('.otab')
  await page.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures', 'sample.pdf'))
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-testid=decks] .deck[data-deck-id]:not(.busy)').length >= 1,
    null,
    { timeout: 60_000 }
  )
  await page.locator('[data-testid=decks] .deck').first().click()
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Space')
  await page.waitForFunction(
    () => document.querySelector('[data-testid=tally]')?.textContent === 'LIVE'
  )
}

try {
  await goLive()

  await setFocus(true)
  let st = await status()
  check(st.enabled && !st.active, 'focused: global keys are not claimed')
  check((await press('PageDown')) === false, 'focused: no handler to press')

  await setFocus(false)
  st = await status()
  check(
    st.enabled && (st.active || st.failed.length > 0),
    `blurred: keys are claimed or reported as failed (${JSON.stringify(st)})`
  )
  if (app.raw?.evaluate) {
    const real = await app.raw.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('PageDown')
    )
    check(real === false, 'a test run claims no real system key')
  }
  if (st.active) {
    const before = await index()
    check(await press('PageDown'), 'blurred: PageDown handler exists')
    const after = await index()
    check(after === before + 1, `PageDown advances the Program (${before} -> ${after})`)
    await press('PageUp')
    check((await index()) === before, 'PageUp goes back')
  }

  await setFocus(true)
  check(!(await status()).active, 'focus again: keys released')

  // Off air: the keys go back to other apps.
  await page.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  await setFocus(false)
  st = await status()
  check(!st.onAir && !st.active, 'off air in the background: keys are not claimed')
  check((await press('PageDown')) === false, 'off air: no handler to press')
  await setFocus(true)
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Space')
  await page.waitForFunction(
    () => document.querySelector('[data-testid=tally]')?.textContent === 'LIVE'
  )

  await setFocus(false)
  await page.evaluate(() => window.api.setClicker(false))
  st = await status()
  check(!st.enabled && !st.active, 'turned off: keys released while in the background')
  await page.evaluate(() => window.api.setClicker(true))
  check((await status()).enabled, 'turned on again')
  await app.close()

  // With the (fake) keyboard hook the keys are ours alone.
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-clicker-hook-'))
  app = await launch({ PPT_KEY_HOOK_FAKE: '1' })
  await goLive()
  await setFocus(false)
  await until(async () => (await status()).mode === 'exclusive', 'hook ready')
  check((await status()).active, 'hook: keys taken in the background')
  const chip = () => page.getAttribute('[data-testid=clicker-chip]', 'data-state')
  await until(async () => (await chip()) === 'taken', 'chip says Keys taken')
  // One click turns the clicker off, a second one on again; Space after it is still Next.
  await page.click('[data-testid=clicker-chip]')
  await until(async () => (await chip()) === 'off', 'chip says Clicker off')
  check(!(await status()).enabled, 'chip click turns the clicker off')
  await page.click('[data-testid=clicker-chip]')
  await page.click('[data-testid=clicker-confirm-yes]')
  await until(async () => (await status()).mode === 'exclusive', 'hook ready again')
  await setFocus(true)
  const at = await index()
  await page.keyboard.press('Space')
  await until(async () => (await index()) === at + 1, 'Space after a chip click steps')
  check((await status()).enabled, 'Space did not press the chip')
  await page.keyboard.press('ArrowLeft')
  await until(async () => (await index()) === at, 'back')
  await setFocus(false)
  let before = await index()
  check(await hookPress(34), 'hook: PageDown is taken')
  await until(async () => (await index()) === before + 1, 'PageDown advances')
  check(await hookPress(33), 'hook: PageUp is taken')
  await until(async () => (await index()) === before, 'PageUp goes back')
  check(await hookPress(40), 'hook: Down is taken')
  await until(async () => (await index()) === before + 1, 'Down advances')
  check((await hookPress(0x42)) === false, 'hook: B is not taken by default')
  await page.evaluate(() => window.api.setClickerKeys(['b']))
  check(await hookPress(0x42), 'hook: B is taken once picked')
  await until(async () => (await prog()).black, 'B blacks out')
  check((await hookPress(34)) === false, 'hook: an unpicked key passes')
  await hookPress(0x42)
  await setFocus(true)
  check((await hookPress(0x42)) === false, 'hook: focused, nothing is taken')
  await setFocus(false)
  await page.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  check((await hookPress(0x42)) === false, 'hook: off air, nothing is taken')
  await until(
    async () => (await page.getAttribute('[data-testid=clicker-chip]', 'data-state')) === 'free',
    'chip says Keys free off air'
  )
  await app.close()

  // Helper missing: the old globalShortcut path, and Settings is told why.
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-clicker-missing-'))
  // On GitHub nobody types: the Tauri app claims the real shortcuts there.
  const real = process.env.GITHUB_ACTIONS ? { PPT_REAL_SHORTCUTS: '1' } : {}
  app = await launch({ PPT_KEY_HOOK_FAKE: 'missing', ...real })
  await goLive()
  await setFocus(false)
  await until(async () => !!(await status()).problem, 'helper reported missing')
  st = await status()
  check(
    st.mode === 'shortcut' && (st.active || st.failed.length > 0),
    `missing helper: shortcuts used (${JSON.stringify(st)})`
  )
  if (app.closeMainWindowAndWait) {
    // On air, so the console asks first.
    const closing = app.closeMainWindowAndWait(20_000)
    await page
      .getByTestId('close-on-air-yes')
      .click()
      .catch(() => {})
    const closed = await closing
    check(
      closed.exited && closed.ms < 5000,
      `the app ends at once with shortcut keys claimed (${closed.ms} ms)`
    )
  }
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
