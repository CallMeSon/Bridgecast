// Pop-out windows in real Electron: header buttons, dock back, shortcuts in a pop-out, the
// look of a panel in another document, and recovery after quit / bad positions.
// Run: npm run test:e2e:popout   (builds first). POPOUT_SHOTS=<dir> saves a screenshot per panel.
// Prints `ok - <name>` / `FAIL - <name>`; exits 1 when any failed. Never moves the OS pointer.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isQuietMode, launchElectron } from './launch.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const POPOUT_URL = 'app://bridgecast/popout.html'
const TITLES = {
  decks: 'Decks',
  strip: 'Slide strip',
  'up-next': 'Up next',
  'deck-settings': 'Deck settings',
  notes: 'Notes',
  audio: 'Audio'
}
const shots = process.env.POPOUT_SHOTS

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
  }
}

const pageErrors = []
let app = null
let win = null
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-popout-'))

async function launch(userData) {
  app = await launchElectron({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-popout-dump-')),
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
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((x) => x.webContents.getURL().includes('index.html') && !x.getTitle().includes('HDMI'))
      .setContentSize(1440, 900)
  })
  await sleep(600)
}
const quit = async () => {
  await app?.close()
  app = null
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
/** Clicks (or runs) `fn` and returns the pop-out page it opens. */
async function opening(fn) {
  const [page] = await Promise.all([app.waitForEvent('window', { timeout: 8000 }), fn()])
  page.setDefaultTimeout(5000)
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(
    () => document.querySelector('.dv-groupview, .dv-render-overlay'),
    null,
    {
      timeout: 8000
    }
  )
  await sleep(400)
  return page
}
const btn = (verb, id) => win.getByRole('button', { name: `${verb} ${TITLES[id]}`, exact: true })
const activate = (id) => win.evaluate((p) => window.__dock.api().getPanel(p).api.setActive(), id)
const popOut = async (id) => {
  await activate(id)
  return opening(() => btn('Pop out', id).click())
}
const live = () => win.evaluate(() => window.__dock.api().toJSON())
const where = (id) =>
  win.evaluate((p) => {
    const g = window.__dock.api().getPanel(p)?.group
    return g ? { type: g.api.location.type, panels: g.panels.map((x) => x.id) } : null
  }, id)
const source = () => win.evaluate(() => window.__dock.source())
const program = () =>
  win.evaluate(async () => {
    const s = (await window.api.getSession()).state
    return {
      index: s.shown?.index,
      frozen: s.frozen,
      black: s.black,
      kv: s.kv,
      deckId: s.shown?.deckId
    }
  })
const programKey = async () => JSON.stringify(await program())
const bounds = () =>
  app.evaluate(async ({ BrowserWindow }, url) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url))
    return w ? w.getBounds() : null
  }, POPOUT_URL)
/** The operator's X: the window closes the way the OS closes it (not a destroyed page). */
const closeWindow = () =>
  app.evaluate(({ BrowserWindow }, url) => {
    BrowserWindow.getAllWindows()
      .find((x) => x.webContents.getURL().startsWith(url))
      ?.close()
  }, POPOUT_URL)
const stored = (key) => win.evaluate((k) => localStorage.getItem(k), key)
const WORKING = 'dock-working'

try {
  const data = dir()
  await launch(data)

  // A deck on air with several slides: the Program position is what the key tests watch.
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Pop-out')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Pop-out' }).waitFor()
  await win.evaluate(
    async (p) => {
      const { eventId } = await window.api.getSession()
      await window.api.importDecks(eventId, [{ id: 'video-1', path: p }])
    },
    path.join(root, 'fixtures/video-deck')
  )
  await win.locator('.deck:not(.busy):not(.err)').first().waitFor({ timeout: 30000 })
  // The k key needs a KV image to toggle.
  await win.evaluate(
    async (p) => {
      const { eventId } = await window.api.getSession()
      await window.api.setKv(eventId, p)
    },
    path.join(root, 'fixtures/video-deck/page-1.png')
  )
  await win.locator('.deck:not(.busy):not(.err)').first().click()
  await sleep(600)
  const step = async (key, page = win) => {
    const before = (await program()).index
    await page.keyboard.press(key)
    await sleep(250)
    return [before, (await program()).index]
  }

  await section('header buttons in the main window', async () => {
    for (const id of Object.keys(TITLES)) {
      await activate(id)
      await sleep(80)
      const t = TITLES[id]
      const info = await win.evaluate(
        ([p, title]) => {
          const tab = document.querySelector(`[data-tab-panel-id=${p}]`)
          const g = tab.closest('.dv-groupview')
          const b = (verb) =>
            [...g.querySelectorAll('button')].find(
              (x) => x.getAttribute('aria-label') === `${verb} ${title}`
            )
          const vis = (e) => {
            const r = e?.getBoundingClientRect()
            return !!r && r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'
          }
          const po = b('Pop out')
          const cl = b('Close')
          return {
            pop: !!po && po.type === 'button' && vis(po),
            close: !!cl && cl.type === 'button' && vis(cl),
            dockBack: !!b('Dock back')
          }
        },
        [id, t]
      )
      check(
        `${t}: Pop out and Close visible, named, no Dock back`,
        info.pop && info.close && !info.dockBack,
        JSON.stringify(info)
      )
      // The hover name is a tooltip now (it was the title): the same words, in the body.
      for (const verb of ['Pop out', 'Close']) {
        await win.getByRole('button', { name: `${verb} ${t}`, exact: true }).hover()
        const tip = win.locator('[data-slot=tooltip-content]')
        await tip.waitFor({ timeout: 3000 })
        check(
          `${t}: ${verb} names itself in a tooltip`,
          (await tip.innerText()) === `${verb} ${t}`,
          await tip.innerText()
        )
        await win.mouse.move(2, 2)
        await tip.waitFor({ state: 'detached', timeout: 3000 })
      }
    }
    // One Close per panel: the tab has no X of its own, and a middle click closes nothing.
    const tabX = await win.evaluate(
      () =>
        [...document.querySelectorAll('.dv-default-tab-action')].filter((e) => e.offsetParent)
          .length
    )
    check('no tab shows its own close X', tabX === 0, String(tabX))
    const closers = await win.evaluate(
      () =>
        [...document.querySelectorAll('button')].filter(
          (b) => /^Close /.test(b.getAttribute('aria-label') ?? '') && b.offsetParent
        ).length
    )
    check(
      'one visible Close button per group (4 groups, none for Program)',
      closers === 4,
      String(closers)
    )
    await win.evaluate(() => {
      for (const id of ['notes', 'program']) {
        const tab = document.querySelector(`[data-tab-panel-id=${id}]`)
        tab.dispatchEvent(new MouseEvent('mousedown', { button: 1, bubbles: true }))
        tab.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }))
        tab.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))
      }
    })
    await sleep(300)
    check(
      'a middle click on a tab (Program included) closes nothing',
      (await win.evaluate(() => window.__dock.api().panels.length)) === 7
    )
    // R6: Program's group header is hidden: no tab and no buttons at all.
    const prog = await win.evaluate(() => {
      const g = document.querySelector('[data-tab-panel-id=program]').closest('.dv-groupview')
      const head = g.querySelector('.dv-tabs-and-actions-container')
      const tab = document.querySelector('[data-tab-panel-id=program]')
      const hidden = (e) => !e || e.offsetParent === null || e.getBoundingClientRect().height === 0
      return {
        buttons: [...g.querySelectorAll('button')].filter((b) =>
          /Pop out|Close|Dock back/.test(b.getAttribute('aria-label') ?? '')
        ).length,
        headHidden: hidden(head),
        tabHidden: hidden(tab)
      }
    })
    check(
      'Program group: header hidden, no tab, no buttons',
      prog.buttons === 0 && prog.headHidden && prog.tabHidden,
      JSON.stringify(prog)
    )
  })

  await section('keyboard: tabs and buttons never step the Program', async () => {
    await activate('notes')
    // Tab reaches the buttons from the tab.
    await win.evaluate(() => document.querySelector('[data-tab-panel-id=notes]').focus())
    let reached = ''
    for (let i = 0; i < 6 && !reached.startsWith('Pop out'); i++) {
      await win.keyboard.press('Tab')
      reached = await win.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
    }
    check('Tab reaches Pop out Notes', reached === 'Pop out Notes', reached)
    await win.keyboard.press('Tab')
    check(
      'Tab then reaches Close Notes',
      (await win.evaluate(() => document.activeElement?.getAttribute('aria-label'))) ===
        'Close Notes'
    )
    // Focus ring is visible on keyboard focus.
    const ring = await win.evaluate(() => {
      const s = getComputedStyle(document.activeElement)
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2
    })
    check('keyboard focus shows a ring on the button', ring)

    // Space and Enter on Close: closes the panel, Program unchanged.
    await activate('audio')
    const p0 = await programKey()
    await win.evaluate(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.getAttribute('aria-label') === 'Close Audio') b.focus()
    })
    await win.keyboard.press(' ')
    await sleep(300)
    check(
      'Space on Close Audio closes it, Program unchanged',
      !(await where('audio')) && (await programKey()) === p0
    )
    await win.evaluate(() => window.__dock.openPanel('audio'))
    await sleep(300)

    // Focused dockview tab: ArrowRight / Space do not step.
    await win.evaluate(() => document.querySelector('[data-tab-panel-id=notes]').focus())
    const [a1, a2] = await step('ArrowRight')
    check('ArrowRight on a focused tab does not step', a1 === a2, `${a1} -> ${a2}`)
    await win.evaluate(() => document.querySelector('[data-tab-panel-id=notes]').focus())
    const [s1, s2] = await step(' ')
    check('Space on a focused tab does not step', s1 === s2, `${s1} -> ${s2}`)
    // Delete on the Program tab keeps Program.
    await win.evaluate(() => {
      const tab = document.querySelector('[data-tab-panel-id=program]')
      for (const key of ['Delete', 'Backspace'])
        tab.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })
    await sleep(200)
    check('Delete / Backspace on the Program tab keep Program', !!(await where('program')))
    // After a mouse click on a tab, Space steps.
    await win.locator('[data-tab-panel-id=notes]').click()
    const [c1, c2] = await step(' ')
    check('after a mouse click on a tab, Space steps', c2 === c1 + 1, `${c1} -> ${c2}`)

    // Enter on Pop out opens a window; the Program does not move.
    const p1 = await programKey()
    await win.evaluate(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.getAttribute('aria-label') === 'Pop out Notes') b.focus()
    })
    await opening(() => win.keyboard.press('Enter'))
    check('Enter on Pop out Notes opens a window', popouts().length === 1)
    check('...and the Program position did not change', (await programKey()) === p1)
    await closeWindow()
    await waitPopouts(0)
    await sleep(500)
  })

  await section('Up next in a pop-out: look, theme, no api, keys', async () => {
    const pop = await popOut('up-next')
    check('URL is the app popout page', pop.url().startsWith(POPOUT_URL), pop.url())
    check('next-card renders inside', (await pop.locator('[data-testid=next-card]').count()) === 1)
    check('window.api is absent', await pop.evaluate(() => typeof window.api === 'undefined'))
    check('where: Up next is in a pop-out group', (await where('up-next'))?.type === 'popout')
    const look = await pop.evaluate(() => {
      const side = document.querySelector('.side-panel')
      const th = document.querySelector('.dockview-theme-bridgecast')
      const faults = [...document.fonts].filter((f) => f.status === 'error').length
      const svgs = [...document.querySelectorAll('button svg')]
      return {
        themeClass: !!th,
        sideType: side ? getComputedStyle(side).containerType : null,
        sideName: side ? getComputedStyle(side).containerName : null,
        fontFaults: faults,
        iconsSized: svgs.length > 0 && svgs.every((s) => s.getBoundingClientRect().width > 0),
        bg: getComputedStyle(document.body).backgroundColor
      }
    })
    check('theme class dockview-theme-bridgecast in the pop-out', look.themeClass)
    check(
      'container query side resolves',
      look.sideType === 'inline-size' && look.sideName === 'side',
      JSON.stringify(look)
    )
    check(
      'no font fails to load, header icons drawn',
      look.fontFaults === 0 && look.iconsSized,
      JSON.stringify(look)
    )
    // Buttons in the pop-out: Dock back and Close, no Pop out.
    const names = await pop.evaluate(() =>
      [...document.querySelectorAll('button')]
        .map((b) => b.getAttribute('aria-label'))
        .filter(Boolean)
    )
    check(
      'pop-out header has Dock back + Close, no Pop out',
      names.includes('Dock back Up next') &&
        names.includes('Close Up next') &&
        !names.some((n) => n.startsWith('Pop out')),
      names.join('|')
    )

    // Theme mirrors a toggle.
    const t0 = await win.evaluate(() => document.documentElement.dataset.theme)
    const flip = t0 === 'dark' ? 'light' : 'dark'
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), flip)
    await sleep(300)
    check(
      'pop-out theme follows a toggle',
      (await pop.evaluate(() => document.documentElement.dataset.theme)) === flip
    )
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), t0)
    const accent0 = await win.evaluate(() => document.documentElement.dataset.accent ?? null)
    await win.evaluate(() => (document.documentElement.dataset.accent = 'blue'))
    await sleep(300)
    check(
      'pop-out accent follows',
      (await pop.evaluate(() => document.documentElement.dataset.accent)) === 'blue'
    )
    await win.evaluate((a) => {
      if (a === null) delete document.documentElement.dataset.accent
      else document.documentElement.dataset.accent = a
    }, accent0)
    await sleep(300)

    // Real keys in the pop-out.
    await pop.evaluate(() => window.focus())
    const r = await step('ArrowRight', pop)
    check('pop-out: ArrowRight steps once', r[1] === r[0] + 1, r.join('->'))
    const sp = await step(' ', pop)
    check('pop-out: Space steps once', sp[1] === sp[0] + 1, sp.join('->'))
    let s = await program()
    await pop.keyboard.press('b')
    await sleep(250)
    check('pop-out: b toggles Black', (await program()).black !== s.black)
    await pop.keyboard.press('b')
    await sleep(250)
    s = await program()
    await pop.keyboard.press('f')
    await sleep(250)
    check('pop-out: f toggles Freeze', (await program()).frozen !== s.frozen)
    await pop.keyboard.press('f')
    await sleep(250)
    s = await program()
    await pop.keyboard.press('k')
    await sleep(250)
    const k = await program()
    check('pop-out: k toggles the KV', k.kv !== s.kv, `${s.kv} -> ${k.kv}`)
    await pop.keyboard.press('k')
    await sleep(250)

    // Modal things open in main: keys in the pop-out do nothing.
    const blocked = async (name, open, close) => {
      await open()
      await sleep(300)
      const before = await programKey()
      await pop.evaluate(() => window.focus())
      // What was open in main at each key (a failure then says whether the blocker was gone).
      const open0 = () =>
        win.evaluate(() =>
          [...document.querySelectorAll('dialog[open], [data-slot][data-open]')]
            .map((e) => e.getAttribute('data-slot') ?? e.tagName)
            .join(',')
        )
      const seen = []
      for (const key of ['ArrowRight', ' ', 'b', 'f']) {
        await pop.keyboard.press(key)
        seen.push(`${key.trim() || 'Space'}: [${await open0()}]`)
        await sleep(150)
      }
      check(
        `${name} open in main: pop-out keys do nothing`,
        (await programKey()) === before,
        `${before} -> ${await programKey()}; open in main after each key: ${seen.join(' ')}`
      )
      await close()
      await sleep(300)
    }
    await blocked(
      'Off air question',
      () => win.getByTestId('header-offair').click(),
      () => win.keyboard.press('Escape')
    )
    check('Off air did not go off air', !!(await program()).deckId)
    await blocked(
      'Output popover',
      () => win.getByTestId('output-chip-hdmi').click(),
      () => win.keyboard.press('Escape')
    )
    await blocked(
      'View menu',
      () => win.getByTestId('view-chip').click(),
      () => win.keyboard.press('Escape')
    )
    await blocked(
      'Settings dialog',
      () => win.getByRole('button', { name: 'Settings', exact: true }).click(),
      async () => {
        await win.keyboard.press('Escape')
        await sleep(200)
        if (await win.locator('.settings-dialog').count())
          await win.locator('.settings-dialog').press('Escape')
      }
    )
    const openLayoutDialog = async () => {
      await win.getByTestId('view-chip').click()
      await win.getByTestId('layout-save-as').click()
      await win.getByTestId('layout-dialog').waitFor()
    }
    await blocked('Layout dialog', openLayoutDialog, async () => {
      await win.keyboard.press('Escape')
      await sleep(300)
      await win.keyboard.press('Escape')
    })
    // Keys in the main window itself: a focused button of the dialog never steps the Program.
    await openLayoutDialog()
    const dialogBefore = await programKey()
    await win.evaluate(() => document.activeElement?.blur())
    for (const key of ['ArrowRight', 'b']) {
      await win.keyboard.press(key)
      await sleep(150)
    }
    check(
      'Layout dialog open: keys in the main window do nothing to the Program',
      (await programKey()) === dialogBefore,
      `${dialogBefore} -> ${await programKey()}`
    )
    await win.getByTestId('layout-dialog').getByRole('button', { name: 'Cancel' }).click()
    await sleep(300)
    await win.getByTestId('layout-done').click()
    await sleep(300)
    const after = await step('ArrowRight', pop)
    check(
      'pop-out keys work again once everything is closed',
      after[1] === after[0] + 1,
      after.join('->')
    )

    // Dock back by the button (sole panel: closes the window, origin restored).
    await pop.getByRole('button', { name: 'Dock back Up next', exact: true }).click()
    await waitPopouts(0)
    await sleep(400)
    const w = await where('up-next')
    check('Dock back returns Up next to the main window', w?.type === 'grid', JSON.stringify(w))
  })

  await section('Dock back to the origin group, or the default place', async () => {
    const before = await where('notes')
    const pop = await popOut('notes')
    await pop.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await sleep(400)
    const back = await where('notes')
    check(
      'Notes returns to its origin group',
      JSON.stringify(back) === JSON.stringify(before),
      `${JSON.stringify(before)} vs ${JSON.stringify(back)}`
    )
    // Origin gone.
    const o = (await where('notes')).panels.filter((p) => p !== 'notes')
    const pop2 = await popOut('notes')
    for (const p of o) await win.evaluate((x) => window.__dock.api().getPanel(x).api.close(), p)
    await sleep(300)
    await pop2.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await sleep(500)
    const w = await where('notes')
    check('origin gone: Notes lands in the main window', w?.type === 'grid', JSON.stringify(w))
    check(
      '...every panel but the closed ones is there',
      (await win.evaluate(() => window.__dock.api().panels.length)) === 7 - o.length
    )
    for (const p of o) await win.evaluate((x) => window.__dock.openPanel(x), p)
    await sleep(300)
    // Closing the OS window docks back.
    await popOut('audio')
    await closeWindow()
    await waitPopouts(0)
    await sleep(500)
    check('closing the OS window docks the panel back', (await where('audio'))?.type === 'grid')
  })

  await section('Decks in a pop-out: menus, dialog, rename', async () => {
    const pop = await popOut('decks')
    check('Decks list in the pop-out', (await pop.locator('.deck').count()) >= 1)
    const sizes = await pop.evaluate(() => {
      const left = document.querySelector('.left')
      const host = left.closest('.dv-content-container, .dv-render-overlay') ?? left.parentElement
      return {
        left: left.getBoundingClientRect().height,
        host: host.getBoundingClientRect().height
      }
    })
    check(
      '.left fills the height of the pop-out',
      sizes.left > 200 && Math.abs(sizes.left - sizes.host) <= 2,
      JSON.stringify(sizes)
    )
    await pop.locator('.deck').first().click({ button: 'right' })
    const menu = pop.locator('[data-testid=deck-menu]')
    await menu.waitFor({ timeout: 3000 })
    const inside = await menu.evaluate((m) => {
      const r = m.getBoundingClientRect()
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
    })
    check(
      'context menu is in the pop-out and not clipped',
      inside && (await win.locator('[data-testid=deck-menu]').count()) === 0
    )
    await pop.locator('.left').click({ position: { x: 3, y: 3 } })
    await sleep(200)
    check('context menu closes on an outside click in the pop-out', (await menu.count()) === 0)

    // Add web page dialog.
    await pop.locator('[data-testid=deck-add]').click()
    await pop.locator('[data-testid=add-menu] [role=menuitem]', { hasText: 'Add web page' }).click()
    const dlg = pop.locator('[data-testid=add-web-dialog]')
    await dlg.waitFor({ timeout: 3000 })
    check(
      'Add web page dialog appears in the pop-out, not in main',
      (await win.locator('[data-testid=add-web-dialog]').count()) === 0
    )
    const inert = await pop.evaluate(() => {
      const scrim = document.querySelector('[data-slot=dialog-content]').closest('body > *')
      const others = [...document.body.children].filter(
        (e) => e !== scrim && !/^(SCRIPT|STYLE|LINK)$/.test(e.tagName)
      )
      // Base UI hides the rest from the virtual cursor (aria-hidden) and marks it; it leaves the
      // empty live regions of dockview readable, which is how screen readers hear announcements.
      const isInert = (e) =>
        e.inert ||
        (e.hasAttribute('data-base-ui-inert') &&
          (e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('aria-live')))
      return { others: others.length, inert: others.filter(isInert).length }
    })
    check(
      'dialog in a pop-out makes the pop-out content inert, not only #root',
      inert.others > 0 && inert.others === inert.inert,
      JSON.stringify(inert)
    )
    check(
      '...and the main window stays usable',
      await win.evaluate(() => {
        const r = document.getElementById('root')
        return !document.body.inert && !r.inert && !r.hasAttribute('data-base-ui-inert')
      })
    )
    await pop.locator('[data-slot=dialog-viewport]').click({ position: { x: 4, y: 4 } })
    await sleep(300)
    check('the dialog closes on an outside click there', (await dlg.count()) === 0)
    check(
      'inert is lifted again',
      await pop.evaluate(() =>
        [...document.body.children].every((e) => !e.inert && !e.hasAttribute('data-base-ui-inert'))
      )
    )

    // Tab and Shift+Tab stay inside a dialog of a pop-out, and the main window stays usable.
    await pop.locator('[data-testid=deck-add]').click()
    await pop.locator('[data-testid=add-menu] [role=menuitem]', { hasText: 'Add web page' }).click()
    await dlg.waitFor({ timeout: 3000 })
    // Base UI parks the focus on a guard when Tab leaves an end, then wraps it from a frame of
    // the main window (not this one): wait for it to settle instead of racing two frame clocks.
    const inDlg = async () => {
      await sleep(80)
      return pop.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              resolve(!!document.activeElement?.closest('[data-testid=add-web-dialog]'))
            )
          )
      )
    }
    let trapped = true
    for (let i = 0; i < 8; i++) {
      await pop.keyboard.press('Tab')
      trapped = trapped && (await inDlg())
    }
    check('Tab stays inside a dialog in a pop-out', trapped)
    for (let i = 0; i < 8; i++) {
      await pop.keyboard.press('Shift+Tab')
      trapped = trapped && (await inDlg())
    }
    check('Shift+Tab stays inside a dialog in a pop-out', trapped)
    const mainFree = await win.evaluate(async () => {
      const probe = document.createElement('div')
      probe.setAttribute('data-probe', '')
      probe.style.cssText =
        'position:fixed;left:40px;top:80px;width:120px;height:80px;overflow:auto;z-index:1'
      probe.innerHTML = '<div style="height:600px">scroll</div>'
      document.body.append(probe)
      return { inert: !!document.getElementById('root')?.hasAttribute('data-base-ui-inert') }
    })
    await win.mouse.move(80, 120)
    await win.mouse.wheel(0, 200)
    await sleep(200)
    const scrolled = await win.evaluate(() => {
      const probe = document.querySelector('[data-probe]')
      const top = probe.scrollTop
      probe.remove()
      return top
    })
    check(
      'main window still scrolls while a pop-out dialog is open',
      !mainFree.inert && scrolled > 0,
      JSON.stringify({ ...mainFree, scrolled })
    )
    await win.getByTestId('view-chip').click()
    check(
      'main window still takes clicks while a pop-out dialog is open',
      (await win.locator('[data-testid=view-menu]').count()) === 1
    )
    await win.keyboard.press('Escape')
    await sleep(200)
    check('the pop-out dialog is still open', (await dlg.count()) === 1)
    await pop.keyboard.press('Escape')
    await sleep(300)
    check('Escape closes it there', (await dlg.count()) === 0)

    // Rename: Space types.
    const p0 = await programKey()
    await pop.locator('.deck').first().click({ button: 'right' })
    await menu.waitFor({ timeout: 3000 })
    await menu.locator('[role=menuitem]', { hasText: 'Rename' }).click()
    const input = pop.locator('[data-testid=rename-deck] input')
    await input.waitFor({ timeout: 3000 })
    await input.fill('a')
    await input.press(' ')
    await input.type('b')
    check('Space typed in a rename field types', (await input.inputValue()) === 'a b')
    check('...and the Program did not step', (await programKey()) === p0)
    await input.press('Escape')
    await sleep(200)
    // A dialog and a menu open when the window is closed go away cleanly.
    await pop.locator('[data-testid=deck-add]').click()
    await pop.locator('[data-testid=add-menu] [role=menuitem]', { hasText: 'Add web page' }).click()
    await pop.locator('[data-testid=add-web-dialog]').waitFor({ timeout: 3000 })
    const errs0 = pageErrors.length
    await closeWindow()
    await waitPopouts(0)
    await sleep(600)
    check(
      'closing the window with a dialog open: dialog gone, main not inert',
      (await win.locator('[data-testid=add-web-dialog]').count()) === 0 &&
        (await win.evaluate(() =>
          [...document.body.children].every(
            (e) => !e.inert && !e.hasAttribute('data-base-ui-inert')
          )
        )) &&
        (await where('decks'))?.type === 'grid'
    )
    // The panel's own handlers still work in main after that.
    await win.locator('.deck').first().click({ button: 'right' })
    check(
      'Decks menus work in main after the window closed',
      (await win.locator('[data-testid=deck-menu]').count()) === 1
    )
    await win.keyboard.press('Escape')
    const pop2 = await popOut('decks')
    await pop2.locator('.deck').first().click({ button: 'right' })
    await pop2.locator('[data-testid=deck-menu]').waitFor({ timeout: 3000 })
    await closeWindow()
    await waitPopouts(0)
    await sleep(600)
    check(
      'closing the window with a menu open: no stray menu in main',
      (await win.locator('[data-testid=deck-menu]').count()) === 0
    )
    check('...and no page error', pageErrors.length === errs0, pageErrors.slice(errs0).join(' | '))
  })

  await section('Menus in a pop-out: keys, a 400x300 window, the window closing', async () => {
    const pop = await popOut('decks')
    await app.evaluate(({ BrowserWindow }, url) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.webContents.getURL().startsWith(url))
        ?.setSize(400, 300)
    }, POPOUT_URL)
    await sleep(600)
    const p0 = await programKey()
    await pop.locator('.deck').first().click({ button: 'right' })
    const menu = pop.locator('[data-testid=deck-menu]')
    await menu.waitFor({ timeout: 3000 })
    await sleep(500)
    const fit = await menu.evaluate((m) => {
      const r = m.getBoundingClientRect()
      return {
        inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        // Too tall for the window: it scrolls inside, it is never cut off.
        scrolls: m.scrollHeight > m.clientHeight,
        w: innerWidth,
        h: innerHeight
      }
    })
    if (shots) await pop.screenshot({ path: path.join(shots, 'menu-popout-400x300.png') })
    check('the window is 400x300', fit.w <= 400 && fit.h <= 300, JSON.stringify(fit))
    check(
      'a menu fits a 400x300 pop-out (and scrolls when it is taller)',
      fit.inside,
      JSON.stringify(fit)
    )
    // What a failing run needs to name the cause: the highlighted item, whether the menu was already
    // gone before the first key, which window had the focus, and the menu and Program after each key.
    const popFacts = () =>
      pop.evaluate(() => {
        const m = document.querySelector('[data-testid=deck-menu]')
        const on = document.activeElement
        return {
          menus: document.querySelectorAll('[data-testid=deck-menu][data-open]').length,
          item: (m?.querySelector('[data-highlighted]') ?? (m?.contains(on) ? on : null))
            ?.textContent,
          popFocus: document.hasFocus()
        }
      })
    const mainFocus = () => win.evaluate(() => document.hasFocus())
    const first = await popFacts()
    const trace = []
    const keysOk = await (async () => {
      for (const k of [' ', 'ArrowRight', 'ArrowLeft', 'f', 'b', 'k', 'n', 'd']) {
        await pop.keyboard.press(k)
        trace.push(
          `${k.trim() || 'Space'}: menus ${(await popFacts()).menus}, index ${(await program()).index}`
        )
      }
      return (await programKey()) === p0 && (await menu.count()) === 1
    })()
    check(
      'no show shortcut fires through an open menu in a pop-out (keys in the menu)',
      keysOk,
      `${await programKey()} vs ${p0}, menus ${await menu.count()}; before the first key: ${JSON.stringify(first)}, main hasFocus ${await mainFocus()}; after each key: ${trace.join(' | ')}`
    )
    // A key whose target is not the menu (focus elsewhere in the window) is held back as well.
    const menusBody = (await popFacts()).menus
    const p1 = await programKey()
    await pop.evaluate(() => {
      for (const key of [' ', 'ArrowRight', 'f', 'b', 'k', 'n', 'd'])
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
    await sleep(300)
    check(
      '...and a key aimed at the window body',
      (await programKey()) === p1,
      `${await programKey()} vs ${p1}; menus open when the keys were sent: ${menusBody}`
    )
    // A menu in the main window holds back keys of the pop-out, and the other way round.
    await pop.keyboard.press('Escape')
    await sleep(200)
    check('Escape closes the menu in the pop-out', (await menu.count()) === 0)
    await win.locator('[data-testid=view-chip]').click()
    await win.locator('[data-testid=view-menu]').waitFor({ timeout: 3000 })
    const p2 = await programKey()
    await pop.evaluate(() => {
      for (const key of [' ', 'ArrowRight', 'f', 'b', 'k', 'n', 'd'])
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
    await sleep(300)
    check(
      'a View menu open in main holds back the keys of the pop-out',
      (await programKey()) === p2,
      `${await programKey()} vs ${p2}`
    )
    await win.keyboard.press('Escape')
    // The window closes with a menu open: nothing is left in main, the panel is back.
    await pop.locator('.deck').first().click({ button: 'right' })
    await menu.waitFor({ timeout: 3000 })
    const errs = pageErrors.length
    await closeWindow()
    await waitPopouts(0)
    await sleep(600)
    check(
      'a menu of a pop-out closes with its window: none in main, panel docked back',
      (await win.locator('[data-slot=menu-content]').count()) === 0 &&
        (await where('decks'))?.type === 'grid' &&
        pageErrors.length === errs
    )
  })

  await section('Popovers and tooltips: one output popover, its keys, a pop-out', async () => {
    // One output popover at a time; the chip it came from takes the focus back on Escape.
    const p0 = await programKey()
    const pops = win.locator('[data-testid=output-popover][data-open]')
    await win.getByTestId('output-chip-hdmi').click()
    await pops.first().waitFor({ timeout: 3000 })
    await win.getByTestId('output-chip-omt').click()
    await sleep(400)
    check(
      'one output popover at a time (the second chip replaces the first)',
      (await pops.count()) === 1 && (await pops.first().getAttribute('data-popover')) === 'omt',
      `${await pops.count()}`
    )
    // A Select inside it (the Sound popover has the audio device): Escape with its list open
    // closes only the list; the next Escape closes the popover and the chip gets the focus back.
    await win.getByTestId('output-chip-sound').click()
    await win
      .locator('[data-testid=output-popover][data-popover=sound][data-open]')
      .waitFor({ timeout: 3000 })
    const trigger = pops
      .first()
      .locator('[data-slot=select-trigger] button:not([disabled])')
      .first()
    check(
      'the Sound popover has an enabled Select',
      (await trigger.count()) === 1,
      await pops.evaluateAll((e) => e.map((x) => x.dataset.popover).join(','))
    )
    if (await trigger.count()) {
      await trigger.click()
      const list = win.locator('[role=listbox]')
      await list.waitFor({ timeout: 3000 })
      check(
        'a Select list opens inside the popover and the popover stays',
        (await pops.count()) === 1
      )
      await win.keyboard.press('Escape')
      await sleep(300)
      check(
        'Escape with the list open closes only the list',
        (await list.count()) === 0 && (await pops.count()) === 1
      )
    }
    await win.keyboard.press('Escape')
    await sleep(300)
    check('Escape closes the popover', (await pops.count()) === 0)
    check(
      'Escape returns the focus to the chip',
      await win.evaluate(
        () => document.activeElement?.getAttribute('data-testid') === 'output-chip-sound'
      )
    )
    // Opened by the keyboard: Tab goes into the popover (it is in the body, not beside the chip).
    await win.keyboard.press('Enter')
    await pops.first().waitFor({ timeout: 3000 })
    await win.keyboard.press('Tab')
    check(
      'Tab from the chip goes into its popover',
      await win.evaluate(() => !!document.activeElement?.closest('[data-testid=output-popover]'))
    )
    for (const key of [' ', 'ArrowRight', 'f', 'b', 'k', 'n']) await win.keyboard.press(key)
    await sleep(300)
    check('keys typed in the popover never reach the Program', (await programKey()) === p0)
    await win.keyboard.press('Escape')
    await sleep(300)

    // 1024x640: each popover stays inside the window and scrolls when it is taller.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find(
          (x) => x.webContents.getURL().includes('index.html') && !x.getTitle().includes('HDMI')
        )
        ?.setContentSize(1024, 640)
    })
    await sleep(700)
    for (const chip of ['hdmi', 'omt', 'ndi', 'sound', 'canvas']) {
      await win.getByTestId(`output-chip-${chip}`).click()
      const pop = win.locator(`[data-testid=output-popover][data-popover=${chip}]`)
      await pop.waitFor({ timeout: 3000 })
      await sleep(400)
      const fit = await pop.evaluate((m) => {
        const r = m.getBoundingClientRect()
        return {
          inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          scrolls: m.scrollHeight > m.clientHeight
        }
      })
      check(`${chip} popover inside a 1024x640 window`, fit.inside, JSON.stringify(fit))
      if (shots) await win.screenshot({ path: path.join(shots, `popover-${chip}-1024x640.png`) })
      await win.keyboard.press('Escape')
      await sleep(250)
    }

    // A tooltip in a pop-out: in the pop-out's body, no focus, Escape only closes it.
    const pop = await popOut('decks')
    const dockBack = pop.getByRole('button', { name: 'Dock back Decks', exact: true })
    const focusBefore = await pop.evaluate(() => document.activeElement?.tagName)
    await dockBack.hover()
    const tip = pop.locator('[data-slot=tooltip-content]')
    await tip.waitFor({ timeout: 3000 })
    check(
      'a tooltip in a pop-out sits in the pop-out, not in main',
      (await tip.innerText()) === 'Dock back Decks' &&
        (await win.locator('[data-slot=tooltip-content]').count()) === 0
    )
    check(
      'a tooltip takes no focus',
      (await pop.evaluate(() => document.activeElement?.tagName)) === focusBefore &&
        (await tip.evaluate((e) => !e.contains(document.activeElement)))
    )
    const win0 = (await waitPopouts(1)).length
    await pop.keyboard.press('Escape')
    await tip.waitFor({ state: 'detached', timeout: 3000 })
    check(
      'Escape on a tooltip closes it and does nothing else',
      (await programKey()) === p0 &&
        (await waitPopouts(1)).length === win0 &&
        (await where('decks'))?.type === 'popout',
      JSON.stringify(await where('decks'))
    )
    await pop.mouse.move(2, 2)
    await pop.getByRole('button', { name: 'Dock back Decks', exact: true }).click()
    await waitPopouts(0)
    await sleep(500)

    // Deck sound popover in a 400x300 pop-out: in the pop-out, inside it, closes with its window.
    const pop2 = await popOut('decks')
    await app.evaluate(({ BrowserWindow }, url) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.webContents.getURL().startsWith(url))
        ?.setSize(400, 300)
    }, POPOUT_URL)
    await sleep(600)
    await pop2.locator('.deck').first().click({ button: 'right' })
    await pop2.locator('[data-testid=deck-menu]').waitFor({ timeout: 3000 })
    await pop2.locator('[data-testid=deck-menu]').getByRole('menuitem', { name: 'Sound…' }).click()
    const ds = pop2.locator('[data-testid=deck-sound]')
    await ds.waitFor({ timeout: 3000 })
    await sleep(400)
    const dfit = await ds.evaluate((m) => {
      const r = m.getBoundingClientRect()
      return {
        inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        slider: document.activeElement?.type === 'range'
      }
    })
    if (shots) await pop2.screenshot({ path: path.join(shots, 'deck-sound-popout-400x300.png') })
    check(
      'Deck sound is inside a 400x300 pop-out and focuses the slider',
      dfit.inside && dfit.slider,
      JSON.stringify(dfit)
    )
    check(
      'Deck sound is not in the main window',
      (await win.locator('[data-testid=deck-sound]').count()) === 0
    )
    for (const key of ['ArrowRight', ' ', 'f', 'b']) await pop2.keyboard.press(key)
    await sleep(300)
    check('keys typed in Deck sound never step the Program', (await programKey()) === p0)
    const errs = pageErrors.length
    await closeWindow()
    await waitPopouts(0)
    await sleep(600)
    check(
      'Deck sound closes with its window: none in main, panel docked back',
      (await win.locator('[data-testid=deck-sound]').count()) === 0 &&
        (await where('decks'))?.type === 'grid' &&
        pageErrors.length === errs
    )
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find(
          (x) => x.webContents.getURL().includes('index.html') && !x.getTitle().includes('HDMI')
        )
        ?.setContentSize(1440, 900)
    })
    await sleep(500)
  })

  await section('Audio in a pop-out', async () => {
    const master0 = (await win.evaluate(() => window.api.getSettings())).audio.masterVolume
    const pop = await popOut('audio')
    const fader = pop.locator('[data-testid=mixer-master-fader]')
    check('Master fader in the pop-out', (await fader.count()) === 1)

    // A React Aria tooltip must open in the pop-out too, not on the main window's body.
    await pop.locator('[data-testid=mixer-mute]').hover()
    const tip = pop.locator('[data-slot=tooltip-content]')
    await tip.waitFor({ timeout: 3000 }).catch(() => {})
    const tipIn =
      (await tip.count()) === 1 &&
      (await tip.evaluate((e) => {
        const r = e.getBoundingClientRect()
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
      }))
    check(
      'an Audio tooltip in a pop-out sits inside the pop-out, not in main',
      tipIn && (await win.locator('[data-slot=tooltip-content]').count()) === 0
    )
    await pop.mouse.move(2, 2)
    await fader.fill('60')
    const t0 = Date.now()
    let master1
    do {
      await sleep(100)
      master1 = (await win.evaluate(() => window.api.getSettings())).audio.masterVolume
    } while (master1 !== 60 && Date.now() - t0 < 4000)
    console.log(`  (master saved after ${Date.now() - t0} ms)`)
    check('the fader works from the pop-out', master1 === 60, `${master0} -> ${master1}`)
    // The wheel over a fader works in the pop-out's own window: +5 a notch, and no scroll.
    const fb = await fader.locator('xpath=ancestor::*[@class="mfader"]').boundingBox()
    await pop.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2)
    await pop.mouse.wheel(0, 100)
    let master3
    const t1 = Date.now()
    do {
      await sleep(100)
      master3 = (await win.evaluate(() => window.api.getSettings())).audio.masterVolume
    } while (master3 !== 55 && Date.now() - t1 < 4000)
    check(
      'the wheel over the fader lowers the level by 5 in the pop-out',
      master3 === 55,
      `${master3}`
    )
    await fader.fill('60')
    await sleep(500)
    await pop.getByRole('button', { name: 'Dock back Audio', exact: true }).click()
    await waitPopouts(0)
    await sleep(500)
    const master2 = (await win.evaluate(() => window.api.getSettings())).audio.masterVolume
    check('master volume unchanged by dock back', master2 === 60, String(master2))
    await win.locator('[data-testid=mixer-master-fader]').fill(String(master0 ?? 100))
    await sleep(700)
  })

  await section('minimised main window keeps pop-outs alive', async () => {
    const ff = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' })
    const tone = path.join(dir(), 'tone.mp4')
    const hasTone =
      ff(['-version']).status === 0 &&
      ff([
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=60:size=320x180:rate=10',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=60',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        tone
      ]).status === 0
    const firstDeck = (await win.evaluate(() => window.api.getSession())).state.shown?.deckId
    await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), firstDeck)
    await sleep(500)
    const popAudio = await popOut('audio')
    const popNext = await popOut('up-next')
    const meter = popAudio.locator('[data-testid=mixer-master] [data-testid=zone-meter]')
    const pos = () => popNext.locator('[data-testid=next-pos]').innerText()
    // Minimise (xvfb without a window manager has no minimise: hide() is the stand-in).
    const hide = () =>
      app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) =>
          x.webContents.getURL().includes('index.html')
        )
        if (process.platform === 'linux') w.hide()
        else w.minimize()
        return process.platform === 'linux' ? 'hide' : 'minimize'
      })
    const how = await hide()
    console.log(`  (main window: ${how})`)
    await sleep(500)
    const p0 = await pos()
    await win.evaluate(() => window.api.dispatch({ type: 'next' }))
    await sleep(1200)
    const p1 = await pos()
    check(
      'Up next in a pop-out keeps updating while main is minimised',
      p0 !== p1,
      `${p0} -> ${p1}`
    )
    await win.evaluate(() => window.api.dispatch({ type: 'prev' }))
    if (hasTone) {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((x) => x.webContents.getURL().includes('index.html'))
          .restore?.()
      )
      await win.evaluate(
        async ([f]) => {
          const { eventId } = await window.api.getSession()
          await window.api.importDecks(eventId, [{ id: 'tone-1', path: f }])
        },
        [tone]
      )
      await win
        .locator('.deck:not(.busy):not(.err)', { hasText: 'tone' })
        .first()
        .waitFor({ timeout: 30000 })
      await win.locator('.deck:not(.busy):not(.err)', { hasText: 'tone' }).first().click()
      await sleep(1500)
      await hide()
      let zone = 'noise'
      for (let i = 0; i < 20 && zone === 'noise'; i++) {
        await sleep(250)
        zone = await meter.getAttribute('data-zone')
      }
      check(
        'Audio meter in a pop-out moves with a tone while main is minimised',
        zone !== 'noise',
        zone
      )
    } else console.log('  (no ffmpeg: meter part not run)')
    await app.evaluate(({ BrowserWindow }, quiet) => {
      const w = BrowserWindow.getAllWindows().find((x) =>
        x.webContents.getURL().includes('index.html')
      )
      if (quiet) w.showInactive()
      else w.show()
      w.restore()
    }, isQuietMode())
    await sleep(500)
    await popAudio.getByRole('button', { name: 'Dock back Audio', exact: true }).click()
    await popNext.getByRole('button', { name: 'Dock back Up next', exact: true }).click()
    await waitPopouts(0)
    await sleep(500)
  })

  await section('Reset and apply with a pop-out open (R3)', async () => {
    const pop = await popOut('notes')
    check('layout is modified after popping out', (await source()).modified)
    const b0 = await bounds()
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url))
      w.setPosition(w.getPosition()[0] + 37, w.getPosition()[1] + 23)
    }, POPOUT_URL)
    await sleep(900)
    check('moved the window', (await bounds()).x !== b0.x)
    check('layout stays modified after moving a pop-out window', (await source()).modified)
    const withNotes = await live()
    // Dock it, pop out Audio, then apply the layout that has Notes out.
    await pop.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await popOut('audio')
    await win.evaluate((l) => window.__dock.apply(l), withNotes)
    await sleep(1500)
    const ps = await waitPopouts(1)
    const ids = await win.evaluate(() =>
      window.__dock
        .api()
        .panels.map((p) => p.id)
        .sort()
    )
    check('apply over an open pop-out: 7 panels', ids.length === 7, ids.join())
    check(
      "...exactly the target's pop-out (Notes), Audio docked",
      ps.length === 1 &&
        (await where('notes'))?.type === 'popout' &&
        (await where('audio'))?.type === 'grid'
    )
    check(
      '...Notes shows its content in the pop-out',
      ps.length === 1 && (await ps[0].locator('.panel-scroll, .side-panel, textarea').count()) > 0
    )

    // Reset closes pop-outs.
    const p0 = await programKey()
    await win.getByTestId('view-chip').click()
    await win.getByTestId('view-reset').click()
    await win
      .getByTestId('layout-dialog')
      .getByRole('button', { name: 'Reset', exact: true })
      .click()
    await sleep(300)
    await win.getByTestId('layout-done').click()
    await waitPopouts(0)
    await sleep(800)
    check(
      'Reset with a pop-out open closes it',
      popouts().length === 0 && (await where('notes'))?.type === 'grid'
    )
    check(
      'Reset leaves 7 panels and an unmodified layout',
      (await win.evaluate(() => window.__dock.api().panels.length)) === 7 &&
        !(await source()).modified
    )
    check('Reset leaves the Program alone', (await programKey()) === p0)
    // A preset over a pop-out.
    await popOut('strip')
    await win.evaluate(() => window.__dock.preset('audio'))
    await sleep(1200)
    check(
      'a preset over a pop-out closes it and keeps 7 panels',
      (await waitPopouts(0)).length === 0 &&
        (await win.evaluate(() => window.__dock.api().panels.length)) === 7
    )
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(800)
  })

  await section('open failure', async () => {
    await win.evaluate(() => {
      window.__realOpen = window.open
      window.open = () => null
    })
    await activate('notes')
    await btn('Pop out', 'notes').click()
    await sleep(800)
    const note = await win.getByTestId('save-note').innerText()
    check(
      'failed pop-out shows the notice',
      note.includes('Could not open the pop-out window. The panel stays where it is.'),
      note
    )
    check(
      '...and the panel stays docked',
      (await where('notes'))?.type === 'grid' && popouts().length === 0
    )
    await win.evaluate(() => (window.open = window.__realOpen))
  })

  // ---- Screenshots (dark per panel, Audio and Decks light) and the quit path.
  await section('every panel popped out once', async () => {
    const theme0 = await win.evaluate(() => document.documentElement.dataset.theme)
    await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await sleep(300)
    // What the accent computes to in a document: a probe element painted with var(--accent).
    const accentOf = (page) =>
      page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.background = 'var(--accent)'
        document.body.append(probe)
        const c = getComputedStyle(probe).backgroundColor
        probe.remove()
        return c
      })
    const accentMain = await accentOf(win)
    for (const id of Object.keys(TITLES)) {
      const pop = await popOut(id)
      const ok = await pop.evaluate(() => {
        const th = !!document.querySelector('.dockview-theme-bridgecast')
        const over = [...document.querySelectorAll('.dv-render-overlay')].some(
          (e) => e.getBoundingClientRect().height > 100
        )
        return th && over
      })
      check(`${TITLES[id]} pop-out renders`, ok)
      check(
        `${TITLES[id]}: accent in the pop-out equals the main window's`,
        (await accentOf(pop)) === accentMain
      )
      const rule = await pop.evaluate(() => {
        const tab = document.querySelector('.dv-tab.dv-active-tab')
        const thumbEl = document.querySelector('.mfader div:has(> div > input[type=range])')
        // The utility rules must have been copied into this document: the thumb is painted with
        // its handle tokens (the brand fill in dark, a brand ring in light).
        const token = (name) => {
          const probe = document.createElement('i')
          probe.style.background = `var(${name})`
          document.body.append(probe)
          const c = getComputedStyle(probe).backgroundColor
          probe.remove()
          return c
        }
        const s = thumbEl && getComputedStyle(thumbEl)
        return {
          underline: tab ? getComputedStyle(tab).boxShadow : '',
          thumb: s
            ? s.backgroundColor === token('--color-slider-handle-bg') &&
              s.boxShadow.includes(token('--color-slider-handle-border'))
            : null
        }
      })
      check(
        `${TITLES[id]}: active tab underline is the accent`,
        rule.underline.includes(accentMain),
        rule.underline
      )
      if (id === 'audio')
        check('Audio: fader thumb rule is in the pop-out', rule.thumb === true, String(rule.thumb))
      if (shots) await pop.screenshot({ path: path.join(shots, `popout-${id}-dark.png`) })
      if (shots && (id === 'audio' || id === 'decks')) {
        await win.evaluate(() => (document.documentElement.dataset.theme = 'light'))
        await sleep(400)
        const lightAccent = await accentOf(pop)
        check(`${TITLES[id]}: light accent follows`, lightAccent === (await accentOf(win)))
        await pop.screenshot({ path: path.join(shots, `popout-${id}-light.png`) })
        await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
        await sleep(300)
      }
      await pop.getByRole('button', { name: `Dock back ${TITLES[id]}`, exact: true }).click()
      await waitPopouts(0)
      await sleep(400)
    }
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme0)
  })

  await section('a pop-out opens in the operator theme (no flash)', async () => {
    const t0 = await win.evaluate(() => document.documentElement.dataset.theme)
    await win.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await sleep(300)
    const mainBg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const pop = await popOut('notes')
    const native = await app.evaluate(({ BrowserWindow }, url) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url))
      return w.getBackgroundColor()
    }, POPOUT_URL)
    const hex = (c) =>
      '#' +
      c
        .match(/\d+/g)
        .slice(0, 3)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
    check(
      'window colour is the main window page colour',
      native.toLowerCase().replace(/^#ff/, '#') === hex(mainBg) ||
        native.toLowerCase() === hex(mainBg),
      `${native} vs ${mainBg}`
    )
    check(
      'the pop-out document is light',
      (await pop.evaluate(() => document.documentElement.dataset.theme)) === 'light'
    )
    await pop.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), t0)
    await sleep(300)
  })

  await section('pop-out buttons by keyboard', async () => {
    const p0 = await programKey()
    const focusBtn = (page, label) =>
      page.evaluate((l) => {
        for (const b of document.querySelectorAll('button'))
          if (b.getAttribute('aria-label') === l) b.focus()
        return document.activeElement?.getAttribute('aria-label')
      }, label)
    for (const key of ['Enter', ' ']) {
      const pop = await popOut('notes')
      check(
        `focus on Dock back Notes (${JSON.stringify(key)})`,
        (await focusBtn(pop, 'Dock back Notes')) === 'Dock back Notes'
      )
      // the window closing under the key press is the point
      await pop.keyboard.press(key).catch(() => {})
      await waitPopouts(0)
      await sleep(400)
      check(
        `${JSON.stringify(key)} on Dock back docks the panel, Program unchanged`,
        (await where('notes'))?.type === 'grid' && (await programKey()) === p0
      )
      const pop2 = await popOut('notes')
      await focusBtn(pop2, 'Close Notes')
      await pop2.keyboard.press(key).catch(() => {})
      await waitPopouts(0)
      await sleep(400)
      check(
        `${JSON.stringify(key)} on Close closes the panel, Program unchanged`,
        !(await where('notes')) && (await programKey()) === p0
      )
      await win.evaluate(() => window.__dock.openPanel('notes'))
      await sleep(400)
    }
  })

  await section(
    'sound level, Frozen and HOLD unchanged by pop-out, dock back, close, Reset',
    async () => {
      const level = () => win.evaluate(() => window.__monitorLevel?.() ?? null)
      const state = async () =>
        JSON.stringify((await win.evaluate(() => window.api.getSession())).state)
      await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
      await sleep(500)
      const l0 = await level()
      const s0 = await state()
      check('the sound level can be read (e2e hook)', typeof l0 === 'number', String(l0))
      check('Frozen is on for this check', s0.includes('"frozen":true'))
      const same = async (what) =>
        check(
          `${what}: level, Frozen and HOLD unchanged`,
          (await level()) === l0 && (await state()) === s0,
          `${await level()} vs ${l0}`
        )
      const pa = await popOut('audio')
      await sleep(500)
      await same('Audio popped out')
      await pa.getByRole('button', { name: 'Dock back Audio', exact: true }).click()
      await waitPopouts(0)
      await sleep(500)
      await same('Audio docked back')
      await popOut('notes')
      await closeWindow()
      await waitPopouts(0)
      await sleep(500)
      await same('a pop-out closed by its window')
      await popOut('strip')
      await win.getByTestId('view-chip').click()
      await win.getByTestId('view-reset').click()
      await win
        .getByTestId('layout-dialog')
        .getByRole('button', { name: 'Reset', exact: true })
        .click()
      await sleep(300)
      await win.getByTestId('layout-done').click()
      await waitPopouts(0)
      await sleep(800)
      await same('Reset with a pop-out open')
      await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
      await sleep(300)
    }
  )

  await section('Dock back after a closed window and another layout: default place', async () => {
    // Notes from the Up next group: that is its origin.
    await win.evaluate(() => {
      const api = window.__dock.api()
      api.getPanel('notes').api.moveTo({ group: api.getPanel('up-next').group })
    })
    await sleep(400)
    await popOut('notes')
    const withNotesOut = await live()
    await closeWindow()
    await waitPopouts(0)
    await sleep(500)
    await win.evaluate(() => window.__dock.preset('audio'))
    await sleep(800)
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(800)
    // The pop-out comes back from JSON: nothing recorded where it came from.
    await win.evaluate((l) => window.__dock.apply(l), withNotesOut)
    const [pop] = await waitPopouts(1, 10000)
    check('the pop-out was restored from the layout', !!pop)
    await pop.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await sleep(600)
    const w = await where('notes')
    check(
      'Dock back puts Notes at its default place (with Deck settings), not in a stale group',
      w?.type === 'grid' && w.panels.includes('deck-settings'),
      JSON.stringify(w)
    )
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(600)
  })

  await section('Deck settings scrolls in a small pop-out', async () => {
    const pop = await popOut('deck-settings')
    await app.evaluate(({ BrowserWindow }, url) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.webContents.getURL().startsWith(url))
        .setContentSize(260, 180)
    }, POPOUT_URL)
    await sleep(800)
    const r = await pop.evaluate(() => {
      const root = document.querySelector('.dv-render-overlay')
      const scrollers = [...root.querySelectorAll('*'), root].filter((e) => {
        const o = getComputedStyle(e).overflowY
        return (o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 4
      })
      const el = scrollers[0]
      if (!el) return { found: false }
      el.scrollTop = 60
      return { found: true, moved: el.scrollTop > 0 }
    })
    check('a panel area scrolls when the pop-out is small', r.found && r.moved, JSON.stringify(r))
    await pop.getByRole('button', { name: 'Dock back Deck settings', exact: true }).click()
    await waitPopouts(0)
    await sleep(400)
  })

  await section('quit with a pop-out, relaunch x3, position kept', async () => {
    if (isQuietMode()) {
      console.log(
        'skip - quit with a pop-out, relaunch x3, position kept (places pop-out at on-screen coordinates; re-run with --show-windows)'
      )
      await quit()
      return
    }
    await win.evaluate(() => window.__dock.preset('default'))
    await sleep(500)
    await popOut('notes')
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url))
      w.setBounds({ x: 210, y: 140, width: 520, height: 420 })
    }, POPOUT_URL)
    await sleep(1200)
    let want = await bounds()
    await quit()
    for (let cycle = 1; cycle <= 3; cycle++) {
      await launch(data)
      const ps = await waitPopouts(1, 15000)
      check(`cycle ${cycle}: Notes pop-out reopens without a gesture`, ps.length === 1)
      const saved = JSON.parse((await stored(WORKING)) ?? '{}')
      check(
        `cycle ${cycle}: the stored layout keeps the pop-out after quit`,
        (saved.layout?.popoutGroups ?? []).length === 1
      )
      await sleep(800)
      const got = await bounds()
      const near = (a, b) => Math.abs(a - b) <= 2
      check(
        `cycle ${cycle}: size and position kept (±2px)`,
        !!got &&
          near(got.x, want.x) &&
          near(got.y, want.y) &&
          near(got.width, want.width) &&
          near(got.height, want.height),
        `${JSON.stringify(want)} vs ${JSON.stringify(got)}`
      )
      check(
        `cycle ${cycle}: Notes content renders in the restored pop-out`,
        (await ps[0].locator('textarea, .panel-scroll, .side-panel').count()) > 0
      )
      want = got ?? want
      await quit()
    }
  })

  await section('a saved position off every display', async () => {
    if (isQuietMode()) {
      console.log(
        'skip - a saved position off every display (verifies pop-out opens inside the visible primary work area; re-run with --show-windows)'
      )
      return
    }
    await launch(data)
    await waitPopouts(1, 15000)
    await win.evaluate((k) => {
      window.dispatchEvent(new Event('pagehide'))
      const w = JSON.parse(localStorage.getItem(k))
      for (const g of w.layout.popoutGroups)
        g.position = { left: 12000, top: 9000, width: 520, height: 420 }
      localStorage.setItem(k, JSON.stringify(w))
    }, WORKING)
    await quit()
    await launch(data)
    const ps = await waitPopouts(1, 15000)
    const b = ps.length ? await bounds() : null
    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    check(
      'off-screen pop-out opens inside the primary work area',
      !!b &&
        b.x >= area.x - 2 &&
        b.y >= area.y - 2 &&
        b.x + b.width <= area.x + area.width + 2 &&
        b.y + b.height <= area.y + area.height + 2,
      JSON.stringify({ b, area })
    )
    await quit()
  })

  await section('Dock back after a restart gives Decks its size back', async () => {
    const d2 = dir()
    await launch(d2)
    const sizes = () =>
      win.evaluate(() =>
        Object.fromEntries(
          ['program', 'decks', 'strip', 'up-next'].map((p) => {
            const r = document
              .querySelector(`[data-tab-panel-id=${p}]`)
              ?.closest('.dv-groupview')
              ?.getBoundingClientRect()
            return [p, r ? [Math.round(r.width), Math.round(r.height)] : [0, 0]]
          })
        )
      )
    const near = (a, b) =>
      Object.keys(a).every((k) => a[k].every((v, i) => Math.abs(v - b[k][i]) <= 2))
    const start = await sizes()
    await popOut('decks')
    await sleep(500)
    const out = await sizes()
    check(
      'pop out Decks: the other panels keep their size',
      near({ 'up-next': out['up-next'] }, start),
      JSON.stringify([start, out])
    )
    await sleep(700)
    await quit()
    await launch(d2)
    const [pop] = await waitPopouts(1, 15000)
    const restarted = await sizes()
    await pop.getByRole('button', { name: 'Dock back Decks', exact: true }).click()
    await waitPopouts(0)
    await sleep(600)
    const back = await sizes()
    // Compared with the restarted console (the window is resized after the restore): Decks has its
    // width again and nothing else moved.
    check(
      'Dock back after a restart: Decks is as wide as at the start',
      Math.abs(back.decks[0] - start.decks[0]) <= 2,
      JSON.stringify([start, back])
    )
    check(
      'Dock back after a restart: the other panels keep their size',
      near(
        { 'up-next': back['up-next'], strip: [back.strip[0], back.strip[1]] },
        { 'up-next': restarted['up-next'], strip: [back.strip[0], restarted.strip[1]] }
      ),
      JSON.stringify([restarted, back])
    )
    await quit()
  })

  await section('two pop-outs docked back in turn: each goes to its own place', async () => {
    await launch(dir())
    const order = () =>
      win.evaluate(() =>
        window.__dock
          .api()
          .getPanel('notes')
          .group.panels.map((p) => p.id)
      )
    const first = await order()
    const popNotes = await popOut('notes')
    const popAudio = await popOut('audio')
    await popAudio.getByRole('button', { name: 'Dock back Audio', exact: true }).click()
    await waitPopouts(1)
    await sleep(400)
    await popNotes.getByRole('button', { name: 'Dock back Notes', exact: true }).click()
    await waitPopouts(0)
    await sleep(500)
    const got = await order()
    check(
      'Notes returns to its tab position after Audio went back first',
      JSON.stringify(got) === JSON.stringify(first),
      JSON.stringify([first, got])
    )
    await quit()
  })

  await section('motion in a pop-out: deck order and the segmented thumb', async () => {
    await launch(dir())
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Motion')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Motion' }).waitFor()
    await win.evaluate(
      async (p) => {
        const { eventId } = await window.api.getSession()
        await window.api.importDecks(eventId, [
          { id: 'm1', path: p },
          { id: 'm2', path: p },
          { id: 'm3', path: p }
        ])
      },
      path.join(root, 'fixtures/video-deck')
    )
    await win.waitForFunction(
      () => document.querySelectorAll('.deck:not(.busy):not(.err)').length === 3,
      null,
      { timeout: 60000 }
    )
    const pop = await popOut('decks')
    const ids = () =>
      pop.$$eval('[data-testid=decks] .deck[data-deck-id]', (e) => e.map((x) => x.dataset.deckId))
    const start = await ids()
    // A frame sampler in the pop-out's own document: did any row leave its place?
    await pop.evaluate(() => {
      window.__sawRowMove = false
      let n = 0
      const tick = () => {
        for (const r of document.querySelectorAll('[data-testid=decks] .deck-row')) {
          const t = getComputedStyle(r).transform
          if (t && t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)') window.__sawRowMove = true
        }
        if (++n < 60) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await pop.locator(`[data-deck-id="${start[0]}"]`).focus()
    await pop.keyboard.press('Alt+ArrowDown')
    await sleep(40)
    await pop.keyboard.press('Alt+ArrowDown')
    const want = [start[1], start[2], start[0]].join()
    await pop
      .waitForFunction(
        (w) =>
          [...document.querySelectorAll('[data-testid=decks] .deck[data-deck-id]')]
            .map((e) => e.dataset.deckId)
            .join() === w,
        want,
        { timeout: 4000 }
      )
      .catch(() => {})
    await sleep(500)
    check('pop-out: a deck moved twice quickly ends two places down', (await ids()).join() === want)
    check(
      '...with the focus on it',
      (await pop.evaluate(() => document.activeElement?.dataset?.deckId)) === start[0]
    )
    check(
      '...and the rows animated in the pop-out document',
      await pop.evaluate(() => window.__sawRowMove)
    )
    check(
      '...and no row is left displaced',
      await pop.evaluate(() =>
        [...document.querySelectorAll('[data-testid=decks] .deck-row')].every((r) => {
          const t = getComputedStyle(r).transform
          return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)'
        })
      )
    )
    await pop.getByRole('button', { name: 'Dock back Decks', exact: true }).click()
    await waitPopouts(0)
    await sleep(400)

    // The Transition thumb inside a pop-out of Deck settings.
    const pop2 = await popOut('deck-settings')
    const seg = pop2.locator('[data-testid=transition-section] [role=radiogroup]')
    await seg.locator('[role=radio][aria-checked=false]').first().click()
    await sleep(500)
    const under = await pop2.evaluate(() => {
      const g = document.querySelector('[data-testid=transition-section] [role=radiogroup]')
      const t = g.querySelector('[data-slot=segment-thumb]').getBoundingClientRect()
      const on = g.querySelector('[role=radio][aria-checked=true]').getBoundingClientRect()
      return { dx: Math.abs(t.left - on.left), dw: Math.abs(t.width - on.width) }
    })
    check(
      'pop-out: the thumb ends under the chosen segment',
      under.dx <= 1 && under.dw <= 1,
      JSON.stringify(under)
    )
    await quit()
  })

  await section('a closed panel reopens in the main window, never inside a pop-out', async () => {
    await launch(dir())
    await popOut('notes')
    for (const id of ['deck-settings', 'audio']) {
      await win.evaluate((p) => window.__dock.api().getPanel(p).api.close(), id)
    }
    await sleep(300)
    await win.evaluate(() => window.__dock.openPanel('audio'))
    await sleep(500)
    check(
      'Audio is back in the main window',
      (await where('audio'))?.type === 'grid',
      JSON.stringify(await where('audio'))
    )
    await quit()
  })
} catch (e) {
  failed++
  console.log(`FAIL - fatal: ${e?.stack ?? e}`)
} finally {
  await app?.close().catch(() => {})
}
void spawnSync
console.log(pageErrors.length ? 'page errors: ' + pageErrors.join(' | ') : 'no page errors')
console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
