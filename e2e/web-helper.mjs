// The real web helper (Windows) by itself, as both apps drive it: a page that is reloaded while it
// loads (#233), a click after the window changed its size (#244), a pop-up that has the focus (#258),
// what a page may not do (windows on air, devices, downloads, other addresses, saved passwords) and
// the log line of a helper that hangs (#227).
// Run: node e2e/web-helper.mjs --show-windows
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { skipIfQuiet } from './driver/index.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exe = path.join(root, 'native/web-bridge/bin/Release/net48/web-bridge.exe')
if (process.platform !== 'win32' || !fs.existsSync(exe)) {
  console.log('skip - web-helper needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-helper opens real web page windows')

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${what}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(ask, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ask()) return true
  return false
}

const WIDE = { width: 2560, height: 1080 }
const NORMAL = { width: 1920, height: 1080 }
/** Where the clicks go, as a part of the page. */
const AIM = { x: 0.84375, y: 0.25 }

const pages = {
  '/picture': '<!doctype html><title>Picture</title><img src="/late">',
  '/late': '',
  '/slow': '<!doctype html><title>Slow</title>',
  // Busy most of the time: it takes a new window size late.
  '/busy': `<!doctype html><title>Busy</title><body style="margin: 0; height: 100vh"><script>
let told = 0
setInterval(() => {
  if (told !== innerWidth) fetch('/size?' + (told = innerWidth))
  for (const end = Date.now() + 300; Date.now() < end; );
}, 10)
onclick = (e) => fetch('/click?' + e.clientX)
</script>`,
  '/login': `<!doctype html><title>Login</title><script>
setTimeout(() => open('/popup', 'popup', 'width=500,height=400'), 1000)
</script>`,
  '/popup': `<!doctype html><title>Popup</title><input autofocus><script>
setInterval(() => document.hasFocus() && fetch('/focused'), 200)
setTimeout(close, 5000)
</script>`,
  '/opens': `<!doctype html><title>Opens</title><body style="height: 100vh"><script>
onclick = () => {
  fetch('/tried')
  open('/opened', '_blank', 'width=300,height=200')
}
</script>`,
  '/opened': '<!doctype html><title>Opened</title><script>setTimeout(close, 500)</script>',
  // Reading the clipboard takes the focus, which only the login window can have.
  '/asks': `<!doctype html><title>Asks</title><body style="height: 100vh"><script>
const ask = (what, request) => request.then(
  () => 'allowed',
  (e) => e.code === 1 ? 'Permission denied' : e.message
).then((answer) => fetch('/answer?' + what + '=' + encodeURIComponent(answer)))
ask('camera', navigator.mediaDevices.getUserMedia({ video: true }))
ask('microphone', navigator.mediaDevices.getUserMedia({ audio: true }))
ask('location', new Promise((yes, no) => navigator.geolocation.getCurrentPosition(yes, no)))
onclick = () => setTimeout(() => ask('clipboard', navigator.clipboard.readText()), 300)
</script>`,
  '/download': `<!doctype html><title>Download</title><a href="/file" download></a><script>
onload = () => document.querySelector('a').click()
</script>`,
  '/file': 'x',
  '/leaves': `<!doctype html><title>Leaves</title><script>
const html = '<script>fetch("' + location.origin + '/left")<' + '/script>'
const away = [
  'file:///C:/Windows/win.ini',
  'mailto:test@example.com',
  'bridgecast-test:x',
  URL.createObjectURL(new Blob([html], { type: 'text/html' }))
]
onload = async () => {
  for (const url of away) {
    location.href = url
    await new Promise((r) => setTimeout(r, 1000))
  }
  fetch('/stayed')
}
</script>`
}
/** The name under which the page `/download` offers its file. */
const FILE = `bridgecast-test-${process.pid}.bin`
const LATE = new Set(['/late', '/slow'])
const seen = { size: 0, clicks: [], focused: 0 }
/** How often the pages asked for each address, and what `/asks` was told. */
const asked = {}
const answers = {}
const server = http.createServer(async (req, res) => {
  const [name, value] = req.url.split('?')
  if (name === '/size') seen.size = Number(value)
  if (name === '/click') seen.clicks.push(Number(value))
  if (name === '/focused') seen.focused++
  if (name === '/answer') Object.assign(answers, Object.fromEntries(new URLSearchParams(value)))
  asked[name] = (asked[name] ?? 0) + 1
  if (LATE.has(name)) await sleep(1500)
  res.writeHead(200, {
    'content-type': 'text/html',
    connection: 'close',
    ...(name === '/file' && { 'content-disposition': `attachment; filename=${FILE}` })
  })
  res.end(pages[name] ?? '')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-helper-'))
// A camera and a microphone for the pages, also on a PC that has none. An elevated helper, as on
// GitHub's runners, takes the switch only from the policy.
const DEVICES = '--use-fake-device-for-media-stream'
const POLICY = [
  'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments',
  '/v',
  'web-bridge.exe',
  '/f'
]
if (process.env.CI) execFileSync('reg', ['add', ...POLICY, '/d', DEVICES])
const helper = spawn(exe, ['--user-data', path.join(data, 'web-profile')], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: DEVICES }
})
helper.stderr.on('data', (c) => process.stdout.write(`[web-bridge] ${c}`))
const events = []
const waiting = new Map()
readline.createInterface({ input: helper.stdout }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.event) events.push(m)
  else waiting.get(m.id)?.(m)
})
let lastId = 0
/** Answers null when the helper does not. */
function ask(cmd, args = {}, ms = 60_000) {
  const id = ++lastId
  helper.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n')
  return Promise.race([new Promise((r) => waiting.set(id, r)), sleep(ms).then(() => null)])
}
const open = (deckId, page, size = NORMAL) =>
  ask('open', { deckId, url: base + page, profile: 'default', x: -6000, y: 0, zoom: 1, ...size })
const statuses = (deckId) =>
  events.filter((e) => e.event === 'status' && e.deckId === deckId).map((e) => e.status)
async function click(deckId) {
  for (const type of ['mouseDown', 'mouseUp']) {
    const ev = { kind: 'mouse', type, ...AIM, button: 'left', clickCount: 1 }
    await ask('input', { deckId, ev })
  }
}
/** A click before the page's first picture is lost. */
const clickUntil = (deckId, arrived) =>
  until(async () => {
    await click(deckId)
    await sleep(500)
    return arrived()
  })
/** A click message to the page in the login window, which has no `input`; the mouse stays still. */
const clickLogin = (windowId) =>
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `$w = Add-Type -PassThru -Name W -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)]
      public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
      [DllImport("user32.dll")]
      public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);'
    $none = [NullString]::Value
    function Click($h) {
      $page = $w::FindWindowEx($h, 0, 'Chrome_RenderWidgetHostHWND', $none)
      if ($page -ne 0) { foreach ($m in 0x201, 0x202) { [void]$w::PostMessage($page, $m, 0, 0x640064) } }
      $c = [IntPtr]::Zero
      while (($c = $w::FindWindowEx($h, $c, $none, $none)) -ne 0) { Click $c }
    }
    Click ([IntPtr]${windowId})`
  ])
/** The browser's own switch, in the settings it writes to the profile when it closes. */
const savesPasswords = (profile) => {
  const file = path.join(data, 'web-profile', profile, 'EBWebView/Default/Preferences')
  return fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8')).credentials_enable_service
    : undefined
}

try {
  const reloaded = async (deckId, wait) => {
    await open(deckId, `/${deckId}`)
    await sleep(wait)
    await ask('reload', { deckId })
    await until(() => statuses(deckId).at(-1) === 'ready')
    await sleep(1000)
    return statuses(deckId).join(', ')
  }
  const clean = (all) => all.endsWith('ready') && !all.includes('error')
  const midway = await reloaded('picture', 300)
  check(clean(midway), `a page reloaded while it loads ends on ready, without an error (${midway})`)
  const early = await reloaded('slow', 500)
  check(
    clean(early),
    `a page reloaded before its site answered ends on ready, without an error (${early})`
  )

  await open('busy', '/busy')
  await until(() => statuses('busy').at(-1) === 'ready')
  for (const size of [WIDE, NORMAL, WIDE, NORMAL]) {
    // Several changes at once: the page has not taken one of them when the next one comes.
    for (const width of [2000, 2300, size.width])
      void ask('resize', { deckId: 'busy', width, height: size.height })
    const taken = await until(() => seen.size === size.width)
    // The page's own report of its size was sent at the same moment.
    await sleep(500)
    seen.clicks.length = 0
    await click('busy')
    await until(() => seen.clicks.length)
    const aim = AIM.x * size.width
    check(
      taken && Math.abs(seen.clicks[0] - aim) <= 2,
      `a click after the change to ${size.width} px lands where it was aimed (${seen.clicks[0]}, ${aim})`
    )
  }

  const focus = () => events.filter((e) => e.event === 'loginFocus').at(-1)?.focused
  const login = { profile: 'login', name: 'Test', x: 50, y: 50, width: 700, height: 500 }
  await ask('openLogin', { ...login, url: `${base}/login` })
  check(await until(() => focus() === true), 'the login window has the focus')
  check(await until(() => seen.focused > 2), 'then its pop-up has the focus')
  check(focus() === true, 'a pop-up with the focus counts as a window of Bridgecast')
  await sleep(5000)
  await ask('signOut', { profile: 'login' })
  check(await until(() => focus() === false), 'with both windows closed the focus is elsewhere')

  await open('opens', '/opens')
  await ask('setLive', { deckId: 'opens', live: true })
  const tried = await clickUntil('opens', () => asked['/tried'])
  await sleep(2000)
  check(tried && !asked['/opened'], 'a page on air opens no window')
  await ask('setLive', { deckId: 'opens', live: false })
  const opened = await clickUntil('opens', () => asked['/opened'])
  check(opened, 'the same page opens its window off air')

  const told = (names) => until(() => names.every((n) => answers[n]))
  const denied = (names) => names.every((n) => /permission denied/i.test(answers[n]))
  const devices = ['camera', 'microphone', 'location']
  await open('asks', '/asks', { ...NORMAL, profile: 'page' })
  await told(devices)
  check(
    denied(devices),
    `a page gets no camera, microphone or location (${JSON.stringify(answers)})`
  )
  await ask('close', { deckId: 'asks' })
  for (const name of devices) delete answers[name]
  const { windowId } = await ask('openLogin', { ...login, url: `${base}/asks` })
  await told(devices)
  clickLogin(windowId)
  await told(['clipboard'])
  check(denied([...devices, 'clipboard']), `a page reads no clipboard (${JSON.stringify(answers)})`)
  await ask('closeLogin', { profile: 'login' })
  await until(() => ['page', 'login'].every((p) => savesPasswords(p) !== undefined))
  check(
    ['page', 'login'].every((p) => savesPasswords(p) === false),
    'neither a page nor the login window saves passwords'
  )

  await open('download', '/download')
  const offered = await until(() => asked['/file'])
  await sleep(2000)
  const saved = path.join(os.homedir(), 'Downloads', FILE)
  check(offered && !fs.existsSync(saved), 'a page starts no download')
  fs.rmSync(saved, { force: true })

  await open('leaves', '/leaves')
  await until(() => asked['/stayed'] || asked['/left'])
  const moves = statuses('leaves').join(', ')
  check(
    asked['/stayed'] && !asked['/left'] && moves === 'loading, ready',
    `a page cannot leave http and https (${moves})`
  )
  const local = await ask('navigate', { deckId: 'leaves', url: 'file:///C:/Windows/win.ini' })
  check(local?.code === 'url', 'a deck with another kind of address is refused')

  const { browserPid } = await open('stuck', '/slow?secret')
  await until(() => statuses('stuck').at(-1) === 'ready')
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `$n = Add-Type -PassThru -Name N -MemberDefinition '
      [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);'
    $n::NtSuspendProcess((Get-Process -Id ${browserPid}).Handle)`
  ])
  void ask('setLevel', { deckId: 'stuck', level: 0.5 })
  const hung = await until(async () => {
    await sleep(1000)
    return !(await ask('ping', {}, 3000))
  }, 60_000)
  check(hung, 'a helper whose command never ends stops answering')
  const log = path.join(data, 'web.log')
  const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
  check(
    lines.length === 1 && lines[0].includes('running: setLevel since') && !lines[0].includes('127'),
    `web.log names the command once, without an address (${lines.join(' | ')})`
  )
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  execFileSync('taskkill', ['/F', '/T', '/PID', String(helper.pid)], { stdio: 'ignore' })
  if (process.env.CI) execFileSync('reg', ['delete', ...POLICY])
  server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
