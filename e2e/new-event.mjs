// Start on Home only, the Home button, and "New event" with decks (files and a folder).
// Run: npm run test:e2e:new-event  (builds first). Headless: xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:new-event
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp, waitForAnswer } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { selectOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
let failed = 0
function check(cond, name, detail = '') {
  if (cond) {
    passed++
    console.log(`ok - ${name}`)
  } else {
    failed++
    console.log(`FAIL - ${name}${detail ? ` (${detail})` : ''}`)
  }
}

/** A normal start (no PPT_SKIP_HOME): the operator window opens on Home. */
async function launch(userData) {
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: path.join(userData, 'dump.json'),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  const win = await app.firstWindow()
  await win.waitForSelector('.app', { timeout: 30_000 })
  return { app, win }
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-new-event-'))
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-decks-'))
const sample = path.join(root, 'fixtures/sample.pdf')
fs.copyFileSync(sample, path.join(folder, '10 Closing.pdf'))
fs.copyFileSync(sample, path.join(folder, '2 Opening.pdf'))
fs.writeFileSync(path.join(folder, 'notes.txt'), 'not a deck')

{
  const { app, win } = await launch(userData)
  try {
    await win.locator('.home').waitFor()
    check(true, 'a fresh install opens on Home')
    check((await win.locator('.otab').count()) === 0, 'no event tab is open at start')
    const home = win.getByTestId('home-btn')
    check((await home.getAttribute('aria-pressed')) === 'true', 'the Home button is active')
    await home.click()
    check(await win.locator('.home').isVisible(), 'clicking Home on Home keeps Home open')
    check((await home.getAttribute('aria-pressed')) === 'true', 'the Home button stays active')

    await win.click('.evtabs .newbtn')
    const dialog = win.getByTestId('new-event-dialog')
    await dialog.waitFor()
    // F10: one way out. Cancel is there, a labelled Close is not; the title is 16px / 600.
    check(
      (await dialog.getByRole('button', { name: 'Cancel' }).count()) === 1 &&
        (await dialog.getByRole('button', { name: 'Close', exact: true }).count()) === 0,
      'New event has Cancel and no labelled Close'
    )
    const title = await dialog
      .locator('[data-slot=dialog-title]')
      .evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight])
    check(title[0] === '16px' && title[1] === '600', 'the dialog title is 16px / 600', `${title}`)
    // A click outside closes an untouched form ...
    const outside = () =>
      win.locator('[data-slot=dialog-viewport]').click({ position: { x: 4, y: 4 } })
    await outside()
    await dialog.waitFor({ state: 'detached' })
    check(true, 'a click outside closes an empty New event')
    // A changed Outputs choice counts as filled in; put back, the form is untouched again.
    await win.click('.evtabs .newbtn')
    await dialog.waitFor()
    await win.getByTestId('new-event-out-omt').click()
    await outside()
    await win.waitForTimeout(400)
    check(
      (await dialog.count()) === 1,
      'a click outside does not close a New event with an Outputs switch changed'
    )
    await win.getByTestId('new-event-out-omt').click()
    await outside()
    await dialog.waitFor({ state: 'detached' })
    check(true, 'a click outside closes it again once the Outputs switch is put back')
    // ... and not one that has been filled in; the typed name is still there afterwards.
    await win.click('.evtabs .newbtn')
    await dialog.waitFor()
    await win.fill('[data-testid=new-event-name]', 'Gala')
    await outside()
    await win.waitForTimeout(400)
    check(
      (await dialog.count()) === 1 &&
        (await win.inputValue('[data-testid=new-event-name]')) === 'Gala',
      'a click outside does not close a New event with a name typed in'
    )
    await win.setInputFiles('[data-testid=new-event-folder]', folder)
    const rows = win.locator('[data-testid=new-event-list] li')
    await rows.first().waitFor()
    const listed = await rows.getByTestId('new-event-file-name').allInnerTexts()
    check(
      listed.map((t) => t.trim()).join('|') === '2 Opening.pdf|10 Closing.pdf',
      'a chosen folder lists its decks in natural order',
      listed.join('|')
    )
    check(
      (await win.getByTestId('new-event-skipped').innerText()).startsWith('1 item was left out'),
      'a file that is not a deck is left out and counted'
    )
    await win.setInputFiles('[data-testid=new-event-files]', sample)
    check((await rows.count()) === 3, 'chosen files are added to the list')
    await win.getByRole('button', { name: 'Remove sample.pdf' }).click()
    check((await rows.count()) === 2, 'a listed deck can be removed')
    await win.setInputFiles(
      '[data-testid=new-event-files]',
      path.join(root, 'resources/icon.png')
    )
    await win.waitForFunction(() => {
      const img = document.querySelector('[data-testid=new-event-list] img')
      return !!img && img.src.startsWith('blob:') && img.naturalWidth > 0
    })
    check(true, 'a listed image shows its own picture')
    await win.getByRole('button', { name: 'Remove icon.png' }).click()
    const frame = win.getByTestId('new-event-canvas-frame')
    check(
      (await frame.innerText()).replace(/\s/g, '') === '1920×1080',
      'the Canvas preview says the chosen size'
    )

    // Canvas and Outputs start from this PC's settings; here the event asks for 4K and OMT.
    const settings = () => win.evaluate(() => window.api.getSettings())
    const before = await settings()
    check(!before.omt.enabled && !before.ndi.enabled, 'OMT and NDI are off before the event')
    check(
      (await win.getByTestId('new-event-out-omt').getAttribute('data-selected')) === null,
      'the Outputs switches show what is on now'
    )
    check(
      (await win.getByTestId('new-event-canvas').innerText()).includes('Full HD'),
      'the Canvas list starts on Full HD'
    )
    await selectOption(win.getByTestId('new-event-canvas'), 'custom')
    await win.getByRole('button', { name: 'Create event' }).click()
    check(
      (await win.getByTestId('new-event-canvas-error').innerText()).includes('320 to 7680'),
      'an empty custom size is refused with the reason'
    )
    check((await frame.count()) === 0, 'an invalid custom size shows no preview')
    // Escape with the list open closes only the list (Base UI, no guard of ours).
    await win.getByTestId('new-event-canvas').click()
    const openList = win.locator('[role=listbox]')
    await openList.waitFor()
    await win.keyboard.press('Escape')
    await openList.waitFor({ state: 'detached' })
    check(
      (await win.getByTestId('new-event-dialog').count()) === 1,
      'Escape with the Canvas list open closes only the list'
    )
    await selectOption(win.getByTestId('new-event-canvas'), '3840x2160')
    await win.getByTestId('new-event-out-omt').click()

    await win.getByRole('button', { name: 'Create event' }).click()
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Gala' }).waitFor()
    check(!(await win.locator('.home').isVisible()), 'creating the event opens its console')
    const gala = (await win.evaluate(() => window.api.listEvents())).find((e) => e.name === 'Gala')
    check(
      gala?.canvas?.width === 3840 && gala?.canvas?.height === 2160,
      'the event keeps the canvas chosen in the dialog'
    )
    check(
      gala?.outputs?.omt === true && gala?.outputs?.ndi === false,
      'the event keeps the outputs chosen in the dialog'
    )
    await waitForAnswer(win, () => window.api.getSettings().then((s) => s.omt.enabled))
    check(true, 'opening the event (nothing else on the output) turns OMT on')
    const session = () => win.evaluate(() => window.api.getSession())
    check(
      (await session()).state.canvas.width === 3840 &&
        (await session()).state.canvas.origin === 'event',
      'the output canvas follows the event'
    )
    await win.waitForFunction(
      () =>
        [...document.querySelectorAll('.deck .meta')].filter((m) =>
          m.textContent?.includes('3 slides')
        ).length === 2,
      null,
      { timeout: 90_000 }
    )
    const names = (await win.locator('.deck .name').allInnerTexts()).map((t) => t.trim())
    check(
      names.join('|') === '2 Opening|10 Closing',
      'both decks are imported into the new event in order',
      names.join('|')
    )
    // A switch flipped in the Output panel is remembered by the event that owns the output.
    await win.evaluate(async () => {
      const s = await window.api.getSettings()
      await window.api.setNdi({ ...s.ndi, enabled: true })
    })
    const galaNow = (await win.evaluate(() => window.api.listEvents())).find(
      (e) => e.name === 'Gala'
    )
    check(galaNow?.outputs?.ndi === true, 'the event remembers an output switched in the panel')

    // A second event with everything off: nothing changes until it takes the output.
    // Even with a custom machine default, the New event dialog starts on Full HD 1920x1080.
    await win.evaluate(() => window.api.setDefaultCanvas({ width: 2000, height: 1000 }))
    await win.click('.evtabs .newbtn')
    await win.getByTestId('new-event-dialog').waitFor()
    await win.fill('[data-testid=new-event-name]', 'Quiet')
    check(
      (await win.getByTestId('new-event-canvas').innerText()).includes('Full HD'),
      'starts on Full HD even when the machine default is a custom size'
    )
    const omtSwitch = win.getByTestId('new-event-out-omt')
    const ndiSwitch = win.getByTestId('new-event-out-ndi')
    check(
      (await omtSwitch.getAttribute('data-selected')) === 'true' &&
        (await ndiSwitch.getAttribute('data-selected')) === 'true',
      'the next dialog starts from the outputs that are on now'
    )
    await omtSwitch.click()
    await ndiSwitch.click()
    await win.setInputFiles('[data-testid=new-event-files]', sample)
    await win.getByRole('button', { name: 'Create event' }).click()
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Quiet' }).waitFor()
    // The previous event's rows can still be on screen for a moment: wait for exactly this one.
    await win.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll('.deck')]
        return (
          rows.length === 1 && !!rows[0].querySelector('.meta')?.textContent?.includes('3 slides')
        )
      },
      undefined,
      { timeout: 90_000 }
    )
    const held = await settings()
    check(
      held.omt.enabled && held.ndi.enabled,
      'opening another event leaves the outputs of the event that owns the output'
    )
    await win.keyboard.press('Space')
    await waitForAnswer(win, () =>
      window.api.getSettings().then((s) => !s.omt.enabled && !s.ndi.enabled)
    )
    check(true, 'taking a slide of the second event switches to its outputs')
    const quiet = (await win.evaluate(() => window.api.listEvents())).find(
      (e) => e.name === 'Quiet'
    )
    check(
      quiet?.canvas?.width === 1920 && quiet?.canvas?.height === 1080,
      'saves Full HD without a change to the Canvas list',
      JSON.stringify(quiet?.canvas)
    )
    check(
      (await session()).state.canvas.width === 1920 &&
        (await session()).state.canvas.height === 1080,
      'and the output canvas is 1920x1080'
    )

    await win.getByTestId('home-btn').click()
    check(await win.locator('.home').isVisible(), 'Home opens from the console')
  } finally {
    await app.close()
  }
}

{
  const { app, win } = await launch(userData)
  try {
    await win.locator('.home').waitFor()
    check(true, 'the next start opens on Home again')
    check((await win.locator('.otab').count()) === 0, 'no tab comes back from the last run')
    check((await win.locator('.home').getByText('Gala').count()) > 0, 'the event is listed on Home')
  } finally {
    await app.close()
  }
}

console.log(`\nNEW EVENT: ${passed} ok, ${failed} FAIL`)
if (failed) process.exit(1)
