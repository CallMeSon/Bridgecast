// Dock persistence in real Electron: the working layout is saved, restored after a restart and
// repaired when what is stored is broken. Run: npm run test:e2e:dock   (builds first)
// Prints `ok - <name>` / `FAIL - <name>`; exits 1 when any failed.
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PANELS = ['audio', 'deck-settings', 'decks', 'notes', 'program', 'strip', 'up-next']

let failed = 0
function check(name, cond, detail = '') {
  if (!cond) failed++
  console.log(`${cond ? 'ok' : 'FAIL'} - ${name}${!cond && detail ? ` (${detail})` : ''}`)
}

let app = null
let win = null

/** Starts the app on `userData`, on the console, with the window at 1440x900. */
async function launch(userData) {
  app = await electron.launch({
    args: [...linuxArgs, root],
    cwd: root,
    env: {
      ...process.env,
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-dock-dump-')),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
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
  await app.evaluate(
    ({ BrowserWindow }, [cw, ch]) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.getTitle().startsWith('Bridgecast') && !x.getTitle().includes('HDMI'))
        .setContentSize(cw, ch)
    },
    [w, h]
  )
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

try {
  // ---- First start: all seven panels, Default, not modified.
  const a = dir()
  await launch(a)
  check('default shows all 7 panels', JSON.stringify(await ids()) === JSON.stringify(PANELS))
  let src = await source()
  check('source is Default, unmodified', src.id === 'default' && !src.modified, JSON.stringify(src))

  // ---- A window resize alone is not a change.
  await resize(1700, 1000)
  await resize(1280, 760)
  await resize(1440, 900)
  check('a window resize alone leaves it unmodified', !(await source()).modified)

  // ---- An active tab change is not a change (and is saved all the same).
  await win.evaluate(() => window.__dock.api().getPanel('audio').api.setActive())
  await sleep(300)
  check('an active tab change leaves it unmodified', (await source()).modified === false)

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
  check(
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
  check('a change right before closing is saved', Math.abs((await width('decks')) - quick) <= 2)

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
  const sizeNow = (w, h) =>
    app.evaluate(
      ({ BrowserWindow }, [cw, ch]) => {
        BrowserWindow.getAllWindows()
          .find((x) => x.getTitle().startsWith('Bridgecast') && !x.getTitle().includes('HDMI'))
          .setContentSize(cw, ch)
      },
      [w, h]
    )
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
    await seed(d, { 'dock-working': JSON.stringify({ sourceId: 'compact', layout: 7 }) })
    await launch(d)
    check('a broken layout falls back to its source preset', (await source()).id === 'compact')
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
    check('legacy Decks width carries over', Math.abs(w - 330) <= 2, String(w))
    check('legacy tab "info" shows Notes', await activeOf('notes'))
    check(
      'legacy start is unmodified Default',
      JSON.stringify(await source()) === '{"id":"default","modified":false}'
    )
    await close()
  }

  // ---- View menu: Panels and Reset layout.
  {
    const d = dir()
    await launch(d)
    let chip, menu, ask
    const bind = () => {
      chip = win.locator('[data-testid=view-chip]')
      menu = win.locator('[data-testid=view-menu]')
      ask = win.locator('[data-testid=view-menu][role=alertdialog]')
    }
    bind()
    const row = (id) => menu.locator(`[data-panel=${id}]`)
    const openMenu = async () => {
      if (!(await menu.count())) await chip.click()
      await menu.waitFor({ timeout: 3000 })
    }
    const checked = async (id) => (await row(id).getAttribute('aria-checked')) === 'true'
    const groupOf = (id) =>
      win.evaluate(
        (p) =>
          window.__dock
            .api()
            .getPanel(p)
            ?.group.panels.map((x) => x.id) ?? [],
        id
      )
    const session = async () =>
      JSON.stringify(await win.evaluate(() => window.api.getSession().then((s) => s.state)))

    check(
      'View chip: icon only, named View, 32px',
      await win.evaluate(() => {
        const b = document.querySelector('[data-testid=view-chip]')
        return (
          !!b &&
          b.getAttribute('aria-label') === 'View' &&
          b.textContent.trim() === '' &&
          b.getBoundingClientRect().width === 32 &&
          b.getBoundingClientRect().height === 32
        )
      })
    )
    check(
      'View chip tooltip names the layout',
      (await chip.getAttribute('title')) === 'View: Default'
    )

    // A deck on air and frozen: the menu must never touch any of it.
    const ev = await win.evaluate(() => window.api.createEvent('View menu'))
    await win.evaluate((id) => window.api.selectEvent(id), ev.id)
    const vdeck = path.join(root, 'fixtures/video-deck')
    await win.evaluate(
      ([id, p]) => window.api.importDecks(id, [{ id: 'video-1', path: p }]),
      [ev.id, vdeck]
    )
    await sleep(2500)
    const decks = await win.evaluate((id) => window.api.listDecks(id), ev.id)
    const deckId = (decks.decks ?? decks)[0]?.id
    await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deckId)
    await sleep(500)
    await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
    await sleep(300)
    const onAir = await session()
    check('a deck is on air and frozen for the menu checks', onAir.includes('"frozen":true'), onAir)

    await openMenu()
    check(
      'menu: role menu, no-shortcuts',
      await menu.evaluate(
        (m) => m.getAttribute('role') === 'menu' && m.hasAttribute('data-no-shortcuts')
      )
    )
    check(
      'menu: 7 panels, all checked',
      (await menu.locator('[role=menuitemcheckbox]').count()) === 7 &&
        (await menu.locator('[role=menuitemcheckbox][aria-checked=true]').count()) === 7
    )
    check(
      'menu: Program checked and aria-disabled',
      (await checked('program')) && (await row('program').getAttribute('aria-disabled')) === 'true'
    )
    check(
      'menu: titles come from the registry',
      (await row('audio').innerText()).trim() === 'Audio'
    )

    // Program row does nothing.
    const before = JSON.stringify(await live())
    await row('program').click({ force: true })
    await sleep(300)
    check('Program row does nothing', JSON.stringify(await live()) === before)
    check(
      'Program has no visible tab or close control',
      await win.evaluate(() => {
        const tab = document.querySelector('[data-tab-panel-id=program]')
        const g = tab.closest('.dv-groupview')
        const hidden = (e) => !e || e.offsetParent === null || e.getBoundingClientRect().width === 0
        return (
          hidden(tab) &&
          [...g.querySelectorAll('.dv-default-tab-action, .dv-tab, .dock-act')].every(hidden)
        )
      })
    )

    // Close Notes: its row unchecked; choosing it brings it back to the Deck settings group.
    await win.keyboard.press('Escape')
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(300)
    await openMenu()
    check('closed Notes shows unchecked', !(await checked('notes')))
    await row('notes').click()
    await sleep(500)
    check(
      'choosing Notes puts it back in the Deck settings group',
      (await groupOf('notes')).includes('deck-settings')
    )
    check('choosing closes the menu', (await menu.count()) === 0)
    check('Notes is active again', await activeOf('notes'))
    // Open and not active: choosing brings it to the front, never closes it.
    await win.evaluate(() => window.__dock.api().getPanel('deck-settings').api.setActive())
    await sleep(200)
    await openMenu()
    await row('notes').click()
    await sleep(400)
    check(
      'choosing an open panel makes it active, still one',
      (await activeOf('notes')) && (await ids()).filter((x) => x === 'notes').length === 1
    )
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())

    // Drag Slide strip into the Up next group; it survives a restart.
    await win.dragAndDrop('[data-tab-panel-id=strip]', '[data-tab-panel-id=up-next]', {
      targetPosition: { x: 20, y: 10 }
    })
    await sleep(600)
    let moved = (await groupOf('strip')).includes('up-next')
    if (!moved) {
      await win.dragAndDrop('[data-tab-panel-id=strip]', '[data-tab-panel-id=up-next]')
      await sleep(600)
      moved = (await groupOf('strip')).includes('up-next')
    }
    check('dragging Slide strip into the Up next group works', moved)
    check('...and the layout counts as modified', (await source()).modified)
    await sleep(600)
    await close()
    await launch(d)
    bind()
    check(
      'after a restart Slide strip is still in the Up next group',
      (await groupOf('strip')).includes('up-next')
    )
    check('...still modified', (await source()).modified)

    // Reset, with the show running.
    const state0 = await session()
    await openMenu()
    await menu.locator('[role=menuitem]', { hasText: 'Reset layout' }).click()
    await ask.waitFor({ timeout: 3000 })
    check(
      'Reset asks first',
      (await ask.innerText()).includes(
        'Reset the layout? Pop-out windows close and panels return to where this layout puts them.'
      )
    )
    await ask.locator('button', { hasText: 'Cancel' }).click()
    check(
      'Cancel changes nothing',
      (await groupOf('strip')).includes('up-next') && (await source()).modified
    )
    await openMenu()
    await menu.locator('[role=menuitem]', { hasText: 'Reset layout' }).click()
    await win.locator('[data-testid=view-reset-yes]').click()
    await sleep(800)
    const src2 = await source()
    check(
      'Reset puts the source layout back, unmodified',
      src2.id === 'default' &&
        !src2.modified &&
        !(await groupOf('strip')).includes('up-next') &&
        (await ids()).length === 7,
      JSON.stringify(src2)
    )
    check('Reset leaves the Program state identical', (await session()) === state0)
    check(
      'nothing took focus after a mouse Reset',
      await win.evaluate(() => document.activeElement === document.body)
    )

    // Keyboard only.
    const k0 = await session()
    await win.evaluate(() => window.__dock.api().getPanel('audio').api.close())
    await sleep(300)
    await win.focus('[data-testid=view-chip]')
    await win.keyboard.press('Enter')
    await menu.waitFor({ timeout: 3000 })
    const focused = () =>
      win.evaluate(
        () =>
          document.activeElement?.getAttribute('data-panel') ??
          document.activeElement?.getAttribute('data-layout') ??
          document.activeElement?.textContent.trim()
      )
    check('keyboard: Enter opens, first item focused', (await focused()) === 'default')
    await win.keyboard.press('ArrowDown')
    check('keyboard: ArrowDown moves on', (await focused()) === 'audio')
    await win.keyboard.press('End')
    check('keyboard: End goes to Reset layout', (await focused()) === 'Reset layout')
    await win.keyboard.press('Home')
    // Arrow down to a panel row (a disabled row is a stop too: it keeps its reason readable).
    const arrowTo = async (name) => {
      for (let i = 0; i < 14 && (await focused()) !== name; i++)
        await win.keyboard.press('ArrowDown')
    }
    await arrowTo('program')
    check('keyboard: reached Program', (await focused()) === 'program')
    await win.keyboard.press(' ')
    await win.keyboard.press('Enter')
    await sleep(300)
    check(
      'keyboard: Space/Enter on Program do nothing',
      (await menu.count()) === 1 && (await ids()).length === 6
    )
    await arrowTo('audio')
    check('keyboard: reached Audio', (await focused()) === 'audio')
    await win.keyboard.press(' ')
    await sleep(500)
    check(
      'keyboard: Space on Audio reopens it',
      (await ids()).length === 7 && (await activeOf('audio'))
    )
    check(
      'keyboard: menu closed, focus back on the chip',
      (await menu.count()) === 0 &&
        (await win.evaluate(() => document.activeElement?.getAttribute('data-testid'))) ===
          'view-chip'
    )
    await win.keyboard.press('Enter')
    await menu.waitFor({ timeout: 3000 })
    await win.keyboard.press('Escape')
    // The menu hands the focus back a tick after it has gone.
    await win
      .waitForFunction(
        () => document.activeElement?.getAttribute('data-testid') === 'view-chip',
        null,
        { timeout: 3000 }
      )
      .catch(() => {})
    check(
      'keyboard: Escape closes and returns to the chip',
      (await menu.count()) === 0 &&
        (await win.evaluate(() => document.activeElement?.getAttribute('data-testid'))) ===
          'view-chip'
    )
    await win.keyboard.press('Enter')
    await menu.waitFor({ timeout: 3000 })
    await win.keyboard.press('End')
    await win.keyboard.press('Enter')
    await ask.waitFor({ timeout: 3000 })
    check(
      'keyboard: the question focuses Cancel',
      (await win.evaluate(() => document.activeElement?.textContent.trim())) === 'Cancel'
    )
    await win.keyboard.press('Escape')
    check('keyboard: Escape on the question closes it', (await menu.count()) === 0)
    check('keyboard pass left the Program position and state alone', (await session()) === k0)
    // Click outside closes.
    await chip.click()
    await menu.waitFor({ timeout: 3000 })
    await win.mouse.click(700, 500)
    await sleep(200)
    check('a click outside closes the menu', (await menu.count()) === 0)
    await close()
  }

  // ---- View menu after a restart, and Tab.
  {
    const d = dir()
    await launch(d)
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.close())
    await sleep(800)
    await close()
    await launch(d)
    await win.click('[data-testid=view-chip]')
    const menu = win.locator('[data-testid=view-menu]')
    await menu.waitFor({ timeout: 3000 })
    check(
      'restored layout with Notes closed: Notes unchecked at once',
      (await menu.locator('[data-panel=notes]').getAttribute('aria-checked')) === 'false' &&
        (await menu.locator('[data-panel=decks]').getAttribute('aria-checked')) === 'true'
    )
    await win.keyboard.press('Tab')
    await sleep(200)
    check('Tab closes the menu', (await menu.count()) === 0)
    await win.focus('[data-testid=view-chip]')
    await win.keyboard.press('Enter')
    await menu.waitFor({ timeout: 3000 })
    await win.keyboard.press('End')
    await win.keyboard.press('Enter')
    await win.locator('[data-testid=view-reset-yes]').waitFor({ timeout: 3000 })
    await win.keyboard.press('Tab')
    await sleep(200)
    check('Tab closes the Reset question', (await menu.count()) === 0)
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

  // ---- Compact, Notes beside the Slide strip under Program, Close Notes: Program keeps its width.
  {
    await launch(dir())
    await resize(1440, 850)
    await win.evaluate(() => window.__dock.preset('compact'))
    await sleep(400)
    const programWidth = () =>
      win.evaluate(() =>
        Math.round(
          document
            .querySelector('[data-tab-panel-id=program]')
            .closest('.dv-groupview')
            .getBoundingClientRect().width
        )
      )
    await win.evaluate(() => {
      const api = window.__dock.api()
      api.getPanel('notes').api.moveTo({ group: api.getPanel('strip').group, position: 'right' })
    })
    await sleep(500)
    const before = await programWidth()
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())
    await win.getByRole('button', { name: 'Close Notes' }).click()
    await sleep(500)
    const after = await programWidth()
    check(
      'Close Notes beside the strip keeps Program width (+-2 px)',
      Math.abs(after - before) <= 2,
      `${before} -> ${after}`
    )
    await close()
  }
} catch (e) {
  failed++
  console.log(`FAIL - crashed: ${String(e).split('\n').slice(0, 3).join(' | ')}`)
} finally {
  await app?.close().catch(() => {})
}
console.log(`DOCK: ${failed} FAIL`)
process.exit(failed ? 1 : 0)
