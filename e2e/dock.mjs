// Dock persistence in real Electron: the working layout is saved, restored after a restart and
// repaired when what is stored is broken. Run: npm run test:e2e:dock   (builds first)
// Prints `ok - <name>` / `FAIL - <name>`; exits 1 when any failed.
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'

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
  const working = (layout) => JSON.stringify({ sourceId: 'default', layout, baseline: null })
  const cases = {
    'stored layout "{"': '{',
    'stored layout without Program': working(noProgram),
    'stored layout with a ghost panel': working(ghost),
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
} catch (e) {
  failed++
  console.log(`FAIL - crashed: ${String(e).split('\n').slice(0, 3).join(' | ')}`)
} finally {
  await app?.close().catch(() => {})
}
console.log(`DOCK: ${failed} FAIL`)
process.exit(failed ? 1 : 0)
