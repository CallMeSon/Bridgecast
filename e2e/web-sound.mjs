// Web deck sound, measured with the real web helper (Windows, an audio device, audible): the page
// on air is heard once, at the set level, and Mute, Black, KV and the route rule it. Every test
// page plays 440 Hz at 0.1. `page` and `copy` are the peaks of the Windows audio sessions of the web
// helper's browser and of Bridgecast; `network` is the peak of the samples given to the sender.
// CI runs it on both apps (`--backend=tauri` for the Rust one) with a virtual audio device; there
// the helper gives no captured frame, so the test reports the first frame itself.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { launchApp, skipIfQuiet, waitForAnswer } from './driver/index.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helper = path.join(root, 'native/web-bridge/bin/Release/net48/web-bridge.exe')
if (process.platform !== 'win32' || !fs.existsSync(helper)) {
  console.log('skip - web-sound needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-sound measures what this PC plays')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-sound-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []

const tone = `<!doctype html><title>Tone</title><body style="background:#204080"><script>
const c = new AudioContext(), o = c.createOscillator(), g = c.createGain()
o.frequency.value = 440
g.gain.value = 0.1
o.connect(g).connect(c.destination)
o.start()
c.resume()
</script>`
/** One second of 440 Hz at 0.1, 16-bit mono. */
function wav() {
  const rate = 48000
  const b = Buffer.alloc(44 + rate * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + rate * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(rate * 2, 40)
  for (let i = 0; i < rate; i++)
    b.writeInt16LE(Math.round(3277 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2)
  return b
}

// The page's own volume, as it reads it back.
const readBacks = []
let port = 0
const pages = () => ({
  '/': tone,
  '/media': `<audio id=a loop autoplay src=/tone.wav></audio><script>
a.volume = 0.5
fetch('/volume?' + a.volume)
</script>`,
  // Another site (localhost against 127.0.0.1), so Chromium isolates the frame.
  '/frame': `<iframe allow=autoplay src="http://localhost:${port}/media"></iframe>`,
  '/routed': `<audio id=a loop src=/tone.wav></audio><script>
const c = new AudioContext()
c.createMediaElementSource(a).connect(c.destination)
a.play()
c.resume()
</script>`,
  '/detached': `<script>const a = new Audio(); a.loop = true; a.autoplay = true; a.src = '/tone.wav'</script>`
})
const server = http.createServer((req, res) => {
  const [route, query] = req.url.split('?')
  if (route === '/volume') readBacks.push(query)
  const audio = route === '/tone.wav'
  res.writeHead(200, { 'content-type': audio ? 'audio/wav' : 'text/html', connection: 'close' })
  res.end(audio ? wav() : (pages()[route] ?? ''))
})
await new Promise((r) => server.listen(0, r))
port = server.address().port
const url = `http://127.0.0.1:${port}/`

const app = await launchApp({
  env: {
    // The Rust app keeps the real helper and its sound pipe off under test without these.
    PPT_WEB_REAL: '1',
    PPT_ENGINE_REAL: '1',
    PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_OMT_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)

// The Electron app logs what its web helper did, and why it left it.
function printWebLog() {
  const log = path.join(tmp, 'data', 'web.log')
  console.log(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : 'no web.log')
}

try {
  const win = await app.firstWindow()
  // The guard reports at the end only: this says at which check an error came.
  win.on('console', (m) => {
    if (m.type() === 'error' || m.text().startsWith('IPC ')) console.log(`console: ${m.text()}`)
  })
  await win.waitForSelector('.app')
  // The tabs need 1024 px; the CI screen gives a narrower window.
  await app.setWindowSize('operator', 1280, 720)
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Web sound')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web sound' }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Web sound', fps: 30 }))

  const deck = await win.evaluate(([e, u]) => window.api.addWebDeck(e, u, 'Tone'), [eventId, url])
  const status = async () => (await app.getWebDebug())?.[deck.id]?.status
  // A slow runner can restart the helper once while it opens the first page.
  for (let i = 0; i < 300 && (await status()) !== 'ready'; i++) {
    await app.webFrame(deck.id)
    // A quick page can be left on Loading (#207, fixed in its own change): ask it again.
    if (i % 25 === 24)
      await win.evaluate((id) => window.api.reloadWeb(id).catch(() => undefined), deck.id)
    await sleep(200)
  }
  if ((await status()) !== 'ready') {
    printWebLog()
    throw new Error('the tone page never became ready')
  }

  // The app's main process: its helpers are its children.
  const appPid =
    app.backend === 'tauri' ? app.raw.child.pid : await app.raw.evaluate(() => process.pid)
  const sessions = () =>
    JSON.parse(
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(root, 'e2e/audio-sessions.ps1'),
          '-Root',
          String(appPid)
        ],
        { encoding: 'utf8' }
      )
    )
  const sent = async () => (await app.getOmtDebug())?.frames
  async function read() {
    await sleep(2000)
    const before = (await sent())?.audioBlocks ?? 0
    const rows = sessions()
    const after = await sent()
    const level = (keep) =>
      Math.max(0, ...rows.filter((r) => keep(r) && !r.muted).map((r) => r.peak * r.volume))
    return {
      // The Rust app's own windows are WebView2 too: the page is the one the web helper started.
      page: level((r) => r.helper && r.name === 'msedgewebview2'),
      // `web-bridge` itself only reads the page's sound.
      copy: level((r) => !r.helper && r.name !== 'web-bridge'),
      network: (after?.audioBlocks ?? 0) > before ? after.audioPeak : 0
    }
  }
  const is = (got, want, within = 0.1) =>
    want === 0 ? got < 0.001 : Math.abs(got - want) <= want * within
  const that = (ok, name) => {
    console.log(`${ok ? 'ok' : 'FAIL'} - ${name}`)
    if (!ok) failures.push(name)
  }
  /** `page` and `network` as wanted, and never a second copy on this PC. */
  async function check(name, page, network, within = 0.1) {
    const r = await read()
    const ok = is(r.page, page) && is(r.copy, 0) && is(r.network, network, within)
    const seen = `page ${r.page.toFixed(4)}, copy ${r.copy.toFixed(4)}, network ${r.network.toFixed(4)}`
    console.log(`${ok ? 'ok' : 'FAIL'} - ${name} (${seen})`)
    if (!ok) failures.push(name)
  }

  const master = (patch) => win.evaluate((p) => window.api.patchAudio(p), patch)
  const own = (audio) =>
    win.evaluate(([e, d, a]) => window.api.setDeckAudio(e, d, a), [eventId, deck.id, audio])
  const dispatch = (a) => win.evaluate((x) => window.api.dispatch(x), a)
  await win.evaluate(
    ([e, f]) => window.api.setKv(e, f),
    [eventId, path.join(root, 'resources/icon.png')]
  )

  await master({ route: 'local' })
  await check('a web page off air is silent', 0, 0)
  await dispatch({ type: 'selectDeck', deckId: deck.id })
  await check('route Local: the page on air is heard once', 0.1, 0)
  await master({ route: 'both' })
  await check('route Both: heard once and sent to the network', 0.1, 0.1)
  await master({ route: 'omt' })
  await check('route Network: sent to the network, still heard on this PC', 0.1, 0.1)
  await master({ route: 'both' })

  await master({ muted: true })
  await check('master Mute silences a web page', 0, 0)
  await master({ muted: false })
  await own({ volume: 100, muted: true })
  await check('deck Mute silences a web page', 0, 0)
  await own({ volume: 0, muted: false })
  await check('deck volume 0 silences a web page', 0, 0)
  await own({ volume: 100, muted: false })
  await dispatch({ type: 'toggleBlack' })
  await check('Black silences a web page', 0, 0)
  await dispatch({ type: 'toggleBlack' })
  await dispatch({ type: 'toggleKv' })
  await check('the KV silences a web page', 0, 0)
  await dispatch({ type: 'toggleKv' })
  await dispatch({ type: 'toggleFreeze' })
  await check('Freeze keeps the page sounding, once', 0.1, 0.1)
  await dispatch({ type: 'toggleFreeze' })

  await own({ volume: 10, muted: false })
  await check('deck volume 10 % plays and sends 10 %', 0.01, 0.01)
  await own({ volume: 400, muted: false })
  await check('deck volume 400 % plays at 100 % and sends 400 %', 0.1, 0.4)
  await master({ masterVolume: 50 })
  await own({ volume: 50, muted: false })
  await check('route Both at 25 % sends exactly 25 %', 0.025, 0.025, 0.02)

  // The same 25 % on other ways a page makes sound, each loaded while on air.
  const goto = async (route) => {
    await win.evaluate(([id, u]) => window.api.setWebUrl(id, u), [deck.id, url + route])
    await sleep(2000)
  }
  await goto('media')
  await check('a media element follows the level over its own volume', 0.0125, 0.0125)
  that(readBacks.at(-1) === '0.5', `the page reads its own volume back (${readBacks.at(-1)})`)
  await goto('frame')
  await check('a media element in a cross-origin frame follows the level', 0.0125, 0.0125)
  await goto('routed')
  await check('a media element routed through Web Audio is scaled once', 0.025, 0.025)
  await goto('detached')
  await check('a detached element that plays by itself follows the level', 0.025, 0.025)
  await goto('media')
  await own({ volume: 100, muted: false })
  await check('the level changes while the page plays', 0.025, 0.025)
  await goto('frame')
  await own({ volume: 20, muted: false })
  await check('the level changes inside a frame while it plays', 0.005, 0.005)
  await win.evaluate((id) => window.api.reloadWeb(id), deck.id)
  await sleep(2000)
  await check('a reload keeps the level', 0.005, 0.005)

  await goto('')
  await own({ volume: 50, muted: false })
  // Only the helper this run started: the installed app has one of the same name.
  const killed = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='web-bridge.exe' AND ParentProcessId=${appPid}" | ` +
        'ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }'
    ],
    { encoding: 'utf8' }
  ).trim()
  that(killed !== '', 'the helper of this run was killed')
  await sleep(10000)
  await check('a restarted helper keeps the level and one copy', 0.025, 0.025)

  // Tauri hands a window each sound block through a fetch of its own, and one can fail: the
  // network window must go on. Electron uses a MessagePort.
  if (app.backend === 'tauri') {
    const omt = app.windows().find((p) => p.url().includes('role=omt'))
    const lost = await omt.evaluate(
      () =>
        new Promise((resolve) => {
          const real = window.fetch
          window.fetch = (url, init) => {
            if (!String(url).includes('__TAURI_CHANNEL__')) return real(url, init)
            window.fetch = real
            resolve(true)
            // An error answer, not a rejection: a rejected fetch is sent again another way.
            return Promise.resolve(
              new Response('"e2e: one sound block lost on purpose"', {
                status: 400,
                headers: { 'content-type': 'application/json', 'Tauri-Response': 'error' }
              })
            )
          }
          setTimeout(() => resolve(false), 5000)
        })
    )
    that(lost, 'one sound block of the network window was lost on purpose')
    await check('the network sound goes on after a lost block', 0.025, 0.025)

    // A login window in the pages' folder stays silent in the room and in the network sound. On
    // localhost the login never finishes, so the window stays open.
    await own({ volume: 100, muted: true })
    await app.setWebLoginUrl(url.replace('127.0.0.1', 'localhost'))
    const loginHwnd = await win.evaluate(() => window.api.openWebAccountLogin())
    await check('the login window is silent in the room and on the network', 0, 0)
    if (loginHwnd) {
      execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class WC { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; [WC]::PostMessage([IntPtr][long]${loginHwnd}, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null`
      ])
    }
  }
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
if (failures.length) {
  printWebLog()
  console.log(`${failures.length} failed`)
}
process.exit(failures.length ? 1 : 0)
