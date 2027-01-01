// The real web helper (Windows) by itself, as both apps drive it: a page that is reloaded while it
// loads (#233), a click after the window changed its size (#244), a pop-up that has the focus (#258)
// and the log line of a helper that hangs (#227).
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
</script>`
}
const LATE = new Set(['/late', '/slow'])
const seen = { size: 0, clicks: [], focused: 0 }
const server = http.createServer(async (req, res) => {
  const [name, value] = req.url.split('?')
  if (name === '/size') seen.size = Number(value)
  if (name === '/click') seen.clicks.push(Number(value))
  if (name === '/focused') seen.focused++
  if (LATE.has(name)) await sleep(1500)
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(pages[name] ?? '')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-helper-'))
const helper = spawn(exe, ['--user-data', path.join(data, 'web-profile')])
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
    for (const type of ['mouseDown', 'mouseUp']) {
      const ev = { kind: 'mouse', type, ...AIM, button: 'left', clickCount: 1 }
      await ask('input', { deckId: 'busy', ev })
    }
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
  server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
