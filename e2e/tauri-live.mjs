// Window lifecycle of the Tauri app during a show (Windows, Tauri only).
// Run: npm run test:e2e:tauri -- tauri-live
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { encodeSolidPng } from './driver/png.mjs'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-live-'))
const OUTPUT_ID = 515151
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}

const powershell = (command) =>
  execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim()

const launch = async ({ guard = true } = {}) => {
  const app = await launchApp({
    backend: 'tauri',
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_SKIP_TOUR: '1',
      PPT_SKIP_HOME: '1',
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1'
    }
  })
  if (guard) await installConsoleGuard(app)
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
const until = async (what, tries = 50) => {
  for (let i = 0; i < tries; i++) {
    if (await what()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

const waitHdmi = (page, state) =>
  until(
    () => page.evaluate(async (s) => (await window.api.getHdmiStatus()).state === s, state),
    100
  )

const outputWindow = async (app) => (await app.listWindowsByTitle('Bridgecast HDMI'))[0]

// Saved by a build that numbered the displays by their place in Windows' list.
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ hdmi: { enabled: false, displayId: 1 } })
)

let app = await launch()
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const real = await page.evaluate(async () => ({
    ids: (await window.api.listDisplays()).map((d) => d.id),
    saved: (await window.api.getSettings()).hdmi.displayId
  }))
  check(
    real.ids.every((id) => id > 0xffffffff) && new Set(real.ids).size === real.ids.length,
    `a display id comes from the monitor, not from its place in the list (${real.ids})`
  )
  check(
    real.saved === real.ids[0],
    `a saved place in the list becomes that monitor (${real.saved})`
  )
  // Tauri does not order a command's reply against the events sent meanwhile. Here the Program
  // goes Black after the event switch has answered and before the console reads the answer.
  // Black reads as STANDBY without a KV, so the new event gets one. Before the output is on:
  // the air event's saved outputs take over, and the later checks read the output's setting.
  const kv = path.join(userData, 'kv.png')
  fs.writeFileSync(kv, encodeSolidPng(96, 54, [220, 30, 90]))
  await page.evaluate((kvFile) => {
    const real = window.api.selectEvent
    window.api.selectEvent = async (id) => {
      const reply = await real(id)
      await window.api.setKv(id, kvFile)
      await window.api.dispatch({ type: 'toggleBlack' })
      await new Promise((r) => setTimeout(r, 300))
      window.api.selectEvent = real
      setTimeout(() => (window.__replied = true), 300)
      return reply
    }
  }, kv)
  await page.click('[data-testid=home-btn]')
  await page.click('[data-testid=home-new]')
  await page.fill('[data-testid=new-event-name]', 'Late reply')
  await page.press('[data-testid=new-event-name]', 'Enter')
  await page.waitForFunction(() => window.__replied)
  const shown = await page.getByTestId('tally').textContent()
  check(/black/i.test(shown), `a late reply does not put the console behind the Program (${shown})`)
  await page.evaluate(() => window.api.dispatch({ type: 'toggleBlack' }))

  // The same for a sound setting: the answer of Mute all is held back until a newer change has
  // arrived. The console must keep the newer one.
  await page.click('[data-testid=output-chip-sound]')
  const sound = page.locator('[data-testid=output-popover][data-popover=sound]')
  await page.evaluate(() => {
    const real = window.api.patchAudio
    window.api.patchAudio = async (patch) => {
      const reply = await real(patch)
      window.api.patchAudio = real
      await new Promise((release) => (window.__releaseAudio = release))
      setTimeout(() => (window.__audioReplied = true), 300)
      return reply
    }
  })
  await sound.getByTestId('audio-mute').click()
  await page.waitForFunction(() => window.__releaseAudio)
  await page.evaluate(() => window.api.setAudio({ deviceId: 'gone-device', muted: false }))
  await sound.getByTestId('audio-missing').waitFor()
  await page.evaluate(() => window.__releaseAudio())
  await page.waitForFunction(() => window.__audioReplied)
  const muted = (await sound.getByTestId('audio-mute').getAttribute('data-selected')) !== null
  const warned = await sound.getByTestId('audio-missing').isVisible()
  check(
    !muted && warned,
    `a late sound reply does not put the console behind the saved sound (Mute all ${muted}, warning ${warned})`
  )
  await page.evaluate(() => window.api.setAudio({ deviceId: null, muted: false }))
  await page.keyboard.press('Escape')

  const { primary, second } = await fakeDisplays(app)
  await app.setFakeDisplays([primary, second])

  // The other output settings: the same held answer, for HDMI and for OMT.
  const switchedOn = async (pop, testId) =>
    (await pop.getByTestId(testId).getAttribute('data-selected')) !== null
  /** The answer of the next `window.api[name]` waits for `releaseAnswer`. */
  const holdAnswer = (name) =>
    page.evaluate((n) => {
      const real = window.api[n]
      window.__releaseAnswer = window.__answered = undefined
      window.api[n] = async (value) => {
        window.api[n] = real
        const reply = await real(value)
        await new Promise((release) => (window.__releaseAnswer = release))
        setTimeout(() => (window.__answered = true), 300)
        return reply
      }
    }, name)
  const releaseAnswer = async () => {
    await page.evaluate(() => window.__releaseAnswer())
    await page.waitForFunction(() => window.__answered)
  }

  // The saved display is the operator's: choose the second one, or turning HDMI on is refused.
  await page.evaluate((id) => window.api.setHdmi({ enabled: false, displayId: id }), OUTPUT_ID)
  await page.click('[data-testid=output-chip-hdmi]')
  const hdmiPop = page.locator('[data-testid=output-popover][data-popover=hdmi]')
  await holdAnswer('setHdmi')
  await hdmiPop.getByTestId('hdmi-switch').click()
  await page.waitForFunction(() => window.__releaseAnswer)
  await page.evaluate((id) => window.api.setHdmi({ enabled: false, displayId: id }), OUTPUT_ID)
  await releaseAnswer()
  const hdmiOn = await switchedOn(hdmiPop, 'hdmi-switch')
  check(
    !hdmiOn,
    `a late HDMI reply does not put the console behind the saved HDMI switch (on: ${hdmiOn})`
  )
  await page.keyboard.press('Escape')

  await page.click('[data-testid=output-chip-omt]')
  const omtPop = page.locator('[data-testid=output-popover][data-popover=omt]')
  await holdAnswer('setOmt')
  await omtPop.getByTestId('omt-switch').click()
  await page.waitForFunction(() => window.__releaseAnswer)
  await page.evaluate(() => window.api.setOmt({ enabled: false, name: 'Live', fps: 30 }))
  await releaseAnswer()
  const omtOn = await switchedOn(omtPop, 'omt-switch')
  check(
    !omtOn,
    `a late OMT reply does not put the console behind the saved OMT switch (on: ${omtOn})`
  )

  // A name being typed stays, with the keyboard, when another setting is saved meanwhile.
  const omtName = omtPop.getByTestId('omt-name')
  const savedName = await omtName.inputValue()
  await omtName.fill('Half typed')
  await page.evaluate(() => window.api.setNetworkContentOnly(false))
  await new Promise((r) => setTimeout(r, 500))
  const typed = await omtName.inputValue()
  const focused = await omtName.evaluate((el) => el === el.ownerDocument.activeElement)
  check(
    typed === 'Half typed' && focused,
    `a name being typed stays when settings arrive (${typed}, focused ${focused})`
  )
  await omtName.fill(savedName)
  await page.evaluate(() => window.api.setNetworkContentOnly(true))
  await page.keyboard.press('Escape')

  // The clicker switch: on by default, turned off here and on again before the answer arrives.
  await page.click('button.gear')
  const settings = page.getByTestId('settings-page')
  await page.getByTestId('settings-nav-shortcuts').click()
  await holdAnswer('setClicker')
  await settings.getByTestId('settings-global-clicker').click()
  await page.waitForFunction(() => window.__releaseAnswer)
  await page.evaluate(() => window.api.setClicker(true))
  await releaseAnswer()
  const clickerOn = await switchedOn(settings, 'settings-global-clicker')
  check(
    clickerOn,
    `a late clicker reply does not put the console behind the saved clicker switch (on: ${clickerOn})`
  )
  await page.keyboard.press('Escape')

  // Two imports that end close together each read the deck list. The first answer is held back
  // until the second deck is listed: the older read must not take it away.
  const deckRows = () => page.locator('.decks [data-deck-id]').count()
  const importFolder = (id) =>
    page.evaluate(
      async ([job, dir]) => {
        const { eventId } = await window.api.getSession()
        await window.api.importDecks(eventId, [{ id: job, path: dir }])
      },
      [id, path.resolve('fixtures/video-deck')]
    )
  // One deck first: the first deck of an event also makes the slide warm-up read the list, and
  // the answer held below must be the console's.
  await importFolder('two-0')
  await until(async () => (await deckRows()) === 1)
  const decksBefore = await deckRows()
  await holdAnswer('listDecks')
  await importFolder('two-1')
  await page.waitForFunction(() => window.__releaseAnswer)
  await importFolder('two-2')
  await until(async () => (await deckRows()) === decksBefore + 2)
  await releaseAnswer()
  const decksAfter = await deckRows()
  check(
    decksAfter === decksBefore + 2,
    `an older deck list does not hide a newer import (${decksBefore} decks, then ${decksAfter})`
  )

  // An event that comes while the first read is on its way is newer than the read.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('hold-first-read')) return
    sessionStorage.removeItem('hold-first-read')
    const gate = new Promise((release) => (window.__releaseRead = release))
    let api
    Object.defineProperty(window, 'api', {
      configurable: true,
      get: () => api,
      set: (value) => {
        const real = value.getSettings
        value.getSettings = async () => {
          const read = await real()
          window.__readDone = true
          await gate
          return read
        }
        api = value
      }
    })
  })
  await page.evaluate(() => sessionStorage.setItem('hold-first-read', '1'))
  await page.reload()
  await page.waitForFunction(() => window.__readDone)
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await waitHdmi(page, 'showing')
  await page.evaluate(() => window.__releaseRead())
  const badge = () => page.getByTestId('hdmi-status').textContent()
  await until(async () => (await badge()) === 'HDMI live')
  check(
    (await badge()) === 'HDMI live',
    `an event during the first read wins over it (${await badge()})`
  )
  await page.evaluate((id) => window.api.setHdmi({ enabled: false, displayId: id }), OUTPUT_ID)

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

  // The output renderer dies while its window is hidden.
  await app.setFakeDisplays([primary])
  await waitHdmi(page, 'hidden')
  await app.crashWindowRenderer('Bridgecast HDMI')
  await new Promise((r) => setTimeout(r, 2500))
  await app.setFakeDisplays([primary, second])
  check(await waitHdmi(page, 'showing'), 'the output returns after its hidden renderer died')
  check(
    await until(async () => (await app.listWindowsByTitle('Bridgecast HDMI')).length === 1),
    'the dead hidden output window is not left behind'
  )

  // The output window cannot be made: tried again after 1 s, three times, then an error.
  const setHdmi = (enabled) =>
    page.evaluate((h) => window.api.setHdmi(h), { enabled, displayId: OUTPUT_ID })
  await setHdmi(false)
  await app.failWindows('output-', 2)
  await setHdmi(true)
  check(await waitHdmi(page, 'showing'), 'an output window that could not be made is tried again')
  await setHdmi(false)
  await app.failWindows('output-', 1000)
  const made = (await app.getHdmiDebug()).creates
  await setHdmi(true)
  check(await waitHdmi(page, 'error'), 'an output window that never comes is an HDMI error')
  await new Promise((r) => setTimeout(r, 2000))
  const tries = (await app.getHdmiDebug()).creates - made
  check(tries === 4, `it is tried four times, not for ever (${tries})`)
  await app.failWindows('output-', 0)
  await setHdmi(true)
  check(await waitHdmi(page, 'showing'), 'turning HDMI on again after the error shows the output')

  // Every closed network window leaves the list of windows that take PowerPoint's sound.
  const setOmt = (enabled) =>
    page.evaluate((e) => window.api.setOmt({ enabled: e, name: 'Live', fps: 30 }), enabled)
  const windows = async () => (await app.listWindowsByTitle('Bridgecast OMT')).length
  // Each window asks for the sound shortly after it loads.
  const settled = () => new Promise((r) => setTimeout(r, 1500))
  await setOmt(true)
  await until(async () => (await windows()) === 1)
  await settled()
  const before = await app.getAudioSinks()
  for (let i = 0; i < 3; i++) {
    await setOmt(false)
    await until(async () => (await windows()) === 0)
    await setOmt(true)
    await until(async () => (await windows()) === 1)
    await settled()
  }
  const after = await app.getAudioSinks()
  check(before >= 2 && after === before, `no dead sound sink is left (${before}, then ${after})`)
  await setOmt(false)
  await until(async () => (await windows()) === 0)

  // The network window is there, but its capture cannot start: another one is made.
  await app.failWindows('omt-', 1)
  await setOmt(true)
  await new Promise((r) => setTimeout(r, 4000))
  const nets = (await app.listWindowsByTitle('Bridgecast OMT')).map((w) => w.label)
  check(nets.length === 1, `a network window that could not start is not left behind (${nets})`)
  await setOmt(false)

  const closed = await app.closeMainWindowAndWait()
  check(closed.exited, 'closing the main window with the output on ends the app')
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).hdmi
  check(
    saved.enabled && saved.displayId === OUTPUT_ID,
    'the output setting is still saved after closing'
  )
  await app.close()

  // The WebView2 browser process carries every window of the app: without it all are dead.
  app = await launch({ guard: false })
  await app.firstWindow()
  const pid = app.raw.child.pid
  powershell(
    `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND Name='msedgewebview2.exe'" |` +
      ` Where-Object { $_.CommandLine -notmatch '--type=' } |` +
      ` ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
  )
  // The app started again is a child of the one that was running.
  const restarted = () =>
    powershell(
      `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND Name='bridgecast-tauri.exe'").ProcessId`
    )
  check(
    await until(async () => restarted() !== ''),
    'the app starts again after the WebView2 browser process died'
  )
  // The data folder's lock goes with the process, not with the request to end it.
  const next = restarted()
  if (next)
    powershell(`Stop-Process -Id ${next} -Force; Wait-Process -Id ${next} -ErrorAction Ignore`)
} finally {
  await app.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
