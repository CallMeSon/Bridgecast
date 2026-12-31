// Closing the console window: it asks while something is on air, and the output stays as it is
// (F-050). Both apps. Run: npm run test:e2e:close-on-air (builds first).
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp, waitForAnswer } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const HDMI_TITLE = 'Bridgecast HDMI'
const OUTPUT_ID = 515151
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function check(cond, msg, detail = '') {
  if (!cond) throw new Error(`ASSERT: ${msg} ${detail}`)
  console.log(`ok - ${msg}`)
}

/** Asks until the answer is true or the time is up; returns the last answer. */
async function until(read, ms = 10_000) {
  const end = Date.now() + ms
  while (!(await read()) && Date.now() < end) await sleep(100)
  return read()
}

/** An app with one event, "Gala", of one still slide. */
async function launch() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-close-'))
  const eventId = crypto.randomUUID()
  const deckId = crypto.randomUUID()
  const deckDir = path.join(userData, 'decks', deckId)
  fs.mkdirSync(deckDir, { recursive: true })
  fs.copyFileSync(
    path.join(import.meta.dirname, '../resources/icon.png'),
    path.join(deckDir, '001.png')
  )
  fs.writeFileSync(
    path.join(deckDir, 'deck.json'),
    JSON.stringify({
      id: deckId,
      name: 'Still',
      source: 'folder',
      width: 1920,
      height: 1080,
      slides: [{ file: '001.png', notes: '' }]
    })
  )
  fs.writeFileSync(
    path.join(userData, 'events.json'),
    JSON.stringify([{ id: eventId, name: 'Gala', deckIds: [deckId] }])
  )
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: path.join(userData, 'dump.json'),
      PPT_ENGINE_FAKE: '1',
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
  await win.locator('.deck', { hasText: 'Still' }).waitFor()
  const proc = app.raw.child ?? app.raw.process()
  return { app, win, proc }
}

const gone = (proc) => proc.exitCode !== null || proc.signalCode !== null

/** The operator closing the console window (X, Alt+F4). */
const closeConsole = (app) => app.closeWindow('Bridgecast')

/** Slide 1 on a second display. */
async function goLive(app, win) {
  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  await app.setFakeDisplays([
    { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await win.locator('.deck', { hasText: 'Still' }).click()
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press('Space')
  await waitForAnswer(win, () => window.api.getSession().then((s) => s.state.shown !== null))
  // The window comes up after the picture is in it: wait for both before comparing with anything.
  check(
    await until(async () => {
      const { src, visible } = await output(app)
      return src.includes('001.png') && visible.join() === 'true'
    }),
    'the slide is on the second display'
  )
}

/** What the audience gets: the output's own picture and whether its window is up. */
async function output(app) {
  const src = await app.evalInWindow(
    HDMI_TITLE,
    `[...document.querySelectorAll('.output-layer:not([data-state=pending]) img')].at(-1)?.src ?? ''`
  )
  const windows = await app.listWindowsByTitle(HDMI_TITLE)
  return { src: src ?? '', visible: windows.map((w) => w.visible) }
}

const program = (win) => win.evaluate(() => window.api.getSession().then((s) => s.state))
const snapshot = async (app, win) =>
  JSON.stringify({ state: await program(win), output: await output(app) })

/** '' while nothing differs from `before`, else each changed field with its old and new value. */
async function changes(app, win, before) {
  const now = await snapshot(app, win)
  if (now === before) return ''
  const [was, is] = [before, now].map((text) => JSON.parse(text))
  const fields = ['state', 'output'].flatMap((part) =>
    Object.keys({ ...was[part], ...is[part] }).flatMap((key) => {
      const [a, b] = [was, is].map((s) => JSON.stringify(s[part][key]))
      return a === b ? [] : [`${part}.${key}: ${a} -> ${b}`]
    })
  )
  return fields.join('; ') || `${before} -> ${now}`
}

// Nothing on air: the close button closes, as before.
{
  const { app, proc } = await launch()
  try {
    app.expectExit?.()
    await closeConsole(app)
    check(await until(() => gone(proc), 8000), 'with nothing on air the console closes at once')
  } finally {
    await app.close().catch(() => {})
  }
}

{
  const { app, win, proc } = await launch()
  try {
    await goLive(app, win)
    const before = await snapshot(app, win)
    const dialog = win.getByTestId('close-on-air-confirm')

    await closeConsole(app)
    await dialog.waitFor()
    check(!gone(proc), 'closing the console on air asks instead of closing')
    const words = await dialog.innerText()
    check(
      words.includes('Close Bridgecast while on air?') &&
        words.includes('Gala is still on air. Closing stops the output.'),
      'the question names the event',
      words
    )
    check(
      (await win.evaluate(() => document.activeElement?.textContent?.trim())) === 'Cancel',
      'Cancel has the focus'
    )
    const open = await changes(app, win, before)
    check(!open, 'the output stays the same while the question is open', open)
    await win.keyboard.press('Enter')
    await dialog.waitFor({ state: 'detached' })
    await sleep(500)
    const cancelled = gone(proc) ? 'the app closed' : await changes(app, win, before)
    check(!cancelled, 'Cancel keeps the show', cancelled)

    await closeConsole(app)
    await dialog.waitFor()
    await win.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    const escaped = gone(proc) ? 'the app closed' : await changes(app, win, before)
    check(!escaped, 'Escape keeps the show', escaped)

    // Linux under xvfb has no minimise.
    if (process.platform !== 'linux') {
      const url = win.url()
      const minimized = async () => (await app.nativeWindows(url))[0]?.minimized
      await app.setWindowStateOf(url, 'minimize')
      check(await until(async () => (await minimized()) === true), 'the console is minimised')
      await closeConsole(app)
      check(
        await until(async () => (await minimized()) === false),
        'a minimised console comes back to ask'
      )
      await dialog.waitFor()
      await win.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'detached' })
    }

    // Longer than the time a page has to answer: it did answer, so it is asked again.
    await sleep(2500)
    await closeConsole(app)
    await dialog.waitFor()
    check(!gone(proc), 'a second close asks again')
    app.expectExit?.()
    // The window can be gone before the click is answered.
    await win
      .getByTestId('close-on-air-yes')
      .click()
      .catch(() => {})
    check(await until(() => gone(proc), 8000), 'Close Bridgecast closes the app')
  } finally {
    await app.close().catch(() => {})
  }
}

// A console page that does not answer cannot keep the app open.
{
  const { app, win, proc } = await launch()
  try {
    await goLive(app, win)
    await win.evaluate(
      () =>
        void setTimeout(() => {
          for (;;);
        }, 100)
    )
    await sleep(500)
    await closeConsole(app)
    await sleep(2500)
    check(!gone(proc), 'the first close waits for the page')
    app.expectExit?.()
    await closeConsole(app)
    check(
      await until(() => gone(proc), 8000),
      'the next close goes through a page that does not answer'
    )
  } finally {
    await app.close().catch(() => {})
  }
}
