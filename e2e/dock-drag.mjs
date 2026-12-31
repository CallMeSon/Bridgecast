// What a drag shows: the lit places, the chip, the refusal elsewhere, and the landing. Real drags
// on the real dock. Run by dock.mjs; DOCK_SHOTS also gets the pictures and a recording.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { launch, quit, settle } from './dock-walk.mjs'
import { castPage } from './driver/pages.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SHOTS = process.env.DOCK_SHOTS
// A landed cell and its lit place differ by no more than sashes and rounding.
const NEAR = 12

let app = null
let win = null

const LAYOUTS = {
  'three columns': { preset: 'default' },
  'two columns': { preset: 'audio' },
  'full-width bottom row': { preset: 'default', timeline: 'full' },
  'no bottom row': { preset: 'default', close: 'strip' }
}
const SOURCES = [
  { panel: 'decks' },
  { panel: 'strip' },
  { panel: 'notes' },
  { panel: 'notes', group: true }
]

async function arrange({ preset, timeline, close }) {
  // Off every control: a tooltip left open would cover the next tab to pick up.
  await win.mouse.move(1, 1)
  await win.evaluate((id) => window.__dock.preset(id), preset)
  await settle()
  if (timeline) await win.evaluate((t) => window.__dock.setTimeline(t), timeline)
  if (close) await win.evaluate((id) => window.__dock.api().getPanel(id)?.api.close(), close)
  await settle()
}

/** The middle of the tab, or of the empty header beside it for the whole group; null when absent. */
const grip = ({ panel, group }) =>
  win.evaluate(
    ([id, whole]) => {
      const p = window.__dock.api().getPanel(id)
      const el = whole
        ? p?.group.element.querySelector('.dv-void-container')
        : document.querySelector(`[data-tab-panel-id=${id}]`)
      const r = el?.getBoundingClientRect()
      if (!r?.width) return null
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
      // A tab scrolled out of its bar cannot be picked up.
      return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null
    },
    [panel, !!group]
  )

/** Presses on the source and moves far enough to start the drag; `at` stays the pointer. */
async function pick(source) {
  const at = await grip(source)
  if (!at) return null
  await win.mouse.move(at.x, at.y)
  await win.mouse.down()
  await win.mouse.move(at.x + 12, at.y + 12, { steps: 3 })
  await win.mouse.move(at.x + 16, at.y + 16, { steps: 2 })
  return at
}

async function hover({ x, y }) {
  await win.mouse.move(x - 2, y - 2, { steps: 4 })
  await win.mouse.move(x, y, { steps: 2 })
}

const seen = () =>
  win.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const layer = document.querySelector('.dock-places')
    return {
      chip: document.querySelector('.dock-chip')?.textContent ?? null,
      effect: window.__dropEffect ?? null,
      places: [...layer.children].map((el) => ({
        key: el.getAttribute('data-place'),
        on: el.hasAttribute('data-on'),
        ...box(el)
      })),
      host: box(document.querySelector('.dock-host')),
      groups: window.__dock.api().groups.map((g) => ({
        id: g.id,
        panels: g.panels.map((p) => p.id),
        ...box(g.element)
      }))
    }
  })

/** A point that hits the target a place stands for. */
function aim(key, { host, groups }) {
  const [target, position] = key.split(':')
  if (target === 'edge') {
    const x = position === 'left' ? host.x + 3 : position === 'right' ? host.x + host.w - 3 : null
    return x === null
      ? { x: host.x + host.w / 2, y: host.y + host.h - 3 }
      : { x, y: host.y + host.h / 2 }
  }
  const g = groups.find((c) => c.id === target)
  const [x, y] = [g.x + g.w / 2, g.y + g.h / 2]
  if (position === 'top') return { x, y: g.y + 60 }
  if (position === 'bottom') return { x, y: g.y + g.h - 24 }
  if (position === 'left') return { x: g.x + 24, y }
  if (position === 'right') return { x: g.x + g.w - 24, y }
  return { x, y }
}

const gone = () =>
  win.evaluate(
    () =>
      !document.querySelector('.dock-places > div') &&
      !document.querySelector('.dock-chip') &&
      !document.querySelector('.dock-host.dock-dragging')
  )

/** Every visible panel content lies inside a cell. */
const strays = () =>
  win.evaluate(() => {
    const cells = window.__dock.api().groups.map((g) => g.element.getBoundingClientRect())
    return [...document.querySelectorAll('.dock-host .dv-render-overlay')]
      .filter((el) => el.style.visibility !== 'hidden')
      .map((el) => el.getBoundingClientRect())
      .filter(
        (r) =>
          r.width > 0 &&
          !cells.some(
            (c) =>
              r.left >= c.left - 2 &&
              r.top >= c.top - 2 &&
              r.right <= c.right + 2 &&
              r.bottom <= c.bottom + 2
          )
      )
      .map((r) => [r.x, r.y, r.width, r.height].map(Math.round))
  })

/** What the app sees while the pointer should light `key`: asked before the button is let go. */
const missedBy = async (key, to) => {
  const { places, groups } = await seen()
  const box = (r) => [r.x, r.y, r.w, r.h].map(Math.round).join()
  const target = groups.find((g) => g.id === key.split(':')[0])
  const hit = await win.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.className ?? null,
    to
  )
  return `pointer ${Math.round(to.x)},${Math.round(to.y)} over "${hit}", cell ${target ? box(target) : 'window edge'}, places ${places.map((p) => `${p.key}${p.on ? '*' : ''}=${box(p)}`).join(' ')}`
}

// Every place that is lit takes the drop, and the panel lands in it.
async function places(check) {
  for (const [name, shape] of Object.entries(LAYOUTS)) {
    for (const source of SOURCES) {
      await arrange(shape)
      if (!(await pick(source))) continue
      const what = `${name}, ${source.group ? 'the group of ' : ''}${source.panel}`
      const start = await seen()
      await win.keyboard.press('Escape')
      await win.mouse.up()
      check(`${what}: places light up and the chip names it`, start.places.length > 0 && !!start.chip)
      check(`${what}: Escape takes the places away`, await gone())
      const wrong = []
      for (const { key } of start.places) {
        await arrange(shape)
        const picked = await pick(source)
        const before = await seen()
        const to = aim(key, before)
        await win.evaluate(() => (window.__log.length = 0))
        await hover(to)
        let lit = (await seen()).places.find((p) => p.on)
        if (!lit) {
          // The runner now and then delivers no dragover for the last move: one more.
          await win.mouse.move(to.x + 1, to.y + 1)
          lit = (await seen()).places.find((p) => p.on)
        }
        let missed = lit?.key === key ? '' : await missedBy(key, to)
        if (missed) {
          const log = await win.evaluate(() => window.__log.slice(-45))
          await sleep(1000)
          const later = (await seen()).places.find((p) => p.on)?.key ?? 'nothing'
          await win.mouse.move(to.x - 1, to.y - 1)
          await sleep(300)
          const moved = (await seen()).places.find((p) => p.on)?.key ?? 'nothing'
          missed += `\n  lit 1 s later: ${later}; after one more move: ${moved}\n  ${log.map((l) => l.join(' ')).join('\n  ')}`
        }
        await win.mouse.up()
        await settle()
        await sleep(300)
        if (missed) {
          wrong.push(
            `${key}: lit ${lit?.key ?? 'nothing'} (${picked ? 'picked' : 'not picked'}) ${missed}`
          )
          continue
        }
        const after = await seen()
        const cell = after.groups.find((g) => g.panels.includes(source.panel))
        const off = ['x', 'y', 'w', 'h'].filter((k) => Math.abs(cell[k] - lit[k]) > NEAR)
        if (off.length) {
          const show = (r) => [r.x, r.y, r.w, r.h].map(Math.round).join()
          wrong.push(`${key}: lit ${show(lit)}, landed ${show(cell)}`)
        }
        const loose = await strays()
        if (loose.length) wrong.push(`${key}: content outside its cell ${JSON.stringify(loose)}`)
        if (!(await gone())) wrong.push(`${key}: places left after the drop`)
      }
      check(`${what}: each lit place is where the panel lands`, !wrong.length, wrong.join('; '))
    }
  }
}

// dockview shows a picked tab's content where it last was until its next frame. That content must
// not take the drag from the cell it still covers.
async function staleContent(check) {
  await arrange(LAYOUTS['no bottom row'])
  await pick({ panel: 'notes' })
  // After dockview's own frame, so the content stays where it is put.
  await sleep(300)
  const start = await seen()
  const decks = start.groups.find((g) => g.panels.includes('decks'))
  await win.evaluate(({ x, y, w, h }) => {
    const panel = window.__dock.api().getPanel('notes')
    const el = panel.view.content.element.closest('.dv-render-overlay')
    const from = el.offsetParent.getBoundingClientRect()
    Object.assign(el.style, {
      left: `${x - from.x}px`,
      top: `${y - from.y}px`,
      width: `${w}px`,
      height: `${h}px`
    })
  }, decks)
  const key = `${decks.id}:top`
  const to = aim(key, start)
  await hover(to)
  await win.mouse.move(to.x + 1, to.y + 1)
  const lit = (await seen()).places.find((p) => p.on)?.key
  check(
    'panel content left over another cell does not take the drag',
    lit === key,
    lit === key ? '' : `lit ${lit ?? 'nothing'} ${await missedBy(key, to)}`
  )
  await win.keyboard.press('Escape')
  await win.mouse.up()
}

// Somewhere unlit refuses the drop, and a drag that ends outside the window leaves nothing behind.
async function refusals(check) {
  await arrange(LAYOUTS['three columns'])
  const layout = () => win.evaluate(() => JSON.stringify(window.__dock.api().toJSON().grid))
  const was = await layout()
  await pick({ panel: 'decks' })
  const start = await seen()
  const program = start.groups.find((g) => g.panels.includes('program'))
  await hover({ x: program.x + program.w / 2, y: program.y + program.h / 2 })
  const over = await seen()
  check(
    'over the Program nothing is lit and the pointer refuses',
    !over.places.some((p) => p.on) && over.effect === 'none',
    JSON.stringify({ effect: over.effect, lit: over.places.filter((p) => p.on) })
  )
  await win.mouse.up()
  await settle()
  check('a drop there changes nothing', (await layout()) === was)
  check('...and takes the places away', await gone())

  await pick({ panel: 'decks' })
  await win.mouse.move(-40, -40, { steps: 6 })
  await win.mouse.up()
  await settle()
  check('a drag that ends outside the window takes the places away', await gone())
  check('...and changes nothing', (await layout()) === was)
}

/** Decks as a tab beside Info: the left column goes, the Program and the strip change size. */
const besideInfo = ({ groups }) => `${groups.find((g) => g.panels.includes('up-next')).id}:center`

/** Drops Decks beside Info and records every frame's cell rectangles for 500 ms. */
async function land() {
  await arrange(LAYOUTS['three columns'])
  await pick({ panel: 'decks' })
  const start = await seen()
  await hover(aim(besideInfo(start), start))
  await win.evaluate(() => {
    window.__frames = []
    const from = performance.now()
    const step = () => {
      const api = window.__dock.api()
      window.__frames.push({
        t: performance.now(),
        cells: api.groups.map((g) => {
          const r = g.element.getBoundingClientRect()
          return [
            g.panels.some((p) => p.id === 'program') ? 'program' : g.id,
            [r.x, r.y, r.width, r.height].map(Math.round).join()
          ]
        })
      })
      if (performance.now() - from < 500) requestAnimationFrame(step)
    }
    // The first one now, before the drop.
    step()
  })
  await win.mouse.up()
  await sleep(900)
  const frames = await win.evaluate(() => window.__frames)
  const values = new Map()
  for (const frame of frames) {
    for (const [id, rect] of frame.cells) {
      if (!values.has(id)) values.set(id, new Set())
      values.get(id).add(rect)
    }
  }
  const gaps = frames.slice(1).map((f, i) => Math.round(f.t - frames[i].t))
  return {
    frames: frames.length,
    worst: Math.max(...gaps),
    program: values.get('program').size,
    moving: Math.max(...[...values].filter(([id]) => id !== 'program').map(([, v]) => v.size))
  }
}

async function movement(check) {
  const smooth = await land()
  console.log(`LANDING ${JSON.stringify(smooth)}`)
  check('the Program jumps to its new size once', smooth.program <= 2, JSON.stringify(smooth))
  check('the other cells move to theirs', smooth.moving > 2, JSON.stringify(smooth))
  await win.evaluate(() => (document.documentElement.dataset.reduceMotion = 'true'))
  await sleep(300)
  const still = await land()
  check('with reduced motion nothing moves', still.moving <= 2, JSON.stringify(still))
  await win.evaluate(() => delete document.documentElement.dataset.reduceMotion)
}

async function pictures() {
  const shots = {
    decks: { panel: 'decks' },
    strip: { panel: 'strip' },
    group: { panel: 'notes', group: true }
  }
  for (const theme of ['dark', 'light']) {
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    for (const [name, source] of Object.entries(shots)) {
      await arrange(LAYOUTS['three columns'])
      if (!(await pick(source))) continue
      const start = await seen()
      const center = besideInfo(start)
      const to = aim((start.places.find((p) => p.key === center) ?? start.places[0]).key, start)
      await hover(to)
      // Windows draws the chip beside the pointer, which a screenshot never holds: show it there.
      await win.evaluate(({ x, y }) => {
        const chip = document.querySelector('.dock-chip')
        if (chip) Object.assign(chip.style, { left: `${x - 140}px`, top: `${y + 16}px`, zIndex: 2000 })
      }, to)
      await win.screenshot({ path: path.join(SHOTS, `drag-${theme}-${name}.png`) })
      await win.keyboard.press('Escape')
      await win.mouse.up()
    }
  }
}

async function recording() {
  await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await arrange(LAYOUTS['three columns'])
  const stop = await castPage(win)
  await sleep(300)
  await pick({ panel: 'decks' })
  const start = await seen()
  for (const key of start.places.map((p) => p.key)) {
    await hover(aim(key, start))
    await sleep(250)
  }
  await hover(aim(besideInfo(start), start))
  await sleep(400)
  await win.mouse.up()
  await sleep(900)
  const frames = await stop()
  const dir = path.join(SHOTS, 'drag-recording')
  fs.mkdirSync(dir, { recursive: true })
  const list = frames.map((frame, i) => {
    const name = `${String(i).padStart(4, '0')}.png`
    fs.writeFileSync(path.join(dir, name), frame)
    const next = frames[i + 1]?.at ?? frame.at + 500
    return `file '${name}'\nduration ${((next - frame.at) / 1000).toFixed(3)}`
  })
  fs.writeFileSync(path.join(dir, 'frames.txt'), list.join('\n'))
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'concat', '-i', 'frames.txt', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2']
        .concat(['-pix_fmt', 'yuv420p', '-fps_mode', 'vfr', '../drag.mp4']),
      { cwd: dir, stdio: 'ignore' }
    )
  } catch (e) {
    console.log(`no video, the frames are kept: ${e.message}`)
  }
}

export async function dockDrag(check) {
  try {
    ;({ app, win } = await launch())
    await app.setWindowSize('operator', 1440, 900)
    await sleep(800)
    // After the dock's own listeners, so it reads what the pointer will show.
    await win.evaluate(() =>
      window.addEventListener('dragover', (e) => (window.__dropEffect = e.dataTransfer.dropEffect))
    )
    await places(check)
    await staleContent(check)
    await refusals(check)
    await movement(check)
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true })
      await pictures()
      await recording()
    }
  } catch (e) {
    check('the drag checks run to the end', false, String(e).split('\n').slice(0, 4).join(' | '))
  } finally {
    await quit()
  }
}

export async function measure(check, rounds) {
  ;({ app, win } = await launch())
  await app.setWindowSize('operator', 1440, 900)
  await sleep(800)
  await win.evaluate(() => {
    const log = (window.__log = [])
    const name = (n) => String(n?.className || n?.nodeName).slice(0, 50)
    const on = () => document.querySelector('.dock-places > [data-on]')?.getAttribute('data-place')
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop', 'dragend']) {
      const note = (phase) => (e) =>
        log.push([Math.round(performance.now()), phase, type, Math.round(e.clientX), Math.round(e.clientY), name(e.target), 'on=' + on(), e.dataTransfer?.dropEffect])
      window.addEventListener(type, note('capture'), true)
      window.addEventListener(type, note('bubble'))
    }
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'dragstart']) {
      window.addEventListener(type, (e) => log.push([Math.round(performance.now()), type, 'buttons=' + e.buttons, name(e.target)]), true)
    }
    new MutationObserver(() => {
      const layer = document.querySelector('.dock-places')
      log.push([Math.round(performance.now()), 'layer', 'places=' + layer?.children.length, 'hidden=' + layer?.hidden])
    }).observe(document.querySelector('.dock-places'), { childList: true, attributes: true, attributeFilter: ['hidden'] })
    window.__dock.api().onWillShowOverlay((e) =>
      log.push([Math.round(performance.now()), 'overlay', e.kind, e.position, e.group?.id, e.defaultPrevented])
    )
  })
  await staleContent(check)
  for (let i = 0; i < rounds; i++) {
    console.log(`round ${i + 1}`)
    await places(check)
  }
  await quit()
}
