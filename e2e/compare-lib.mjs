// Shared by the compare-*.mjs tools (Electron against Tauri).
// Self-check: node e2e/compare-lib.mjs
import * as assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'

/** `--name=value` from the command line. */
export const arg = (name, fallback = null) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

export const backends = () => (arg('backend') ? [arg('backend')] : ['electron', 'tauri'])

/** `--out=<dir>`, or a new temporary folder. */
export function outDir(prefix) {
  const dir = arg('out') ?? fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Compares two decoded pictures (RGBA). `share` is the part of pixels with a channel more than
 * `tolerance` apart; `picture` (RGB) is the first one greyed, with those pixels red.
 */
export function diffImages(a, b, tolerance = 24) {
  if (a.width !== b.width || a.height !== b.height) return null
  const n = a.width * a.height
  const picture = Buffer.alloc(n * 3)
  let off = 0
  for (let i = 0; i < n; i++) {
    const p = i * 4
    const d = Math.max(
      Math.abs(a.data[p] - b.data[p]),
      Math.abs(a.data[p + 1] - b.data[p + 1]),
      Math.abs(a.data[p + 2] - b.data[p + 2])
    )
    if (d > tolerance) {
      off++
      picture.set([255, 0, 0], i * 3)
    } else {
      picture.fill((a.data[p] + a.data[p + 1] + a.data[p + 2]) / 6 + 64, i * 3, i * 3 + 3)
    }
  }
  return { share: off / n, picture }
}

/** The processes of `rows` that descend from `rootPid` (itself included). */
export function processTree(rows, rootPid) {
  const root = rows.find((r) => r.pid === rootPid)
  if (!root) return []
  const tree = [root]
  const seen = new Set([rootPid])
  for (let i = 0; i < tree.length; i++) {
    for (const r of rows) {
      // Older than its parent means the parent's pid was reused: not ours.
      if (r.parent === tree[i].pid && r.created >= tree[i].created && !seen.has(r.pid)) {
        seen.add(r.pid)
        tree.push(r)
      }
    }
  }
  return tree
}

/** Least-squares growth of `value` per hour over samples `{ seconds, value }`. */
export function slopePerHour(samples) {
  const n = samples.length
  if (n < 2) return 0
  const mx = samples.reduce((s, p) => s + p.seconds, 0) / n
  const my = samples.reduce((s, p) => s + p.value, 0) / n
  const den = samples.reduce((s, p) => s + (p.seconds - mx) ** 2, 0)
  if (!den) return 0
  return (samples.reduce((s, p) => s + (p.seconds - mx) * (p.value - my), 0) / den) * 3600
}

/** A quiet run on fakes, with its own data folder `data`. */
export const fakeEnv = (data) => ({
  PPT_SHARE_USER_DATA: data,
  PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'compare-dump-')),
  PPT_ENGINE_FAKE: '1',
  PPT_OMT_FAKE: '1',
  PPT_NDI_FAKE: '1',
  PPT_SKIP_HOME: '1',
  PPT_SKIP_TOUR: '1',
  ELECTRON_RENDERER_URL: ''
})

/**
 * Puts the HDMI output on a simulated 1920x1080 second display, beside the real one, or with its
 * corner at `at`: a native slide show goes where the output's display is.
 */
export async function showOnOutput(app, win, at) {
  const output = 515151
  const { id, bounds } = (await app.getDisplays()).primaryDisplay
  const { x, y, width, height } = bounds
  await app.setFakeDisplays([
    { id, label: 'Display 1', width, height, primary: true, bounds },
    {
      id: output,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: at?.x ?? x + width, y: at?.y ?? y, width: 1920, height: 1080 }
    }
  ])
  // Passed in: the page cannot see this file's names.
  await win.evaluate((displayId) => window.api.setHdmi({ enabled: true, displayId }), output)
}

/**
 * Creates and opens an event through the UI: one made with window.api is not the one the console
 * imports into, and without an event an import only shows an error.
 */
export async function newEvent(win, name) {
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', name)
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: name }).waitFor()
}

/**
 * Gives `file` to the page as the operator does and waits until `done()` is true. The page imports
 * PDFs and pictures itself, so `window.api.importDecks` cannot be used for them. Fails at once on an
 * error row, after `start` seconds when the app shows no import at all, and after `stall` seconds
 * without progress.
 */
export async function importFile(win, file, done, { start = 30, stall = 60, limit = 600 } = {}) {
  const name = path.basename(file)
  const rows = (testid) =>
    win.$$eval(`[data-testid=${testid}]`, (els) => els.map((e) => e.textContent).join(' | '))
  // The rows of an earlier import that failed stay in the list: only a new one is this file's.
  const failed = () =>
    win.$$eval('[data-testid=import-error]', (els) => els.map((e) => e.textContent))
  const before = (await failed()).length
  await win.setInputFiles('[data-testid=file-input]', [file])
  const began = Date.now()
  let seen = ''
  let changed = began
  while (!(await done())) {
    const errors = await failed()
    const error = errors.length > before && errors.slice(before).join(' | ')
    if (error) throw new Error(`import of ${name} failed: ${error}`)
    const busy = await rows('import-busy')
    if (busy !== seen) {
      seen = busy
      changed = Date.now()
    }
    const still = (Date.now() - changed) / 1000
    if (!seen && still > start) throw new Error(`the app did not take ${name} in ${start} s`)
    if (seen && still > stall)
      throw new Error(`import of ${name} stood still for ${stall} s: ${seen}`)
    if (Date.now() - began > limit * 1000) throw new Error(`import of ${name} took over ${limit} s`)
    await new Promise((r) => setTimeout(r, 200))
  }
}

export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** Mean channel difference of the sampled points of two frames. */
export const pixelDistance = (a, b) =>
  a.reduce((s, p, i) => s + p.reduce((t, c, j) => t + Math.abs(c - b[i][j]), 0), 0) / (a.length * 3)

/** What a process of the app is for, read from its command line. */
export function processRole(p, rootPid) {
  if (p.pid === rootPid) return 'app process'
  const type = /--type=([\w-]+)/.exec(p.command ?? '')?.[1]
  const sub = /--utility-sub-type=[\w]+\.mojom\.(\w+)/.exec(p.command ?? '')?.[1]
  if (sub) return `utility ${sub}`
  if (type) return type
  return /msedgewebview2/i.test(p.name ?? '') ? 'WebView2 browser' : (p.name ?? 'unknown')
}

/**
 * Whether a series of readings still grows at its end: the last third against the middle third, so
 * an early climb that levels off counts as settled.
 */
export function trend(values) {
  if (values.length < 6) return 'too few readings'
  const n = Math.floor(values.length / 3)
  const middle = median(values.slice(-2 * n, -n))
  const last = median(values.slice(-n))
  return last - middle > Math.max(15, middle * 0.03) ? 'RISING' : 'settles'
}

/** Every process on the PC with its counters (read only). Windows. */
export function processes() {
  const query =
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; parent=$_.ParentProcessId; ' +
    'name=$_.Name; exe=$_.ExecutablePath; command=$_.CommandLine; ' +
    'created=$(if($_.CreationDate){$_.CreationDate.ToFileTime()}else{0}); working=$_.WorkingSetSize; private=$_.PrivatePageCount; ' +
    'handles=$_.HandleCount; cpu=$_.KernelModeTime+$_.UserModeTime } } | ConvertTo-Json -Compress'
  const r = spawnSync('powershell', ['-NoProfile', '-Command', query], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  if (r.status !== 0) throw new Error(`process list: ${r.stderr}`)
  return JSON.parse(r.stdout)
}

/**
 * Pids of apps running from BRIDGECAST_TAURI_BIN, a copy only this tool uses: after a run they are
 * restarts the driver does not own. Ends them unless `kill` is false. Without the variable: none.
 */
export function strayApps({ kill = true } = {}) {
  const bin = process.env.BRIDGECAST_TAURI_BIN
  if (!bin || process.platform !== 'win32') return []
  const same = (p) => p && path.resolve(p).toLowerCase() === path.resolve(bin).toLowerCase()
  const pids = processes()
    .filter((p) => same(p.exe))
    .map((p) => p.pid)
  if (kill) for (const pid of pids) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'])
  return pids
}

/** The owner works on this PC: under 3 GB free, end this run with everything it started. */
export function guardMemory() {
  setInterval(() => {
    if (os.freemem() >= 3 * 2 ** 30) return
    console.log(`STOPPED ${new Date().toISOString()}: less than 3 GB of memory free`)
    strayApps()
    spawnSync('taskkill', ['/PID', String(process.pid), '/T', '/F'])
  }, 3000).unref()
}

export const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const img = (px) => ({ width: 2, height: 1, data: Buffer.from(px) })
  const same = img([10, 10, 10, 255, 20, 20, 20, 255])
  assert.equal(diffImages(same, same).share, 0)
  assert.equal(diffImages(same, img([10, 10, 10, 255, 200, 20, 20, 255])).share, 0.5)
  assert.equal(diffImages(same, { width: 1, height: 1, data: Buffer.alloc(4) }), null)
  const p = (pid, parent, created) => ({ pid, parent, created })
  assert.deepEqual(
    processTree([p(1, 0, 5), p(2, 1, 6), p(3, 2, 7), p(4, 1, 2), p(5, 9, 8)], 1).map((r) => r.pid),
    [1, 2, 3]
  )
  assert.equal(
    slopePerHour([
      { seconds: 0, value: 100 },
      { seconds: 1800, value: 110 }
    ]),
    20
  )
  assert.equal(trend([100, 300, 400, 405, 398, 402, 401, 399, 404]), 'settles')
  assert.equal(trend([100, 130, 160, 190, 220, 250, 280, 310, 340]), 'RISING')
  assert.equal(processRole({ pid: 1 }, 1), 'app process')
  assert.equal(processRole({ pid: 2, command: 'x --type=gpu-process' }, 1), 'gpu-process')
  assert.equal(
    processRole(
      { pid: 2, command: '--type=utility --utility-sub-type=audio.mojom.AudioService' },
      1
    ),
    'utility AudioService'
  )
  assert.equal(processRole({ pid: 2, name: 'msedgewebview2.exe' }, 1), 'WebView2 browser')
  console.log('ok - compare-lib self-check')
}
