// The short test on the owner's PC: what GitHub cannot show (real files, real PowerPoint, the real
// second display), the normal app (Electron) beside the Rust app (Tauri). Run it through run.ps1,
// which can stop it. Writes result.md after every point, so a stopped run still leaves one.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { launchApp } from '../driver/index.mjs'
import { decodePng, encodePng, encodeSolidPng } from '../driver/png.mjs'
import { sleep } from '../frames.mjs'
import {
  arg,
  diffImages,
  importFile,
  newEvent,
  pixelDistance,
  showOnOutput,
  strayApps,
  table
} from '../compare-lib.mjs'
import { carried, changedFiles, hashes, removeWhenFree } from '../compare-move.mjs'
import { deckSlides, follows } from './follows.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const flag = (name) => process.argv.includes(`--${name}`)
const dry = flag('dry')
const normalStart = !flag('no-normal-start')
// `--only=3,6`: just those points, to repeat what failed.
const only = arg('only')?.split(',').map(Number)
const out = path.resolve(arg('out') ?? path.dirname(root))
const work = path.join(out, 'work')
const media = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const fixture = (f) => path.join(root, 'fixtures', f)
const MEDIA = dry
  ? { deck: null, pdf: fixture('sample.pdf'), picture: fixture('journey/kv.jpg') }
  : {
      deck: path.join(media, 'PPT test.pptx'),
      pdf: path.join(media, 'PDF test.pdf'),
      picture: path.join(media, 'KV test.jpg')
    }
const YOUTUBE = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'
const OLD = path.join(process.env.APPDATA ?? '', 'bridgecast')
const HDMI = 'Bridgecast HDMI'
const APPS = ['electron', 'tauri']
const NAMES = { electron: 'normal', tauri: 'Rust', both: 'both' }
// A part that would pass this is not started; run.ps1 ends everything at 20.
const LIMIT_MINUTES = 19
const began = Date.now()
const startedAt = new Date().toISOString()
const minutes = () => (Date.now() - began) / 60_000

// ---------- results

const results = []
const extra = []
let onScreenMinutes = 0
function report(point, app, what, ok, note = '') {
  results.push({ point, app, what, ok, note })
  const word = ok === null ? 'NOT TESTED' : ok === 'control' ? 'control' : ok ? 'pass' : 'FAIL'
  console.log(`${word} - [${point}] ${NAMES[app]}: ${what}${note ? ` (${note})` : ''}`)
  writeResult()
}
function writeResult() {
  const rows = results.map((r) => [
    r.point,
    NAMES[r.app],
    r.what,
    r.ok === null ? 'not tested' : r.ok === 'control' ? 'control' : r.ok ? 'pass' : '**FAIL**',
    r.note.replaceAll('|', '/')
  ])
  const failed = results.filter((r) => r.ok === false).length
  fs.writeFileSync(
    path.join(out, 'result.md'),
    [
      `# Short test, ${startedAt}${dry ? ' (dry run)' : ''}`,
      `${minutes().toFixed(1)} minutes so far, ${onScreenMinutes.toFixed(1)} of them with windows on screen. ${failed} failed, ${results.filter((r) => r.ok === null).length} not tested.`,
      table(['point', 'app', 'what', 'result', 'note'], rows),
      ...extra
    ].join('\n\n') + '\n'
  )
}

/**
 * For what a dry run cannot have (PowerPoint, a second display, this PC's graphics): the steps run
 * on a stand-in, so the point reads "not tested" and the note says how the stand-in went.
 */
const needs = (missing) =>
  !dry
    ? report
    : (point, app, what, ok, note = '') => {
        const word = ok === null ? '' : ok ? 'ok' : 'NOT ok'
        const ran = [word, note].filter(Boolean).join(', ')
        report(point, app, what, null, `${missing}${ran && `; on a stand-in: ${ran}`}`)
      }
const onPowerPoint = needs('no PowerPoint here')
const onSecondDisplay = needs('no second display here')
const onThisPc = needs('not the PC it is meant for')

// ---------- Windows: monitors, windows, screen pixels, speaker level

function startProbe() {
  const child = spawn(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'probe.ps1')],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const waiting = []
  readline.createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.(line))
  child.on('exit', () => waiting.splice(0).forEach((done) => done('{"ok":false,"error":"gone"}')))
  const ask = (cmd, more = {}) =>
    new Promise((resolve, reject) => {
      waiting.push((line) => {
        const a = JSON.parse(line)
        if (a.ok) resolve(a.value)
        else reject(new Error(`probe ${cmd}: ${a.error}`))
      })
      child.stdin.write(`${JSON.stringify({ cmd, ...more })}\n`)
    })
  return { ask, stop: () => child.stdin.end() }
}
let probe

const processNames = () => spawnSync('tasklist', ['/NH'], { encoding: 'utf8' }).stdout.toLowerCase()
const pptOpen = () => processNames().includes('powerpnt.exe')

// ---------- preflight: opens nothing

let powerPointVersion = null
async function preflight() {
  const need = {
    'normal app build': path.join(root, 'out/main/index.js'),
    'Rust app build': path.join(root, 'bridgecast-tauri.exe'),
    'PowerPoint helper': path.join(root, 'native/ppt-bridge/bin/Release/net48/ppt-bridge.exe'),
    'web page helper': path.join(root, 'native/web-bridge/bin/Release/net48/web-bridge.exe'),
    Electron: path.join(root, 'node_modules/electron/dist/electron.exe'),
    'large PDF': MEDIA.pdf,
    picture: MEDIA.picture,
    ...(MEDIA.deck && { 'PowerPoint deck': MEDIA.deck }),
    'deck with animations': fixture('sample-anim.pptx')
  }
  const missing = Object.entries(need).filter(([, file]) => !fs.existsSync(file))
  for (const [what, file] of Object.entries(need)) {
    const size = fs.existsSync(file) ? `${(fs.statSync(file).size / 1e6).toFixed(1)} MB` : 'MISSING'
    console.log(`${what}: ${size}  ${file}`)
  }
  const monitors = await probe.ask('monitors')
  for (const m of monitors) {
    console.log(
      `display ${m.w}x${m.h} at ${m.x},${m.y}, ${m.scale}%${m.primary ? ', primary' : ''}`
    )
  }
  if (monitors.length < 2)
    console.log('NOTE: no second display: the output part will not be tested')
  let version = null
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    const exe = path.join(base ?? '', 'Microsoft Office/root/Office16/POWERPNT.EXE')
    if (!fs.existsSync(exe)) continue
    version = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`],
      { encoding: 'utf8' }
    ).stdout.trim()
  }
  console.log(`PowerPoint: ${version ?? 'NOT FOUND'}`)
  powerPointVersion = version
  const studio = path.join(
    process.env.ProgramFiles ?? '',
    'NDI/NDI 6 Tools/Studio Monitor/Application.Network.StudioMonitor.x64.exe'
  )
  console.log(`NDI Studio Monitor: ${fs.existsSync(studio) ? 'present' : 'not installed'}`)
  console.log('OMT / NDI test receiver in this repo: none')
  if (fs.existsSync(OLD)) console.log(`old data to copy from: ${OLD}`)
  console.log(`free memory: ${(os.freemem() / 2 ** 30).toFixed(1)} GB`)
  const blockers = []
  if (pptOpen()) blockers.push('PowerPoint is open: close it')
  if (/bridgecast/.test(processNames())) blockers.push('Bridgecast is open: close it')
  if (!dry && version === null) blockers.push('PowerPoint was not found')
  if (missing.length) blockers.push(`missing: ${missing.map(([what]) => what).join(', ')}`)
  // Point 2 ends itself under 3 GB free (guardMemory): the apps need room above that.
  if (os.freemem() < 5 * 2 ** 30) blockers.push('less than 5 GB of memory free')
  for (const b of blockers) console.log(`CANNOT START: ${b}`)
  return { monitors, blockers }
}

// ---------- starting an app

const startedPowerPoint = []
let launches = 0
/**
 * One app on its own data folder. Always under PPT_OUTPUT_DUMP: the app then claims no key of the
 * PC and sends nothing to OMT or NDI. `quiet` keeps every window off screen and mutes it.
 */
async function withApp(backend, { data, quiet = true, env = {} }, use) {
  const app = await launchApp({
    backend,
    quiet,
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(work, 'dump-')),
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: '',
      ...env
    }
  })
  // What the app says on its console, kept for when something fails.
  const child = backend === 'tauri' ? app.raw.child : app.raw.process()
  const log = path.join(logs(), `app-${backend}-${++launches}.log`)
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk) => fs.appendFileSync(log, chunk))
  }
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    return await use(app, win)
  } finally {
    await app.close().catch(() => undefined)
    await sleep(2000)
    strayApps()
    const left = await probe.ask('endPowerPoint', { since: startedAt })
    if (left.length) startedPowerPoint.push(...left)
  }
}
const dataDir = (name) => fs.mkdtempSync(path.join(work, `${name}-`))
function folder(name) {
  const dir = path.join(work, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const logs = () => folder('logs')
const pictureFolder = () => folder('pictures')
const oneLine = (e) => String(e?.message ?? e).replace(/\s+/g, ' ')

async function until(read, what, seconds = 60) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > end) throw new Error(`no ${what} after ${seconds} s`)
    await sleep(200)
  }
}

async function newEventWith(win, files) {
  // Through the console: a file given to the page goes to the event the console shows.
  const name = `Short test ${Date.now().toString(36)}`
  await newEvent(win, name)
  const event = await win.evaluate(
    async (n) => (await window.api.listEvents()).find((e) => e.name === n),
    name
  )
  const list = () => win.evaluate((id) => window.api.listDecks(id), event.id)
  for (const file of files) await importInto(win, list, file)
  return { event, decks: await list(), list }
}

/** Imports one file and gives back its deck. */
async function importInto(win, list, file) {
  const seen = new Set((await list()).map((d) => d.id))
  const added = async () => (await list()).find((d) => !seen.has(d.id) && d.slides.length)
  await importFile(win, path.resolve(file), added)
  return added()
}

const dispatch = (win, action) => win.evaluate((a) => window.api.dispatch(a), action)
const session = async (win) => (await win.evaluate(() => window.api.getSession())).state
const patchAudio = (win, patch) => win.evaluate((p) => window.api.patchAudio(p), patch)

// ---------- what one app plays

const appPid = async (app) =>
  app.backend === 'tauri' ? app.raw.child.pid : app.raw.evaluate(() => process.pid)

/**
 * The loudest level of this app's own audio sessions during `ms`, read as web-sound.mjs does, so
 * other sounds on the PC do not count: the web page, any second copy the app itself plays, and
 * PowerPoint. Null without a speaker.
 */
async function appSound(app, ms = 2000) {
  const run = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(root, 'e2e/audio-sessions.ps1'),
      '-Root',
      String(await appPid(app)),
      '-Ms',
      String(ms)
    ],
    { encoding: 'utf8' }
  )
  if (run.status !== 0) return null
  const rows = JSON.parse(run.stdout)
  const level = (keep) =>
    Math.max(0, ...rows.filter((r) => keep(r) && !r.muted).map((r) => r.peak * r.volume))
  return {
    page: level((r) => r.helper && r.name === 'msedgewebview2'),
    copy: level((r) => !r.helper && r.name !== 'web-bridge' && r.name !== 'POWERPNT'),
    powerpoint: level((r) => r.name === 'POWERPNT')
  }
}

// ---------- frames per second that reach the output

async function framesPerSecond(app, ms = 6000, keep = () => {}) {
  const url = await app.evalInWindow(
    HDMI,
    `document.querySelector('.stream-layer img[src^="http://127.0.0.1"]')?.src ?? null`
  )
  if (!url) {
    // The normal app: a <video>, which tells each new frame.
    return app.evalInWindow(
      HDMI,
      `new Promise((done) => {
        const video = [...document.querySelectorAll('.stream-layer video')].at(-1)
        if (!video) return done(null)
        let n = 0
        const next = () => { n++; video.requestVideoFrameCallback(next) }
        video.requestVideoFrameCallback(next)
        setTimeout(() => done((n * 1000) / ${ms}), ${ms})
      })`
    )
  }
  // The Rust app: a stream of JPEG pictures. Count those that differ from the one before.
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), ms)
  let held = Buffer.alloc(0)
  let last = ''
  let count = 0
  let latest = null
  const JPEG = Buffer.from([0xff, 0xd8])
  try {
    const response = await fetch(url, { signal: stop.signal })
    for await (const chunk of response.body) {
      held = Buffer.concat([held, chunk])
      for (let end; (end = held.indexOf('--frame', 7)) >= 0; held = held.subarray(end)) {
        const hash = createHash('sha1').update(held.subarray(0, end)).digest('hex')
        if (hash !== last) {
          count++
          latest = Buffer.from(held.subarray(held.indexOf(JPEG), end))
          if (count === 1) keep('first', latest)
        }
        last = hash
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') throw e
  } finally {
    clearTimeout(timer)
  }
  if (latest) keep('last', latest)
  return (count * 1000) / ms
}

// ---------- a local web page that moves and sounds

function toneWav(seconds = 2, rate = 48_000) {
  const samples = seconds * rate
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  for (const [at, value] of [
    [16, 16],
    [24, rate],
    [28, rate * 2],
    [40, samples * 2]
  ])
    wav.writeUInt32LE(value, at)
  for (const [at, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16]
  ])
    wav.writeUInt16LE(value, at)
  wav.write('data', 36)
  for (let i = 0; i < samples; i++) {
    wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2)
  }
  return wav
}

const PAGE = `<!doctype html><title>moving</title><body style="margin:0;background:#123">
<canvas width="1280" height="720" style="width:100vw;height:100vh"></canvas>SOUND<script>
const g = document.querySelector('canvas').getContext('2d')
let n = 0
const draw = () => {
  g.fillStyle = '#123'; g.fillRect(0, 0, 1280, 720)
  g.fillStyle = '#fc0'; g.fillRect((n++ * 7) % 1180, 200, 100, 300)
  requestAnimationFrame(draw)
}
draw()
</script>`

async function localPages() {
  const wav = toneWav()
  const server = http.createServer((req, res) => {
    if (req.url === '/tone.wav') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(wav)
    } else {
      const sound = req.url === '/sound' ? '<audio autoplay loop src="/tone.wav"></audio>' : ''
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE.replace('SOUND', sound))
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}

/**
 * `offScreen`: an output off the screen gets no captured picture, so nothing tells the app the page
 * is there; the test says it, as web-sound.mjs does. Never in the block with windows on screen.
 */
async function takeWeb(app, win, eventId, url, name, { offScreen }) {
  const deck = await win.evaluate(
    ([e, u, n]) => window.api.addWebDeck(e, u, n),
    [eventId, url, name]
  )
  await until(
    async () => {
      if (offScreen) await app.webFrame(deck.id)
      return win.evaluate(
        async (id) =>
          Object.values(await window.api.webStatuses()).some(
            (s) => s.deckId === id && s.status === 'ready'
          ),
        deck.id
      )
    },
    `ready page ${name}`,
    30
  )
  await dispatch(win, { type: 'selectDeck', deckId: deck.id })
  if ((await session(win)).shown?.web?.deckId !== deck.id) await dispatch(win, { type: 'take' })
  return deck
}

// ---------- point 3 and 4: the second display, a web page, YouTube

async function display(monitors) {
  // GitHub has one screen, and the app refuses its main screen as output: the dry run uses a
  // pretend display beside it and reads the output page instead of the screen.
  const second = dry ? { primary: false } : monitors.find((m) => !m.primary)
  const why = !normalStart ? 'the run was asked without normal starts' : 'no second display'
  if (!normalStart || !second) {
    for (const what of ['output fills the second display', 'web page with sound and YouTube']) {
      report(3, 'both', what, null, why)
    }
    return
  }
  const pages = await localPages()
  const magenta = path.join(work, 'magenta.png')
  fs.writeFileSync(magenta, encodeSolidPng(1920, 1080, [255, 0, 255]))
  const pictures = pictureFolder()
  try {
    for (const backend of APPS) {
      const check = (what, ok, note) => report(3, backend, what, ok, note)
      const onDisplay = (what, ok, note) => onSecondDisplay(3, backend, what, ok, note)
      try {
        await withApp(
          backend,
          { data: dataDir(`display-${backend}`), quiet: false, env: { PPT_WEB_REAL: '1' } },
          (app, win) =>
            displayOn(backend, app, win, { second, pages, magenta, pictures, check, onDisplay })
        )
      } catch (e) {
        check('second display part finished', false, String(e.message ?? e).split('\n')[0])
      }
    }
  } finally {
    pages.close()
  }
}

async function displayOn(
  backend,
  app,
  win,
  { second, pages, magenta, pictures, check, onDisplay }
) {
  let shots = 0
  /** The pixels of the second display, as the screen shows them (dry: of the output page). */
  const screen = async (name) => {
    const file = path.join(pictures, `${backend}-${++shots}-${name}.png`)
    if (dry) {
      const shot = await app.sampleWindowPixels(HDMI, [[1, 1]], 2, 2, { savePng: true })
      fs.writeFileSync(file, shot.png)
    } else {
      await probe.ask('shot', { x: second.x, y: second.y, w: second.w, h: second.h, file })
    }
    return decodePng(fs.readFileSync(file))
  }
  const share = (img, test) => {
    let n = 0
    for (let i = 0; i < img.data.length; i += 4) {
      if (test(img.data[i], img.data[i + 1], img.data[i + 2])) n++
    }
    return n / (img.data.length / 4)
  }
  const isMagenta = (r, g, b) => r > 240 && g < 15 && b > 240
  // A finer step than between the two apps: two slides of the test PDF differ only in a pale tint.
  const differ = (a, b) => diffImages(a, b, 8).share
  const onOutput = async () => (await probe.ask('windows')).find((w) => w.title === HDMI) ?? null

  const { event, decks } = await newEventWith(win, [fixture('sample.pdf')])
  await win.evaluate(([e, p]) => window.api.setKv(e, p), [event.id, magenta])
  await patchAudio(win, { masterVolume: 40, muted: false })
  let targetId
  if (dry) {
    const { x, y, width } = (await app.getDisplays()).primaryDisplay.bounds
    await showOnOutput(app, win)
    Object.assign(second, { x: x + width, y, w: 1920, h: 1080, scale: 100 })
    targetId = 515151
    // So that the screen capture itself runs at least once on GitHub.
    const [main] = await probe.ask('monitors')
    await probe.ask('shot', { ...main, file: path.join(pictures, `${backend}-main-screen.png`) })
  } else {
    const displays = await win.evaluate(() => window.api.listDisplays())
    targetId = displays.find((d) => !d.primary).id
  }
  const enable = (enabled) =>
    win.evaluate(
      ([on, id]) => window.api.setHdmi({ enabled: on, displayId: id }),
      [enabled, targetId]
    )
  const showing = () =>
    until(
      async () => (await win.evaluate(() => window.api.getHdmiStatus())).state === 'showing',
      'output on the display',
      20
    )
  await enable(true)
  await showing()
  await dispatch(win, { type: 'selectDeck', deckId: decks[0].id })
  await sleep(2000)

  const w = await onOutput()
  const exact =
    !!w &&
    Math.abs(w.x - second.x) <= 1 &&
    Math.abs(w.y - second.y) <= 1 &&
    Math.abs(w.w - second.w) <= 2 &&
    Math.abs(w.h - second.h) <= 2
  onDisplay(
    'output window is exactly the second display',
    exact,
    `window ${w ? `${w.w}x${w.h} at ${w.x},${w.y}` : 'none'}; display ${second.w}x${second.h} at ${second.x},${second.y}, scaling ${second.scale}%`
  )

  await dispatch(win, { type: 'toggleKv' })
  await sleep(1500)
  const kv = await screen('kv')
  const filled = share(kv, isMagenta)
  const corners = [
    [0, 0],
    [kv.width - 1, 0],
    [0, kv.height - 1],
    [kv.width - 1, kv.height - 1]
  ].every(([x, y]) => {
    const i = (y * kv.width + x) * 4
    return isMagenta(kv.data[i], kv.data[i + 1], kv.data[i + 2])
  })
  onDisplay('KV fills the whole display', filled > 0.995, `${(filled * 100).toFixed(1)}% KV colour`)
  onDisplay('square corners', corners)
  await dispatch(win, { type: 'toggleKv' })
  await dispatch(win, { type: 'toggleBlack' })
  await sleep(1500)
  const black = share(await screen('black'), (r, g, b) => r <= 8 && g <= 8 && b <= 8)
  onDisplay('Black is black on the whole display', black > 0.999, `${(black * 100).toFixed(1)}%`)
  await dispatch(win, { type: 'toggleBlack' })
  await sleep(1500)

  const first = await screen('slide')
  await dispatch(win, { type: 'toggleFreeze' })
  await dispatch(win, { type: 'next' })
  await sleep(1500)
  const frozen = differ(first, await screen('frozen'))
  // Unfreezing keeps the held slide (AC-004.4); the next Next goes on from it.
  await dispatch(win, { type: 'toggleFreeze' })
  await sleep(1500)
  const held = differ(first, await screen('released'))
  await dispatch(win, { type: 'next' })
  await sleep(1500)
  const went = differ(first, await screen('after-next'))
  onDisplay(
    'Freeze holds the picture, and the show goes on after it',
    frozen < 0.001 && held < 0.001 && went > 0.01,
    `changed while frozen ${(frozen * 100).toFixed(1)}%, unfrozen ${(held * 100).toFixed(1)}%, after Next ${(went * 100).toFixed(1)}%`
  )

  await enable(false)
  await sleep(1500)
  const gone = !(await onOutput())
  await enable(true)
  await showing()
  await sleep(2000)
  const back = await onOutput()
  onDisplay(
    'output off, then on again',
    gone && !!back && Math.abs(back.x - second.x) <= 1 && Math.abs(back.w - second.w) <= 2,
    `off: ${gone ? 'window gone' : 'window still there'}; on: ${back ? 'back on the display' : 'missing'}`
  )

  // ---- the web page: frames, sound, Mute, volume
  await takeWeb(app, win, event.id, `${pages.url}/sound`, 'Tone', { offScreen: dry })
  await sleep(4000)
  const a = await screen('web-a')
  await sleep(700)
  const moving = differ(a, await screen('web-b'))
  onDisplay(
    'web page is on the display and moves',
    moving > 0.005,
    `${(moving * 100).toFixed(1)}% changed`
  )
  // Point 2, counted here: only an output on a screen gets live pictures for certain. The page
  // draws 60 a second; under 20 would look broken.
  const fps = await framesPerSecond(app)
  onSecondDisplay(
    2,
    backend,
    'web page pictures a second on the display',
    fps === null ? null : fps > 20,
    fps === null ? 'not counted' : fps.toFixed(1)
  )
  // A level is read two seconds after a change, as web-sound.mjs does.
  const settled = async (ms) => {
    await sleep(2000)
    return appSound(app, ms)
  }
  const at40 = await appSound(app)
  if (!at40) {
    check('web sound, Mute and volume', null, 'this PC has no speaker')
  } else {
    await patchAudio(win, { masterVolume: 10 })
    const at10 = await settled()
    await patchAudio(win, { muted: true })
    const muted = await settled()
    await patchAudio(win, { muted: false, masterVolume: 15 })
    const heard = at40.page > 0.005
    const when = (ok) => (heard ? ok : null)
    check('web page is heard', heard, `level ${at40.page.toFixed(3)}`)
    check('heard once (no second copy)', when(at40.copy < 0.001), `copy ${at40.copy.toFixed(3)}`)
    check(
      'volume follows',
      when(at10.page > 0 && at10.page < at40.page * 0.6),
      `40%: ${at40.page.toFixed(3)}, 10%: ${at10.page.toFixed(3)}`
    )
    check(
      'Mute silences it',
      when(muted.page < 0.001 && muted.copy < 0.001),
      `page ${muted.page.toFixed(3)}, copy ${muted.copy.toFixed(3)}`
    )
  }

  // ---- YouTube (point 4: it can be heard only in a normal start, so it is in this block)
  const youTube = needs('YouTube asks GitHub machines to sign in')
  await patchAudio(win, { masterVolume: 15, muted: false })
  try {
    await takeWeb(app, win, event.id, YOUTUBE, 'YouTube', { offScreen: dry })
    await sleep(8000)
    const one = await screen('youtube-a')
    await sleep(1500)
    const moves = differ(one, await screen('youtube-b'))
    youTube(
      4,
      backend,
      'YouTube picture moves on the display',
      moves > 0.02,
      `${(moves * 100).toFixed(1)}% changed`
    )
    const playing = await appSound(app, 5000)
    if (!playing) {
      report(4, backend, 'YouTube sound and Mute', null, 'this PC has no speaker')
    } else {
      await patchAudio(win, { muted: true })
      const muted = await settled()
      await patchAudio(win, { muted: false })
      const heard = playing.page > 0.003
      youTube(4, backend, 'YouTube is heard', heard, `level ${playing.page.toFixed(3)}`)
      youTube(
        4,
        backend,
        'YouTube follows Mute',
        heard ? muted.page < 0.001 && muted.copy < 0.001 : null,
        `page ${muted.page.toFixed(3)}`
      )
    }
  } catch (e) {
    youTube(4, backend, 'YouTube', false, String(e.message ?? e).split('\n')[0])
  }
  await dispatch(win, { type: 'offAir' })
}

// ---------- point 1: real PowerPoint

/** One key each: the same list for both apps and both decks. */
const walk = (slides) => [
  ...Array(6).fill({ type: 'next' }),
  { type: 'prev' },
  { type: 'goto', index: slides - 2 },
  { type: 'prev' },
  'five quick Next',
  { type: 'goto', index: 0 }
]

/** Mean difference of two pictures over a 96 x 54 grid, as native-real-engine.mjs compares them. */
function apart(a, b) {
  const cells = (image) =>
    Array.from({ length: 96 * 54 }, (_, k) => {
      const x = Math.floor((((k % 96) + 0.5) * image.width) / 96)
      const y = Math.floor(((Math.floor(k / 96) + 0.5) * image.height) / 54)
      const at = (y * image.width + x) * 4
      return [image.data[at], image.data[at + 1], image.data[at + 2]]
    })
  return pixelDistance(cells(a), cells(b))
}

/** The last thing PowerPoint's export script said when it failed (log-export.ps1). */
function powerPointSaid(log) {
  const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split(/\r?\n/) : []
  return lines.findLast((l) => / exit [1-9]/.test(l))?.slice(0, 600) ?? 'nothing logged'
}

/** Eight pictures of the output about a second apart, after the click that starts the video. */
async function videoCheck(backend, app, win, { name, live, shot, keep }) {
  const seen = []
  for (let k = 0; k < 8; k++) {
    seen.push(await shot(`video-${k}`))
    await sleep(900)
  }
  const changed = seen
    .slice(1)
    .filter((image, k) => diffImages(seen[k], image).share > 0.002).length
  // The Rust app's stream, read beside the window: tells a still capture from a still window.
  const fps = await framesPerSecond(app, 6000, keep)
  const meter = await win
    .locator('[data-testid=audio-meter]')
    .first()
    .getAttribute('data-state')
    .catch(() => null)
  const route = await win.evaluate(() => window.api.slideshowAudioRoute())
  const sessions = await appSound(app)
  const heard =
    (meter !== null && meter !== 'silent' && meter !== 'muted') ||
    (sessions?.powerpoint ?? 0) > 0.001
  const stream = fps === null ? 'not counted' : `${fps.toFixed(1)} new pictures a second`
  onPowerPoint(
    1,
    backend,
    `${name}: a video on the slide plays, with sound`,
    live ? changed > 0 && heard : backend === 'tauri' ? false : null,
    `${live ? '' : 'no live picture; '}${changed} of 7 window pictures changed, stream ${stream}, app meter ${meter}, PowerPoint level ${sessions?.powerpoint.toFixed(3) ?? 'unknown'}, sound route ${route}`
  )
  return changed > 0
}

async function walkDeck(backend, app, win, { n, deck, name, data, facts }) {
  if (!dry) {
    report(1, backend, `${name} opens in real PowerPoint`, deck.playback === 'native')
    await until(
      async () =>
        (await win.evaluate(() => window.api.slideshowStatus())).decks[deck.id] === 'ready',
      'PowerPoint ready',
      60
    )
  }
  await dispatch(win, { type: 'selectDeck', deckId: deck.id })
  if ((await session(win)).shown?.deckId !== deck.id) await dispatch(win, { type: 'take' })
  await sleep(3000)
  // Live: the show's own pictures, not the still slide the output falls back to.
  const live =
    !dry &&
    (await app.evalInWindow(
      HDMI,
      `!!document.querySelector('[data-source="desktop"]:not([data-poster])')`
    ))
  const pictures = pictureFolder()
  const prefix = `ppt-${backend}-${n + 1}`
  const shot = async (label) => {
    const { png } = await app.sampleWindowPixels(HDMI, [[1, 1]], 2, 2, { savePng: true })
    fs.writeFileSync(path.join(pictures, `${prefix}-${label}.png`), png)
    return decodePng(png)
  }
  const keep = (label, jpeg) =>
    fs.writeFileSync(path.join(pictures, `${prefix}-stream-${label}.jpg`), jpeg)
  let videoDone = false
  for (const [i, action] of [null, ...walk(deck.slides.length)].entries()) {
    if (action === 'five quick Next') {
      for (let k = 0; k < 5; k++) {
        await dispatch(win, { type: 'next' })
        await sleep(120)
      }
    } else if (action) {
      await dispatch(win, action)
    }
    await sleep(1800)
    const state = await session(win)
    const key = action === null ? 'take' : typeof action === 'string' ? action : action.type
    const step = `${String(i).padStart(2, '0')}-${key.replaceAll(' ', '-')}`
    const image = await shot(step)
    await sleep(600)
    let moving = diffImages(image, await shot(`${step}-later`)).share > 0.002
    if (i === 0 && n === 0) {
      // The slide's own picture from the import: the output must look like it, live or still.
      const slide = fs.readFileSync(path.join(data, 'decks', deck.id, '001.png'))
      const off = apart(image, decodePng(slide))
      const what = `${name}: ${dry ? "the output shows the slide's picture" : "PowerPoint's live picture reaches the output"}`
      const note = `differs from the slide's picture by ${off.toFixed(1)} of 255`
      const same = off < 12
      // The normal app may draw no live pictures on an output off the screen: not proof of a fault.
      if (dry) report(1, backend, what, same, note)
      else if (live || backend === 'tauri') report(1, backend, what, live && same, note)
      else report(1, backend, what, null, 'only the still slide off screen: look at it yourself')
    }
    const index = state.shown?.index
    // The first click on a slide of the owner's deck starts its video; a dry run has no click.
    const clicked = dry ? i === 1 : deck.slides[index]?.clicks > 0 && state.shown?.step > 0
    if (n === 0 && !videoDone && clicked) {
      videoDone = true
      moving = (await videoCheck(backend, app, win, { name, live, shot, keep })) || moving
    }
    facts.push({
      deck: name,
      step: i,
      key,
      at: `slide ${(index ?? -1) + 1}, click ${state.shown?.step ?? 0}`,
      index,
      goto: action?.type === 'goto' ? action.index : null,
      black: image.data.every((v, k) => k % 4 === 3 || v < 8),
      moving,
      live,
      image
    })
  }
  // Every key against the named slide's own picture: a picture that stands still fails here.
  const wrong = follows(
    facts.filter((f) => f.deck === name),
    deckSlides(path.join(data, 'decks', deck.id))
  )
  // With no live picture the output shows the import's own slides: says nothing of PowerPoint.
  const followed = wrong.length ? false : dry || live ? true : backend === 'tauri' ? false : null
  report(
    1,
    backend,
    `${name}: after every key the output shows the slide the app names`,
    followed,
    wrong.length
      ? `${wrong.length} keys wrong, first ${wrong[0]}`
      : followed
        ? ''
        : 'no live picture, only the still slides'
  )
  facts.followed[name] = followed === true
  if (n === 0 && !videoDone) {
    onPowerPoint(
      1,
      backend,
      `${name}: a video on the slide plays, with sound`,
      false,
      'the walk never reached a click step'
    )
  }
}

async function powerpointOn(backend, app, win, { data, log }) {
  // A dry run has no PowerPoint: the second file then shows that a failed import is told with
  // PowerPoint's own words and that the other deck is still walked.
  const failing = dry && !powerPointVersion
  const files = dry
    ? [MEDIA.pdf, ...(failing ? [fixture('sample-anim.pptx')] : [])]
    : [MEDIA.deck, fixture('sample-anim.pptx')]
  const { list } = await newEventWith(win, [])
  const imported = []
  for (const [n, file] of files.entries()) {
    const base = path.basename(file)
    // A second try, as an operator would: the first failure stays in the result.
    for (const attempt of dry ? ['first'] : ['first', 'second']) {
      try {
        imported.push({ n, deck: await importInto(win, list, file) })
        break
      } catch (e) {
        const said = powerPointSaid(log)
        if (dry && n === 1) {
          const what = `${base}: a failed import is told with PowerPoint's own words`
          report(1, backend, what, / NOAPP:/.test(said), said.slice(0, 200))
        } else {
          report(1, backend, `import of ${base}, ${attempt} try`, false, `${oneLine(e)} | ${said}`)
          await sleep(5000)
        }
      }
    }
  }
  await patchAudio(win, { masterVolume: 15, muted: false })
  // PowerPoint's window follows the output's display: a real one, as an operator has it. Outside
  // every display it stops painting (27 December), so with one display it covers this screen.
  const { primary, primaryDisplay, all } = await app.getDisplays()
  await showOnOutput(app, win, all.find((d) => d.id !== primary)?.bounds ?? primaryDisplay.bounds)
  const facts = Object.assign([], { followed: {} })
  for (const { n, deck } of imported) {
    const name = dry ? 'PDF' : n === 0 ? "the owner's deck" : 'the deck with animations'
    try {
      await walkDeck(backend, app, win, { n, deck, name, data, facts })
    } catch (e) {
      report(1, backend, `${name}: every key walked`, false, oneLine(e))
    }
    const status = await win.evaluate(() => window.api.slideshowStatus()).catch(() => null)
    fs.writeFileSync(
      path.join(logs(), `steps-${backend}-${n + 1}.json`),
      JSON.stringify(
        { status, steps: facts.filter((f) => f.deck === name) },
        (key, value) => (key === 'image' ? undefined : value),
        1
      )
    )
  }
  await dispatch(win, { type: 'offAir' })
  return facts
}

async function powerpoint() {
  const facts = {}
  // The export script of this copy of the app is logged while the point runs (log-export.ps1).
  const script = path.join(root, 'scripts/export-pptx.ps1')
  const real = path.join(root, 'scripts/export-pptx.app.ps1')
  if (!fs.existsSync(real)) fs.renameSync(script, real)
  fs.copyFileSync(path.join(here, 'log-export.ps1'), script)
  try {
    for (const backend of APPS) {
      const data = dataDir(`ppt-${backend}`)
      const log = path.join(logs(), `powerpoint-${backend}.log`)
      fs.rmSync(log, { force: true })
      const env = {
        SHORT_TEST_PPT_LOG: log,
        ...(dry ? { PPT_ENGINE_FAKE: '1' } : { PPT_ENGINE_REAL: '1' })
      }
      try {
        facts[backend] = await withApp(backend, { data, env }, (app, win) =>
          powerpointOn(backend, app, win, { data, log })
        )
      } catch (e) {
        report(1, backend, 'PowerPoint part finished', false, oneLine(e))
      }
    }
  } finally {
    fs.renameSync(real, script)
  }
  const { electron, tauri } = facts
  if (dry) onPowerPoint(1, 'both', 'a video on a slide plays, with sound', null)
  if (!electron || !tauri) return
  const names = [...new Set(electron.map((f) => f.deck))]
  for (const name of names.filter((n) => tauri.some((t) => t.deck === n))) {
    const pairs = electron
      .filter((f) => f.deck === name)
      .map((f) => [f, tauri.find((t) => t.deck === name && t.step === f.step)])
      .filter(([, t]) => t)
    const where = pairs.filter(([e, t]) => e.at !== t.at)
    onPowerPoint(
      1,
      'both',
      `${name}: same slide and click after every key (${pairs.length} keys)`,
      !where.length,
      where.map(([e, t]) => `${e.key} ${e.step}: normal ${e.at}, Rust ${t.at}`).join('; ')
    )
    const jumps = pairs.flat().filter((f) => f && f.goto !== null && f.index !== f.goto)
    onPowerPoint(1, 'both', `${name}: a jump lands on the asked slide`, !jumps.length)
    const still = pairs.filter(([e, t]) => t && !e.moving && !t.moving)
    const worst = Math.max(0, ...still.map(([e, t]) => diffImages(e.image, t.image)?.share ?? 1))
    // Two outputs standing still are alike and not black: judged only where both followed.
    const followed = electron.followed[name] && tauri.followed[name]
    const unjudged = 'an output did not follow the show'
    onPowerPoint(
      1,
      'both',
      `${name}: same picture on the output (${still.length} still pictures)`,
      followed ? still.length > 0 && worst < 0.05 : null,
      followed ? `most different pair: ${(worst * 100).toFixed(1)}% of pixels` : unjudged
    )
    const black = pairs.flat().some((f) => f?.black)
    onPowerPoint(
      1,
      'both',
      `${name}: the output is never black`,
      black ? false : followed ? true : null,
      black || followed ? '' : unjudged
    )
  }
}

// ---------- point 2: slide speed

/** A picture of 25 MB: noise does not compress. */
function bigPicture(file, width = 3500, height = 2400) {
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 1
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0
    pixels[i] = seed >>> 16
  }
  fs.writeFileSync(file, encodePng(width, height, pixels, 3))
}

async function speed() {
  const big = path.join(work, 'picture-25MB.png')
  if (!fs.existsSync(big)) bigPicture(big)
  const dir = dataDir('speed')
  const run = spawnSync(
    'node',
    [
      path.join(root, 'e2e/compare-latency.mjs'),
      `--files=${[MEDIA.pdf, MEDIA.picture, big].join(path.delimiter)}`,
      `--out=${dir}`
    ],
    { stdio: 'inherit', timeout: 6 * 60_000 }
  )
  const all = path.join(dir, 'latency-all.json')
  if (!fs.existsSync(all))
    return report(2, 'both', 'slide times measured', false, `exit ${run.status}`)
  extra.push(fs.readFileSync(path.join(dir, 'latency.md'), 'utf8').replace(/^# /, '## '))
  const times = JSON.parse(fs.readFileSync(all, 'utf8'))
  report(2, 'both', 'slide times measured in both apps', run.status === 0)
  const median = (list, key) => {
    const v = list
      .map((x) => x[key])
      .filter((n) => n !== null)
      .sort((a, b) => a - b)
    return v.length ? v[Math.floor(v.length / 2)] : null
  }
  const slower = []
  const unseen = []
  for (const { name, list } of times.electron ?? []) {
    const rustList = times.tauri?.find((c) => c.name === name)?.list ?? []
    const normal = median(list, 'right')
    const rust = median(rustList, 'right')
    if ([normal, rust, median(list, 'sharp'), median(rustList, 'sharp')].includes(null)) {
      unseen.push(name)
    }
    if (normal === null || rust === null) continue
    if (rust > normal * 1.5 && rust - normal > 100) slower.push(`${name}: ${normal} to ${rust} ms`)
  }
  report(
    2,
    'both',
    'every case shows the right slide and then the sharp one',
    !!times.electron?.length && !unseen.length,
    unseen.join('; ')
  )
  // The sharp picture is timed too (the table below) but not judged: the Rust app starts to draw a
  // PDF page later on purpose (FEATURES.md AC-026.5).
  onThisPc(
    2,
    'both',
    'the Rust app is not clearly slower to the right slide (over 1.5 times and 100 ms)',
    !slower.length,
    slower.join('; ')
  )
}

// ---------- point 6: the old data

/** Never copied: caches, and the sign-ins of web pages. */
const WANTED = [
  'events.json',
  'settings.json',
  'decks',
  'kv',
  'Local Storage',
  'ls-migrated',
  'prepare-window.json'
]

const wantedHashes = (dir) => {
  const found = new Map()
  for (const entry of WANTED) {
    const full = path.join(dir, entry)
    if (!fs.existsSync(full)) continue
    if (fs.statSync(full).isDirectory()) hashes(dir, entry, found)
    else found.set(entry, createHash('sha256').update(fs.readFileSync(full)).digest('hex'))
  }
  return found
}

const countAll = (win) =>
  win.evaluate(async () => {
    const events = await window.api.listEvents()
    let decks = 0
    let slides = 0
    for (const e of events) {
      for (const d of await window.api.listDecks(e.id)) {
        decks++
        slides += d.slides.length
      }
    }
    return { events: events.length, decks, slides }
  })

async function move() {
  const old = dataDir('move-old')
  const target = path.join(dataDir('move-new'), 'data')
  const original = dry ? null : OLD
  try {
    let originalBefore
    if (original) {
      if (!fs.existsSync(original)) return report(6, 'both', 'old data found', null, original)
      originalBefore = wantedHashes(original)
      for (const entry of WANTED) {
        const from = path.join(original, entry)
        if (!fs.existsSync(from)) continue
        fs.cpSync(from, path.join(old, entry), {
          recursive: true,
          filter: (source) => path.basename(source) !== 'LOCK'
        })
      }
    }
    // The normal app adds a PowerPoint deck to the copy, and says what is in it.
    const before = await withApp('electron', { data: old }, async (app, win) => {
      await newEventWith(win, [dry ? MEDIA.pdf : MEDIA.deck])
      return countAll(win)
    })
    const oldFiles = hashes(old)
    const exe = process.env.BRIDGECAST_TAURI_BIN
    const copy = spawnSync(
      exe,
      ['--copy-from-electron', '--electron-dir', old, '--data-dir', target],
      {
        env: {
          ...process.env,
          BRIDGECAST_TAURI_QUIET: '1',
          BRIDGECAST_E2E_NOTICE_LOG: path.join(work, 'copy-notice.log')
        },
        timeout: 5 * 60_000
      }
    )
    report(6, 'tauri', 'the old data is copied', copy.status === 0, `exit ${copy.status}`)
    const newFiles = hashes(target)
    const wrong = changedFiles(oldFiles, newFiles, carried)
    const count = [...oldFiles.keys()].filter(carried).length
    report(
      6,
      'tauri',
      `every library file arrives byte for byte (${count} files)`,
      !wrong.length,
      wrong.slice(0, 5).join('; ')
    )
    const after = await withApp('tauri', { data: target }, (app, win) => countAll(win))
    report(
      6,
      'tauri',
      'same number of events, decks and slides',
      JSON.stringify(after) === JSON.stringify(before),
      `normal ${JSON.stringify(before)}, Rust ${JSON.stringify(after)}`
    )
    if (original) {
      const touched = changedFiles(originalBefore, wantedHashes(original))
      report(
        6,
        'both',
        'the original data is unchanged',
        !touched.length,
        touched.slice(0, 5).join('; ')
      )
    }
  } finally {
    // Copies of real data do not stay behind.
    for (const dir of [old, path.dirname(target)]) {
      if (!(await removeWhenFree(dir))) extra.push(`Clean-up: delete the folder ${dir} yourself.`)
    }
  }
}

// ---------- point 7: PowerPoint's picture with the windows where an operator has them

const OPERATOR = 'Bridgecast'

/** The middle of `image` in the shape `width:height`: what is left of a slide drawn into another shape. */
function inner(image, width, height) {
  const w = Math.min(image.width, Math.round((image.height * width) / height))
  const h = Math.min(image.height, Math.round((image.width * height) / width))
  return crop(image, (image.width - w) >> 1, (image.height - h) >> 1, w, h)
}

function crop(image, x, y, width, height) {
  const data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4
    data.set(image.data.subarray(from, from + width * 4), row * width * 4)
  }
  return { width, height, data }
}

/**
 * Where PowerPoint's own window then is: `display` = the output on the second display; `smaller`
 * makes the Canvas smaller than that display, so the output window stays over PowerPoint's.
 */
const PLACES = [
  { id: 'A', what: 'output on the second display, Canvas as large as it', display: true },
  {
    id: 'B',
    what: 'the same with a smaller Canvas: under the output window',
    display: true,
    smaller: true
  },
  { id: 'C', what: 'no output: under your own window' },
  { id: 'D', what: 'outside every display, as the first two runs had it', outside: true }
]

async function windowsWhereTheyAre(monitors) {
  const main = monitors.find((m) => m.primary)
  const second = monitors.find((m) => !m.primary)
  for (const backend of APPS) {
    const data = dataDir(`where-${backend}`)
    const env = dry ? { PPT_ENGINE_FAKE: '1' } : { PPT_ENGINE_REAL: '1' }
    try {
      await withApp(backend, { data, quiet: false, env }, (app, win) =>
        whereOn(backend, app, win, { data, main, second })
      )
    } catch (e) {
      report(7, backend, 'the window part finished', false, oneLine(e))
    }
  }
}

/** The monitor's picture has the app's own ring around it: that share of each side is not judged. */
const RING = 0.02

async function whereOn(backend, app, win, { data, main, second }) {
  const { list } = await newEventWith(win, [])
  // The test PDF's pages differ by one digit, too little to tell apart at the monitor's size.
  const deck = await importInto(win, list, dry ? fixture('blocks.pdf') : MEDIA.deck)
  const slides = deckSlides(path.join(data, 'decks', deck.id))
  const shape = [slides[0].image.width, slides[0].image.height]
  await probe.ask('maximize', { title: OPERATOR })
  await patchAudio(win, { masterVolume: 15, muted: false })
  const pictures = pictureFolder()

  /** The picture in the operator's Program monitor: what the app captures of PowerPoint. */
  const monitor = async () => {
    const [x, y, w, h, across] = await win.evaluate(() => {
      const b = document.querySelector('[data-testid=monitor-zoom]').getBoundingClientRect()
      return [b.x, b.y, b.width, b.height, window.innerWidth]
    })
    const { png } = await app.sampleWindowPixels(OPERATOR, [[1, 1]], 2, 2, { savePng: true })
    const full = decodePng(png)
    const k = full.width / across
    const box = [x, y, w, h].map((v) => Math.floor(v * k))
    return inner(crop(full, ...box), ...shape)
  }
  /** The second display as the audience sees it. */
  const audience = async () => {
    const file = path.join(pictures, `${backend}-where-display.png`)
    await probe.ask('shot', { x: second.x, y: second.y, w: second.w, h: second.h, file })
    return inner(decodePng(fs.readFileSync(file)), ...shape)
  }
  const keepPicture = (label, image) =>
    fs.writeFileSync(
      path.join(pictures, `${backend}-where-${label}.png`),
      encodePng(image.width, image.height, image.data)
    )

  for (const place of PLACES) {
    const name = `${place.id}, PowerPoint's window ${place.what}`
    if (place.display && !second) {
      report(7, backend, name, null, 'no second display here')
      continue
    }
    await dispatch(win, { type: 'offAir' })
    // C: PowerPoint's window as large as this screen, so the operator window can cover all of it.
    const canvas = !place.display
      ? { width: main.w, height: main.h }
      : place.smaller
        ? { width: Math.round(second.w / 3) * 2, height: Math.round(second.h / 3) * 2 }
        : { width: second.w, height: second.h }
    await win.evaluate((c) => window.api.setDefaultCanvas(c), canvas)
    let id = 515151
    if (place.outside) {
      const { id: primary, bounds } = (await app.getDisplays()).primaryDisplay
      const { width, height } = bounds
      await app.setFakeDisplays([
        { id: primary, label: 'Display 1', width, height, primary: true, bounds },
        {
          id,
          label: 'OUTSIDE',
          width: 1920,
          height: 1080,
          primary: false,
          bounds: { x: 20000, y: 0, width: 1920, height: 1080 }
        }
      ])
    } else if (place.display) {
      id = (await win.evaluate(() => window.api.listDisplays())).find((d) => !d.primary).id
    }
    const enabled = Boolean(place.display || place.outside)
    await win.evaluate(
      ([on, displayId]) => window.api.setHdmi({ enabled: on, displayId }),
      [enabled, id]
    )
    await sleep(3000)
    if (!dry) {
      await until(
        async () =>
          (await win.evaluate(() => window.api.slideshowStatus())).decks[deck.id] === 'ready',
        'PowerPoint ready',
        60
      )
    }
    await dispatch(win, { type: 'selectDeck', deckId: deck.id })
    if ((await session(win)).shown?.deckId !== deck.id) await dispatch(win, { type: 'take' })
    await probe.ask('maximize', { title: OPERATOR })
    await sleep(3000)
    const live =
      !dry &&
      (await app.evalInWindow(
        OPERATOR,
        `!!document.querySelector('[data-source="desktop"]:not([data-poster])')`
      ))

    // Dry runs have no PowerPoint window to find; the call still runs.
    const cover = place.id === 'C' ? await probe.ask('covered') : null
    const facts = []
    const seen = []
    let video = null
    const keys = [null, 'next', 'next', 'next', 'prev', 'goto']
    for (const [i, key] of keys.entries()) {
      if (key === 'goto') await dispatch(win, { type: 'goto', index: 0 })
      else if (key) await dispatch(win, { type: key })
      await sleep(1800)
      const { shown } = await session(win)
      const label = `${place.id}-${String(i).padStart(2, '0')}-${key ?? 'take'}`
      const image = await monitor()
      keepPicture(label, image)
      let moving = false
      if (video === null && slides[shown.index]?.clicks > 0 && shown.step > 0) {
        let last = image
        video = 0
        for (let k = 0; k < 8; k++) {
          await sleep(400)
          const next = await monitor()
          if (diffImages(last, next).share > 0.002) video++
          last = next
        }
        moving = video > 0
      }
      const fact = {
        step: i,
        key: key ?? 'take',
        at: `slide ${shown.index + 1}, click ${shown.step}`,
        index: shown.index,
        moving
      }
      facts.push({ ...fact, image })
      if (place.display) seen.push({ ...fact, image: await audience() })
    }
    if (cover) {
      const all = cover.found && cover.points > 0 && cover.covered === cover.points
      report(
        7,
        backend,
        `${name}: it was completely covered`,
        dry ? null : all,
        cover.found
          ? `covered at ${cover.covered} of ${cover.points} points, by ${[cover.by].flat().join(', ')}`
          : 'no PowerPoint window found'
      )
    }
    const wrong = follows(facts, slides, RING)
    const note = wrong.length
      ? `${wrong.length} of ${facts.length} keys wrong, first ${wrong[0]}`
      : ''
    const what = `${name}: the app's picture follows every key`
    if (dry) {
      // The same pictures held against the next slide have to be refused, or a pass says nothing.
      const next = facts.map((f) => ({ ...f, index: (f.index + 1) % slides.length }))
      const refused = follows(next, slides, RING).length
      report(
        7,
        backend,
        `${name}: the same pictures are refused for the next slide`,
        refused === facts.length,
        `${refused} of ${facts.length} keys refused`
      )
    }
    if (place.outside) {
      // The control: expected to stand still. It says why, and nothing about the app's quality.
      const stood = wrong.length ? `the picture did not follow: ${note}` : 'the picture followed'
      const moved = video === null ? '' : `; the video changed ${video} of 8 pictures`
      report(7, backend, what, 'control', `${stood}${moved}`)
      continue
    }
    if (dry) report(7, backend, what, !wrong.length, note)
    else report(7, backend, what, live && !wrong.length, live ? note : `no live picture; ${note}`)
    if (place.display && !dry) {
      const off = follows(seen, slides)
      report(
        7,
        backend,
        `${name}: the second display follows every key`,
        !off.length,
        off.length ? `${off.length} of ${seen.length} keys wrong, first ${off[0]}` : ''
      )
    }
    if (!dry) {
      report(
        7,
        backend,
        `${name}: the video moves`,
        video === null ? false : video > 0,
        video === null ? 'the walk reached no click' : `${video} of 8 pictures changed`
      )
    }
  }
}

// ---------- run

async function main() {
  fs.mkdirSync(work, { recursive: true })
  probe = startProbe()
  try {
    const { monitors, blockers } = await preflight()
    if (flag('check')) return blockers.length ? 1 : 0
    if (blockers.length) return 1
    // Estimated minutes: a part that would pass the limit is not started. The second display goes
    // first: it is the only part with windows on screen, and the screen guard of the quiet parts
    // must not have started yet.
    const parts = [
      [3, 'the second display, web page and YouTube', 5, () => display(monitors)],
      [1, 'PowerPoint', 6, powerpoint],
      [2, 'slide speed', 6, speed],
      [6, 'moving the old data', 3, move],
      // Only when asked for: it takes the screen over, to find where PowerPoint's picture stops.
      // Two places with one display (C and D), four with two.
      [
        7,
        "PowerPoint's picture, windows where you have them",
        monitors.length > 1 ? 6 : 3,
        () => windowsWhereTheyAre(monitors)
      ]
    ]
    for (const [point, what, estimate, run] of parts) {
      if (only ? !only.includes(point) : point === 7) continue
      if (minutes() + estimate > LIMIT_MINUTES) {
        report(point, 'both', what, null, `out of time after ${minutes().toFixed(1)} minutes`)
        continue
      }
      console.log(`\n=== point ${point}: ${what} (about ${estimate} minutes) ===`)
      // These put windows, or PowerPoint's own show, on this screen.
      const takesScreen = (point === 3 && normalStart) || point === 7 || (point === 1 && !dry)
      if (takesScreen) console.log('\n>>> Windows come up on your screen now: do not type. <<<\n')
      const from = Date.now()
      try {
        await run()
      } catch (e) {
        report(point, 'both', `${what} finished`, false, String(e.message ?? e).split('\n')[0])
      }
      const took = (Date.now() - from) / 60_000
      if (takesScreen) onScreenMinutes += took
      extra.push(`Point ${point} took ${took.toFixed(1)} minutes.`)
      if (takesScreen) {
        console.log('\n>>> The part with windows on screen is over: you may type again. <<<\n')
      }
      writeResult()
    }
    report(5, 'both', 'OMT and NDI reach a receiver on this PC', null, 'no receiver program here')
    if (startedPowerPoint.length) {
      report(
        1,
        'both',
        'no PowerPoint left behind',
        false,
        'one with a visible window was left open'
      )
    } else {
      onPowerPoint(1, 'both', 'no PowerPoint left behind', !pptOpen())
    }
    return results.some((r) => r.ok === false) ? 1 : 0
  } finally {
    probe.stop()
  }
}

const code = await main()
console.log(
  flag('check')
    ? '\nNothing was started.'
    : `\n${minutes().toFixed(1)} minutes. Report: ${path.join(out, 'result.md')}`
)
process.exit(code)
