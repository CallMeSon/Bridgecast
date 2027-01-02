// The dock under random use, run by dock.mjs: seeded walks on the real dock with its rules checked
// after every action, and repeated starts that watch for a layout marked modified with no action.
// DOCK_SEEDS / DOCK_ACTIONS size the walk, DOCK_FIRST_SEED=n starts it at another seed, DOCK_SEED=n
// runs one seed, DOCK_STEPS=<json file> replays the steps of a fault, DOCK_SHOTS=<dir> saves a
// picture and the steps of each fault.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fitsTemplate,
  MIN,
  minHeightOf,
  NARROW_WIDTH
} from '../src/renderer/src/dock/templates.ts'
import { getBackend, launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const POPOUT_URL = `${getBackend() === 'tauri' ? 'http://tauri.localhost' : 'app://bridgecast'}/popout.html`
const SEEDS = Number(process.env.DOCK_SEEDS || 20)
const FIRST_SEED = Number(process.env.DOCK_FIRST_SEED || 1)
const ACTIONS = Number(process.env.DOCK_ACTIONS || 40)
const SHOTS = process.env.DOCK_SHOTS
// Replays spent on making one fault's step list shorter.
const SHRINK_TRIES = Number(process.env.DOCK_SHRINK || 40)

let app = null
let win = null

export async function launch() {
  const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `bridgecast-${name}-`))
  app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: temp('walk'),
      PPT_OUTPUT_DUMP: temp('walk-dump'),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_ENGINE_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  win = await app.firstWindow()
  win.setDefaultTimeout(5000)
  await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
    timeout: 30000
  })
  // Dark in the pictures, whatever the runner's system theme says.
  if (SHOTS) await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  return { app, win }
}

export async function quit() {
  await app?.close().catch(() => {})
  app = null
}

async function resize(w, h) {
  await app.setWindowSize('operator', w, h)
  // Longer than the dock's own settle after a resize (520 ms).
  await sleep(800)
}

/** Waits until no layout step runs and the layout has stood still for 300 ms. */
export async function settle() {
  let last = ''
  let since = Date.now()
  const end = since + 4000
  while (Date.now() < end) {
    const now = await win.evaluate(
      () => `${window.__dock.busy()} ${JSON.stringify(window.__dock.api().toJSON())}`
    )
    if (now !== last) {
      last = now
      since = Date.now()
    } else if (now.startsWith('false') && Date.now() - since >= 300) return
    await sleep(100)
  }
}

const snapshot = () =>
  win.evaluate(() => {
    const api = window.__dock.api()
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    return {
      layout: api.toJSON(),
      host: box(document.querySelector('.dock-host')),
      panels: api.panels.map((p) => p.id),
      groups: api.groups.map((g) => ({
        id: g.id,
        panels: g.panels.map((p) => p.id),
        location: g.api.location.type,
        visible: g.api.isVisible,
        rect: box(g.element)
      }))
    }
  })

// ---- The rules.

const cellsOf = (s) => s.groups.filter((g) => g.location === 'grid' && g.visible)
const programOf = (s) => cellsOf(s).find((g) => g.panels.includes('program'))

function sideOf(rect, program) {
  if (rect.x + rect.w <= program.x + 2) return 'left'
  if (rect.x >= program.x + program.w - 2) return 'right'
  return 'middle'
}

/** Width of each side column; a side without one is not listed. */
function sideWidths(s) {
  const program = programOf(s)
  const out = {}
  if (!program) return out
  for (const g of cellsOf(s)) {
    const side = sideOf(g.rect, program.rect)
    if (side !== 'middle') out[side] = Math.max(out[side] ?? 0, g.rect.w)
  }
  return out
}

const sideOfPanel = (s, id) => {
  const program = programOf(s)
  const group = cellsOf(s).find((g) => g.panels.includes(id))
  return program && group ? sideOf(group.rect, program.rect) : null
}

/** Views of every group in the stored form: the grid and the pop-outs. */
function viewsOf(layout) {
  const walk = (n) => (n.type === 'leaf' ? n.data.views : n.data.flatMap(walk))
  return [
    ...walk(layout.grid.root),
    ...(layout.popoutGroups ?? []).flatMap((p) => (p.grid ? walk(p.grid.root) : p.data.views))
  ]
}

/** Every broken rule of a settled dock, as [rule, detail]. */
export function broken(s) {
  const out = []
  if (!fitsTemplate(s.layout)) out.push(['template', 'the layout is none of the four templates'])

  const views = viewsOf(s.layout)
  const twice = views.filter((v, i) => views.indexOf(v) !== i)
  const missing = s.panels.filter((p) => !views.includes(p))
  const ghost = views.filter((v) => !s.panels.includes(v))
  if (twice.length || missing.length || ghost.length || !views.includes('program')) {
    out.push(['panels', `twice: ${twice}; missing: ${missing}; ghost: ${ghost}`])
  }

  const empty = s.groups.filter((g) => !g.panels.length && g.visible)
  if (empty.length) {
    out.push(['empty-group', empty.map((g) => `${g.id} ${JSON.stringify(g.rect)}`).join(' ')])
  }

  const { host } = s
  const cells = cellsOf(s)
  const program = programOf(s)
  if (!program) out.push(['program', 'Program is in no visible grid cell'])
  else {
    const columns = Object.keys(sideWidths(s)).length
    if (host.w >= MIN.program + MIN.side * columns && program.rect.w < MIN.program - 1) {
      out.push(['program-min', `Program ${program.rect.w} wide in a ${host.w} dock`])
    }
    if (program.rect.h < MIN.programHeight - 1) {
      out.push(['program-min', `Program ${program.rect.h} high in a ${host.w}x${host.h} dock`])
    }
    for (const g of cells) {
      if (g === program || !g.panels.length) continue
      const height = minHeightOf(g.panels)
      if (g.rect.w < MIN.side - 1 || g.rect.h < height - 1) {
        out.push([
          'cell-min',
          `${g.panels.join('+')} is ${g.rect.w}x${g.rect.h}, minimum ${MIN.side}x${height} (dock ${host.w}x${host.h})`
        ])
      }
    }
  }

  const outside = cells.filter(
    ({ rect: r }) =>
      r.x < host.x - 1 ||
      r.y < host.y - 1 ||
      r.x + r.w > host.x + host.w + 1 ||
      r.y + r.h > host.y + host.h + 1
  )
  const overlaps = []
  for (const [i, a] of cells.entries()) {
    for (const b of cells.slice(i + 1)) {
      const w = Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x)
      const h = Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y)
      if (w > 1 && h > 1) overlaps.push(`${a.panels.join('+')} over ${b.panels.join('+')}`)
    }
  }
  const area = cells.reduce((sum, g) => sum + g.rect.w * g.rect.h, 0)
  const gap = host.w * host.h - area > 2 * (host.w + host.h)
  if (outside.length || overlaps.length || gap) {
    out.push([
      'tiling',
      `dock ${JSON.stringify(host)}; cells ${cells
        .map((g) => `${g.panels.join('+')} ${JSON.stringify(g.rect)}`)
        .join(' ')}; outside ${outside.length}; ${overlaps.join(', ')}; gap ${gap}`
    ])
  }
  return out
}

// The panels that changed their group or their side, and the sash that was dragged, say which
// side columns the action had to do with.
function sidesTouched(before, after, step, sashSides) {
  const touched = new Set(sashSides)
  for (const id of new Set([...before.panels, ...after.panels])) {
    const group = (s) => s.groups.find((g) => g.panels.includes(id))?.id
    const [a, b] = [sideOfPanel(before, id), sideOfPanel(after, id)]
    if (group(before) === group(after) && a === b) continue
    touched.add(a)
    touched.add(b)
  }
  // A drop on a window edge or beside Program may open a column that did not exist.
  if (step.op === 'drag') touched.add(step.spot)
  return touched
}

/** Side columns that changed width by more than 40 px in an action that had nothing to do with them. */
function sideJumps(before, after, step, sashSides) {
  if (['resize', 'layout', 'reset', 'applyKept'].includes(step.op)) return []
  // A narrow dock merges its columns, and a Program at its minimum must squeeze the sides.
  if (before.host.w < NARROW_WIDTH || after.host.w < NARROW_WIDTH) return []
  const program = programOf(after)
  if (!program || program.rect.w <= MIN.program + 1) return []
  const [was, is] = [sideWidths(before), sideWidths(after)]
  const touched = sidesTouched(before, after, step, sashSides)
  return ['left', 'right']
    .filter((side) => was[side] && is[side] && !touched.has(side))
    .filter((side) => Math.abs(is[side] - was[side]) > 40)
    .map((side) => ['side-width', `${side} column ${was[side]} -> ${is[side]}`])
}

// ---- The actions. A step that no longer applies (in a shortened list) does nothing.

/** The page a popped-out panel is on. */
async function popoutOf(id) {
  for (const page of app.windows()) {
    if (!page.url().startsWith(POPOUT_URL)) continue
    if (await page.locator(`[data-tab-panel-id=${id}]`).count()) return page
  }
  return null
}

const locationOf = (id) =>
  win.evaluate((p) => window.__dock.api().getPanel(p)?.api.location.type ?? null, id)

/** Marks the drag source and returns the point to drop on, both in the main window. */
const aim = (step) =>
  win.evaluate(({ src, group, dst, spot, at }) => {
    const api = window.__dock.api()
    document.querySelectorAll('[data-walk-src]').forEach((e) => e.removeAttribute('data-walk-src'))
    const from = api.getPanel(src)
    if (!from || from.api.location.type !== 'grid') return null
    const source = group
      ? from.group.element.querySelector('.dv-void-container')
      : document.querySelector(`[data-tab-panel-id=${src}]`)
    if (!source || !source.getBoundingClientRect().width) return null
    source.setAttribute('data-walk-src', '')
    if (dst === 'edge') {
      const h = document.querySelector('.dock-host').getBoundingClientRect()
      const along = spot === 'left' || spot === 'right'
      return {
        x: along ? (spot === 'left' ? h.x + 3 : h.right - 3) : h.x + at * h.width,
        y: along ? h.y + at * h.height : spot === 'top' ? h.y + 3 : h.bottom - 3
      }
    }
    const to = api.getPanel(dst)
    if (!to || to.api.location.type !== 'grid') return null
    const r = to.group.element.getBoundingClientRect()
    if (spot === 'header') {
      const room = to.group.element.querySelector('.dv-void-container')?.getBoundingClientRect()
      return room?.width ? { x: room.x + room.width / 2, y: room.y + room.height / 2 } : null
    }
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
    if (spot === 'top') return { x, y: r.y + 60 }
    if (spot === 'bottom') return { x, y: r.bottom - 24 }
    if (spot === 'left') return { x: r.x + 24, y }
    if (spot === 'right') return { x: r.right - 24, y }
    return { x, y }
  }, step)

/** Runs one step; returns the sides a dragged sash sits on. */
async function act(step) {
  const { op, id } = step
  if (op === 'drag') {
    const to = await aim(step)
    if (to) {
      await win.dragAndDrop('[data-walk-src]', 'body', {
        targetPosition: { x: Math.round(to.x), y: Math.round(to.y) }
      })
    }
  } else if (op === 'sash') {
    const sash = await win.evaluate((n) => {
      const all = [...document.querySelectorAll('.dock-host .dv-sash:not(.dv-disabled)')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width && r.height)
      const r = all[n % all.length]
      return r && { x: r.x + r.width / 2, y: r.y + r.height / 2, upright: r.height > r.width }
    }, step.n)
    if (!sash) return []
    const s = await snapshot()
    const program = programOf(s)?.rect
    const sides = []
    if (program && sash.upright) {
      if (Math.abs(sash.x - program.x) <= 8) sides.push('left')
      if (Math.abs(sash.x - (program.x + program.w)) <= 8) sides.push('right')
    }
    await win.mouse.move(sash.x, sash.y)
    await win.mouse.down()
    await win.mouse.move(
      sash.x + (sash.upright ? step.by : 0),
      sash.y + (sash.upright ? 0 : step.by),
      { steps: 4 }
    )
    await win.mouse.up()
    return sides
  } else if (op === 'close') {
    await win.evaluate((p) => window.__dock.closePanel(p), id)
  } else if (op === 'open') {
    await win.evaluate((p) => window.__dock.openPanel(p), id)
  } else if (op === 'popout') {
    if ((await locationOf(id)) !== 'grid') return []
    const title = await win.evaluate((p) => {
      const panel = window.__dock.api().getPanel(p)
      panel.api.setActive()
      return panel.title
    }, id)
    await win.getByRole('button', { name: `Pop out ${title}`, exact: true }).click()
    const end = Date.now() + 8000
    while (Date.now() < end && !(await popoutOf(id))) await sleep(100)
    await sleep(400)
  } else if (op === 'dockback') {
    const page = await popoutOf(id)
    if (page) await page.getByTestId('dock-back').first().click()
    await sleep(400)
  } else if (op === 'closewin') {
    await app.closeWindowOf(POPOUT_URL)
    await sleep(600)
  } else if (op === 'resize') {
    await resize(step.w, step.h)
  } else if (op === 'layout') {
    await win.evaluate((to) => window.__dock.switchTo(to), step.to)
  } else if (op === 'reset') {
    await win.evaluate(() => window.__dock.reset())
  } else if (op === 'timeline') {
    await win.evaluate((to) => window.__dock.setTimeline(to), step.to)
  } else if (op === 'keep') {
    await win.evaluate(() => (window.__kept = window.__dock.api().toJSON()))
  } else if (op === 'applyKept') {
    await win.evaluate(() => window.__kept && window.__dock.apply(window.__kept))
  }
  return []
}

function random(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const MOVABLE = ['decks', 'strip', 'up-next', 'deck-settings', 'notes', 'audio']
const WIDTHS = [800, 900, 959, 1024, 1100, 1280, 1440, 1600, 1920, 2200, 2560]
const HEIGHTS = [640, 720, 850, 1000, 1440]
const OPS = {
  drag: 30,
  group: 10,
  sash: 12,
  close: 9,
  open: 11,
  popout: 7,
  dockback: 4,
  closewin: 2,
  resize: 9,
  layout: 3,
  reset: 2,
  timeline: 4,
  keep: 2,
  applyKept: 2
}

/** The next step of a walk, chosen from what the dock holds now. */
function next(rand, s) {
  const pick = (list) => list[Math.floor(rand() * list.length)]
  const inGrid = MOVABLE.filter((id) =>
    cellsOf(s).some((g) => g.panels.includes(id))
  )
  const closed = MOVABLE.filter((id) => !s.panels.includes(id))
  const out = s.groups.filter((g) => g.location === 'popout').flatMap((g) => g.panels)
  const total = Object.values(OPS).reduce((a, b) => a + b)
  for (;;) {
    let n = rand() * total
    const op = Object.keys(OPS).find((k) => (n -= OPS[k]) < 0)
    if ((op === 'drag' || op === 'group') && inGrid.length) {
      const dst = rand() < 0.2 ? 'edge' : pick([...inGrid, 'program', 'program'])
      const spots =
        dst === 'edge'
          ? ['left', 'right', 'bottom', 'bottom', 'top']
          : ['center', 'top', 'bottom', 'left', 'right', 'header']
      const at = Math.round((0.1 + 0.8 * rand()) * 100) / 100
      return { op: 'drag', group: op === 'group', src: pick(inGrid), dst, spot: pick(spots), at }
    }
    if (op === 'sash') {
      const by = (rand() < 0.5 ? -1 : 1) * Math.round(30 + rand() * 400)
      return { op, n: Math.floor(rand() * 8), by }
    }
    if (op === 'close' && inGrid.length) return { op, id: pick(inGrid) }
    if (op === 'open' && closed.length) return { op, id: pick(closed) }
    if (op === 'popout' && inGrid.length && out.length < 3) return { op, id: pick(inGrid) }
    if (op === 'dockback' && out.length) return { op, id: pick(out) }
    if (op === 'closewin' && out.length) return { op }
    if (op === 'resize') return { op, w: pick(WIDTHS), h: pick(HEIGHTS) }
    if (op === 'layout') return { op, to: pick(['default', 'audio']) }
    if (op === 'reset' || op === 'keep' || op === 'applyKept') return { op }
    if (op === 'timeline') return { op, to: pick(['under', 'full']) }
  }
}

/**
 * Plays steps on a fresh app (given ones, or `count` chosen by `rand`) and stops at the first
 * broken rule that `wanted` accepts.
 */
async function play({ steps, rand, count, wanted = () => true }) {
  const done = []
  try {
    await launch()
    await resize(1440, 900)
    await settle()
    let before = await snapshot()
    const first = broken(before).find(([rule]) => wanted(rule))
    if (first) return { rule: first[0], detail: first[1], steps: done }
    for (let i = 0; i < (steps ? steps.length : count); i++) {
      const step = steps ? steps[i] : next(rand, before)
      done.push(step)
      const sashSides = await act(step)
      await settle()
      const after = await snapshot()
      const found = [...broken(after), ...sideJumps(before, after, step, sashSides)].find(([rule]) =>
        wanted(rule)
      )
      if (found) return { rule: found[0], detail: found[1], steps: done, layout: after.layout }
      before = after
    }
    return null
  } catch (e) {
    const detail = String(e).split('\n').slice(0, 4).join(' | ')
    return wanted('crash') ? { rule: 'crash', detail, steps: done } : null
  } finally {
    if (SHOTS && app) {
      await win.screenshot({ path: path.join(SHOTS, 'last.png') }).catch(() => {})
    }
    await quit()
  }
}

/** Leaves out every step the fault does not need, big pieces first. */
async function shrink(fault) {
  let best = fault
  let tries = 0
  for (let size = Math.ceil(best.steps.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let at = 0; at < best.steps.length && tries < SHRINK_TRIES; ) {
      const steps = [...best.steps.slice(0, at), ...best.steps.slice(at + size)]
      tries++
      const again = await play({ steps, wanted: (rule) => rule === fault.rule })
      if (again) best = again
      else at += size
    }
  }
  return best
}

/** Saves the steps and the picture of the run that ran last. */
function keepFault(name, fault) {
  if (!SHOTS) return
  fs.writeFileSync(path.join(SHOTS, `${name}.json`), JSON.stringify(fault, null, 2))
  const last = path.join(SHOTS, 'last.png')
  if (fs.existsSync(last)) fs.copyFileSync(last, path.join(SHOTS, `${name}.png`))
}

async function walk(check) {
  const found = new Map()
  const seeds = process.env.DOCK_SEED
    ? [Number(process.env.DOCK_SEED)]
    : Array.from({ length: SEEDS }, (_, i) => FIRST_SEED + i)
  for (const seed of seeds) {
    const fault = await play({ rand: random(seed), count: ACTIONS })
    check(
      `random walk, seed ${seed}: ${ACTIONS} actions keep the dock's rules`,
      !fault,
      fault && `${fault.rule}: ${fault.detail}\n  steps: ${JSON.stringify(fault.steps)}`
    )
    if (!fault) continue
    keepFault(`seed-${seed}-${fault.rule}`, fault)
    const best = found.get(fault.rule)
    if (!best || fault.steps.length < best.steps.length) found.set(fault.rule, { ...fault, seed })
  }
  for (const [rule, fault] of found) {
    const short = await shrink(fault)
    // Once more, so that the picture and the layout are those of the short list.
    const shown = (await play({ steps: short.steps, wanted: (r) => r === rule })) ?? short
    console.log(
      `shortest for ${rule} (seed ${fault.seed}): ${shown.detail}\n  steps: ${JSON.stringify(shown.steps)}`
    )
    keepFault(`short-${rule}`, shown)
  }
}

// ---- Starts with no operator action: the layout must never read as modified.

async function starts(check) {
  // The window gets its size this long after the dock is ready: a race shows at some delays only.
  const delays = [0, 0, 0, 20, 50, 80, 120, 200, 300, 450, 600, 900]
  for (const [i, delay] of delays.entries()) {
    try {
      await launch()
      // Every distinct state from here on, to show what moved when a fault appears.
      await win.evaluate(() => {
        const trace = (window.__trace = [])
        const from = performance.now()
        setInterval(() => {
          const api = window.__dock.api()
          const host = document.querySelector('.dock-host').getBoundingClientRect()
          const cells = api.groups.map(
            (g) => `${g.panels[0]?.id}:${g.api.width}x${g.api.height}`
          )
          const { id, modified } = window.__dock.source()
          const state = `dock ${host.width}x${host.height} api ${api.width}x${api.height} ${id}${modified ? ' MODIFIED' : ''} ${cells.join(' ')}`
          if (trace.at(-1)?.state !== state) {
            trace.push({ t: Math.round(performance.now() - from), state })
          }
        }, 20)
      })
      await sleep(delay)
      await app.setWindowSize('operator', 1440, 900)
      await sleep(1500)
      const source = () => win.evaluate(() => window.__dock.source())
      let src = await source()
      if (!src.modified) {
        // What layouts.mjs does before its first layout switch: a deck goes on air.
        const ev = await win.evaluate(() => window.api.createEvent('Start'))
        await win.evaluate((id) => window.api.selectEvent(id), ev.id)
        await win.evaluate(
          ([id, p]) => window.api.importDecks(id, [{ id: 'video-1', path: p }]),
          [ev.id, path.join(root, 'fixtures/video-deck')]
        )
        await sleep(2500)
        const decks = await win.evaluate((id) => window.api.listDecks(id), ev.id)
        await win.evaluate(
          (deckId) => window.api.dispatch({ type: 'selectDeck', deckId }),
          (decks.decks ?? decks)[0]?.id
        )
        await sleep(500)
        await win.evaluate(() => window.api.dispatch({ type: 'toggleFreeze' }))
        await sleep(1000)
        src = await source()
      }
      const ok = src.id === 'default' && !src.modified
      const trace = ok ? [] : await win.evaluate(() => window.__trace)
      const why = ok ? '' : await win.evaluate(() => JSON.stringify(window.__dock.why()))
      check(
        `start ${i + 1} (window sized after ${delay} ms): Default stays unmodified with no action`,
        ok,
        `${JSON.stringify(src)} ${why}\n${trace.map((e) => `  ${e.t} ${e.state}`).join('\n')}`
      )
      if (!ok && SHOTS) {
        await win.screenshot({ path: path.join(SHOTS, `start-modified-${i + 1}.png`) })
      }
    } catch (e) {
      check(`start ${i + 1}: ran`, false, String(e).split('\n').slice(0, 3).join(' | '))
    } finally {
      await quit()
    }
  }
}

/** A baseline taken when the dock host has its new size and dockview has not laid it out (#242). */
async function midResize(check) {
  try {
    await launch()
    await settle()
    await win.evaluate(() => {
      const host = document.querySelector('.dock-host')
      host.style.maxHeight = `${host.clientHeight - 100}px`
      window.__dock.setSource('default')
    })
    await sleep(1000)
    const { modified, why } = await win.evaluate(() => ({
      modified: window.__dock.source().modified,
      why: JSON.stringify(window.__dock.why())
    }))
    check('a baseline taken mid-resize stays unmodified', !modified, why)
  } catch (e) {
    check('mid-resize: ran', false, String(e).split('\n').slice(0, 3).join(' | '))
  } finally {
    await quit()
  }
}

/** dockview lays a new size out in a frame of its own, which can come after the resize settle (#242). */
async function lateLayout(check) {
  try {
    await launch()
    await settle()
    // Asked as soon as dockview has laid the new size out, before the settle is due.
    const first = await win.evaluate(() => window.__dock.api().height)
    await app.setWindowSize('operator', 1280, 720)
    const early = await win.waitForFunction(
      (h) =>
        window.__dock.api().height !== h && {
          modified: window.__dock.source().modified,
          why: JSON.stringify(window.__dock.why())
        },
      first
    )
    const at = await early.jsonValue()
    check('a resize not yet settled reads as unmodified', !at.modified, at.why)
    await sleep(1000)
    const before = await win.evaluate(() => {
      const raf = window.requestAnimationFrame.bind(window)
      // Every frame from here on comes after the settle (520 ms).
      window.requestAnimationFrame = (cb) => setTimeout(() => raf(cb), 1000)
      return window.__dock.api().height
    })
    await app.setWindowSize('operator', 1440, 900)
    await sleep(3000)
    const { height, modified, why } = await win.evaluate(() => ({
      height: window.__dock.api().height,
      modified: window.__dock.source().modified,
      why: JSON.stringify(window.__dock.why())
    }))
    check(
      'a dock laid out after the resize settle stays unmodified',
      height !== before && !modified,
      why
    )
  } catch (e) {
    check('late layout: ran', false, String(e).split('\n').slice(0, 3).join(' | '))
  } finally {
    await quit()
  }
}

export async function dockWalk(check) {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  if (process.env.DOCK_STEPS) {
    const saved = JSON.parse(fs.readFileSync(process.env.DOCK_STEPS, 'utf8'))
    const fault = await play({ steps: saved.steps ?? saved })
    check('the replayed steps keep the dock rules', !fault, fault && `${fault.rule}: ${fault.detail}`)
    if (fault) keepFault(`replay-${fault.rule}`, fault)
    return
  }
  await starts(check)
  await midResize(check)
  await lateLayout(check)
  await walk(check)
}
