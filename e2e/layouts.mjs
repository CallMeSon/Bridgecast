// Layouts in real Electron: presets, saved layouts, the View menu section, the dialogs, and the
// rule that none of it touches the Program, HOLD, what is on air or sound.
// Run: npm run test:e2e:layouts   (builds first). LAYOUT_SHOTS=<dir> saves the screenshots.
// Prints `ok - <name>` / `FAIL - <name>`; exits 1 when any failed. Never moves the OS pointer.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isQuietMode, launchElectron } from './launch.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const POPOUT_URL = 'app://bridgecast/popout.html'
const shots = process.env.LAYOUT_SHOTS

let failed = 0
function check(name, cond, detail = '') {
  if (!cond) failed++
  console.log(`${cond ? 'ok' : 'FAIL'} - ${name}${!cond && detail ? ` (${detail})` : ''}`)
}
async function section(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(`# ${name}`)
  try {
    await fn()
  } catch (e) {
    failed++
    console.log(
      `FAIL - ${name} threw: ${String(e?.message ?? e)
        .split('\n')
        .slice(0, 18)
        .join(' / ')}`
    )
    await app?.close().catch(() => {})
    app = null
  }
}

const pageErrors = []
let app = null
let win = null
let src = null
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-layouts-'))

async function launch(userData) {
  app = await launchElectron({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-layouts-dump-')),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      PPT_ENGINE_FAKE: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  app.on('window', (p) => p.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200))))
  win = await app.firstWindow()
  win.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)))
  win.setDefaultTimeout(5000)
  await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
    timeout: 30000
  })
  await resize(1440, 900)
  // The screenshots are dark unless a step says otherwise (the system theme would decide).
  if (shots) await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
}
async function resize(w, h) {
  await app.evaluate(
    ({ BrowserWindow }, [cw, ch]) => {
      BrowserWindow.getAllWindows()
        .find(
          (x) => x.webContents.getURL().includes('index.html') && !x.getTitle().includes('HDMI')
        )
        .setContentSize(cw, ch)
    },
    [w, h]
  )
  await sleep(700)
}
/** A screenshot once the menu or dialog has finished its fade. */
const shot = async (file) => {
  await sleep(450)
  await win.screenshot({ path: path.join(shots, file) })
}
const quit = async () => {
  await app?.close()
  app = null
}
/** Writes localStorage keys the way a previous run would have left them. */
async function seed(userData, items) {
  await launch(userData)
  await win.evaluate((entries) => {
    window.dispatchEvent(new Event('pagehide'))
    localStorage.clear()
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v)
  }, items)
  await quit()
}

const popouts = () => app.windows().filter((p) => p.url().startsWith(POPOUT_URL))
async function waitPopouts(n, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (popouts().length === n) return popouts()
    await sleep(100)
  }
  return popouts()
}
const popOut = async (id, title) => {
  await win.evaluate((p) => window.__dock.api().getPanel(p).api.setActive(), id)
  const [page] = await Promise.all([
    app.waitForEvent('window', { timeout: 8000 }),
    win.getByRole('button', { name: `Pop out ${title}`, exact: true }).click()
  ])
  await page.waitForLoadState('domcontentloaded')
  await sleep(600)
  return page
}
const popBounds = () =>
  app.evaluate(({ BrowserWindow }, url) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url))
    return w ? w.getBounds() : null
  }, POPOUT_URL)

const live = () => win.evaluate(() => window.__dock.api().toJSON())
const ids = () =>
  win.evaluate(() =>
    window.__dock
      .api()
      .panels.map((p) => p.id)
      .sort()
  )
const source = () => win.evaluate(() => window.__dock.source())
const stored = (key) => win.evaluate((k) => localStorage.getItem(k), key)
const session = async () =>
  JSON.stringify((await win.evaluate(() => window.api.getSession())).state)
const level = () => win.evaluate(() => window.__monitorLevel?.() ?? null)

// ---- The Layout dialog (the View chip) and its small dialogs.
const chip = () => win.locator('[data-testid=view-chip]')
const menu = () => win.locator('[data-testid=view-menu]')
const dlg = () => win.locator('[data-testid=layout-dialog]')
const select = () => win.locator('[data-testid=layout-select] button')
const option = (id) => win.locator(`[role=option][data-layout="${id}"]`)
const manage = () => win.locator('[data-testid=layout-manage-menu]')
const action = (text) => manage().locator('[role=menuitem]', { hasText: text })
async function openMenu() {
  if (!(await menu().count())) await chip().click()
  await menu().waitFor({ timeout: 3000 })
}
/** Closes the Layout dialog, unless one of its small dialogs is asking something. */
async function done() {
  if ((await menu().count()) && !(await dlg().count())) {
    await win.getByTestId('layout-done').click()
    await sleep(300)
  }
}
async function openSelect() {
  await openMenu()
  await select().click()
  await option('default').waitFor({ timeout: 3000 })
}
async function pick(id) {
  await openSelect()
  await option(id).click()
  await sleep(600)
  await done()
}
async function act(text) {
  await openMenu()
  if (text.startsWith('Save current')) await win.getByTestId('layout-save-as').click()
  else {
    await win.getByTestId('layout-manage').click()
    await action(text).click()
  }
  await sleep(300)
}
async function reset() {
  await openMenu()
  await win.getByTestId('view-reset').click()
  await btn('Reset').click()
  await sleep(600)
  await done()
}
const btn = (name) => dlg().getByRole('button', { name, exact: true })
async function nameDialog(name) {
  await dlg().waitFor({ timeout: 3000 })
  await win.fill('[data-testid=layout-name] input', name)
}
async function saveAs(name) {
  await act('Save current layout as')
  await nameDialog(name)
  await btn('Save').click()
  await sleep(500)
  await done()
}
const errorText = async () =>
  (await win.locator('[data-testid=layout-error]').count())
    ? (await win.locator('[data-testid=layout-error]').innerText()).trim()
    : ''
const savedList = async () => JSON.parse((await stored('dock-layouts')) ?? '{"layouts":[]}').layouts
const idOf = async (name) => (await savedList()).find((l) => l.name === name)?.id
/** The text of a layout in the select. */
const rowLabel = async (id) => {
  await openSelect()
  const text = (await option(id).innerText()).trim()
  await win.keyboard.press('Escape')
  await sleep(200)
  return text
}
const title = () => chip().getAttribute('aria-description')
/** A deck on air and frozen, the Program node marked: the checks compare against it later. */
async function goLive() {
  const ev = await win.evaluate(() => window.api.createEvent('Layouts'))
  await win.evaluate((id) => window.api.selectEvent(id), ev.id)
  await win.evaluate(
    ([id, p]) => window.api.importDecks(id, [{ id: 'video-1', path: p }]),
    [ev.id, path.join(root, 'fixtures/video-deck')]
  )
  await sleep(2500)
  const decks = await win.evaluate((id) => window.api.listDecks(id), ev.id)
  const deckId = (decks.decks ?? decks)[0]?.id
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deckId)
  await sleep(500)
  await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
  await sleep(500)
  await win.evaluate(() => {
    document.querySelector('.stage-col').__kept = true
  })
}
const kept = () => win.evaluate(() => document.querySelector('.stage-col')?.__kept === true)

try {
  await section('Default, Audio and back; the show is never touched', async () => {
    await launch(dir())
    await goLive()
    const s0 = await session()
    const l0 = await level()
    check('a deck is on air and frozen', s0.includes('"frozen":true'), s0)
    check('the sound level can be read', typeof l0 === 'number', String(l0))
    const same = async (what) => {
      // One read of the three, so a failure names which one moved (state, level or element).
      const [s1, l1, k1] = [await session(), await level(), await kept()]
      check(
        `${what}: state, level and the Program element unchanged`,
        s1 === s0 && l1 === l0 && k1,
        `level ${l1} vs ${l0}, element kept: ${k1}, ${s1 === s0 ? 'state same' : `state ${s1} vs ${s0}`}`
      )
    }

    await openMenu()
    await select().click()
    await option('default').waitFor()
    const order = await win
      .locator('[role=option][data-layout]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-layout')))
    check('the select lists the presets', order.join() === 'default,audio', order.join())
    check(
      'Default is the selected layout',
      (await option('default').getAttribute('aria-selected')) === 'true'
    )
    await win.keyboard.press('Escape')
    await win.getByTestId('layout-manage').click()
    check(
      'Save changes, Rename, Delete are disabled for a preset',
      (await action('Save changes').getAttribute('aria-disabled')) === 'true' &&
        (await action('Rename').getAttribute('aria-disabled')) === 'true' &&
        (await action('Delete').getAttribute('aria-disabled')) === 'true'
    )
    await win.keyboard.press('Escape')
    await done()

    await pick('audio')
    src = await source()
    check(
      'Audio is the source, unmodified',
      src.id === 'audio' && !src.modified,
      JSON.stringify(src)
    )
    check('tooltip names Audio', (await title()) === 'View: Audio', await title())
    check(
      'Audio: the Audio panel sits beside Program',
      await win.evaluate(() => {
        const a = window.__dock.api().getPanel('audio').group.element
        const p = window.__dock.api().getPanel('program').group.element
        const ra = a.getBoundingClientRect()
        const rp = p.getBoundingClientRect()
        const overlap = Math.min(ra.bottom, rp.bottom) - Math.max(ra.top, rp.top)
        return (
          overlap > 100 && (Math.abs(ra.left - rp.right) <= 8 || Math.abs(rp.left - ra.right) <= 8)
        )
      })
    )
    await same('Default -> Audio')
    if (shots) await shot('layouts-audio-1440x900-dark.png')

    await resize(1024, 640)
    if (shots) await shot('layouts-audio-1024x640-dark.png')
    check(
      'Audio at 1024x640: header and transport are not clipped',
      await win.evaluate(() => {
        const w = window.innerWidth
        const h = window.innerHeight
        const inside = (e) => {
          const r = e.getBoundingClientRect()
          return r.width === 0 || (r.left >= -1 && r.right <= w + 1 && r.bottom <= h + 1)
        }
        const header = document.querySelector('header')
        const stage = document.querySelector('.stage-col')
        return (
          header.scrollWidth <= header.clientWidth + 1 &&
          [...header.querySelectorAll('button')].every(inside) &&
          [...stage.querySelectorAll('button')].every(inside)
        )
      })
    )
    await openMenu()
    if (shots) await shot('layouts-dialog-1024x640-dark.png')
    check(
      'the Layout dialog fits the window at 1024x640',
      await win.evaluate(() => {
        const r = document.querySelector('[data-testid=view-menu]').getBoundingClientRect()
        const b = document.querySelector('[data-testid=layout-done]').getBoundingClientRect()
        return r.top >= 0 && b.bottom <= window.innerHeight && b.right <= window.innerWidth
      })
    )
    await done()
    await resize(1920, 1080)
    await openMenu()
    if (shots) await shot('layouts-dialog-1920x1080-dark.png')
    await done()
    await resize(1440, 900)

    await pick('default')
    src = await source()
    check('Default again', src.id === 'default' && !src.modified, JSON.stringify(src))
    check('Default shows all seven panels', (await ids()).length === 7)
    await same('Audio -> Default')

    await pick('default')
    check('choosing the active layout does nothing', (await dlg().count()) === 0 && (await kept()))
    if (shots) await shot('layouts-default-1440x900-dark.png')
    await resize(1024, 640)
    if (shots) await shot('layouts-default-1024x640-dark.png')
    await resize(1440, 900)

    // Save as, rename, Save changes, delete: the same state throughout.
    await saveAs('Mine')
    await same('Save as')
    await act('Rename')
    await nameDialog('Mine 2')
    await btn('Rename').click()
    await sleep(400)
    check('rename changes the tooltip at once', (await title()) === 'View: Mine 2', await title())
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(500)
    await act('Save changes')
    await sleep(400)
    src = await source()
    check('Save changes rebaselines', src.modified === false, JSON.stringify(src))
    await same('Save changes')
    await act('Delete')
    await btn('Delete').click()
    await sleep(400)
    await same('Delete')
    await pick('default')
    await win.evaluate(() => window.__dock.api().getPanel('audio').api.close())
    await sleep(500)
    await reset()
    await sleep(800)
    await same('Reset')
    check('no page error', pageErrors.length === 0, pageErrors.join(' | '))
    await quit()
  })

  await section('modified, the three choices, Save as, rename, delete, restart', async () => {
    const d = dir()
    await launch(d)
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(600)
    check(
      'modified: the active row says (modified)',
      (
        await (async () => {
          await openMenu()
          return rowLabel('default')
        })()
      ).includes('Default (modified)')
    )
    check('modified: the tooltip says so', (await title()) === 'View: Default (modified)')
    await win.keyboard.press('Escape')

    // Cancel
    await pick('audio')
    await dlg().waitFor({ timeout: 3000 })
    check(
      'switching a modified layout asks "Save the changes to this layout?"',
      (await dlg().innerText()).includes('Save the changes to this layout?')
    )
    check(
      'the three choices: Save as..., Discard, Cancel',
      (await btn('Save as...').count()) === 1 &&
        (await btn('Discard').count()) === 1 &&
        (await btn('Cancel').count()) === 1
    )
    if (shots) {
      for (const [w, h] of [
        [1440, 900],
        [1024, 640]
      ]) {
        for (const theme of ['dark', 'light']) {
          await resize(w, h)
          await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
          await sleep(300)
          await shot(`layouts-confirm-${w}x${h}-${theme}.png`)
        }
      }
      await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
      await resize(1440, 900)
    }
    await btn('Cancel').click()
    await sleep(300)
    src = await source()
    check(
      'Cancel: nothing changed',
      src.id === 'default' && src.modified && !(await ids()).includes('notes')
    )
    await done()
    check(
      'the focus is back on the View button',
      await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'view-chip')
    )

    // Escape = Cancel
    await pick('audio')
    await dlg().waitFor()
    await win.keyboard.press('Escape')
    await sleep(300)
    check('Escape cancels', (await dlg().count()) === 0 && (await source()).id === 'default')

    // Discard
    await pick('audio')
    await btn('Discard').click()
    await sleep(600)
    await done()
    src = await source()
    check(
      'Discard: Audio applied, unmodified, Notes back',
      src.id === 'audio' && !src.modified && (await ids()).includes('notes'),
      JSON.stringify(src)
    )

    // Save as... -> name dialog; cancelling it aborts the switch; saving continues to the target.
    await win.evaluate(() => window.__dock.api().getPanel('up-next').api.close())
    await sleep(600)
    await pick('default')
    await btn('Save as...').click()
    await nameDialog('Kept')
    await btn('Cancel').click()
    await sleep(300)
    check('cancelling the name dialog aborts the switch', (await source()).id === 'audio')
    await pick('default')
    await btn('Save as...').click()
    await nameDialog('')
    await btn('Save').click()
    check('blank name: "Enter a name."', (await errorText()) === 'Enter a name.', await errorText())
    await win.fill('[data-testid=layout-name] input', 'x'.repeat(41))
    check('typing clears the error', (await errorText()) === '')
    await btn('Save').click()
    check('41 characters refused', (await errorText()).includes('40'), await errorText())
    await win.fill('[data-testid=layout-name] input', 'default')
    await btn('Save').click()
    check(
      '"default" refused (preset name)',
      (await errorText()).includes('already exists'),
      await errorText()
    )
    if (shots) {
      await shot('layouts-name-error-1440x900-dark.png')
      await resize(1024, 640)
      await shot('layouts-name-error-1024x640-dark.png')
      await resize(1440, 900)
    }
    await win.fill('[data-testid=layout-name] input', 'Kept')
    await btn('Save').click()
    await sleep(800)
    await done()
    src = await source()
    const keptId = await idOf('Kept')
    check(
      'Save as then continues to Default',
      !!keptId && src.id === 'default' && !src.modified,
      JSON.stringify(src)
    )
    const entry = (await savedList()).find((l) => l.id === keptId)
    check(
      'the saved copy holds the layout that was on screen (no Up next)',
      !JSON.stringify(entry.layout.panels).includes('"up-next"') ||
        !Object.keys(entry.layout.panels).includes('up-next')
    )

    // Name rules on Save as: duplicate in another case.
    await pick('audio')
    await act('Save current layout as')
    await nameDialog('KEPT')
    await btn('Save').click()
    check(
      'duplicate in another case refused',
      (await errorText()).includes('already exists'),
      await errorText()
    )
    await btn('Cancel').click()
    await sleep(200)
    await done()
    await pick(keptId)
    check('choosing a saved layout applies it', (await source()).id === keptId)
    check('...with its name in the row and tooltip', (await title()) === 'View: Kept')

    // restart keeps layouts, source and modified
    await win.evaluate(() =>
      window.__dock.api().getPanel('decks').group.api.setSize({ width: 380 })
    )
    await sleep(900)
    check('a sash move makes the saved layout modified', (await source()).modified)
    await quit()
    await launch(d)
    src = await source()
    check(
      'restart keeps the saved layout as source, modified',
      src.id === keptId && src.modified,
      JSON.stringify(src)
    )
    check(
      'restart: the row is there',
      (
        await (async () => {
          await openMenu()
          return rowLabel(keptId)
        })()
      ).includes('Kept (modified)')
    )
    await win.keyboard.press('Escape')
    // Rename name clash, then Save changes, then delete the active one.
    await act('Rename')
    await nameDialog('audio')
    await btn('Rename').click()
    check('rename to a preset name refused', (await errorText()).includes('already exists'))
    await win.fill('[data-testid=layout-name] input', 'Kept two')
    await btn('Rename').click()
    await sleep(400)
    check('renamed', (await title()) === 'View: Kept two (modified)', await title())
    await act('Save changes')
    check('Save changes: unmodified', !(await source()).modified)
    const before = JSON.stringify(await live())
    await act('Delete')
    check(
      'Delete asks "Delete the layout Kept two?"',
      (await dlg().innerText()).includes('Delete the layout Kept two?')
    )
    await btn('Cancel').click()
    await sleep(200)
    check('Cancel keeps it', (await savedList()).length === 1)
    await act('Delete')
    await btn('Delete').click()
    await sleep(900)
    src = await source()
    check(
      'deleting the active layout: Default (modified), the screen unchanged',
      src.id === 'default' && src.modified && JSON.stringify(await live()) === before,
      JSON.stringify(src)
    )
    check('...the tooltip says Default (modified)', (await title()) === 'View: Default (modified)')
    check('...and the store is empty', (await savedList()).length === 0)
    await sleep(600)
    await quit()
    await launch(d)
    src = await source()
    check(
      'R1 after a restart: still Default (modified)',
      src.id === 'default' && src.modified,
      JSON.stringify(src)
    )
    await quit()
  })

  await section('a saved layout with a pop-out; Reset', async () => {
    const d = dir()
    await launch(d)
    await goLive()
    await popOut('notes', 'Notes')
    const b0 = await popBounds()
    await saveAs('Pods')
    const podsId = await idOf('Pods')
    check('saved with a pop-out', !!podsId && popouts().length === 1)
    await pick('audio')
    await waitPopouts(0)
    check('switching away closes the pop-out', popouts().length === 0)
    check(
      '...Notes docked into the grid',
      (await win.evaluate(() => window.__dock.api().getPanel('notes')?.group.api.location.type)) ===
        'grid'
    )
    await pick(podsId)
    await waitPopouts(1)
    const b1 = await popBounds()
    check('switching back reopens it', popouts().length === 1)
    check(
      'at its stored position and size (+-12)',
      !!b0 && !!b1 && ['x', 'y', 'width', 'height'].every((k) => Math.abs(b0[k] - b1[k]) <= 12),
      `${JSON.stringify(b0)} vs ${JSON.stringify(b1)}`
    )
    check('the show is still frozen', (await session()).includes('"frozen":true') && (await kept()))

    // Reset returns a saved layout to its saved form.
    await win.evaluate(() => window.__dock.api().getPanel('decks').api.close())
    await sleep(600)
    check('modified before Reset', (await source()).modified)
    await reset()
    await sleep(1200)
    src = await source()
    check(
      'Reset: back to the saved form, unmodified, Decks back, pop-out open',
      src.id === podsId && !src.modified && (await ids()).includes('decks'),
      JSON.stringify(src)
    )
    await waitPopouts(1)
    check(
      '...the pop-out is open again',
      popouts().length === 1,
      `windows ${popouts().length}, groups ${(await live()).popoutGroups?.length}, notes ${await win.evaluate(() => window.__dock.api().getPanel('notes')?.group.api.location.type)}`
    )
    await quit()
  })

  await section('layout changes run one at a time; a refused layout gives Default', async () => {
    const d = dir()
    await launch(d)
    await popOut('notes', 'Notes')
    await saveAs('Pods')
    const podsId = await idOf('Pods')
    await pick('audio')
    await waitPopouts(0)
    // Pods (its pop-out is still opening) and at once Audio.
    await win.evaluate(
      (id) => Promise.all([window.__dock.switchTo(id), window.__dock.switchTo('audio')]),
      podsId
    )
    await sleep(1500)
    src = await source()
    check(
      'the last switch wins: Audio, unmodified',
      src.id === 'audio' && !src.modified,
      JSON.stringify(src)
    )
    check('...no pop-out is left over', popouts().length === 0, `${popouts().length} windows`)
    check(
      '...Notes is docked',
      (await win.evaluate(() => window.__dock.api().getPanel('notes')?.group.api.location.type)) ===
        'grid'
    )
    check('...and Save changes cannot hit Pods: it is not the source', src.id !== podsId)

    // dockview refuses a layout once: Default, a note, and the source says so.
    await win.evaluate(() => {
      const api = window.__dock.api()
      const real = api.fromJSON.bind(api)
      api.fromJSON = () => {
        api.fromJSON = real
        throw new Error('refused')
      }
    })
    await win.evaluate(() => window.__dock.switchTo('audio'))
    await sleep(600)
    src = await source()
    check(
      'a refused layout: Default, unmodified',
      src.id === 'default' && !src.modified,
      JSON.stringify(src)
    )
    check('...every panel is on screen', (await ids()).length === 7, (await ids()).join())
    check(
      '...the operator is told',
      (await win.getByTestId('save-note').innerText()).includes('Default is on screen')
    )
    check('...the View button says Default', (await title()) === 'View: Default', await title())

    // Two clicks on Pop out in one frame open one window.
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())
    await win.evaluate(() => {
      const b = document.querySelector('[aria-label="Pop out Notes"]')
      b.click()
      b.click()
    })
    await sleep(2500)
    check('two fast clicks on Pop out: one window', popouts().length === 1, `${popouts().length}`)
    await quit()
  })

  await section('a switch while a pop-out is still opening leaves no stray window', async () => {
    await launch(dir())
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())
    // The click starts the window; the switch comes in the same frame, before it has opened.
    await win.evaluate(() => {
      document.querySelector('[aria-label="Pop out Notes"]').click()
      window.__dock.switchTo('audio')
    })
    await sleep(3000)
    check('no pop-out is left (Audio has none)', popouts().length === 0, `${popouts().length}`)
    check('all seven panels are on screen', (await ids()).length === 7, (await ids()).join())
    check(
      'Notes is docked',
      (await win.evaluate(() => window.__dock.api().getPanel('notes')?.group.api.location.type)) ===
        'grid'
    )
    await quit()
  })

  await section(
    'a saved pop-out off every display opens on screen after a layout switch',
    async () => {
      if (isQuietMode()) {
        console.log(
          'skip - a saved pop-out off every display opens on screen after a layout switch (verifies pop-out opens inside the visible primary work area; re-run with --show-windows)'
        )
        return
      }
      await launch(dir())
      await popOut('notes', 'Notes')
      await saveAs('Far')
      const farId = await idOf('Far')
      await pick('default')
      await waitPopouts(0)
      await win.evaluate((id) => {
        const store = JSON.parse(localStorage.getItem('dock-layouts'))
        const entry = store.layouts.find((l) => l.id === id)
        for (const g of entry.layout.popoutGroups) {
          g.position = { left: 12000, top: 9000, width: 520, height: 420 }
        }
        localStorage.setItem('dock-layouts', JSON.stringify(store))
      }, farId)
      await win.evaluate((id) => window.__dock.switchTo(id), farId)
      await waitPopouts(1, 10000)
      const b = popouts().length ? await popBounds() : null
      const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
      check(
        'the pop-out opens inside the primary work area',
        !!b &&
          b.x >= area.x - 2 &&
          b.y >= area.y - 2 &&
          b.x + b.width <= area.x + area.width + 2 &&
          b.y + b.height <= area.y + area.height + 2,
        JSON.stringify({ b, area })
      )
      await quit()
    }
  )

  await section('a failed save keeps the name dialog open with the name', async () => {
    await launch(dir())
    await act('Save current layout as')
    await nameDialog('Keep me')
    await win.evaluate(() => {
      window.__setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        if (k === 'dock-layouts') throw new Error('full')
        return window.__setItem.call(this, k, v)
      }
    })
    await btn('Save').click()
    await sleep(400)
    check('the dialog is still open', (await dlg().count()) === 1)
    check(
      '...it says what went wrong',
      (await errorText()).includes('Could not save'),
      await errorText()
    )
    check(
      '...with the typed name',
      (await win.inputValue('[data-testid=layout-name] input')) === 'Keep me'
    )
    await win.evaluate(() => (Storage.prototype.setItem = window.__setItem))
    await btn('Save').click()
    await sleep(400)
    check('saving again works', (await dlg().count()) === 0 && !!(await idOf('Keep me')))
    await quit()
  })

  await section('a broken saved layout and a newer store', async () => {
    // Build one valid entry from a real layout.
    let good
    {
      const d0 = dir()
      await launch(d0)
      good = await live()
      await quit()
    }
    const d = dir()
    const store = JSON.stringify({
      version: 1,
      layouts: [
        { id: 'b-broken', name: 'Broken one', layout: { junk: true } },
        { id: 'g-good', name: 'Good one', layout: good }
      ]
    })
    await seed(d, { 'dock-layouts': store })
    await launch(d)
    await openMenu()
    check(
      'a broken entry shows "(broken)"',
      (await rowLabel('b-broken')).includes('Broken one (broken)'),
      await rowLabel('b-broken')
    )
    check('a good entry shows its name', (await rowLabel('g-good')) === 'Good one')
    if (shots) {
      await shot('layouts-menu-1440x900-dark.png')
      await resize(1024, 640)
      await shot('layouts-menu-1024x640-dark.png')
      check(
        'the tall menu scrolls inside the window at 1024x640',
        await win.evaluate(() => {
          const m = document.querySelector('[data-testid=view-menu]')
          const r = m.getBoundingClientRect()
          return r.bottom <= window.innerHeight && m.scrollHeight >= m.clientHeight
        })
      )
      await resize(1440, 900)
    }
    await openSelect()
    await option('b-broken').click()
    await dlg().waitFor({ timeout: 3000 })
    check(
      'choosing it offers only deletion',
      (await dlg().innerText()).includes('Delete the layout Broken one?') &&
        (await btn('Delete').count()) === 1 &&
        (await btn('Save as...').count()) === 0
    )
    check('the screen did not change', (await source()).id === 'default')
    await btn('Delete').click()
    await sleep(500)
    const left = await savedList()
    check('deleted; the good entry stays', left.length === 1 && left[0].id === 'g-good')
    check(
      'Default stays the source (not the active one)',
      (await source()).id === 'default' && !(await source()).modified
    )
    await quit()

    // A store from a newer version stays byte-identical.
    const newer = '{"version":2,"layouts":[{"id":"x","name":"Future","layout":{"q":1}}]}'
    const d2 = dir()
    await seed(d2, { 'dock-layouts': newer })
    await launch(d2)
    await openMenu()
    check(
      'newer store: Save as is disabled and the reason is shown',
      (await win.getByTestId('layout-save-as').isDisabled()) &&
        (await menu().innerText()).includes('Saved layouts were made by a newer version.')
    )
    await done()
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(900)
    await pick('audio').catch(() => {})
    if (await dlg().count()) await btn('Discard').click()
    await sleep(600)
    await win.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    check('newer store is byte-identical', (await stored('dock-layouts')) === newer)
    await quit()

    // A corrupt store: empty and writable; the raw text is kept once.
    const d3 = dir()
    await seed(d3, { 'dock-layouts': '{not json' })
    await launch(d3)
    await saveAs('First')
    check(
      'corrupt store: the raw text is in the backup',
      (await stored('dock-layouts.bak')) === '{not json'
    )
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(500)
    await act('Save current layout as')
    await nameDialog('Second')
    await btn('Save').click()
    await sleep(400)
    check(
      '...and a later save does not overwrite it',
      (await stored('dock-layouts.bak')) === '{not json'
    )
    check('...both layouts are saved', (await savedList()).length === 2)
    await quit()
  })

  await section('a working layout whose saved source is gone', async () => {
    let custom
    {
      const d0 = dir()
      await launch(d0)
      await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
      await sleep(300)
      custom = await live()
      await quit()
    }
    const d = dir()
    await seed(d, {
      'dock-layouts': '{"version":2,"layouts":[{"id":"lost-id","name":"Future","layout":{"q":1}}]}',
      'dock-working': JSON.stringify({
        sourceId: 'lost-id',
        layout: custom,
        baseline: { shape: 'kept', sizes: [1], popouts: [] }
      })
    })
    await launch(d)
    src = await source()
    check(
      'lost source falls back to Default (modified)',
      src.id === 'default' && src.modified === true,
      JSON.stringify(src)
    )
    check('the layout on screen stays', !(await ids()).includes('notes'))
    check('the tooltip says Default (modified)', (await title()) === 'View: Default (modified)')
    check(
      'the select shows Default (modified)',
      (await rowLabel('default')).includes('Default (modified)')
    )
    await done()
    await quit()
  })

  await section('the whole section by keyboard, Program unchanged', async () => {
    await launch(dir())
    await goLive()
    const s0 = await session()
    const press = async (k, n = 1) => {
      for (let i = 0; i < n; i++) {
        await win.keyboard.press(k)
        await sleep(80)
      }
    }
    const focused = () =>
      win.evaluate(
        () =>
          document.activeElement
            ?.closest('[data-testid]:not([data-testid=view-menu])')
            ?.getAttribute('data-testid') ??
          document.activeElement?.getAttribute('data-layout') ??
          document.activeElement?.textContent?.trim()
      )
    const tabTo = async (want) => {
      for (let i = 0; i < 20 && !(await want()); i++) await press('Tab')
      return want()
    }
    const onSelect = () =>
      win.evaluate(() => !!document.activeElement?.closest('[data-testid=layout-select]'))
    await win.focus('[data-testid=view-chip]')
    await press('Enter')
    await menu().waitFor()
    check('the select is reached by Tab', await tabTo(onSelect))
    await press('Enter')
    await press('ArrowDown')
    await press('Enter')
    await sleep(600)
    check('Enter in the select switches to Audio', (await source()).id === 'audio')
    // Save as by keyboard
    check(
      'Save as is reached by Tab',
      await tabTo(async () => (await focused()) === 'layout-save-as')
    )
    await press('Enter')
    await dlg().waitFor()
    check('the name field has the focus', (await focused()) === 'layout-name')
    await win.keyboard.type('Keys')
    await press('Enter')
    await sleep(600)
    check('Enter in the name field saves', !!(await idOf('Keys')) && (await dlg().count()) === 0)
    check(
      'Tab stays inside a dialog',
      await (async () => {
        await win.getByTestId('layout-save-as').focus()
        await press('Enter')
        await dlg().waitFor()
        await win.fill('[data-testid=layout-name] input', 'Tmp')
        for (let i = 0; i < 6; i++) await press('Tab')
        const inside = await win.evaluate(
          () => !!document.activeElement?.closest('[data-testid=layout-dialog]')
        )
        await press('Escape')
        return inside
      })()
    )
    await press('Escape')
    await sleep(300)
    check(
      'Escape returned the focus to the View button',
      await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'view-chip')
    )
    check('Program unchanged by all of it', (await session()) === s0 && (await kept()))
    await quit()
  })
} finally {
  await app?.close().catch(() => {})
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
