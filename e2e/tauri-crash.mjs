// The WebView2 browser process of the Tauri app dies while something is on air. The app has to
// start again and put the same thing back on air by itself, without uncovering the second display,
// and stop after three restarts in two minutes. It ends only processes of its own copy of the
// binary. Windows, Tauri only; meant for GitHub runners (it kills processes).
// Run: node e2e/driver/run-tauri.mjs tauri-crash
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { launchApp } from './driver/index.mjs'
import { encodeSolidPng, samplePngBuffer } from './driver/png.mjs'
import { resolveTauriBinary } from './driver/tauri.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-crash-'))
// The private copy is how a restarted app is told apart from anyone else's.
const bin = path.join(root, 'bridgecast-crash-test.exe')
fs.copyFileSync(resolveTauriBinary(), bin)
process.env.BRIDGECAST_TAURI_BIN = bin

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
async function until(what, find, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const found = await find()
    if (found) return found
  }
  throw new Error(`ASSERT: timed out waiting for ${what}`)
}

const EVENT = '44444444-4444-4444-8444-444444444444'
const PICTURE = '11111111-1111-4111-8111-111111111111'
const PDF = '22222222-2222-4222-8222-222222222222'
const VIDEO = '33333333-3333-4333-8333-333333333333'
const PPT = '55555555-5555-4555-8555-555555555555'
const PPT_COLOURS = [
  [150, 60, 150],
  [90, 90, 90]
]
// What the fake web page "shows" when the app takes its picture at the crash.
const HELD = [0, 160, 160]
const COLOURS = [
  [40, 80, 160],
  [40, 200, 60],
  [200, 120, 40]
]
const clip = path.join(root, 'long.mp4')
execFileSync(
  'ffmpeg',
  `-v error -f lavfi -i color=c=0x8040c0:s=640x360:r=25 -t 120 -c:v libx264 -pix_fmt yuv420p -y`
    .split(' ')
    .concat(clip)
)
const kvFile = path.join(root, 'kv.png')
fs.writeFileSync(kvFile, encodeSolidPng(960, 540, [220, 30, 90]))

const heldFile = path.join(root, 'held.png')
fs.writeFileSync(heldFile, encodeSolidPng(960, 540, HELD))

function seed() {
  const dir = fs.mkdtempSync(path.join(root, 'data-'))
  const deck = (id, meta, files) => {
    const at = path.join(dir, 'decks', id)
    fs.mkdirSync(at, { recursive: true })
    for (const [name, from] of files) {
      if (typeof from === 'string') fs.copyFileSync(from, path.join(at, name))
      else fs.writeFileSync(path.join(at, name), from)
    }
    fs.writeFileSync(
      path.join(at, 'deck.json'),
      JSON.stringify({ id, width: 960, height: 540, ...meta })
    )
  }
  const slides = (n) => Array.from({ length: n }, (_, i) => ({ file: `00${i + 1}.png`, notes: '' }))
  const pngs = (n) => slides(n).map((s, i) => [s.file, encodeSolidPng(960, 540, COLOURS[i])])
  deck(
    PICTURE,
    { name: 'Pictures', source: 'folder', playback: 'images', slides: slides(3) },
    pngs(3)
  )
  deck(PDF, { name: 'PDF', source: 'pdf', playback: 'vector', slides: slides(1) }, [
    ...pngs(1),
    ['source.pdf', path.join(here, '..', 'fixtures', 'sample.pdf')]
  ])
  deck(
    VIDEO,
    {
      name: 'Film',
      source: 'media',
      slides: [{ file: '001.png', notes: '', video: '001.mp4', duration: 120 }]
    },
    [...pngs(1), ['001.mp4', clip]]
  )
  deck(
    PPT,
    {
      name: 'Show',
      source: 'pptx',
      playback: 'native',
      slides: [
        { file: '001.png', notes: '', clicks: 3 },
        { file: '002.png', notes: '' }
      ]
    },
    [
      ['001.png', encodeSolidPng(960, 540, PPT_COLOURS[0])],
      ['002.png', encodeSolidPng(960, 540, PPT_COLOURS[1])],
      ['original.pptx', Buffer.from('v1')],
      ['source.pptx', Buffer.from('v1')]
    ]
  )
  fs.writeFileSync(
    path.join(dir, 'events.json'),
    JSON.stringify([{ id: EVENT, name: 'Crash', deckIds: [PICTURE, PDF, VIDEO, PPT] }])
  )
  return dir
}

const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
const DISPLAYS = JSON.stringify([
  { id: 1, label: 'Display 1', width: 1920, height: 1080, primary: true, bounds },
  {
    id: 2,
    label: 'Display 2',
    width: 1920,
    height: 1080,
    primary: false,
    bounds: { ...bounds, x: 1920 }
  }
])

function processes() {
  const query =
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; ' +
    'parent=$_.ParentProcessId; name=$_.Name; exe=$_.ExecutablePath } } | ConvertTo-Json -Compress'
  // The query fails now and then on a busy runner, so it is asked again.
  let r
  for (let n = 0; n < 3; n++) {
    r = spawnSync('powershell', ['-NoProfile', '-Command', query], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
    if (r.status === 0) return JSON.parse(r.stdout)
  }
  throw new Error(`process list: exit ${r.status} ${r.error?.message ?? r.stderr}`)
}
const apps = () =>
  processes()
    .filter((p) => p.exe && p.exe.toLowerCase() === bin.toLowerCase())
    .map((p) => p.pid)
const taskkill = (pid, tree) =>
  spawnSync('taskkill', ['/PID', String(pid), '/F', ...(tree ? ['/T'] : [])])
const endMine = () => apps().forEach((pid) => taskkill(pid, true))

/** Waits for the fake helper to have the web page, then gives it its first frame. */
async function pageReady(run, id) {
  const base = () => `http://127.0.0.1:${run.port}`
  const status = async () => {
    const debug = await fetch(`${base()}/e2e/web`).then((r) => r.json())
    return debug?.[id]?.status
  }
  // A restarted app's output asks for the page's picture by itself, so it may be ready already.
  await until('the web page to open', async () => ['loading', 'ready'].includes(await status()))
  await fetch(`${base()}/e2e/web-frame`, { method: 'POST', body: JSON.stringify({ deckId: id }) })
  await until('the web page to be ready', async () => (await status()) === 'ready')
}

/** Kills the browser process of the app `pid`, once it has one. */
async function killBrowser(pid) {
  const browser = await until(`a browser process of ${pid}`, () =>
    processes().find((p) => p.parent === pid && /^msedgewebview2/i.test(p.name))
  )
  taskkill(browser.pid)
  return Date.now()
}

/** Samples which of this app's windows are on the second display, until `stop()`. */
function watchOutput() {
  const child = spawn(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(here, 'driver', 'output-watch.ps1'),
      '-Exe',
      bin
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  let text = ''
  child.stdout.on('data', (d) => (text += d))
  return {
    ready: () => until('the window watcher', () => text.includes('\n'), 30_000),
    async stop() {
      child.stdin.end()
      await new Promise((r) => child.once('exit', r))
      return text
        .trim()
        .split(/\r?\n/)
        .map((l) => {
          const [at, ...seen] = l.split(' ')
          return { at: Number(at), seen: seen.join(' ').split(',').filter(Boolean) }
        })
    }
  }
}

async function launch(data, env = {}) {
  const notices = path.join(data, '..', `${path.basename(data)}.notices.txt`)
  const app = await launchApp({
    backend: 'tauri',
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(root, 'dump-')),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_TOUR: '1',
      PPT_SKIP_HOME: '1',
      BRIDGECAST_E2E_DISPLAYS: DISPLAYS,
      BRIDGECAST_E2E_NOTICE_LOG: notices,
      ...env
    }
  })
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await app.setFakeDisplays(JSON.parse(DISPLAYS))
  await sleep(500)
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 2 }))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Crash OMT' }))
  await win.evaluate(() => window.api.setNdi({ enabled: true, name: 'Crash NDI' }))
  await until('HDMI showing', () =>
    win.evaluate(async () => (await window.api.getHdmiStatus()).state === 'showing')
  )
  const run = { app, win, notices, pid: app.raw.child.pid, port: app.raw.ctrlPort }
  // A restarted app writes to the same pipe: this is how the test reaches the newest one.
  app.raw.child.stdout.on('data', (d) => {
    const m = /BRIDGECAST_TAURI_CONTROL_PORT=(\d+)/.exec(String(d))
    if (m) run.port = Number(m[1])
  })
  return run
}

const dispatch = (win, ...actions) =>
  win.evaluate(async (list) => {
    for (const a of list) await window.api.dispatch(a)
  }, actions)
const session = (win) => win.evaluate(() => window.api.getSession())

/** The console and output pages of the app that now owns the debug port. */
async function connect(port) {
  return until(
    'the pages of the new app',
    async () => {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
      if (!browser) return null
      const pages = browser.contexts()[0]?.pages() ?? []
      const win = pages.find(
        (p) => p.url().includes('index.html') && !/#\/(output|prepare)/.test(p.url())
      )
      const output = pages.find(
        (p) => p.url().includes('#/output') && !p.url().includes('role=omt')
      )
      if (win && output) return { browser, win, output }
      await browser.close().catch(() => undefined)
      return null
    },
    60_000
  )
}

/** Kills the browser under `run` and returns the app that came back, with the times. */
async function crash(run, pid = run.pid) {
  const watch = watchOutput()
  await watch.ready()
  const before = new Set(apps())
  const killed = await killBrowser(pid)
  const next = await until('the app to start again', () => apps().find((p) => !before.has(p)))
  const pages = await connect(run.app.raw.cdpPort)
  await until('HDMI showing again', () =>
    pages.win
      .evaluate(async () => (await window.api.getHdmiStatus()).state === 'showing')
      .catch(() => false)
  )
  const back = Date.now()
  await until('the old app to leave', () => !apps().includes(pid))
  await sleep(500)
  const samples = (await watch.stop()).filter((s) => s.at >= killed)
  let uncovered = 0
  let since = null
  for (const s of samples) {
    if (s.seen.length === 0) since ??= s.at
    else if (since !== null) {
      uncovered = Math.max(uncovered, s.at - since)
      since = null
    }
  }
  if (since !== null) uncovered = Math.max(uncovered, samples.at(-1).at - since)
  const covered = samples.some((s) => s.seen.includes('Bridgecast recovery'))
  console.log(
    `time - back on air after ${back - killed} ms; second display uncovered for ${uncovered} ms; ` +
      `${samples.length} samples`
  )
  return { ...pages, pid: next, uncovered, covered, samples: samples.length }
}

const pixel = async (page) => {
  const png = await page.screenshot({ type: 'png' })
  const s = samplePngBuffer(png, [[960, 540]], 1920, 1080)
  return s.px[0].slice(0, 3)
}
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12)

/** One show, one crash: what is on air must be the same after it. */
async function scenario(name, prepare, extra, env) {
  console.log(`# ${name}`)
  const run = await launch(seed(), env)
  try {
    await prepare(run.win, run)
    await sleep(1500)
    const was = await session(run.win)
    const next = await crash(run)
    const is = await session(next.win)
    const same = (s) =>
      JSON.stringify({
        event: s.eventId,
        deck: s.state.deckId,
        index: s.state.index,
        shown: s.state.shown && [s.state.shown.deckId, s.state.shown.file, s.state.shown.step],
        kv: s.state.kv,
        black: s.state.black,
        frozen: s.state.frozen,
        zoom: s.state.zoom
      })
    check(same(is) === same(was), `${name}: the same is on air again (${same(is)})`)
    check(
      next.covered && next.samples > 10 && next.uncovered === 0,
      `${name}: the second display is never uncovered (${next.uncovered} ms)`
    )
    check(
      await next.win
        .getByTestId('edit-error')
        .filter({ hasText: /recovered/i })
        .waitFor({ timeout: 10_000 })
        .then(
          () => true,
          () => false
        ),
      `${name}: the console says the app recovered`
    )
    const net = await next.win.evaluate(async () => [
      (await window.api.getOmtStatus()).state,
      (await window.api.getNdiStatus()).state
    ])
    check(
      net.every((s) => s === 'running'),
      `${name}: OMT and NDI run again (${net.join(', ')})`
    )
    await extra(next, was, run)
    await next.browser.close().catch(() => undefined)
    return { run, next }
  } finally {
    endMine()
    await run.app.close().catch(() => undefined)
  }
}

try {
  await scenario(
    'picture deck, frozen and zoomed',
    (win) =>
      dispatch(
        win,
        { type: 'take', deckId: PICTURE, file: '002.png' },
        { type: 'toggleFreeze' },
        { type: 'next' },
        { type: 'zoomIn' }
      ),
    async (next) => {
      const px = await pixel(next.output)
      check(near(px, COLOURS[1]), `the frozen second slide is the picture (${px})`)
    }
  )

  await scenario(
    'PDF deck with KV',
    async (win) => {
      await win.evaluate(([e, p]) => window.api.setKv(e, p), [EVENT, kvFile])
      await dispatch(win, { type: 'take', deckId: PDF, file: '001.png' }, { type: 'toggleKv' })
    },
    async (next) => {
      const px = await pixel(next.output)
      check(near(px, [220, 30, 90]), `the KV is the picture (${px})`)
      await dispatch(next.win, { type: 'toggleKv' })
      await next.output.locator('canvas').first().waitFor({ timeout: 10_000 })
      check(true, 'under it the PDF page draws again')
    }
  )

  await scenario(
    'video deck',
    (win) =>
      dispatch(
        win,
        { type: 'take', deckId: VIDEO, file: '001.png' },
        { type: 'mediaSeek', at: 40 }
      ),
    async (next, was) => {
      const media = (await session(next.win)).state.media
      const video = await until('the video', () =>
        next.output.evaluate(() => {
          const v = document.querySelector('video')
          return v && !v.paused && v.currentTime > 0 ? v.currentTime : null
        })
      )
      const played = (Date.now() - was.state.media.since) / 1000
      check(
        media.playing && video >= 41 && video <= 40 + played + 1,
        `the video goes on from where it was (${video.toFixed(1)} s, sought to 40 s, ${played.toFixed(1)} s ago)`
      )
    }
  )

  let web = null
  await scenario(
    'web deck',
    async (win, run) => {
      web = await win.evaluate(
        (e) => window.api.addWebDeck(e, 'https://example.invalid/start'),
        EVENT
      )
      await pageReady(run, web.id)
      await dispatch(win, { type: 'take', deckId: web.id, file: '001.png' })
    },
    async (next, was, run) => {
      const held = async () =>
        (await next.output.locator('.stream-layer[data-poster=true]').count()) === 1 &&
        near(await pixel(next.output), HELD)
      check((await session(next.win)).state.webHold, 'the page comes back on HOLD')
      check(await held(), `the output keeps the held picture (${await pixel(next.output)})`)
      await pageReady(run, web.id)
      await sleep(2000)
      check(
        (await session(next.win)).state.webHold && (await held()),
        'a page that has loaded again waits for the operator'
      )
      await dispatch(next.win, { type: 'resumeWeb' })
      check(!(await session(next.win)).state.webHold, 'Resume web lets it go on air')
    },
    { BRIDGECAST_E2E_WEB_SNAPSHOT: heldFile }
  )

  await scenario(
    'PowerPoint deck, frozen on a click step',
    (win) =>
      dispatch(
        win,
        { type: 'take', deckId: PPT, file: '001.png' },
        { type: 'next' },
        { type: 'next' },
        { type: 'toggleFreeze' }
      ),
    async (next) => {
      await sleep(1500)
      const px = await pixel(next.output)
      check(near(px, PPT_COLOURS[0]), `the frozen slide is the picture (${px})`)
    }
  )

  // A slow PC: the display stays covered however long the new app needs.
  await scenario(
    'a restart that takes 35 s',
    (win) => dispatch(win, { type: 'take', deckId: PICTURE, file: '001.png' }),
    async () => undefined,
    { BRIDGECAST_E2E_SLOW_RESTART_MS: '35000' }
  )

  console.log('# a normal start, and the loop guard')
  const data = seed()
  const first = await launch(data)
  try {
    await dispatch(
      first.win,
      { type: 'take', deckId: PICTURE, file: '001.png' },
      { type: 'toggleBlack' }
    )
    let pid = first.pid
    let pages = null
    for (let n = 1; n <= 3; n++) {
      pages = await crash(first, pid)
      pid = pages.pid
      const s = (await session(pages.win)).state
      check(s.black && s.shown?.file === '001.png', `restart ${n}: black over the same slide`)
      await pages.browser.close().catch(() => undefined)
    }
    const before = new Set(apps())
    await killBrowser(pid)
    await until('the app to leave', () => !apps().includes(pid))
    await sleep(3000)
    check(apps().every((p) => before.has(p)) && apps().length === 0, 'the fourth crash: no restart')
    const said = fs.existsSync(first.notices) ? fs.readFileSync(first.notices, 'utf8') : ''
    check(/will not start (again )?by itself/i.test(said), `it says what to do (${said.trim()})`)
    const log = fs.readFileSync(path.join(data, 'crash.log'), 'utf8')
    const lines = log.split('\n').filter((l) => /browser process exited/.test(l))
    check(
      lines.length === 4 && lines.every((l) => /^\d{4}-\d\d-\d\dT.*reason=\S+ exit=-?\d+/.test(l)),
      `every crash is logged with time, kind, reason and exit code (${lines.length})`
    )
    check(
      !log.includes(data) && !/001\.png|Pictures|Crash OMT/.test(log),
      'the log has no file or show data'
    )
  } finally {
    endMine()
    await first.app.close().catch(() => undefined)
  }

  // The operator starts the app again after all that: nothing comes back on air.
  const again = await launch(data)
  try {
    const s = (await session(again.win)).state
    check(s.shown === null && !s.black && !s.kv, 'a normal start stays off air')
  } finally {
    await again.app.close().catch(() => undefined)
  }
} catch (e) {
  check(false, String(e.message ?? e).split('\n')[0])
} finally {
  endMine()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
console.log(`CRASH: ${failed} FAIL`)
process.exit(failed ? 1 : 0)
