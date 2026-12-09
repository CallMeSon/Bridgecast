// Auto-update in real Electron (Playwright) with the fake engine (PPT_UPDATE_FAKE=1).
// Run: npm run test:e2e:update  (builds first). Headless: xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:update
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
let failed = 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function check(cond, name, detail = '') {
  if (cond) {
    passed++
    console.log(`ok - ${name}`)
  } else {
    failed++
    console.log(`FAIL - ${name}${detail ? ` (${detail})` : ''}`)
  }
}

/** One launch with its own library. The fake engine offers 99.0.0 after ~15 s. */
async function launch(userData) {
  const app = await electron.launch({
    args: [...linuxArgs, root],
    cwd: root,
    env: {
      ...process.env,
      PPT_SHARE_USER_DATA: userData,
      PPT_UPDATE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  const win = await app.firstWindow()
  await win.waitForSelector('.app', { timeout: 30_000 })
  return { app, win }
}

const status = (win) => win.evaluate(() => window.api.getUpdateStatus())

// --- Announcement, automatic download, key guard and the on-air install gate ---
{
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-update-live-'))
  const { app, win } = await launch(userData)
  try {
    const chip = win.getByTestId('update-chip')
    await chip.waitFor({ timeout: 20_000 })
    check((await chip.innerText()).trim() === 'Update 99.0.0', 'header chip shows Update 99.0.0')
    check(await win.getByTestId('update-banner').isVisible(), 'update popover is visible')
    // Nothing is on air, so the download starts by itself and ends ready to install.
    const primary = win.getByTestId('update-primary')
    await win.waitForFunction(
      () =>
        document.querySelector('[data-testid=update-primary]')?.textContent?.trim() ===
        'Restart and install',
      null,
      { timeout: 10_000 }
    )
    check(true, 'the update downloads by itself and the action becomes Restart and install')
    check((await status(win)).kind === 'ready', 'the update is ready without any click')
    check(!(await primary.isDisabled()), 'install is offered while nothing is on air')

    // A real fixture deck, imported like the other suites do, so Space can take a slide.
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Update Event')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Update Event' }).waitFor()
    await win.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample.pdf'))
    await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })

    // Space on the focused install button is Program's take, never a restart.
    await primary.focus()
    check(
      await win.evaluate(() => document.activeElement?.dataset?.testid === 'update-primary'),
      'the Restart and install button has focus'
    )
    await win.keyboard.press('Space')
    await win.waitForFunction(
      () => document.querySelector('[data-testid=tally]')?.textContent === 'LIVE',
      null,
      { timeout: 5000 }
    )
    check(
      (await win.getByTestId('pos').innerText()).trim() === '01 / 03',
      'Space with the install button focused takes the slide live'
    )
    check((await status(win)).kind === 'ready', 'Space did not start the install')

    // Install is refused while live.
    check(await primary.isDisabled(), 'install is disabled while a slide is live')
    check(
      (await win.getByTestId('update-on-air-reason').innerText()).trim() ===
        'Something is on air. Take it off air or wait until the show ends.',
      'the popover shows the on-air reason'
    )
    check(
      (await win.evaluate(() => window.api.installUpdate())) === false,
      'installUpdate() is refused while on air'
    )
    check((await status(win)).kind === 'ready', 'the app is still running with the update ready')
  } finally {
    await app.close()
  }
}

// --- Skip this version (after the automatic download) hides the UI and survives a relaunch ---
{
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-update-skip-'))
  {
    const { app, win } = await launch(userData)
    try {
      await win.getByTestId('update-chip').waitFor({ timeout: 20_000 })
      await win.getByTestId('update-skip').click()
      await win.getByTestId('update-chip').waitFor({ state: 'detached' })
      await win.getByTestId('update-banner').waitFor({ state: 'detached' })
      check(true, 'Skip this version hides the chip and the popover')
      check((await status(win)).kind === 'idle', 'skipping leaves the update status idle')
    } finally {
      await app.close()
    }
  }
  {
    const { app, win } = await launch(userData)
    try {
      // Wait past the 15 s first check: the fake still offers 99.0.0, so an unskipped
      // build would announce it again here.
      await sleep(18_000)
      check(
        (await win.getByTestId('update-chip').count()) === 0,
        'no chip after relaunch (skip survived)'
      )
      check((await win.getByTestId('update-banner').count()) === 0, 'no popover after relaunch')
      check((await status(win)).kind === 'idle', 'the relaunch stays idle after its fresh check')
    } finally {
      await app.close()
    }
  }
  {
    const { app, win } = await launch(userData)
    try {
      // A manual check from Settings > About brings the skipped version back.
      await win.click('button.gear')
      await win.getByTestId('update-check').click()
      await win.getByTestId('update-chip').waitFor({ timeout: 10_000 })
      check(true, 'Check for updates in Settings brings the skipped version back')
      check(
        !/up to date/i.test(await win.locator('.about-update-status').innerText()),
        'About does not say up to date for a skipped newer version'
      )
    } finally {
      await app.close()
    }
  }
}

console.log(`\nUPDATE: ${passed} ok, ${failed} FAIL`)
if (failed) process.exit(1)
