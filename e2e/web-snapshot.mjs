// A page full of detail leaves air (#232), with the real web helper (Windows): the snapshot the app
// then takes of it needs seconds. The page that is on air now goes on, and the helper stays. A helper
// that really hangs during such a snapshot is still replaced.
// Run: node e2e/web-snapshot.mjs [--backend=tauri] --show-windows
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
  console.log('skip - web-snapshot needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-snapshot opens a real web page window')

/** Every pixel another colour, at this size: a picture of 24 MB, which takes more than a second. */
const CANVAS = { width: 3840, height: 2160 }
const TAKES = 3

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${what}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const detail = `<!doctype html><title>Detail</title><style>body { margin: 0 }</style>
<canvas id="c" style="width: 100vw; height: 100vh"></canvas><script>
c.width = ${CANVAS.width}
c.height = ${CANVAS.height}
const x = c.getContext('2d')
const picture = x.createImageData(c.width, c.height)
for (let i = 0; i < picture.data.length; i += 65536)
  crypto.getRandomValues(picture.data.subarray(i, i + 65536))
for (let i = 3; i < picture.data.length; i += 4) picture.data[i] = 255
x.putImageData(picture, 0, 0)
</script>`
const plain = '<!doctype html><title>Plain</title><body style="background: #204080">'
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(req.url === '/detail' ? detail : plain)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-snapshot-'))
const app = await launchApp({
  env: {
    PPT_WEB_REAL: '1',
    PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_OMT_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  // The tabs need 1024 px; the CI screen gives a narrower window.
  await app.setWindowSize('operator', 1280, 720)
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Web snapshot')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web snapshot' }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  await win.evaluate(([e, c]) => window.api.setEventCanvas(e, c), [eventId, CANVAS])

  const open = async (name) => {
    const { id } = await win.evaluate(
      ([e, u, n]) => window.api.addWebDeck(e, u, n),
      [eventId, `${base}/${name}`, name]
    )
    for (const end = Date.now() + 60_000; ; await sleep(200)) {
      // The Electron app gets no captured frame on a runner: the first one is reported here.
      await app.webFrame(id)
      if ((await app.getWebDebug())?.[id]?.status === 'ready') return id
      if (Date.now() > end) throw new Error(`the page ${name} never became ready`)
    }
  }
  const pages = { plain: await open('plain'), detail: await open('detail') }
  // Each page is also captured after it loaded.
  await sleep(8000)

  const appPid =
    app.backend === 'tauri' ? app.raw.child.pid : await app.raw.evaluate(() => process.pid)
  const powershell = (script) =>
    execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()
  const helperPid = () =>
    powershell(
      `(Get-CimInstance Win32_Process -Filter "Name='web-bridge.exe' AND ParentProcessId=${appPid}").ProcessId`
    )
  /** Stops the UI thread of the helper (its first thread) for good; the others go on. */
  const hang = (pid) =>
    powershell(`
      $k = Add-Type -PassThru -Name K -MemberDefinition '
        [DllImport("kernel32.dll")] public static extern IntPtr OpenThread(int a, bool i, int id);
        [DllImport("kernel32.dll")] public static extern int SuspendThread(IntPtr h);'
      $t = (Get-Process -Id ${pid}).Threads | Sort-Object StartTime | Select-Object -First 1
      $k::SuspendThread($k::OpenThread(2, $false, $t.Id))`)
  const take = (name) =>
    win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), pages[name])
  const state = () => win.evaluate(() => window.api.getSession().then((s) => s.state))

  const before = helperPid()
  let held = false
  for (let i = 0; i < TAKES; i++) {
    await take('detail')
    await sleep(2000)
    await take('plain')
    // The snapshot starts after 1 s, and a helper that seems to hang is replaced 3 s later.
    for (const end = Date.now() + 8000; Date.now() < end && !held; await sleep(200))
      held = (await state()).webHold
  }
  check(!held, 'a page full of detail leaves air: the page on air never goes to HOLD')
  check(before && helperPid() === before, 'the web helper stays the same one')

  await take('detail')
  await sleep(2000)
  await take('plain')
  await sleep(1200)
  check(hang(before) === '0', 'the UI thread of the web helper is stopped')
  let after = before
  for (const end = Date.now() + 20_000; Date.now() < end && (!after || after === before); )
    after = helperPid()
  check(after && after !== before, 'a web helper that hangs during a snapshot is replaced')
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
