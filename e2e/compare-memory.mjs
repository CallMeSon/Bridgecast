// Does memory settle or keep rising, per process, on each app? The same three decks (the large PDF,
// a video, a picture) walked slide by slide on the HDMI output, pass after pass, then rest, Off air,
// and the event closed and opened again. One launch per canvas size. Windows only. Quiet.
//
// Run: node e2e/compare-memory.mjs              BRIDGECAST_TEST_MEDIA (default C:/bridgecast-test-media)
//      node e2e/compare-memory.mjs --fixtures   the small files in fixtures/ (checks the tool itself)
//      --backend=electron|tauri  --out=<dir>  --canvas=1920x1080,3840x2160
//      --passes=11  --opens=10  --rest=120 (s)  --dwell=700 (ms per slide)
//      --data=<dir>  keep the imported decks there, so a run split in blocks imports once
// Tauri: point BRIDGECAST_TAURI_BIN at a release build made with `--features e2e`; a debug build
// uses more memory and says nothing about the shipped app.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import {
  arg,
  backends,
  guardMemory,
  outDir,
  processes,
  processRole,
  processTree,
  strayApps,
  table,
  trend
} from './compare-lib.mjs'

if (process.platform !== 'win32') throw new Error('compare-memory reads Windows process counters')

guardMemory()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = outDir('compare-memory-')
const real = !process.argv.includes('--fixtures')
const dir = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const FILES = real
  ? ['PDF test.pdf', 'Video Test.mp4', 'KV test.jpg'].map((f) => path.join(dir, f))
  : ['sample.pdf', 'journey/clip.mp4', 'journey/kv.jpg'].map((f) => path.join(root, 'fixtures', f))
const CANVASES = arg('canvas', '1920x1080,3840x2160')
  .split(',')
  .map((c) => c.split('x').map(Number))
const PASSES = Number(arg('passes', 11))
const OPENS = Number(arg('opens', 10))
const REST_S = Number(arg('rest', 120))
const DWELL = Number(arg('dwell', 700))
const EVENT = 'Memory'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const launch = async (backend, data) => {
  const app = await launchApp({
    backend,
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'compare-memory-dump-')),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  return { app, win }
}

const close = async (app) => {
  await app.close().catch(() => undefined)
  await sleep(3000)
  if (strayApps().length) console.log(`${new Date().toISOString()} the app restarted itself`)
}

const openEvent = async (win) => {
  await win.getByTestId('home-btn').click()
  await win.getByTestId('home-card').filter({ hasText: EVENT }).first().click()
  await win.locator('[role=tab][aria-selected=true]', { hasText: EVENT }).waitFor()
}

/** Imports the three files into a new event in `data`, in an app that is closed again. */
async function prepare(backend, data) {
  const { app, win } = await launch(backend, data)
  try {
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', EVENT)
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: EVENT }).waitFor()
    await win.setInputFiles('[data-testid=file-input]', FILES)
    // Polled from here: an async predicate in waitForFunction passes before the import is done.
    const decks = () =>
      win.evaluate(async (name) => {
        const event = (await window.api.listEvents()).find((e) => e.name === name)
        return (await window.api.listDecks(event.id)).map((d) => d.slides.length)
      }, EVENT)
    const end = Date.now() + 900_000
    let slides = await decks()
    while (slides.length < 3 || slides.includes(0)) {
      if (Date.now() > end) throw new Error(`the import did not finish: slides ${slides}`)
      await sleep(1000)
      slides = await decks()
    }
    console.log(`[${backend}] imported, slides per deck: ${slides.join(', ')}`)
  } finally {
    await close(app)
  }
}

async function measure(backend, data, [width, height]) {
  const { app, win } = await launch(backend, data)
  const samples = []
  let previous = null
  try {
    const pid = backend === 'tauri' ? app.raw.child.pid : app.raw.process().pid
    const child = () => (backend === 'tauri' ? app.raw.child : app.raw.process())
    /** One reading of every process of the app, with what the rest of the PC was doing. */
    const sample = (part, step) => {
      if (child().exitCode !== null) {
        throw new Error(`the app ended on its own at ${new Date().toISOString()}`)
      }
      const rows = processes()
      const tree = processTree(rows, pid)
      const own = new Set(tree.map((p) => p.pid))
      const now = Date.now()
      let others = 0
      if (previous) {
        for (const p of rows) {
          const was = previous.cpu.get(p.pid)
          if (!own.has(p.pid) && p.pid !== 0 && was !== undefined)
            others += Math.max(0, p.cpu - was)
        }
        others /= (now - previous.at) * 1e4 * os.cpus().length
      }
      previous = { at: now, cpu: new Map(rows.map((p) => [p.pid, p.cpu])) }
      const s = {
        part,
        step,
        time: new Date(now).toISOString(),
        otherCpu: Math.round(others * 100),
        freeGB: Math.round((os.freemem() / 2 ** 30) * 10) / 10,
        processes: tree.map((p) => ({
          pid: p.pid,
          role: processRole(p, pid),
          privateMB: Math.round(p.private / 1048576),
          workingMB: Math.round(p.working / 1048576)
        }))
      }
      samples.push(s)
      fs.writeFileSync(
        path.join(out, `memory-${backend}-${width}x${height}.json`),
        JSON.stringify(samples)
      )
      const total = s.processes.reduce((n, p) => n + p.privateMB, 0)
      console.log(
        `[${backend} ${width}x${height}] ${part} ${step}: ${total} MB private, others ${s.otherCpu}% CPU, ${s.freeGB} GB free`
      )
    }

    await openEvent(win)
    await win.evaluate((c) => window.api.setDefaultCanvas(c), { width, height })
    const prim = (await app.getDisplays()).primaryDisplay
    const b = prim.bounds
    await app.setFakeDisplays([
      {
        id: prim.id,
        label: 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
      {
        id: 515151,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: b.x + b.width, y: b.y, width: 1920, height: 1080 }
      }
    ])
    await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
    await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Memory', fps: 30 }))
    await win.evaluate(() => window.api.setNdi({ enabled: true, name: 'Memory', fps: 30 }))
    await sleep(10_000)
    sample('pass', 0)

    const decks = await win.evaluate(async (name) => {
      const event = (await window.api.listEvents()).find((e) => e.name === name)
      return (await window.api.listDecks(event.id)).map((d) => ({
        id: d.id,
        slides: d.slides.length
      }))
    }, EVENT)
    // A walk over nothing would read as memory that never grows.
    if (decks.length !== 3) throw new Error(`expected 3 decks, the event has ${decks.length}`)
    const take = (id) => win.locator(`.deck[data-deck-id="${id}"]`).click()
    const next = async () => {
      await win.evaluate(() => document.activeElement?.blur())
      await win.keyboard.press('ArrowRight')
    }
    for (let pass = 1; pass <= PASSES; pass++) {
      for (const deck of decks) {
        await take(deck.id)
        // A single slide is a video or a picture: leave it on air long enough to play.
        await sleep(deck.slides === 1 ? 5000 : DWELL)
        for (let i = 1; i < deck.slides; i++) {
          await next()
          await sleep(DWELL)
        }
      }
      await sleep(5000)
      sample('pass', pass)
    }
    await sleep(REST_S * 1000)
    sample('rest', 1)
    await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
    await sleep(10_000)
    sample('off air', 1)

    sample('open', 0)
    for (let i = 1; i <= OPENS; i++) {
      await win.getByRole('button', { name: `Close ${EVENT}`, exact: true }).click()
      await sleep(2000)
      await openEvent(win)
      await take(decks[0].id)
      await sleep(3000)
      await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
      await sleep(3000)
      sample('open', i)
    }
  } finally {
    await close(app)
  }
  return samples
}

const runs = []
let failed = false
for (const backend of backends()) {
  const kept = arg('data')
  const data = kept
    ? path.join(kept, backend)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'compare-memory-data-'))
  try {
    if (!fs.existsSync(path.join(data, 'events.json'))) {
      fs.mkdirSync(data, { recursive: true })
      await prepare(backend, data)
    }
    for (const canvas of CANVASES) {
      runs.push({
        backend,
        canvas: canvas.join('x'),
        samples: await measure(backend, data, canvas)
      })
    }
  } catch (e) {
    failed = true
    console.log(`${backend} stopped: ${String(e.message ?? e).split('\n')[0]}`)
  } finally {
    if (!kept) fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  }
}

/** One row per process: its private memory at each step, and whether it still rises. */
function rows(run, part) {
  const steps = run.samples.filter((s) => s.part === part)
  const after =
    part === 'pass' ? run.samples.filter((s) => ['rest', 'off air'].includes(s.part)) : []
  const pids = new Map()
  for (const s of [...steps, ...after]) for (const p of s.processes) pids.set(p.pid, p.role)
  const value = (s, pid) =>
    pid === 'total'
      ? s.processes.reduce((n, p) => n + p.privateMB, 0)
      : (s.processes.find((p) => p.pid === pid)?.privateMB ?? '-')
  return [...pids, ['total', 'all processes']].map(([pid, role]) => {
    const series = steps.map((s) => value(s, pid))
    return [
      pid === 'total' ? role : `${role} (${pid})`,
      run.backend,
      // Step 0 is before any walking or closing; the trend is over the passes after the first.
      trend(series.slice(2).filter((v) => v !== '-')),
      series.join(' '),
      ...after.map((s) => value(s, pid))
    ]
  })
}

const load = (run) => {
  const cpu = run.samples.map((s) => s.otherCpu)
  const free = Math.min(...run.samples.map((s) => s.freeGB))
  const busy = Math.max(...cpu) > 25 || free < 4
  return `${run.backend}: other programs used up to ${Math.max(...cpu)}% of the processor, least free memory ${free} GB${busy ? ' (UNDER LOAD: repeat)' : ''}`
}

const report = [
  `# Memory per process, private MB (${real ? dir : 'fixtures'})`,
  ...CANVASES.map((c) => c.join('x')).flatMap((canvas) => {
    const these = runs.filter((r) => r.canvas === canvas)
    return [
      `## Canvas ${canvas}: after start, then after each of ${PASSES} passes`,
      table(
        ['process', 'app', 'verdict', 'start, pass 1..n', 'after rest', 'off air'],
        these.flatMap((r) => rows(r, 'pass')).sort((a, b) => a[0].localeCompare(b[0]))
      ),
      `## Canvas ${canvas}: event closed and opened ${OPENS} times`,
      table(
        ['process', 'app', 'verdict', 'before, after each'],
        these.flatMap((r) => rows(r, 'open')).sort((a, b) => a[0].localeCompare(b[0]))
      ),
      these.map(load).join('\n\n')
    ]
  }),
  'Verdict: rising when the last third of the steps sits above the middle third by more than 15 MB and 3%. Video memory on the graphics card is not counted.'
].join('\n\n')
fs.writeFileSync(path.join(out, 'memory.md'), `${report}\n`)
console.log(`\n${report}\n\nwritten to ${path.join(out, 'memory.md')}`)
process.exit(failed ? 1 : 0)
