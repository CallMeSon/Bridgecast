// Spike harness for issue #95 (PPTX through PowerPoint for the web), throwaway code.
//
// One Electron app on a virtual display, controlled through a small HTTP API on 127.0.0.1
// (ctl.js is the client). Nothing here touches the Bridgecast app (`src/`).
//
//   page window    a canvas-sized BrowserWindow (default 1920x1080 content) in its own persistent
//                  session: the Microsoft sign-in, the PowerPoint for the web page, the local selftest
//   recorder       a hidden window that tab-captures the page window the way the app captures a web
//                  deck (getMediaSourceId + chromeMediaSource 'tab'), counts frame changes, reads
//                  the sound level
//   key sender     webContents.sendInputEvent (the app's own clicker path)
//   delay          Date.now() at the key vs Date.now() at the first changed captured frame
//   Graph          graph.js (MSAL Node + fetch)
//   memory guard   exits when MemAvailable + SwapFree < 400 MB (the server rule)
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { GraphClient } = require('./graph')

const HERE = __dirname
const OUT = path.join(HERE, 'out')
const STATE = process.env.SPIKE_STATE || path.join(os.homedir(), '.cache', 'bridgecast-office-spike')
const PORT = Number(process.env.SPIKE_PORT || 9333)
const CANVAS = (process.env.SPIKE_CANVAS || '1920x1080').split('x').map(Number)
const START_URL = process.env.SPIKE_URL || 'https://login.live.com/'
const HIDDEN = process.env.SPIKE_HIDDEN === '1'
const FPS = Number(process.env.SPIKE_FPS || 30)
const MIN_FREE_MB = 400
const PARTITION = 'persist:office-spike'

fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(STATE, { recursive: true, mode: 0o700 })
app.setPath('userData', path.join(STATE, 'electron'))

const logFile = path.join(OUT, 'spike.log')
function log(...a) {
  const line = `${new Date().toISOString()} ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`
  fs.appendFileSync(logFile, line)
  process.stdout.write(line)
}

// ---- memory ------------------------------------------------------------------------------
function memInfo() {
  const m = {}
  for (const l of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
    const [k, v] = l.split(':')
    if (v) m[k] = parseInt(v, 10) / 1024
  }
  return { availMB: Math.round(m.MemAvailable), freeMB: Math.round(m.MemFree), swapFreeMB: Math.round(m.SwapFree), swapUsedMB: Math.round(m.SwapTotal - m.SwapFree) }
}
function appMemory() {
  // workingSetSize is in KB. `private` is not reported on Linux, so this over-counts shared pages.
  const metrics = app.getAppMetrics().map((p) => ({ type: p.type, name: p.name, pid: p.pid, rssMB: Math.round(p.memory.workingSetSize / 1024) }))
  return { totalRssMB: metrics.reduce((s, p) => s + p.rssMB, 0), processes: metrics }
}
setInterval(() => {
  const m = memInfo()
  if (m.availMB + m.swapFreeMB < MIN_FREE_MB) {
    log('MEMGUARD: free memory + swap below', MIN_FREE_MB, 'MB, stopping the harness', m)
    fs.writeFileSync(path.join(OUT, 'MEMGUARD-TRIPPED'), JSON.stringify({ at: new Date().toISOString(), ...m }))
    app.exit(3)
  }
}, 3000)

// ---- windows -----------------------------------------------------------------------------
let page = null
let recorder = null
let captureOn = false
let ses = null
const popups = []

const chromeUa = (ua) => ua.replace(/\s(?:Electron|bridgecast-office-web-spike)\/\S+/g, '').replace(/\s{2,}/g, ' ').trim()

function makePage() {
  ses = session.fromPartition(PARTITION)
  ses.setUserAgent(chromeUa(ses.getUserAgent()))
  // Tab capture: the recorder (file://) asks the page's session for display-capture.
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const origin = details.securityOrigin || details.requestingUrl || ''
    const ok = permission === 'fullscreen' || permission === 'clipboard-sanitized-write' || (permission === 'display-capture' && origin.startsWith('file:'))
    if (!ok) log('permission denied:', permission, origin.slice(0, 60))
    cb(ok)
  })
  ses.setPermissionCheckHandler((wc, permission) => permission === 'fullscreen' || permission === 'clipboard-sanitized-write')
  ses.on('will-download', (e, item) => {
    log('download blocked:', item.getFilename())
    e.preventDefault()
  })
  page = new BrowserWindow({
    width: CANVAS[0],
    height: CANVAS[1],
    useContentSize: true,
    enableLargerThanScreen: true,
    paintWhenInitiallyHidden: true,
    show: !HIDDEN,
    backgroundColor: '#000000',
    title: 'Bridgecast office-web spike',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false, backgroundThrottling: false, session: ses }
  })
  const wc = page.webContents
  // Same as the app's web deck page: its sound only reaches the audience through the capture.
  wc.setAudioMuted(process.env.SPIKE_UNMUTED !== '1')
  page.on('page-title-updated', (e) => e.preventDefault())
  wc.on('did-navigate', (e, url) => log('navigated', url.split('?')[0]))
  wc.on('did-fail-load', (e, code, desc, url, main) => main && code !== -3 && log('load failed', code, desc, url.split('?')[0]))
  wc.on('render-process-gone', (e, d) => log('page process gone', d))
  wc.setWindowOpenHandler((d) => {
    log('window.open', d.disposition, d.url.split('?')[0])
    popups.push(d.url.split('?')[0])
    return { action: 'allow', overrideBrowserWindowOptions: { show: true, autoHideMenuBar: true } }
  })
  wc.on('enter-html-full-screen', () => log('page requested HTML full screen'))
  // Never really full screen, like the app: the page already fills a canvas-sized viewport.
  page.on('enter-full-screen', () => page.setFullScreen(false))
  page.on('closed', () => (page = null))
}

function makeRecorder() {
  recorder = new BrowserWindow({
    show: false,
    width: 320,
    height: 180,
    paintWhenInitiallyHidden: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false }
  })
  recorder.loadFile(path.join(HERE, 'recorder.html'))
  recorder.webContents.on('console-message', (e) => log('recorder:', e.message))
}

const rec = (js) => recorder.webContents.executeJavaScript(js)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function captureStart({ audio = true } = {}) {
  if (captureOn) await captureStop()
  const sourceId = page.webContents.getMediaSourceId(recorder.webContents)
  const r = await rec(`window.rec.start(${JSON.stringify({ sourceId, width: CANVAS[0], height: CANVAS[1], fps: FPS, audio })})`)
  captureOn = true
  return r
}
async function captureStop() {
  if (!captureOn) return { stopped: false }
  await rec('window.rec.stop()')
  captureOn = false
  return { stopped: true }
}

// ---- keys --------------------------------------------------------------------------------
const CHAR_KEYS = { Space: ' ' }
function pressKey(key) {
  const wc = page.webContents
  wc.focus()
  const ev = { keyCode: key }
  wc.sendInputEvent({ type: 'keyDown', ...ev })
  if (CHAR_KEYS[key] || key.length === 1) wc.sendInputEvent({ type: 'char', keyCode: CHAR_KEYS[key] ?? key })
  wc.sendInputEvent({ type: 'keyUp', ...ev })
}

// ---- delay -------------------------------------------------------------------------------
async function waitQuiet(quietMs, maxMs) {
  const t0 = Date.now()
  while (Date.now() - t0 < maxMs) {
    const last = await rec('window.rec.lastChange()')
    if (Date.now() - last >= quietMs) return true
    await sleep(50)
  }
  return false
}

async function measure({ presses = 20, key = 'Right', resetKey = 'Home', resetEvery = 0, quietMs = 1200, maxSettleMs = 5000, timeoutMs = 4000 } = {}) {
  if (!captureOn) await captureStart()
  const rows = []
  let sinceReset = 0
  for (let i = 0; i < presses; i++) {
    if (resetEvery && sinceReset >= resetEvery) {
      pressKey(resetKey)
      sinceReset = 0
      await sleep(800)
    }
    const quiet = await waitQuiet(quietMs, maxSettleMs)
    const t0 = Date.now()
    pressKey(key)
    let first = null
    while (Date.now() - t0 < timeoutMs) {
      const ch = await rec(`window.rec.changesSince(${t0})`)
      if (ch.length) {
        first = ch[0].t
        break
      }
      await sleep(15)
    }
    sinceReset++
    rows.push({ i: i + 1, quietBefore: quiet, delayMs: first === null ? null : first - t0 })
  }
  const d = rows.map((r) => r.delayMs).filter((x) => x !== null).sort((a, b) => a - b)
  const pick = (p) => (d.length ? d[Math.min(d.length - 1, Math.floor((p / 100) * d.length))] : null)
  const stats = { presses, answered: d.length, noChange: presses - d.length, minMs: d[0] ?? null, p50Ms: pick(50), p95Ms: pick(95), maxMs: d[d.length - 1] ?? null, meanMs: d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length) : null }
  fs.writeFileSync(path.join(OUT, `delay-${Date.now()}.json`), JSON.stringify({ stats, rows, mem: memInfo() }, null, 1))
  return { stats, rows }
}

// ---- Graph -------------------------------------------------------------------------------
let graph = null
const getGraph = () => (graph ??= new GraphClient({ getPageWindow: () => page, ses, log }))

// ---- commands ----------------------------------------------------------------------------
const commands = {
  async status() {
    const wc = page.webContents
    let rs = null
    if (captureOn) rs = await rec('window.rec.stats()')
    return { url: wc.getURL().split('?')[0], title: wc.getTitle(), loading: wc.isLoading(), contentSize: page.getContentSize(), muted: wc.isAudioMuted(), capture: rs, popups, mem: memInfo(), app: appMemory(), session: process.env.XDG_SESSION_TYPE || 'virtual X11 (Xvnc)', electron: process.versions.electron, chrome: process.versions.chrome }
  },
  async mem() {
    return { sys: memInfo(), app: appMemory() }
  },
  async open({ url }) {
    page.webContents.loadURL(url).catch((e) => log('loadURL', e.message))
    return { opening: url.split('?')[0] }
  },
  async selftest_page() {
    await page.webContents.loadFile(path.join(HERE, 'selftest.html'))
    return { ok: true }
  },
  async key({ key = 'Right', count = 1, gapMs = 400 }) {
    for (let i = 0; i < Number(count); i++) {
      pressKey(key)
      if (i < count - 1) await sleep(Number(gapMs))
    }
    return { sent: `${key} x${count}` }
  },
  async shot({ name = 'page' }) {
    const img = await page.webContents.capturePage()
    const f = path.join(OUT, `${name}.png`)
    fs.writeFileSync(f, img.toPNG())
    return { file: f, size: img.getSize() }
  },
  async capture_start(a) {
    return captureStart({ audio: a.audio !== 'false' })
  },
  async capture_stop() {
    return captureStop()
  },
  async frame({ name = 'captured' }) {
    const url = await rec('window.rec.frame()')
    const f = path.join(OUT, `${name}.png`)
    fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'))
    return { file: f, captured: await rec('window.rec.stats().size') }
  },
  async sound({ seconds = 3 }) {
    if (!captureOn) await captureStart()
    return rec(`window.rec.soundWindow(${Number(seconds) * 1000})`)
  },
  async measure(a) {
    const num = (k, d) => (a[k] === undefined ? d : Number(a[k]))
    return measure({ presses: num('presses', 20), key: a.key ?? 'Right', resetKey: a.resetKey ?? 'Home', resetEvery: num('resetEvery', 0), quietMs: num('quietMs', 1200), maxSettleMs: num('maxSettleMs', 5000), timeoutMs: num('timeoutMs', 4000) })
  },
  async selftest() {
    // Key sender -> page -> tab capture -> frame change + sound, on a local page (no Microsoft).
    const res = {}
    await commands.selftest_page()
    await sleep(1000)
    res.capture = await captureStart()
    await sleep(1500)
    res.silent = await rec('window.rec.soundWindow(1500)')
    pressKey('p')
    await sleep(800)
    res.sound = await rec('window.rec.soundWindow(3000)')
    pressKey('p')
    await sleep(800)
    res.frameSize = (await rec('window.rec.stats()')).size
    res.delay = (await measure({ presses: 20, key: 'Right', quietMs: 600 })).stats
    res.mem = memInfo()
    return res
  },
  async graph_login() {
    return getGraph().signIn()
  },
  async graph_drive() {
    return getGraph().drive()
  },
  async graph_list() {
    return getGraph().list()
  },
  async graph_upload({ file, name }) {
    return getGraph().upload(path.resolve(file), name)
  },
  async graph_download({ id, out = path.join(OUT, 'downloaded.bin') }) {
    return getGraph().download(id, path.resolve(out))
  },
  async graph_delete({ id }) {
    return getGraph().delete(id)
  },
  async graph_urls({ id, embed }) {
    return getGraph().candidates(id, { embed: embed === 'true' })
  },
  async quit() {
    setTimeout(() => app.exit(0), 200)
    return { bye: true }
  }
}

// ---- control server (127.0.0.1 only, shared-secret header) ---------------------------------
const tokenFile = path.join(STATE, 'ctl-token')
const token = crypto.randomBytes(16).toString('hex')
fs.writeFileSync(tokenFile, token, { mode: 0o600 })

function startServer() {
  const srv = http.createServer((req, res) => {
    if (req.headers['x-spike-token'] !== token) {
      res.writeHead(403).end('forbidden')
      return
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', async () => {
      try {
        const { cmd, args = {} } = JSON.parse(body || '{}')
        const fn = commands[cmd.replace(/-/g, '_')]
        if (!fn) throw new Error(`unknown command ${cmd}`)
        const r = await fn(args)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, result: r }))
      } catch (e) {
        log('command error:', e.message)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: e.message, code: e.code }))
      }
    })
  })
  srv.listen(PORT, '127.0.0.1', () => log('control API on 127.0.0.1:' + PORT))
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.whenReady().then(() => {
  makePage()
  makeRecorder()
  startServer()
  log('start', { electron: process.versions.electron, chrome: process.versions.chrome, canvas: CANVAS, url: START_URL, mem: memInfo() })
  page.webContents.loadURL(START_URL).catch((e) => log('loadURL', e.message))
})
app.on('window-all-closed', () => app.quit())
