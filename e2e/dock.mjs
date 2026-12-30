// Dock persistence in real Electron: the working layout is saved, restored after a restart and
// repaired when what is stored is broken, then used at random (dock-walk.mjs, which names its own
// env switches; DOCK_WALK_ONLY=1 runs only that). Run: npm run test:e2e:dock   (builds first)
// Prints `ok - <name>` / `FAIL - <name>`; exits 1 when any failed.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { dockDrag } from './dock-drag.mjs'
import { dockWalk } from './dock-walk.mjs'
import { MIN } from '../src/renderer/src/dock/templates.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PANELS = ['audio', 'deck-settings', 'decks', 'notes', 'program', 'strip', 'up-next']

let failed = 0
function check(name, cond, detail = '') {
  if (!cond) failed++
  console.log(`${cond ? 'ok' : 'FAIL'} - ${name}${!cond && detail ? ` (${detail})` : ''}`)
}

/** A check that fails on the Electron runner with main's dock code too (#241); Tauri runs it. */
function known(name, cond, detail) {
  if (getBackend() === 'electron') console.log(`skip - ${name} (#241)`)
  else check(name, cond, detail)
}

let app = null
let win = null

/** The saved and the present signature and sizes, for a layout that reads as modified. */
const why = () => win.evaluate(() => JSON.stringify(window.__dock.why()))

/** Starts the app on `userData`, on the console, with the window at 1440x900. */
async function launch(userData) {
  app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-dock-dump-')),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
    timeout: 30000
  })
  await resize(1440, 900)
  await sleep(500)
}

async function resize(w, h) {
  await app.setWindowSize('operator', w, h)
  await sleep(500)
}

const close = async () => {
  await app?.close()
  app = null
}

/** Writes localStorage keys the way a previous run would have left them. */
async function seed(userData, items) {
  await launch(userData)
  await win.evaluate((entries) => {
    // The window's own save on close would overwrite what is seeded: freeze it first.
    window.dispatchEvent(new Event('pagehide'))
    localStorage.clear()
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v)
  }, items)
  await close()
}

const live = () => win.evaluate(() => window.__dock.api().toJSON())
const ids = () =>
  win.evaluate(() =>
    window.__dock
      .api()
      .panels.map((p) => p.id)
      .sort()
  )
const width = (id) =>
  win.evaluate(
    (p) =>
      document
        .querySelector(`[data-tab-panel-id=${p}]`)
        .closest('.dv-groupview')
        .getBoundingClientRect().width,
    id
  )
const activeOf = (id) =>
  win.evaluate((p) => window.__dock.api().getPanel(p).group.activePanel.id === p, id)
const source = () => win.evaluate(() => window.__dock.source())
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-dock-'))

/** After a restart: a usable console with Program, every panel once, none made up. */
async function usable(name) {
  const got = await ids()
  check(
    `${name}: every panel, no ghost`,
    JSON.stringify(got) === JSON.stringify(PANELS),
    got.join()
  )
  check(
    `${name}: Program on screen without a tab header`,
    await win.evaluate(() => {
      const el = document.querySelector('.stage-col')
      const tab = document.querySelector('[data-tab-panel-id=program]')
      return !!el && el.getBoundingClientRect().width > 100 && tab.offsetParent === null
    })
  )
}

/** A video file on air (a media deck), so the Program shows the video player too. */
async function videoOnAir(event) {
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', event)
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: event }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  const eventId = () => win.evaluate(async () => (await window.api.getSession()).eventId)
  for (let i = 0; i < 100 && !(await eventId()); i++) await sleep(100)
  await win.setInputFiles('[data-testid=file-input]', [
    path.join(root, 'fixtures/video-deck/page-1.mp4')
  ])
  const deck = win.locator('.deck:not(.busy):not(.err)').first()
  await deck.waitFor({ timeout: 60_000 })
  await deck.click()
  await sleep(500)
}

/** The Program's cell, and whether its header, status line and transport are all on screen. */
const programFit = () =>
  win.evaluate(() => {
    const api = window.__dock.api()
    const { width, height } = api.getPanel('program').group.api
    const stage = document.querySelector('.stage-col')
    const box = stage.getBoundingClientRect()
    const bar = stage.querySelector('[data-testid=media]') ? ['[data-testid=media]'] : []
    const sels = ['.ptitle', '.pgm-meta', ...bar, '[data-testid=transport]']
    const rows = sels.map((sel) => {
      const r = stage.querySelector(sel)?.getBoundingClientRect()
      return r ? [Math.round(r.top - box.top), Math.round(r.height)] : null
    })
    const inside = rows.every((r) => r && r[1] > 0 && r[0] + r[1] <= box.height + 1)
    return {
      width,
      height,
      strip: api.getPanel('strip')?.group.api.height,
      box: Math.round(box.height),
      content: stage.scrollHeight,
      monitor: Math.round(stage.querySelector('.pgm-monitor')?.getBoundingClientRect().height ?? 0),
      media: bar.length > 0,
      rows,
      all: inside && stage.scrollHeight <= Math.ceil(box.height) + 1
    }
  })

async function programMinimum() {
  const d = dir()
  await launch(d)
  await videoOnAir('Program minimum')
  // The player's own line is the tallest case: the transport must stay below it.
  await win.getByTestId('media').waitFor({ timeout: 10_000 })
  // Every divider pushed against the Program, as far as it goes.
  await win.evaluate(() => {
    const api = window.__dock.api()
    api.getPanel('strip').group.api.setSize({ height: 2000 })
    api.getPanel('decks').group.api.setSize({ width: 2000 })
    api.getPanel('up-next').group.api.setSize({ width: 2000 })
  })
  await sleep(800)
  let fit = await programFit()
  console.log(`PROGRAM_MIN ${JSON.stringify(fit)}`)
  check(
    'the Program at its smallest still shows its header, status line and transport',
    fit.height <= MIN.programHeight + 1 && fit.width <= MIN.program + 1 && fit.all,
    JSON.stringify(fit)
  )
  await resize(800, 640)
  fit = await programFit()
  check(
    'the smallest window holds the Program and a bottom row',
    fit.height >= MIN.programHeight && fit.strip >= MIN.strip && fit.all,
    JSON.stringify(fit)
  )
  await resize(1440, 900)

  // A layout saved before the minimum, with a lower Program.
  await sleep(700)
  const saved = await win.evaluate(() => localStorage.getItem('dock-working'))
  await close()
  const working = JSON.parse(saved)
  const lower = (node) => {
    if (node.type !== 'branch') return false
    const at = node.data.findIndex((c) => c.type === 'leaf' && c.data.views.includes('program'))
    if (at >= 0 && node.data[at + 1]) {
      node.data[at + 1].size += node.data[at].size - 120
      node.data[at].size = 120
      return true
    }
    return node.data.some(lower)
  }
  const lowered = lower(working.layout.grid.root)
  await seed(d, { 'dock-working': JSON.stringify(working) })
  await launch(d)
  fit = await programFit()
  check(
    'a layout saved with a lower Program loads and is only raised',
    lowered && fit.height >= MIN.programHeight && fit.all,
    JSON.stringify({ lowered, ...fit })
  )
  await usable('after a low Program')
  await close()
}

async function scripted() {
  // ---- First start: all seven panels, Default, not modified.
  const a = dir()
  await launch(a)
  check('default shows all 7 panels', JSON.stringify(await ids()) === JSON.stringify(PANELS))
  let src = await source()
  check('source is Default, unmodified', src.id === 'default' && !src.modified, await why())

  // ---- A window resize alone is not a change.
  await resize(1700, 1000)
  await resize(1280, 760)
  await resize(1440, 900)
  src = await source()
  check('a window resize alone leaves it unmodified', !src.modified, await why())

  // ---- An active tab change is not a change (and is saved all the same).
  await win.evaluate(() => window.__dock.api().getPanel('audio').api.setActive())
  await sleep(300)
  src = await source()
  check('an active tab change leaves it unmodified', src.modified === false, await why())

  // ---- A sash resize is a change, and survives a restart.
  const before = await width('decks')
  await win.evaluate(() => window.__dock.api().getPanel('decks').group.api.setSize({ width: 360 }))
  await sleep(300)
  const resized = await width('decks')
  check('the sash moved', Math.abs(resized - before) > 20, `${before} -> ${resized}`)
  check('moving a sash marks it modified', (await source()).modified)
  await sleep(700)
  await close()
  await launch(a)
  const after = await width('decks')
  known(
    'sash size survives a restart (+-2 px)',
    Math.abs(after - resized) <= 2,
    `${resized} -> ${after}`
  )
  check('modified survives a restart', (await source()).modified)
  check('active tab survives a restart', await activeOf('audio'))
  await usable('after restart')

  // ---- Closing right after a change (inside the 400 ms delay) still saves it.
  await win.evaluate(() => window.__dock.api().getPanel('decks').group.api.setSize({ width: 300 }))
  const quick = await width('decks')
  await close()
  await launch(a)
  known('a change right before closing is saved', Math.abs((await width('decks')) - quick) <= 2)

  // ---- setSource with modified: true is still modified after a restart, and apply rebaselines.
  await win.evaluate(() => window.__dock.setSource('default', { modified: true }))
  check('setSource(.., modified) shows modified', (await source()).modified)
  await sleep(700)
  await close()
  await launch(a)
  check('"modified until applied" survives a restart', (await source()).modified)
  await win.evaluate(() => window.__dock.preset('default'))
  check('applying a layout rebaselines', !(await source()).modified)
  await close()

  // ---- A real change right after a window resize is still a change.
  // No wait: the change that follows must land right behind the resize.
  const sizeNow = (w, h) => app.setWindowSize('operator', w, h)
  {
    await launch(dir())
    await win.evaluate(() => window.__dock.preset('default'))
    await sizeNow(1700, 1000)
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(1000)
    check('resize, then at once a closed panel: modified', (await source()).modified)
    await close()

    await launch(dir())
    await win.evaluate(() => window.__dock.preset('default'))
    await sizeNow(1700, 1000)
    const at = await win.evaluate(() => {
      const edge = document.querySelector('[data-tab-panel-id=decks]').closest('.dv-groupview')
      const right = edge.getBoundingClientRect().right
      const sash = [...document.querySelectorAll('.dv-sash')]
        .map((e) => e.getBoundingClientRect())
        .find((r) => r.height > r.width && Math.abs(r.x + r.width / 2 - right) <= 6)
      return sash && { x: sash.x + sash.width / 2, y: sash.y + sash.height / 2 }
    })
    check('found the sash beside Decks', !!at)
    await win.mouse.move(at.x, at.y)
    await win.mouse.down()
    await win.mouse.move(at.x + 90, at.y, { steps: 5 })
    await win.mouse.up()
    await sleep(1000)
    check('resize, then at once a sash drag: modified', (await source()).modified)
    await close()

    await launch(dir())
    await win.evaluate(() => window.__dock.preset('default'))
    await sizeNow(1700, 1000)
    await sleep(1000)
    check('a pure resize: not modified', !(await source()).modified)
    await close()
  }

  // ---- Stored working layout broken: a usable layout, Program present, no ghost.
  const base = await (async () => {
    await launch(dir())
    const json = await live()
    await close()
    return json
  })()
  const noProgram = structuredClone(base)
  delete noProgram.panels.program
  const ghost = structuredClone(base)
  ghost.panels.ghost = { id: 'ghost', contentComponent: 'ghost', title: 'Ghost' }
  const notes = (function find(n) {
    if (n.type === 'leaf') return n.data.views.includes('notes') ? n.data : null
    return n.data.map(find).find(Boolean) ?? null
  })(ghost.grid.root)
  notes.views.push('ghost')
  // A layout saved before Program's tab lost its own component.
  const oldTab = structuredClone(base)
  oldTab.panels.program.tabComponent = 'locked'
  const working = (layout) => JSON.stringify({ sourceId: 'default', layout, baseline: null })
  const cases = {
    'stored layout "{"': '{',
    'stored layout without Program': working(noProgram),
    'stored layout with a ghost panel': working(ghost),
    'stored layout with the old Program tab component': working(oldTab),
    'stored layout from a newer shape': JSON.stringify({ sourceId: 'x', layout: 42 })
  }
  for (const [name, value] of Object.entries(cases)) {
    const d = dir()
    await seed(d, { 'dock-working': value })
    await launch(d)
    await usable(name)
    await close()
  }

  // ---- Source falls back to a preset when the stored layout is unusable.
  {
    const d = dir()
    await seed(d, { 'dock-working': JSON.stringify({ sourceId: 'audio', layout: 7 }) })
    await launch(d)
    check('a broken layout falls back to its source preset', (await source()).id === 'audio')
    check('...shown unmodified', !(await source()).modified)
    await usable('preset fallback')
    await close()
  }

  // ---- Only the old three-column keys: sizes and tab carry over.
  {
    const d = dir()
    await seed(d, {
      'panel-layout': JSON.stringify({ left: 330, right: 300, strip: 150 }),
      'panel-tab': 'info'
    })
    await launch(d)
    const w = await width('decks')
    known('legacy Decks width carries over', Math.abs(w - 330) <= 2, String(w))
    check('legacy tab "info" shows Notes', await activeOf('notes'))
    check(
      'legacy start is unmodified Default',
      JSON.stringify(await source()) === '{"id":"default","modified":false}'
    )
    await close()
  }

  // ---- Layout dialog: Timeline, Panels, Reset, Cancel and Done.
  {
    const d = dir()
    await launch(d)
    const chip = () => win.locator('[data-testid=view-chip]')
    const dialog = () => win.locator('[data-testid=view-menu]')
    const openDialog = async () => {
      if (!(await dialog().count())) await chip().click()
      await dialog().waitFor({ timeout: 3000 })
      await sleep(300)
    }
    const press = async (testid) => {
      await win.getByTestId(testid).click()
      await sleep(600)
    }
    const box = (id) => dialog().locator(`[data-panel=${id}]`)
    const checked = (id) => box(id).locator('input').isChecked()
    const toggle = async (id) => {
      await box(id).click()
      await sleep(600)
    }
    const preview = () =>
      dialog()
        .locator('[data-slot-views]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-slot-views')))
    const session = async () =>
      JSON.stringify(await win.evaluate(() => window.api.getSession().then((s) => s.state)))

    check(
      'View chip: icon only, named Layout, 36px',
      await win.evaluate(() => {
        const b = document.querySelector('[data-testid=view-chip]')
        return (
          !!b &&
          b.getAttribute('aria-label') === 'Layout' &&
          b.textContent.trim() === '' &&
          b.getBoundingClientRect().width === 36 &&
          b.getBoundingClientRect().height === 36
        )
      })
    )
    check(
      'View chip tooltip names the layout',
      (await chip().getAttribute('aria-description')) === 'View: Default'
    )

    // A deck on air and frozen: the menu must never touch any of it.
    await videoOnAir('View menu')
    await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
    await sleep(300)
    const onAir = await session()
    check('a deck is on air and frozen for the menu checks', onAir.includes('"frozen":true'), onAir)

    await openDialog()
    check(
      'dialog: no-shortcuts, six panel checkboxes, all ticked',
      (await dialog().getAttribute('data-no-shortcuts')) !== null &&
        (await dialog().locator('[data-panel]').count()) === 6 &&
        (await dialog().locator('[data-panel] input:checked').count()) === 6
    )
    check(
      'dialog: the preview shows the slots',
      (await preview()).join('|') === 'decks|program|strip|up-next|deck-settings notes audio',
      (await preview()).join('|')
    )

    // Close and reopen a panel, live.
    await toggle('decks')
    check(
      'unticking Decks closes it and its side column goes',
      !(await ids()).includes('decks') && (await preview())[0] === 'program',
      (await preview()).join('|')
    )
    await toggle('decks')
    check(
      'ticking Decks puts it back on the left',
      (await preview())[0] === 'decks',
      (await preview()).join('|')
    )

    // Timeline.
    await dialog().locator('[data-testid=timeline-full]').click()
    await sleep(800)
    const bottom = () =>
      win.evaluate(() => {
        const r = (id) =>
          document
            .querySelector(`[data-tab-panel-id=${id}]`)
            .closest('.dv-groupview')
            .getBoundingClientRect()
        const host = document.querySelector('.dock-host').getBoundingClientRect()
        return { strip: Math.round(r('strip').width), host: Math.round(host.width) }
      })
    let b = await bottom()
    check('Full width: the strip spans the dock', b.strip >= b.host - 4, JSON.stringify(b))
    await dialog().locator('[data-testid=timeline-under]').click()
    await sleep(800)
    b = await bottom()
    check(
      'Under Program: the strip is in the center again',
      b.strip < b.host - 300,
      JSON.stringify(b)
    )

    // Cancel restores what was on screen when the dialog opened.
    await press('layout-cancel')
    check('Cancel closes', (await dialog().count()) === 0)
    await openDialog()
    const before = JSON.stringify(await live())
    await toggle('notes')
    await dialog().locator('[data-testid=timeline-full]').click()
    await sleep(800)
    await press('layout-cancel')
    check(
      'Cancel restores the layout from when it opened',
      (await ids()).length === 7 &&
        JSON.stringify((await live()).grid.root) === JSON.stringify(JSON.parse(before).grid.root),
      JSON.stringify([JSON.parse(before).grid.root, (await live()).grid.root])
    )
    check('...unmodified again', !(await source()).modified)
    await openDialog()
    await toggle('notes')
    await win.keyboard.press('Escape')
    await sleep(600)
    check('Escape cancels too', (await dialog().count()) === 0 && (await ids()).length === 7)
    await openDialog()
    await toggle('notes')
    await press('layout-done')
    check(
      'Done keeps the change',
      (await dialog().count()) === 0 && !(await ids()).includes('notes')
    )
    check(
      'the focus is back on the View button',
      await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'view-chip')
    )
    await sleep(600)
    await close()
    await launch(d)
    await openDialog()
    check(
      'restored layout with Notes closed: Notes unticked at once',
      !(await checked('notes')) && (await checked('decks'))
    )

    // Reset asks first.
    const state0 = await session()
    await press('view-reset')
    const ask = win.locator('[data-testid=layout-dialog]')
    check(
      'Reset asks first',
      (await ask.innerText()).includes(
        'Reset the layout? Pop-out windows close and panels return to where this layout puts them.'
      )
    )
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await sleep(400)
    check('Cancel on the question changes nothing', !(await ids()).includes('notes'))
    await press('view-reset')
    await ask.getByRole('button', { name: 'Reset', exact: true }).click()
    await sleep(800)
    check(
      'Reset puts the source layout back, unmodified',
      (await ids()).length === 7 && !(await source()).modified
    )
    check('Reset leaves the Program state identical', (await session()) === state0)
    await press('layout-done')
    await close()
  }

  // ---- Real drags: only template shapes come out.
  {
    await launch(dir())
    await resize(1440, 850)
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(500)
    const rect = (id) =>
      win.evaluate((p) => {
        const r = document
          .querySelector(`[data-tab-panel-id=${p}]`)
          .closest('.dv-groupview')
          .getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }, id)
    const groups = async () => {
      const g = await win.evaluate(() =>
        window.__dock.api().groups.map((x) => x.panels.map((p) => p.id))
      )
      return g.map((v) => v.join('+')).sort()
    }
    const drag = async (id, x, y) => {
      await win.dragAndDrop(`[data-tab-panel-id=${id}]`, 'body', {
        targetPosition: { x: Math.round(x), y: Math.round(y) }
      })
      await sleep(700)
    }
    const start = await groups()
    const refused = async (name, id, x, y) => {
      await drag(id, x, y)
      check(
        `drag refused: ${name}`,
        JSON.stringify(await groups()) === JSON.stringify(start),
        (await groups()).join(' ')
      )
    }
    const p = await rect('program')
    const dk = await rect('decks')
    await refused('a tab onto the Program', 'notes', p.x + p.w / 2, p.y + p.h / 2)
    await refused('above the Program', 'notes', p.x + p.w / 2, p.y + 10)
    await refused('a column at the left window edge', 'notes', 3, dk.y + dk.h / 2)
    await refused('a column beside Decks', 'notes', dk.x + dk.w - 20, dk.y + dk.h / 2)

    await drag('notes', dk.x + dk.w / 2, dk.y + dk.h - 30)
    const n = await rect('notes')
    const d2 = await rect('decks')
    check(
      'drag allowed: a second cell under Decks',
      Math.abs(n.x - d2.x) <= 2 && n.y > d2.y + 100,
      JSON.stringify([d2, n])
    )
    const un = await rect('up-next')
    const before = await groups()
    await drag('audio', un.x + un.w / 2, un.y + un.h - 30)
    check(
      'drag refused: a third cell on the right',
      JSON.stringify(await groups()) === JSON.stringify(before),
      (await groups()).join(' ')
    )

    const st = await rect('strip')
    await drag('strip', st.x + st.w / 2, 848)
    const wide = await rect('strip')
    known('drag allowed: the strip to a full-width bottom row', wide.w > 1400, JSON.stringify(wide))

    // Emptying a side removes its column: the Program takes its width.
    await win.evaluate(() => {
      const api = window.__dock.api()
      api.getPanel('decks').api.close()
      api.getPanel('notes').api.close()
    })
    await sleep(700)
    const left = await rect('program')
    check(
      'an emptied side column goes and the Program takes its width',
      left.x <= 10,
      JSON.stringify(left)
    )
    await close()
  }

  // ---- Close and reopen give the sizes back (the other panels keep theirs; Program takes the rest).
  {
    await launch(dir())
    await resize(1440, 850)
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(400)
    const box = (id) =>
      win.evaluate((p) => {
        const r = document
          .querySelector(`[data-tab-panel-id=${p}]`)
          ?.closest('.dv-groupview')
          ?.getBoundingClientRect()
        return r ? [Math.round(r.width), Math.round(r.height)] : [0, 0]
      }, id)
    const all = async () => ({
      program: await box('program'),
      decks: await box('decks'),
      strip: await box('strip'),
      'up-next': await box('up-next')
    })
    const near = (a, b) =>
      Object.keys(a).every((k) => a[k].every((v, i) => Math.abs(v - b[k][i]) <= 2))
    const reopen = async (id) => {
      await win.click('[data-testid=view-chip]')
      await win.locator(`[data-testid=view-menu] [data-panel=${id}]`).click()
      await sleep(500)
      await win.getByTestId('layout-done').click()
      await sleep(500)
    }
    const start = await all()
    for (const id of ['decks', 'strip']) {
      await win.evaluate((p) => window.__dock.api().getPanel(p).api.setActive(), id)
      await win
        .getByRole('button', { name: `Close ${id === 'decks' ? 'Decks' : 'Slide strip'}` })
        .click()
      await sleep(500)
      const mid = await all()
      // Program's own column changes width with Program: only the side panels are compared.
      const keep = id === 'decks' ? ['up-next'] : ['decks', 'up-next']
      check(
        `close ${id}: the other panels keep their size`,
        near(Object.fromEntries(keep.map((k) => [k, mid[k]])), start),
        JSON.stringify([start, mid])
      )
      await reopen(id)
      const back = await all()
      check(
        `close and reopen ${id}: sizes return (+-2 px)`,
        near(back, start),
        JSON.stringify([start, back])
      )
    }
    await close()
  }

  // ---- The Program's own minimum.
  await programMinimum()
}

try {
  if (!process.env.DOCK_WALK_ONLY) await scripted()
} catch (e) {
  failed++
  console.log(`FAIL - crashed: ${String(e).split('\n').slice(0, 3).join(' | ')}`)
} finally {
  await app?.close().catch(() => {})
}
// A crash above must not hide what the drags and the walk find.
await dockDrag(check)
await dockWalk(check)
console.log(`DOCK: ${failed} FAIL`)
process.exit(failed ? 1 : 0)
