// End-to-end verification of Website accounts in the Rust (Tauri) app on Windows with the real
// web-bridge.exe helper (WebView2). No real Google or external sign-in: a local HTTP test server
// sets and reads a cookie. In the e2e build a login is finished when the window arrives on
// 127.0.0.1, so a start page on localhost never finishes.
// Also takes the pictures of the design (dark and light) and measures WebView2 memory across 1 and
// 3 pages in 1 and 3 accounts.
// Run: node e2e/web-accounts.mjs --backend=tauri --show-windows
import { execFileSync, spawn } from 'node:child_process'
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
  console.log('skip - web-accounts needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-accounts opens real WebView2 pages and login windows')

const artifactDir = process.env.WEB_ACCOUNTS_ARTIFACTS || ''
if (artifactDir) fs.mkdirSync(artifactDir, { recursive: true })

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${what}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(ask, ms = 30_000, every = 150) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const val = await ask()
    if (val) return val
  }
  return null
}

function ps(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    encoding: 'utf8'
  }).trim()
}

function captureHwnd(hwnd, outFile) {
  if (!outFile) return
  const escaped = outFile.replace(/'/g, "''")
  ps(`
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinCap {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
}
'@
$h = [IntPtr][long]${hwnd}
$r = New-Object WinCap+RECT
[WinCap]::GetWindowRect($h, [ref]$r) | Out-Null
$w = [Math]::Max(1, $r.Right - $r.Left)
$hh = [Math]::Max(1, $r.Bottom - $r.Top)
$bmp = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
[WinCap]::PrintWindow($h, $hdc, 2) | Out-Null
$g.ReleaseHdc($hdc)
$g.Dispose()
$bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
`)
}

function closeHwnd(hwnd) {
  ps(`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinClose {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
'@
[WinClose]::PostMessage([IntPtr][long]${hwnd}, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
`)
}

function isWindowOpen(hwnd) {
  const res = ps(`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinAlive {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
}
'@
[WinAlive]::IsWindow([IntPtr][long]${hwnd})
`)
  return res.toLowerCase() === 'true'
}

/** Measures total web-bridge.exe + descendant msedgewebview2.exe memory (MB). */
function measureWebBridgeMemory(appPid) {
  const raw = ps(`
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize, PageFileUsage
$root = $all | Where-Object { $_.Name -eq 'web-bridge.exe' -and $_.ParentProcessId -eq ${appPid} } | Select-Object -First 1
if (-not $root) { '{}' ; exit 0 }
$seen = New-Object 'System.Collections.Generic.HashSet[int]'
$queue = New-Object 'System.Collections.Generic.Queue[int]'
[void]$seen.Add([int]$root.ProcessId)
$queue.Enqueue([int]$root.ProcessId)
while ($queue.Count -gt 0) {
  $p = $queue.Dequeue()
  foreach ($c in ($all | Where-Object { $_.ParentProcessId -eq $p })) {
    if ($seen.Add([int]$c.ProcessId)) { $queue.Enqueue([int]$c.ProcessId) }
  }
}
$group = $all | Where-Object { $seen.Contains([int]$_.ProcessId) }
$ws = ($group | Measure-Object -Property WorkingSetSize -Sum).Sum
$priv = ($group | Measure-Object -Property PageFileUsage -Sum).Sum
@{
  procs = @($group).Count
  webviewProcs = @($group | Where-Object { $_.Name -like 'msedgewebview2*' }).Count
  workingSetMB = [Math]::Round($ws / 1MB, 1)
  privateMB = [Math]::Round($priv / 1KB, 1)
} | ConvertTo-Json -Compress
`)
  return raw ? JSON.parse(raw) : {}
}

function holdFileLock(filePath) {
  return new Promise((resolve, reject) => {
    const escaped = filePath.replace(/'/g, "''")
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$fs = [System.IO.File]::Open('${escaped}', [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); [Console]::In.ReadLine() | Out-Null; $fs.Close()`
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    )
    let buf = ''
    child.stdout.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('LOCKED')) {
        resolve(
          () =>
            new Promise((done) => {
              if (child.exitCode !== null) return done()
              child.once('exit', () => done())
              try {
                child.stdin.write('done\n')
                child.stdin.end()
              } catch {
                child.kill()
              }
            })
        )
      }
    })
    child.on('error', reject)
  })
}

// Local test server: /login sets a cookie, /whoami reads and shows it, /done is a finished login
// that sends the window on to a further page with the account button, /stay never finishes.
const loginHits = []
const whoamiHits = []
function readCookie(req) {
  const m = /(?:^|;\s*)bc_user=([^;]+)/.exec(req.headers.cookie || '')
  return m ? decodeURIComponent(m[1]) : ''
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1')
  const page = (title, body, headers = {}) => {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'close',
      ...headers
    })
    res.end(
      `<!doctype html><title>${title}</title><body style="margin:0;background:#1e3a5f;color:#fff;font-family:Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh">${body}</body>`
    )
  }
  if (u.pathname === '/login') {
    const who = u.searchParams.get('who') || 'user'
    loginHits.push(who)
    page('Sign in test', `<h1>Signed in as ${who}</h1>`, {
      'set-cookie': `bc_user=${encodeURIComponent(who)}; Path=/; Max-Age=86400; SameSite=Lax`
    })
  } else if (u.pathname === '/done') {
    const name = encodeURIComponent(u.searchParams.get('name') || '')
    page(
      'Signed in',
      `<p>Signed in</p><script>setTimeout(() => (location.href = '/account?name=${name}'), 1500)</script>`
    )
  } else if (u.pathname === '/account') {
    const name = (u.searchParams.get('name') || '').replace(/[<>"&]/g, '')
    page(
      'Account',
      `<a href="#" aria-label="Google Account: ${name}  \n(test.person@example.com)">T</a>`
    )
  } else if (u.pathname === '/whoami') {
    const tag = u.searchParams.get('tag') || 'page'
    const cookie = readCookie(req)
    whoamiHits.push({ tag, cookie, at: Date.now() })
    page(
      `${tag}:${cookie || 'guest'}`,
      `<h1 style="font-size:48px">${tag} = ${cookie || 'guest'}</h1>`
    )
  } else {
    page('Sign in', '<p>Sign in</p>')
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const { port } = server.address()
const base = `http://127.0.0.1:${port}`
const stayUrl = `http://localhost:${port}/stay`
const doneUrl = (name) => `${base}/done?name=${encodeURIComponent(name)}`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-accounts-'))
const dataDir = path.join(tmp, 'data')
const settingsFile = path.join(dataDir, 'settings.json')
const profiles = path.join(dataDir, 'web-profile')
const profileDirs = () =>
  fs
    .readdirSync(profiles, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
fs.mkdirSync(path.join(profiles, 'default'), { recursive: true })
// An install from before: the logins in "default" and the "Main account" entry every install had.
const defaultMarker = path.join(profiles, 'default', 'owner-existing.marker')
fs.writeFileSync(defaultMarker, 'keep-me')
fs.writeFileSync(
  settingsFile,
  JSON.stringify({
    pptPlayer: 'powerpoint',
    webAccounts: [{ id: 'default', name: 'Main account' }],
    webAccount: 'default'
  })
)

async function startApp() {
  const app = await launchApp({
    env: {
      PPT_WEB_REAL: '1',
      PPT_SHARE_USER_DATA: dataDir,
      PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      PPT_OMT_FAKE: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  // The size of the design pictures.
  await win.setViewportSize({ width: 1440, height: 851 })
  return { app, win }
}

let session = null
let app = null
let win = null
async function restart() {
  if (session) await session.app.close()
  session = null
  session = await startApp()
  ;({ app, win } = session)
}

const settingsPart = (id) => win.getByTestId(`settings-nav-${id}`).click()

/** Opens Settings on Website accounts. */
async function openAccounts() {
  await win.click('button.gear')
  await settingsPart('accounts')
  await win.getByTestId('settings-web-accounts').waitFor()
}

/** The theme is another part of Settings; ends back on Website accounts. */
async function setTheme(mode) {
  await settingsPart('appearance')
  await win.getByTestId('settings-theme').getByRole('tab', { name: mode }).click()
  await win.waitForFunction((m) => document.documentElement.dataset.theme === m.toLowerCase(), mode)
  await settingsPart('accounts')
}

async function shot(name) {
  if (!artifactDir) return
  await win.mouse.move(2, 848)
  await sleep(350)
  await win.screenshot({ path: path.join(artifactDir, `${name}.png`) })
}

const settings = () => win.evaluate(() => window.api.getSettings())
const settingsWhen = (ok, ms = 30_000) =>
  until(async () => {
    const s = await settings()
    return ok(s) ? s : null
  }, ms)
const focused = () =>
  win.evaluate(() => document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid'))
const popup = () => win.getByTestId('web-login-dialog')
const popupGone = () => popup().waitFor({ state: 'detached', timeout: 30_000 })
const popupSays = (text) => popup().getByText(text).waitFor({ timeout: 30_000 })
const google = () => win.getByTestId('web-login-google')
const switcher = () => win.getByTestId('web-account-switcher')
const dot = () => switcher().locator('[data-avatar] span.bg-fg-success-secondary')
/** The window of the login that runs: asking again brings the same one to the front. */
const loginWindow = (id) => win.evaluate((a) => window.api.openWebAccountLogin(a), id)

async function choose(name) {
  await switcher().click()
  await win.getByRole('menuitemradio', { name }).click()
  await win.getByRole('menu').waitFor({ state: 'detached' })
}

async function menu(item) {
  await win.getByTestId('web-account-menu').click()
  await win.getByTestId(`web-account-${item}`).click()
}

async function addAccount() {
  await switcher().click()
  await win.getByTestId('web-account-add').click()
  await popup().waitFor()
}

const errOf = (fn, args) =>
  win.evaluate(
    ([f, a]) =>
      window.api[f](...a).then(
        () => null,
        (e) => (e instanceof Error ? e.message : String(e))
      ),
    [fn, args]
  )

const memoryReport = {}
try {
  await restart()

  // 1. An install from before: no account, and the "default" folder stays.
  const initial = await settings()
  check(
    initial.webAccounts?.length === 0 && initial.webAccount === 'default',
    'the untouched Main account entry is gone and no account exists'
  )
  await win.evaluate(() => window.api.setDefaultCanvas({ width: 1920, height: 1080 }))
  check(fs.existsSync(defaultMarker), 'the default folder survives an update of the settings')

  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Accounts')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Accounts' }).waitFor()
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  const addDeck = (url, name, profile) =>
    win.evaluate(([e, u, n, p]) => window.api.addWebDeck(e, u, n, p), [eventId, url, name, profile])
  const hit = (tag, ms = 60_000) => until(() => whoamiHits.find((h) => h.tag === tag), ms)

  // A page with no account, and a cookie from before in the "default" folder.
  const seed = await addDeck(`${base}/login?who=owner`, 'Before')
  check(
    Boolean(await until(() => loginHits.includes('owner'), 60_000)),
    'a web page opens with no account'
  )
  // The cookie is there: the page that set it goes, so no later reload sets it again.
  await sleep(1500)
  await win.evaluate(([e, d]) => window.api.removeDeck(e, d), [eventId, seed.id])
  const first = await addDeck(`${base}/whoami?tag=first`, 'First')
  check((await hit('first'))?.cookie === 'owner', 'a page with no account uses the default folder')

  await win.getByTestId('add-web').first().click()
  await win.getByTestId('add-web-dialog').waitFor()
  check(
    (await win.getByTestId('add-web-account').count()) === 0,
    'Add web page hides the Account select when there is no account'
  )
  await win.keyboard.press('Escape')
  await win.getByTestId('add-web-dialog').waitFor({ state: 'detached' })

  // 2. The pop-up: pictures 1, 2, 3, 7 and 8, and a login that is broken off.
  await openAccounts()
  check(
    await win
      .getByText('No account yet. Web pages you add open logged in with your account.')
      .isVisible(),
    'with no account the row says so'
  )
  for (const mode of ['Dark', 'Light']) {
    await setTheme(mode)
    const theme = mode.toLowerCase()
    await shot(`account-1-none-${theme}`)
    await win.getByTestId('web-account-login').click()
    await popup().waitFor()
    check(
      Boolean(await until(async () => (await focused()) === 'web-login-google', 5000)),
      `the pop-up starts on "Sign in with Google" (${theme})`
    )
    await shot(`account-2-login-${theme}`)
    await app.setWebLoginUrl(stayUrl)
    await google().click()
    await popupSays('Finish in the browser')
    check(
      Boolean(await until(async () => (await focused()) === 'web-login-again', 5000)),
      `the waiting pop-up starts on "Open the browser again" (${theme})`
    )
    check(
      (await google().isDisabled()) && (await google().textContent()) === 'Waiting for Google…',
      `the Google button waits (${theme})`
    )
    await shot(`account-3-browser-open-${theme}`)
    const hwnd = await loginWindow()
    check(
      Boolean(hwnd) && (await loginWindow()) === hwnd,
      'a second press brings the same login window forward'
    )
    for (let i = 0; i < 4; i++) await win.keyboard.press('Tab')
    check(
      await popup().evaluate((el) => el.contains(document.activeElement)),
      'the pop-up keeps the focus inside'
    )
    await win.mouse.click(300, 500)
    await sleep(300)
    check(
      (await popup().count()) === 1,
      'a click outside does not close the pop-up while a browser is open'
    )
    closeHwnd(hwnd)
    await popupSays('The browser was closed before the login was finished.')
    await shot(`account-7-browser-closed-${theme}`)
    await app.setWebLoginUrl('file:///nowhere')
    await google().click()
    await popupSays('The browser could not open. Try again.')
    await shot(`account-8-browser-not-open-${theme}`)
    await win.keyboard.press('Escape')
    await popupGone()
  }
  check(
    (await win.getByTestId('settings-page').count()) === 1 &&
      Boolean(await until(async () => (await focused()) === 'web-account-login', 5000)),
    'Escape closes the pop-up, not Settings, and the focus goes back to "Log in"'
  )
  await app.setWebLoginUrl(stayUrl)
  await win.getByTestId('web-account-login').click()
  await google().click()
  await popupSays('Finish in the browser')
  const closing = await loginWindow()
  await win.getByTestId('web-login-close').click()
  await popupGone()
  check(
    Boolean(await until(() => !isWindowOpen(closing), 10_000)),
    'closing the pop-up closes the browser window'
  )
  check((await settings()).webAccounts.length === 0, 'a broken-off login adds no account')

  // 3. The first login finishes: the pop-up closes by itself and the account is in use.
  whoamiHits.length = 0
  await app.setWebLoginUrl(doneUrl('Olivia Rhye'))
  await win.getByTestId('web-account-login').click()
  await google().click()
  await popupGone()
  check(
    Boolean(await until(async () => (await focused()) === 'web-account-switcher', 5000)),
    'a finished login closes the pop-up and focuses the switcher'
  )
  const named = await settingsWhen((s) => s.webAccounts[0]?.name === 'Olivia Rhye')
  check(
    named?.webAccounts.length === 1 &&
      named.webAccounts[0].id === 'default' &&
      named.webAccounts[0].loggedIn === true &&
      named.webAccount === 'default',
    'a finished login adds the account in the default folder, puts it in use and names it'
  )
  check(
    !fs.readFileSync(settingsFile, 'utf8').includes('example.com'),
    'no e-mail address is saved'
  )
  check((await dot().count()) === 1, 'a logged-in account has the dot')
  check(
    (await hit('first'))?.cookie === 'owner',
    'a cookie that was in the default folder before is there in the first account'
  )
  const accA = named.webAccounts[0]

  // 4. A second login broken off leaves nothing behind after a restart (checked below).
  const before = profileDirs()
  await app.setWebLoginUrl(stayUrl)
  await addAccount()
  await google().click()
  await popupSays('Finish in the browser')
  await loginWindow()
  const broken = await until(() => profileDirs().find((d) => !before.includes(d)), 30_000)
  await win.keyboard.press('Escape')
  await popupGone()
  check(
    Boolean(broken) && (await settings()).webAccounts.length === 1,
    'a broken-off login of a second account adds nothing'
  )

  // 5. A second account without a name on its page, and a third one.
  await app.setWebLoginUrl(`${base}/login?who=bob`)
  await addAccount()
  await google().click()
  await popupGone()
  const withB = await settingsWhen((s) => s.webAccounts.length === 2)
  const accB = withB.webAccounts[1]
  check(
    accB.name === 'Account 1' && accB.id !== 'default' && withB.webAccount === accB.id,
    'a further account gets its own folder, the first free name and is in use'
  )
  check(
    (await switcher().locator('[data-avatar]').textContent()) === 'A1',
    'the avatar shows the first letters of the first and last word'
  )
  await app.setWebLoginUrl(doneUrl('Sienna Hewitt'))
  const hwndC = await loginWindow()
  const withC = await settingsWhen((s) => s.webAccounts[2]?.name === 'Sienna Hewitt')
  const accC = withC.webAccounts[2]
  check(
    Boolean(await until(() => !isWindowOpen(hwndC), 30_000)),
    'a finished login closes the browser window'
  )

  // 6. The switcher and the menu: pictures 4, 5 and 6.
  await choose(accA.name)
  check(
    Boolean(await settingsWhen((s) => s.webAccount === accA.id)),
    'choosing an account in the switcher puts it in use at once'
  )
  for (const mode of ['Dark', 'Light']) {
    await setTheme(mode)
    const theme = mode.toLowerCase()
    await win.mouse.move(0, 0)
    await shot(`account-4-logged-in-${theme}`)
    check(
      await switcher().evaluate((el) => {
        const token = (name) => {
          const probe = document.body.appendChild(document.createElement('i'))
          probe.style.color = `var(${name})`
          const colour = getComputedStyle(probe).color
          probe.remove()
          return colour
        }
        const dot = el.querySelector('[data-avatar] span.bg-fg-success-secondary')
        return (
          getComputedStyle(el).backgroundColor === token('--color-bg-primary_alt') &&
          getComputedStyle(dot).boxShadow.includes(token('--color-bg-primary'))
        )
      }),
      `the switcher and the ring of its dot have the background colours (${theme})`
    )
    await switcher().focus()
    await win.keyboard.press('Enter')
    await win.getByRole('menuitemradio', { name: accA.name }).waitFor()
    await shot(`account-5-switch-${theme}`)
    await win.keyboard.press('Escape')
    await win.getByRole('menu').waitFor({ state: 'detached' })
    await win.getByTestId('web-account-menu').click()
    await win.getByTestId('web-account-rename').waitFor()
    await shot(`account-6-menu-${theme}`)
    await win.keyboard.press('Escape')
    await win.getByRole('menu').waitFor({ state: 'detached' })
  }
  check(
    (await win.getByTestId('settings-page').count()) === 1,
    'Escape closes the list and the menu, not Settings'
  )

  // "Open browser" of a logged-in account stays open, for another website or a new login.
  await app.setWebLoginUrl(`${base}/login?who=alice`)
  loginHits.length = 0
  await menu('browser')
  await until(() => loginHits.includes('alice'), 30_000)
  const hwndA = await loginWindow(accA.id)
  await sleep(1500)
  check(isWindowOpen(hwndA), 'Open browser of a logged-in account stays open')
  if (artifactDir) captureHwnd(hwndA, path.join(artifactDir, 'login-window.png'))
  closeHwnd(hwndA)
  await until(() => !isWindowOpen(hwndA), 10_000)

  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })
  await win.getByTestId('add-web').first().click()
  await win.getByTestId('add-web-dialog').waitFor()
  check(
    (await win.getByTestId('add-web-account').getAttribute('data-value')) === accA.id,
    'Add web page pre-selects the account in use'
  )
  await win.keyboard.press('Escape')
  await win.getByTestId('add-web-dialog').waitFor({ state: 'detached' })

  // 7. Two accounts stay apart.
  whoamiHits.length = 0
  const deckA = await addDeck(`${base}/whoami?tag=A`, 'Page A')
  const deckB = await addDeck(`${base}/whoami?tag=B`, 'Page B', accB.id)
  const hitA = await hit('A')
  const hitB = await hit('B')
  check(
    hitA?.cookie === 'alice',
    `a cookie set in the login window of account A is there in a page of A (got "${hitA?.cookie}")`
  )
  check(
    hitB?.cookie === 'bob',
    `account A cookie is not in a page of account B (got "${hitB?.cookie}")`
  )

  // Prepare window in Rust app hides "Sign out of all websites".
  await win.evaluate((id) => window.api.openPrepare(id), deckA.id)
  const prep = await until(
    () => app.windows().find((p) => p.url().includes(`#/prepare?deck=${deckA.id}`)),
    15_000
  )
  await prep.waitForSelector('.prepare')
  await prep.getByRole('button', { name: 'More' }).click()
  await sleep(200)
  check(
    (await prep.getByText('Sign out of all websites').count()) === 0,
    'Prepare hides "Sign out of all websites" in the Rust app'
  )
  await app.closeWindowOf(prep.url())

  await win.evaluate((id) => window.api.setWebAccount(id), accC.id)
  const debugAfterSwitch = await app.getWebDebug()
  check(
    debugAfterSwitch[deckA.id]?.profile === accA.id &&
      debugAfterSwitch[deckB.id]?.profile === accB.id,
    'changing the account in use changes nothing for pages that exist'
  )

  // An unknown profile id in deck.json opens without an account (checked after the restart).
  const deckGhost = await addDeck(`${base}/whoami?tag=ghost`, 'Ghost')
  const ghostPath = path.join(dataDir, 'decks', deckGhost.id, 'deck.json')
  const ghostJson = JSON.parse(fs.readFileSync(ghostPath, 'utf8'))
  ghostJson.web.profile = 'unknown-other-pc-id'
  fs.writeFileSync(ghostPath, JSON.stringify(ghostJson, null, 2))

  // 8. On air: Log out, Remove and an account change are refused for A; B stays free.
  await until(async () => {
    await app.webFrame(deckA.id)
    return (await app.getWebDebug())?.[deckA.id]?.status === 'ready'
  }, 60_000)
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deckA.id)

  await app.setWebLoginUrl(stayUrl)
  const loginFocusHwnd = await loginWindow(accA.id)
  await sleep(600)
  check(
    (await app.getClickerStatus()).active === false,
    'background clicker stays inactive while the login window has focus'
  )
  closeHwnd(loginFocusHwnd)
  await until(() => !isWindowOpen(loginFocusHwnd), 10_000)

  check(
    (await errOf('signOutWebAccount', [accA.id])) === 'Take another deck first, then log out.',
    'log out is refused while a page of that account is on air'
  )
  check(
    (await errOf('removeWebAccount', [accA.id])) ===
      'Take another deck first, then remove the account.',
    'remove is refused while a page of that account is on air'
  )
  check(
    (await errOf('setWebUrl', [deckA.id, `${base}/whoami?tag=A`, accB.id])) ===
      'Take another deck first, then change the account.',
    'Edit URL account change is refused while the page is on air'
  )

  whoamiHits.length = 0
  check(
    (await errOf('signOutWebAccount', [accB.id])) === null,
    'logging out another account succeeds while account A is on air'
  )
  const onAir = await win.evaluate(() => window.api.getSession().then((s) => s.state))
  check(
    onAir.shown?.web?.deckId === deckA.id && !onAir.webHold,
    'another account log out does not disturb or HOLD the on-air page'
  )
  const hitBOut = await hit('B', 30_000)
  check(
    hitBOut && hitBOut.cookie === '',
    `logged-out account B reloaded without its cookie (got "${hitBOut?.cookie}")`
  )

  // A logged-out account has no dot, and "Open browser" logs it in again and closes by itself.
  await openAccounts()
  await choose(accB.name)
  await settingsWhen((s) => s.webAccount === accB.id)
  check(
    (await dot().count()) === 0 &&
      (await settings()).webAccounts.find((a) => a.id === accB.id).loggedIn === false,
    'log out takes the dot away and keeps the name'
  )
  await win.getByTestId('web-account-menu').click()
  check(
    (await win.getByTestId('web-account-logout').getAttribute('aria-disabled')) === 'true',
    '"Log out" is off for a logged-out account'
  )
  await win.keyboard.press('Escape')
  await app.setWebLoginUrl(doneUrl('Account 2'))
  await menu('browser')
  check(
    Boolean(await settingsWhen((s) => s.webAccounts.find((a) => a.id === accB.id).loggedIn)),
    'Open browser of a logged-out account logs it in'
  )
  await dot().waitFor()
  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })

  await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  whoamiHits.length = 0
  await win.evaluate(
    ([d, u, p]) => window.api.setWebUrl(d, u, p),
    [deckB.id, `${base}/whoami?tag=B-in-A`, accA.id]
  )
  const hitBInA = await hit('B-in-A', 30_000)
  check(
    hitBInA?.cookie === 'alice',
    `Edit URL changing account reopens the page in the other account (got "${hitBInA?.cookie}")`
  )

  // 9. Restart.
  whoamiHits.length = 0
  await restart()
  await win.evaluate((e) => window.api.selectEvent(e), eventId)
  const hitARestart = await hit('A')
  await hit('ghost')
  check(
    hitARestart?.cookie === 'alice',
    `cookie of account A survives a restart (got "${hitARestart?.cookie}")`
  )
  check(
    (await app.getWebDebug())[deckGhost.id]?.profile === 'default',
    'an unknown account opens without an account'
  )
  check(
    Boolean(broken) && !fs.existsSync(path.join(profiles, broken)),
    'the folder of a broken-off login is gone after a restart'
  )

  // 10. Log out WITHOUT an open page really clears cookies.
  const emptyEv = await win.evaluate(() => window.api.createEvent('Empty'))
  await win.evaluate((e) => window.api.selectEvent(e), emptyEv.id)
  await until(async () => Object.keys((await app.getWebDebug()) || {}).length === 0, 15_000)
  await win.evaluate((id) => window.api.signOutWebAccount(id), accA.id)
  whoamiHits.length = 0
  await win.evaluate((e) => window.api.selectEvent(e), eventId)
  const hitAOut = await hit('A')
  check(
    hitAOut && hitAOut.cookie === '',
    `log out without an open page really clears cookies (got "${hitAOut?.cookie}")`
  )

  // 11. Remove, and the words of its question.
  const inB = await addDeck(`${base}/whoami?tag=in-b`, 'In B', accB.id)
  await openAccounts()
  const question = () => win.getByTestId('web-account-remove-confirm')
  const removeInUse = async (name) => {
    await choose(name)
    await menu('remove')
    await question().waitFor()
    const text = await question().textContent()
    await win.getByTestId('web-account-remove-yes').click()
    await question().waitFor({ state: 'detached' })
    return text
  }
  const askedB = await removeInUse(accB.name)
  check(
    askedB.includes('Its logins are deleted from this PC. Its web pages open with Olivia Rhye.'),
    `Remove names the account the pages then open with (got "${askedB}")`
  )
  const decks = await win.evaluate((e) => window.api.listDecks(e), eventId)
  check(
    !decks.find((d) => d.id === inB.id)?.web?.profile,
    'remove leaves the account web pages without it'
  )
  check(
    (await app.getWebDebug())[inB.id]?.profile === 'default',
    'open pages of the removed account reopen without it'
  )

  await win.evaluate((id) => window.api.setWebAccount(id), accA.id)
  const askedA = await removeInUse(accA.name)
  check(
    askedA.includes('Its web pages open without an account.'),
    `removing the first account says its pages have none (got "${askedA}")`
  )
  check(
    (await settings()).webAccount === accC.id && fs.existsSync(path.join(profiles, 'default')),
    'the next account is in use and the default folder stays'
  )
  check(
    (await errOf('setWebUrl', [first.id, `${base}/whoami?tag=first`, 'default'])) === null,
    'a page without an account can stay without one'
  )

  // A folder Windows still holds is deleted at the next start.
  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })
  const folderC = path.join(profiles, accC.id)
  fs.mkdirSync(folderC, { recursive: true })
  const unlockC = await holdFileLock(path.join(folderC, 'held.lock'))
  await openAccounts()
  const askedC = await removeInUse(accC.name)
  check(
    !askedC.includes('Its web pages'),
    `an account no page uses asks about its logins only (got "${askedC}")`
  )
  check(
    (await win.getByTestId('web-account-login').count()) === 1 &&
      (await settings()).webAccounts.length === 0,
    'removing the last account leads back to the Log in button'
  )
  await unlockC()
  await restart()
  check(!fs.existsSync(folderC), 'a folder Windows held after Remove is deleted at the next start')

  // 12. Ten accounts, a long name and a narrow window: pictures 9, 10 and 11.
  await session.app.close()
  session = null
  const longName = 'Very long account name for the big stage'
  const names = [
    longName,
    'Sienna Hewitt',
    'Main hall',
    'Side stage',
    'Registration desk',
    'Account 6',
    'Account 7',
    'Press room',
    'Streaming team',
    'Spare laptop'
  ]
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({
      ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')),
      webAccounts: names.map((name, i) => ({ id: i ? `acc-${i}` : 'default', name, loggedIn: !i })),
      webAccount: 'default'
    })
  )
  await restart()
  await openAccounts()
  for (const mode of ['Dark', 'Light']) {
    await setTheme(mode)
    const theme = mode.toLowerCase()
    await switcher().click()
    await win.getByRole('menuitemradio', { name: longName }).waitFor()
    await shot(`account-9-long-name-${theme}`)
    await shot(`account-10-ten-accounts-${theme}`)
    check(
      (await win.getByTestId('web-account-add').getAttribute('aria-disabled')) === 'true' &&
        (await win.getByText('10 accounts is the most. Remove one to add another.').isVisible()),
      `with ten accounts "Add account" is off and says why (${theme})`
    )
    await win.keyboard.press('Escape')
    await win.getByRole('menu').waitFor({ state: 'detached' })
    await win.setViewportSize({ width: 800, height: 851 })
    await switcher().click()
    await win.getByRole('menuitemradio', { name: longName }).waitFor()
    await shot(`account-11-800-${theme}`)
    await win.keyboard.press('Escape')
    await win.getByRole('menu').waitFor({ state: 'detached' })
    check(
      await switcher()
        .getByTitle(longName)
        .evaluate((el) => el.scrollWidth > el.clientWidth),
      `a long name ends in an ellipsis (${theme})`
    )
    await win.setViewportSize({ width: 1440, height: 851 })
    await win.getByTestId('settings-nav-appearance').waitFor()
  }
  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })

  // 13. Memory measurement on GitHub (do not optimise, just measure):
  //     1 page in 1 account, 3 pages in 1 account, 3 pages in 3 accounts.
  async function measureCase(label, specs) {
    const ev = await win.evaluate((n) => window.api.createEvent(n), `Mem ${label}`)
    await win.evaluate((e) => window.api.selectEvent(e), ev.id)
    await until(async () => Object.keys((await app.getWebDebug()) || {}).length === 0, 15_000)
    const ids = []
    for (let i = 0; i < specs.length; i++) {
      const d = await win.evaluate(
        ([e, u, n, p]) => window.api.addWebDeck(e, u, n, p),
        [ev.id, `${base}/whoami?tag=${label}-${i}`, `${label}-${i}`, specs[i]]
      )
      ids.push(d.id)
    }
    await until(async () => {
      const dbg = (await app.getWebDebug()) || {}
      for (const id of ids) await app.webFrame(id)
      return ids.every((id) => dbg[id]?.status === 'ready')
    }, 60_000)
    await sleep(4000)
    const samples = []
    for (let s = 0; s < 3; s++) {
      samples.push(measureWebBridgeMemory(app.raw.child.pid))
      if (s < 2) await sleep(1000)
    }
    const med = (arr) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)]
    memoryReport[label] = {
      samples,
      medianWorkingSetMB: med(samples.map((x) => x.workingSetMB ?? 0)),
      medianPrivateMB: med(samples.map((x) => x.privateMB ?? 0)),
      procs: med(samples.map((x) => x.procs ?? 0)),
      webviewProcs: med(samples.map((x) => x.webviewProcs ?? 0))
    }
    console.log(`memory [${label}]:`, JSON.stringify(memoryReport[label]))
  }

  await measureCase('1-page-1-account', ['default'])
  await measureCase('3-pages-1-account', ['default', 'default', 'default'])
  await measureCase('3-pages-3-accounts', ['default', 'acc-1', 'acc-2'])
  if (artifactDir) {
    fs.writeFileSync(
      path.join(artifactDir, 'memory.json'),
      JSON.stringify(memoryReport, null, 2)
    )
  }
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  if (session) await session.app.close().catch(() => undefined)
  server.close()
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  } catch {
    // Best-effort temp cleanup.
  }
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
