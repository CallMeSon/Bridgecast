// Soak test of the built app with the fake engine and fake OMT/NDI senders. Needs ffmpeg on PATH
// (else it skips, exit 0). Run: npm run test:e2e:soak
// Default (short): 100 video takes; DOM nodes and event listeners must stay flat in the operator,
// HDMI and offscreen output windows. SOAK_MINUTES=15 instead runs a mixed soak for that long and
// prints a per-process table (no assertions). SOAK_IDLE=60 prints CPU per process with a static
// slide on air and no network receivers, over that many seconds. Both together: idle, soak, idle on
// the same process (PPT_NET_FAKE_RECEIVERS overrides the 0 receivers). SOAK_PROFILE=<dir> also
// writes a 30 s main-process CPU profile after each idle measurement.
// Renderer MB here grows with every take: Playwright enables the DevTools Network domain, so Blink
// keeps response bodies. It is not an app leak (docs/superpowers/notes/2026-11-29-performance-pass.md).
// On Tauri (`node e2e/driver/run-tauri.mjs soak`) the counters come from each page's CDP session,
// the memory of the whole process tree is printed before and after, and the parts that read
// Electron's main process (deck.json reads, per-process tables, idle) are not run.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { getBackend, launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { selectOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TAURI = getBackend() === 'tauri'
const MINUTES = Number(process.env.SOAK_MINUTES ?? 0)
const IDLE_S = Number(process.env.SOAK_IDLE ?? 0)
const TAKES = 100
const WARMUP = 10
// Room for the reused video elements and React noise; a leak costs ~149 nodes and 24 listeners a take.
const NODE_MARGIN = 500
const LISTENER_MARGIN = 100
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

const ffmpeg = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' })
if (ffmpeg(['-version']).status !== 0) {
  console.log('skip - ffmpeg not found on PATH, soak not run')
  process.exit(0)
}

const media = tmp('soak-media-')
const clips = ['clip.mp4', 'clip2.mp4'].map((n) => path.join(media, n))
for (const c of clips) {
  const r = ffmpeg([
    ...['-f', 'lavfi', '-i', 'testsrc=duration=20:size=1280x720:rate=30'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:duration=20'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', c]
  ])
  check(r.status === 0, `ffmpeg made ${path.basename(c)} ${r.stderr ?? ''}`)
}

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: tmp('soak-user-'),
    PPT_OUTPUT_DUMP: tmp('soak-dump-'),
    PPT_ENGINE_FAKE: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: '1',
    ...(IDLE_S ? { PPT_NET_FAKE_RECEIVERS: process.env.PPT_NET_FAKE_RECEIVERS ?? '0' } : {}),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const errors = []

/** Per-process memory/CPU and per-window DOM counters; `gc` collects garbage first. */
const sample = (gc = true) => (TAURI ? samplePages(gc) : sampleElectron(gc))

/** The DOM counters of every page, through its own CDP session. */
const sessions = new Map()
async function samplePages(gc) {
  const wins = []
  for (const page of app.windows()) {
    let cdp = sessions.get(page)
    if (!cdp) sessions.set(page, (cdp = await page.context().newCDPSession(page)))
    if (gc) {
      await cdp.send('HeapProfiler.collectGarbage')
      await cdp.send('HeapProfiler.collectGarbage')
    }
    const dom = await cdp.send('Memory.getDOMCounters')
    const heap = await cdp.send('Runtime.getHeapUsage')
    wins.push({
      name: page.url().replace(/^https?:\/\/[^/]+\//, ''),
      id: wins.length,
      nodes: dom.nodes,
      listeners: dom.jsEventListeners,
      heapMb: heap.usedSize / 1048576
    })
  }
  return { wins, procs: [] }
}

/** Private MB of the Tauri app and every process under it (WebView2 included). */
function treeMb() {
  const ps = `$all = Get-CimInstance Win32_Process; $ids = @($all | ? Name -eq 'bridgecast-tauri.exe' | % ProcessId)
for ($i = 0; $i -lt $ids.Count; $i++) { $ids += @($all | ? { $_.ParentProcessId -eq $ids[$i] -and $ids -notcontains $_.ProcessId } | % ProcessId) }
[int](($all | ? { $ids -contains $_.ProcessId } | Measure-Object PrivatePageCount -Sum).Sum / 1MB)`
  return spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim()
}

const sampleElectron = (gc) =>
  app.raw.evaluate(async ({ app: a, webContents }, doGc) => {
    const procs = a.getAppMetrics()
    const wins = []
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
      // Twice: the first pass queues finalizers whose garbage only the second one frees.
      if (doGc) {
        await wc.debugger.sendCommand('HeapProfiler.collectGarbage')
        await wc.debugger.sendCommand('HeapProfiler.collectGarbage')
      }
      const dom = await wc.debugger.sendCommand('Memory.getDOMCounters')
      const heap = await wc.debugger.sendCommand('Runtime.getHeapUsage')
      wins.push({
        name: wc.getTitle(),
        id: wc.id,
        pid: wc.getOSProcessId(),
        nodes: dom.nodes,
        listeners: dom.jsEventListeners,
        heapMb: heap.usedSize / 1048576,
        embedderMb: (heap.embedderHeapUsedSize ?? 0) / 1048576,
        backingMb: (heap.backingStorageSize ?? 0) / 1048576
      })
    }
    return {
      wins,
      procs: procs.map((p) => ({
        pid: p.pid,
        type: p.name || p.serviceName || p.type,
        mb: (p.memory.privateBytes ?? p.memory.workingSetSize) / 1024,
        cpu: p.cpu.cumulativeCPUUsage ?? 0
      }))
    }
  }, gc)

const procName = (s, p) => {
  const w = s.wins.find((x) => x.pid === p.pid)
  return w ? `${w.name} #${w.id}` : p.type
}

try {
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e)))
  win.setDefaultTimeout(8000)
  await win.waitForSelector('.app')

  // HDMI on a simulated second display, then OMT + NDI (offscreen window).
  const p = (await app.getDisplays()).primaryDisplay
  const b = p.bounds
  await app.setFakeDisplays([
      {
        id: p.id,
        label: p.label || 'Display 1',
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
        bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
      }
  ])
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Soak')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Soak' }).waitFor()
  await win.setInputFiles('[data-testid=file-input]', [
    path.join(root, 'fixtures/sample.pdf'),
    ...clips
  ])
  const ready = win.locator('.deck:not(.busy):not(.err)')
  for (let i = 0; i < 120 && (await ready.count()) < 3; i++) await sleep(1000)
  check((await ready.count()) === 3, 'two clips and a PDF imported')
  const deck = (n) => ready.filter({ has: win.locator('.name', { hasText: new RegExp(`^${n}$`) }) })

  // Master volume 0: the audio graph runs, the machine stays quiet.
  await win.evaluate(() =>
    window.api.setAudio({ deviceId: null, muted: false, masterVolume: 0, route: 'both' })
  )
  const chip = win.getByTestId('output-chip-hdmi')
  const pop = win.locator('[data-testid=output-popover][data-popover=hdmi]')
  if (!(await pop.isVisible().catch(() => false))) await chip.click()
  await selectOption(pop.getByLabel('Target display'), '515151')
  await pop.getByTestId('hdmi-switch').click()
  await win.locator('[data-testid=hdmi-status][data-tone=ok]').waitFor({ timeout: 15_000 })
  await win.keyboard.press('Escape')
  await win.evaluate(async () => {
    await window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 })
    await window.api.setNdi({ enabled: true, name: 'Bridgecast', fps: 30 })
  })

  await deck('clip').click()
  await sleep(500)
  if ((await win.getByTestId('tally').textContent()) !== 'LIVE') await win.keyboard.press('Space')

  let takes = 0
  const take = async () => {
    await deck(takes % 2 ? 'clip' : 'clip2').click()
    takes++
    await sleep(500)
  }
  /** Every window that shows video must be playing one now, or the takes prove nothing. */
  const checkPlaying = async () => {
    const js = `[...document.querySelectorAll('.output-layer video, .pgm-layer video')].some((v) => v.currentTime > 0)`
    const playing = TAURI
      ? await Promise.all(app.windows().map((page) => page.evaluate(js)))
      : await app.raw.evaluate(async ({ webContents }, code) => {
          const out = []
          for (const wc of webContents.getAllWebContents()) {
            out.push(await wc.executeJavaScript(code))
          }
          return out
        }, js)
    check(
      playing.length >= 3 && playing.every(Boolean),
      `video plays in all ${playing.length} windows`
    )
  }

  /**
   * Cost of Program changes made through the UI: committed renders of the operator tree and
   * deck.json parses in main.
   */
  async function checkProgramCost() {
    await deck('sample').click()
    await sleep(1000)
    // The read counter lives in Electron's main process.
    const reads = () => (TAURI ? 0 : app.raw.evaluate(() => globalThis.__pptLibrary.deckReads))
    const measure = async (name, n, act) => {
      await win.evaluate(() => (window.__pptRenders = {}))
      const r0 = await reads()
      for (let i = 0; i < n; i++) {
        await act(i)
        await sleep(150)
      }
      await sleep(500)
      const renders = await win.evaluate(() => window.__pptRenders)
      const r = (await reads()) - r0
      console.log(`  ${n} ${name}: renders ${JSON.stringify(renders)}`)
      if (!TAURI) console.log(`    deck.json reads ${r}`)
      return { renders, reads: r }
    }
    const button = (label) => win.getByRole('button', { name: label, exact: true })
    const zoom = await measure('zoom actions', 20, (i) =>
      button(i % 2 ? 'Zoom out' : 'Zoom in').click()
    )
    await button('Zoom in').click()
    await sleep(300)
    const pan = await measure('pan hold of 1 s', 1, async () => {
      const box = await button('Pan right').boundingBox()
      await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await win.mouse.down()
      await sleep(1000)
      await win.mouse.up()
    })
    await button('Reset zoom').click()
    const next = await measure('Next takes', 2, () => win.keyboard.press('Space'))
    // A few spare renders for timers (notes, update status) that fire during the burst.
    check(zoom.renders.app <= 24, `one App render per zoom action (${zoom.renders.app} for 20)`)
    for (const part of ['library', 'strip', 'next']) {
      check((zoom.renders[part] ?? 0) <= 3, `${part} does not re-render for zoom`)
    }
    if (!TAURI)
      check(
        zoom.reads + pan.reads + next.reads === 0,
        'Program changes read no deck.json from disk'
      )
  }

  /** CPU per process over IDLE_S with a static slide on air; counts of what main keeps alive. */
  async function idle(label) {
    await deck('sample').click()
    await sleep(15_000)
    const before = await sample(false)
    await sleep(IDLE_S * 1000)
    const after = await sample(false)
    let total = 0
    console.log(`idle ${label}, ${IDLE_S} s, CPU % of one core, MB:`)
    for (const proc of after.procs) {
      const old = before.procs.find((x) => x.pid === proc.pid)
      if (!old) continue
      const cpu = (100 * (proc.cpu - old.cpu)) / IDLE_S
      total += cpu
      console.log(`  ${procName(after, proc)}: ${cpu.toFixed(2)}, ${proc.mb.toFixed(0)} MB`)
    }
    console.log(`  total: ${total.toFixed(2)}`)
    const gc = await sample()
    for (const w of gc.wins) {
      console.log(
        `  ${w.name} #${w.id}: nodes ${w.nodes}, listeners ${w.listeners}, JS heap ${w.heapMb.toFixed(1)} MB, embedder ${w.embedderMb.toFixed(1)} MB, backing ${w.backingMb.toFixed(1)} MB, private ${gc.procs.find((x) => x.pid === w.pid)?.mb.toFixed(0)} MB`
      )
    }
    const main = await app.raw.evaluate(() => {
      const count = {}
      for (const r of process.getActiveResourcesInfo()) count[r] = (count[r] ?? 0) + 1
      const mb = (n) => Math.round(n / 1048576)
      const m = process.memoryUsage()
      return {
        count,
        heapMb: mb(m.heapUsed),
        externalMb: mb(m.external)
      }
    })
    console.log(
      `  main: heap ${main.heapMb} MB, external ${main.externalMb} MB, resources ${JSON.stringify(main.count)}`
    )
    if (!process.env.SOAK_PROFILE) return
    const profile = await app.raw.evaluate(async () => {
      const { Session } = process.getBuiltinModule('node:inspector')
      const session = new Session()
      session.connect()
      const post = (method) =>
        new Promise((res, rej) => session.post(method, (e, r) => (e ? rej(e) : res(r))))
      await post('Profiler.enable')
      await post('Profiler.start')
      await new Promise((r) => setTimeout(r, 30_000))
      const { profile } = await post('Profiler.stop')
      session.disconnect()
      return profile
    })
    fs.writeFileSync(
      path.join(process.env.SOAK_PROFILE, `main-${label}.cpuprofile`),
      JSON.stringify(profile)
    )
  }

  if (TAURI && (IDLE_S || MINUTES)) {
    check(false, 'idle and long soak modes read Electron process metrics: not on Tauri')
  } else if (IDLE_S && !MINUTES) {
    await idle('static')
  } else if (!MINUTES) {
    // Library re-renders on zoom today, on Electron too: Tauri goes straight to the leak takes.
    await checkProgramCost()
    for (let i = 0; i < WARMUP; i++) await take()
    await checkPlaying()
    await sleep(1000)
    const before = await sample()
    const mb0 = TAURI ? treeMb() : null
    for (let i = 0; i < TAKES; i++) await take()
    await checkPlaying()
    await sleep(1000)
    const after = await sample()
    if (TAURI) console.log(`private MB of the whole process tree: ${mb0} -> ${treeMb()}`)
    check(before.wins.length >= 3, 'operator, HDMI and offscreen windows are measured')
    console.log(`\nper ${TAKES} video takes (after forced GC):`)
    for (const proc of after.procs) {
      const old = before.procs.find((x) => x.pid === proc.pid)
      if (old) console.log(`  ${procName(after, proc)}: ${(proc.mb - old.mb).toFixed(1)} MB`)
    }
    const grown = []
    for (const w of after.wins) {
      const old = before.wins.find((x) => x.id === w.id)
      const nodes = w.nodes - old.nodes
      const listeners = w.listeners - old.listeners
      console.log(
        `  ${w.name} #${w.id}: nodes ${old.nodes} -> ${w.nodes}, listeners ${old.listeners} -> ${w.listeners}`
      )
      if (nodes > NODE_MARGIN || listeners > LISTENER_MARGIN) grown.push(`${w.name} #${w.id}`)
    }
    check(grown.length === 0, `DOM nodes and listeners stay flat (grew in: ${grown.join(', ')})`)
  } else {
    if (IDLE_S) await idle('before')
    const t0 = Date.now()
    let last = null
    const report = async () => {
      const s = await sample(false)
      const t = (Date.now() - t0) / 1000
      for (const proc of s.procs) {
        const old = last?.s.procs.find((x) => x.pid === proc.pid)
        const w = s.wins.find((x) => x.pid === proc.pid)
        const cpu = old ? ((100 * (proc.cpu - old.cpu)) / (t - last.t)).toFixed(1) : '-'
        console.log(
          `| ${t.toFixed(0)} | ${takes} | ${procName(s, proc)} | ${proc.mb.toFixed(0)} | ${cpu} | ${w?.nodes ?? '-'} | ${w?.listeners ?? '-'} |`
        )
      }
      last = { s, t }
    }
    console.log('| t s | takes | process | MB | CPU % of a core | nodes | listeners |')
    console.log('|---|---|---|---|---|---|---|')
    await report()
    let next = Date.now() + 30_000
    for (let i = 0; Date.now() - t0 < MINUTES * 60_000; i++) {
      await take()
      if (i % 5 === 4) {
        await deck('sample').click()
        await win.evaluate(() => document.activeElement?.blur())
        for (const key of ['Space', 'ArrowLeft', 'b', 'b', 'k', 'k']) {
          await win.keyboard.press(key)
          await sleep(300)
        }
      }
      if (Date.now() >= next) {
        await report()
        next = Date.now() + 30_000
      }
    }
    await sample()
    await report()
    if (IDLE_S) await idle('after')
  }
  check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
}
