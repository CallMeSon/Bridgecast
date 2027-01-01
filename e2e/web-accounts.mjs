// End-to-end verification of Website accounts in the Rust (Tauri) app on Windows with the real
// web-bridge.exe helper (WebView2). No real Google or external sign-in: a local HTTP test server
// sets and reads a cookie.
// Also captures dark & light screenshots and measures WebView2 memory across 1 and 3 pages in 1
// and 3 accounts.
// Run: node e2e/web-accounts.mjs --backend=tauri --show-windows
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { launchApp, skipIfQuiet, waitForAnswer } from './driver/index.mjs'
import { selectOption } from './select.mjs'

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

// Local test server: /login sets a cookie, /whoami reads and shows it.
const loginHits = []
const whoamiHits = []
function readCookie(req) {
  const m = /(?:^|;\s*)bc_user=([^;]+)/.exec(req.headers.cookie || '')
  return m ? decodeURIComponent(m[1]) : ''
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1')
  if (u.pathname === '/login') {
    const who = u.searchParams.get('who') || 'user'
    const dark = u.searchParams.get('theme') === 'dark'
    loginHits.push(who)
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'set-cookie': `bc_user=${encodeURIComponent(who)}; Path=/; Max-Age=86400; SameSite=Lax`,
      connection: 'close'
    })
    const bg = dark ? '#111827' : '#ffffff'
    const fg = dark ? '#f9fafb' : '#111827'
    const card = dark ? '#1f2937' : '#f3f4f6'
    res.end(`<!doctype html><title>Sign in test</title><body style="margin:0;font-family:Segoe UI,sans-serif;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;height:100vh"><div style="padding:32px 40px;border-radius:12px;background:${card};text-align:center"><h1 style="margin:0 0 8px;font-size:22px">Signed in as ${who}</h1><p style="margin:0;opacity:0.75">Test login page for Bridgecast website accounts</p></div></body>`)
    return
  }
  if (u.pathname === '/whoami') {
    const tag = u.searchParams.get('tag') || 'page'
    const cookie = readCookie(req)
    whoamiHits.push({ tag, cookie, at: Date.now() })
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'close'
    })
    res.end(`<!doctype html><title>${tag}:${cookie || 'guest'}</title><body style="margin:0;background:#1e3a5f;color:#fff;font-family:Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh"><h1 style="font-size:48px">${tag} = ${cookie || 'guest'}</h1></body>`)
    return
  }
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end('<!doctype html><title>Blank</title><body style="background:#222"></body>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-accounts-'))
const dataDir = path.join(tmp, 'data')
fs.mkdirSync(path.join(dataDir, 'web-profile', 'default'), { recursive: true })
// Existing logins marker in "default" and old settings.json without webAccounts/webAccount.
const defaultMarker = path.join(dataDir, 'web-profile', 'default', 'owner-existing.marker')
fs.writeFileSync(defaultMarker, 'keep-me')
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ pptPlayer: 'powerpoint' }))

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
  await app.setWindowSize(win, 1280, 860)
  return { app, win }
}

const settingsPart = (win, id) => win.getByTestId(`settings-nav-${id}`).click()

/** Opens Settings on Website accounts. */
async function openAccounts(win) {
  await win.click('button.gear')
  await settingsPart(win, 'accounts')
}

/** The theme is another part of Settings; ends back on Website accounts. */
async function setTheme(win, mode) {
  await settingsPart(win, 'appearance')
  await win.getByTestId('settings-theme').getByRole('tab', { name: mode }).click()
  await win.waitForFunction(
    (m) => document.documentElement.dataset.theme === m.toLowerCase(),
    mode
  )
  await settingsPart(win, 'accounts')
  await sleep(200)
}

async function shot(win, name) {
  if (!artifactDir) return
  await win.screenshot({ path: path.join(artifactDir, name) })
}

let session = null
const memoryReport = {}
try {
  session = await startApp()
  let { app, win } = session

  // 1. Default folder survives settings upgrade.
  const initialSettings = await win.evaluate(() => window.api.getSettings())
  check(
    initialSettings.webAccounts?.length === 1 &&
      initialSettings.webAccounts[0].id === 'default' &&
      initialSettings.webAccounts[0].name === 'Main account' &&
      initialSettings.webAccount === 'default',
    'old settings default to Main account (id "default")'
  )
  await win.evaluate(() => window.api.setDefaultCanvas({ width: 1920, height: 1080 }))
  check(fs.existsSync(defaultMarker), 'the default folder survives an update of the settings')

  // Create event for deck tests.
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Accounts')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Accounts' }).waitFor()
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))

  // With one account, Add web page looks as today (no Account select).
  await win.getByTestId('add-web').first().click()
  await win.getByTestId('add-web-dialog').waitFor()
  check(
    (await win.getByTestId('add-web-account').count()) === 0,
    'Add web page hides the Account select when only one account exists'
  )
  await win.keyboard.press('Escape')
  await win.getByTestId('add-web-dialog').waitFor({ state: 'detached' })

  // 2. Settings with 1 account (dark & light screenshots).
  await openAccounts(win)
  await win.getByTestId('settings-web-accounts').waitFor()
  await win.getByTestId('settings-web-accounts').scrollIntoViewIfNeeded()
  check(
    await win
      .getByTestId('settings-web-accounts')
      .getByText('Web pages you add open logged in with the account in use.')
      .isVisible(),
    'Settings shows Website accounts heading and supporting line'
  )
  await setTheme(win, 'Dark')
  await win.getByTestId('settings-web-accounts').scrollIntoViewIfNeeded()
  await shot(win, 'settings-1-dark.png')
  await setTheme(win, 'Light')
  await win.getByTestId('settings-web-accounts').scrollIntoViewIfNeeded()
  await shot(win, 'settings-1-light.png')

  // 3. Add account dialog validation + screenshots + opens login window.
  await win.getByTestId('web-account-add').click()
  await win.getByTestId('web-account-name-dialog').waitFor()
  await shot(win, 'add-account-light.png')
  const nameDialog = win.getByTestId('web-account-name-dialog')
  await nameDialog.getByRole('button', { name: 'Add account' }).click()
  check(
    (await win.getByTestId('web-account-name-error').textContent())?.includes('Enter a name.'),
    'Add account refuses an empty name'
  )
  await win.getByTestId('web-account-name').fill('main account')
  await nameDialog.getByRole('button', { name: 'Add account' }).click()
  check(
    (await win.getByTestId('web-account-name-error').textContent())?.includes('already exists'),
    'Add account refuses a duplicate name (case-insensitive)'
  )
  // Dark screenshot of the Add account question.
  await win.keyboard.press('Escape')
  await win.getByTestId('web-account-name-dialog').waitFor({ state: 'detached' })
  await setTheme(win, 'Dark')
  await win.getByTestId('web-account-add').click()
  await win.getByTestId('web-account-name-dialog').waitFor()
  await shot(win, 'add-account-dark.png')

  // Add Account A -> saves and opens login window -> sets cookie "alice".
  await app.setWebLoginUrl(`${base}/login?who=alice&theme=dark`)
  loginHits.length = 0
  await win.getByTestId('web-account-name').fill('Account A')
  await nameDialog.getByRole('button', { name: 'Add account' }).click()
  await win.getByTestId('web-account-name-dialog').waitFor({ state: 'detached' })
  check(
    Boolean(await until(() => loginHits.includes('alice'), 30_000)),
    'Add account opens the login window in the new profile'
  )
  const settingsAfterA = await win.evaluate(() => window.api.getSettings())
  const accA = settingsAfterA.webAccounts.find((a) => a.name === 'Account A')
  check(Boolean(accA), 'Account A is saved in settings')

  // Second press brings the same login window to the front (same HWND).
  const hwndA1 = await win.evaluate((id) => window.api.openWebAccountLogin(id), accA.id)
  const hwndA2 = await win.evaluate((id) => window.api.openWebAccountLogin(id), accA.id)
  check(
    Boolean(hwndA1) && hwndA1 === hwndA2,
    'a second login press reuses and brings forward the single login window'
  )
  await sleep(1500)
  if (artifactDir) captureHwnd(hwndA1, path.join(artifactDir, 'login-window-dark.png'))
  closeHwnd(hwndA1)
  await until(() => !isWindowOpen(hwndA1), 10_000)

  // Add Account B (sets cookie "bob", also capture light login window screenshot).
  await app.setWebLoginUrl(`${base}/login?who=bob&theme=light`)
  loginHits.length = 0
  const addedB = await win.evaluate(() => window.api.addWebAccount('Account B'))
  const accB = addedB.account
  const hwndB = await win.evaluate((id) => window.api.openWebAccountLogin(id), accB.id)
  check(Boolean(await until(() => loginHits.includes('bob'), 30_000)), 'Account B login window set cookie')
  await sleep(1500)
  if (artifactDir) captureHwnd(hwndB, path.join(artifactDir, 'login-window-light.png'))
  closeHwnd(hwndB)
  await until(() => !isWindowOpen(hwndB), 10_000)

  // Switch active account to Account A via the dropdown.
  const accountSelect = win.getByTestId('web-account-select')
  await selectOption(accountSelect, accA.id)
  await waitForAnswer(win, async (id) => (await window.api.getSettings()).webAccount === id, accA.id)
  check(true, 'selecting Account A sets it as the account in use')

  // Settings with 3 accounts (dropdown open showing all 3) & menu screenshots (dark & light).
  await setTheme(win, 'Dark')
  await win.getByTestId('settings-web-accounts').scrollIntoViewIfNeeded()
  await accountSelect.locator('button').click()
  await win.locator('[role=listbox]').waitFor({ state: 'visible' })
  await sleep(250)
  await shot(win, 'settings-3-dark.png')
  await win.locator('[role=listbox] [data-slot=select-item]').first().press('Escape')
  await win.locator('[role=listbox]').waitFor({ state: 'detached' })
  await win.getByTestId('web-account-menu').click()
  await win.getByTestId('web-account-rename').waitFor()
  await sleep(250)
  await shot(win, 'menu-dark.png')
  await win.keyboard.press('Escape')

  await setTheme(win, 'Light')
  await win.getByTestId('settings-web-accounts').scrollIntoViewIfNeeded()
  await accountSelect.locator('button').click()
  await win.locator('[role=listbox]').waitFor({ state: 'visible' })
  await sleep(250)
  await shot(win, 'settings-3-light.png')
  await win.locator('[role=listbox] [data-slot=select-item]').first().press('Escape')
  await win.locator('[role=listbox]').waitFor({ state: 'detached' })
  await win.getByTestId('web-account-menu').click()
  await win.getByTestId('web-account-rename').waitFor()
  await sleep(250)
  await shot(win, 'menu-light.png')
  await win.keyboard.press('Escape')

  // Add Account C (for locked-folder remove test).
  const addedC = await win.evaluate(() => window.api.addWebAccount('Account C'))
  const accC = addedC.account

  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })

  // 4. Add web page with Account select screenshots (light & dark).
  await win.getByTestId('add-web').first().click()
  await win.getByTestId('add-web-dialog').waitFor()
  check(
    (await win.getByTestId('add-web-account').getAttribute('data-value')) === accA.id,
    'Add web page pre-selects the account in use'
  )
  await shot(win, 'add-web-light.png')
  await win.keyboard.press('Escape')
  await win.getByTestId('add-web-dialog').waitFor({ state: 'detached' })

  await openAccounts(win)
  await setTheme(win, 'Dark')
  await win.getByTestId('settings-back').click()
  await win.getByTestId('settings-page').waitFor({ state: 'detached' })

  await win.getByTestId('add-web').first().click()
  await win.getByTestId('add-web-dialog').waitFor()
  await shot(win, 'add-web-dark.png')
  await win.keyboard.press('Escape')
  await win.getByTestId('add-web-dialog').waitFor({ state: 'detached' })

  // 5. Cookie isolation: page of A sees "alice", page of B sees "bob" (not "alice").
  whoamiHits.length = 0
  const deckA = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Page A'),
    [eventId, `${base}/whoami?tag=A`]
  )
  const deckB = await win.evaluate(
    ([e, u, p]) => window.api.addWebDeck(e, u, 'Page B', p),
    [eventId, `${base}/whoami?tag=B`, accB.id]
  )
  const hitA = await until(() => whoamiHits.find((h) => h.tag === 'A'), 60_000)
  const hitB = await until(() => whoamiHits.find((h) => h.tag === 'B'), 60_000)
  check(hitA?.cookie === 'alice', `a cookie set in the login window of account A is there in a page of A (got "${hitA?.cookie}")`)
  check(
    hitB && hitB.cookie !== 'alice' && hitB.cookie === 'bob',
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

  // Changing account in use does not change existing pages.
  await win.evaluate(() => window.api.setWebAccount('default'))
  const debugAfterSwitch = await app.getWebDebug()
  check(
    debugAfterSwitch[deckA.id]?.profile === accA.id && debugAfterSwitch[deckB.id]?.profile === accB.id,
    'changing the account in use changes nothing for pages that exist'
  )

  // 6. Unknown account opens with Main account.
  const deckGhost = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Ghost'),
    [eventId, `${base}/whoami?tag=ghost`]
  )
  // Write an unknown profile id into deck.json and reload after restart (tested below) or open in a new event.
  const ghostPath = path.join(dataDir, 'decks', deckGhost.id, 'deck.json')
  const ghostJson = JSON.parse(fs.readFileSync(ghostPath, 'utf8'))
  ghostJson.web.profile = 'unknown-other-pc-id'
  fs.writeFileSync(ghostPath, JSON.stringify(ghostJson, null, 2))

  // 7. On-air refusals: Log out, Remove, and Edit URL account change refused while A is on air,
  //    while Account B's Log out succeeds without touching or holding A.
  await until(async () => {
    await app.webFrame(deckA.id)
    return (await app.getWebDebug())?.[deckA.id]?.status === 'ready'
  }, 60_000)
  await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deckA.id)

  // While a page is on air and the login window has focus, the background clicker stays inactive
  // so typing arrow or Page keys in the login window never steps the live slide.
  await app.setWebLoginUrl(`${base}/login?who=alice&theme=dark`)
  const loginFocusHwnd = await win.evaluate((id) => window.api.openWebAccountLogin(id), accA.id)
  await sleep(600)
  const clickerWhileLogin = await app.getClickerStatus()
  check(
    clickerWhileLogin.active === false,
    'background clicker stays inactive while the login window has focus'
  )
  closeHwnd(loginFocusHwnd)
  await until(() => !isWindowOpen(loginFocusHwnd), 10_000)

  const errOf = (fn, arg) =>
    win.evaluate(
      ([f, a]) =>
        window.api[f](...a).then(
          () => null,
          (e) => (e instanceof Error ? e.message : String(e))
        ),
      [fn, arg]
    )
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

  // Another account's Log out succeeds while A is on air, and A stays live without HOLD!
  whoamiHits.length = 0
  check(
    (await errOf('signOutWebAccount', [accB.id])) === null,
    'logging out another account succeeds while account A is on air'
  )
  const stAfterOtherSignOut = await win.evaluate(() => window.api.getSession().then((s) => s.state))
  check(
    stAfterOtherSignOut.shown?.web?.deckId === deckA.id && !stAfterOtherSignOut.webHold,
    'another account log out does not disturb or HOLD the on-air page'
  )
  const hitBAfterLogout = await until(() => whoamiHits.find((h) => h.tag === 'B'), 30_000)
  check(
    hitBAfterLogout && hitBAfterLogout.cookie === '',
    `logged-out account B reloaded without its cookie (got "${hitBAfterLogout?.cookie}")`
  )

  // Off air: Edit URL changes deck B to Account A -> reopens in A and sees "alice".
  await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  whoamiHits.length = 0
  await win.evaluate(([d, u, p]) => window.api.setWebUrl(d, u, p), [
    deckB.id,
    `${base}/whoami?tag=B-in-A`,
    accA.id
  ])
  const hitBInA = await until(() => whoamiHits.find((h) => h.tag === 'B-in-A'), 30_000)
  check(
    hitBInA?.cookie === 'alice',
    `Edit URL changing account reopens the page in the other account (got "${hitBInA?.cookie}")`
  )

  // 8. Restart: cookie in A survives restart, and unknown-account deck opens with Main account.
  await app.close()
  session = null
  whoamiHits.length = 0
  session = await startApp()
  app = session.app
  win = session.win
  await win.evaluate((e) => window.api.selectEvent(e), eventId)
  const hitARestart = await until(() => whoamiHits.find((h) => h.tag === 'A'), 60_000)
  const hitGhostRestart = await until(() => whoamiHits.find((h) => h.tag === 'ghost'), 60_000)
  const debugAfterRestart = await app.getWebDebug()
  check(
    hitARestart?.cookie === 'alice',
    `cookie of account A survives a restart (got "${hitARestart?.cookie}")`
  )
  check(
    debugAfterRestart[deckGhost.id]?.profile === 'default' && hitGhostRestart?.cookie === '',
    'an unknown account opens with Main account'
  )

  // 9. Log out WITHOUT an open page really clears cookies!
  const emptyEv = await win.evaluate(() => window.api.createEvent('Empty'))
  await win.evaluate((e) => window.api.selectEvent(e), emptyEv.id)
  await until(async () => Object.keys((await app.getWebDebug()) || {}).length === 0, 15_000)
  await win.evaluate((id) => window.api.signOutWebAccount(id), accA.id)
  whoamiHits.length = 0
  await win.evaluate((e) => window.api.selectEvent(e), eventId)
  const hitAAfterNoPageLogout = await until(() => whoamiHits.find((h) => h.tag === 'A'), 60_000)
  check(
    hitAAfterNoPageLogout && hitAAfterNoPageLogout.cookie === '',
    `log out without an open page really clears cookies (got "${hitAAfterNoPageLogout?.cookie}")`
  )

  // 10. Remove moves pages to Main account, and a locked folder is deleted on next start.
  await win.evaluate((id) => window.api.removeWebAccount(id), accA.id)
  const decksAfterRemove = await win.evaluate((e) => window.api.listDecks(e), eventId)
  const movedA = decksAfterRemove.find((d) => d.id === deckA.id)
  const movedB = decksAfterRemove.find((d) => d.id === deckB.id)
  check(
    !movedA?.web?.profile && !movedB?.web?.profile,
    'remove moves the account web pages to Main account'
  )
  const debugAfterRemove = await app.getWebDebug()
  check(
    debugAfterRemove[deckA.id]?.profile === 'default' &&
      debugAfterRemove[deckB.id]?.profile === 'default',
    'open pages of the removed account reopen in Main account'
  )

  // Locked folder test on Account C.
  const folderC = path.join(dataDir, 'web-profile', accC.id)
  fs.mkdirSync(folderC, { recursive: true })
  const unlockC = await holdFileLock(path.join(folderC, 'held.lock'))
  await win.evaluate((id) => window.api.removeWebAccount(id), accC.id)
  const settingsAfterRemoveC = await win.evaluate(() => window.api.getSettings())
  check(
    !settingsAfterRemoveC.webAccounts.some((a) => a.id === accC.id),
    'removed account with held folder is no longer offered'
  )
  await unlockC()
  await app.close()
  session = null
  session = await startApp()
  app = session.app
  win = session.win
  check(
    !fs.existsSync(folderC),
    'a folder Windows held after Remove is deleted at the next start'
  )

  // 11. Memory measurement on GitHub (do not optimise, just measure):
  //     1 page in 1 account, 3 pages in 1 account, 3 pages in 3 accounts.
  const memAcc2 = (await win.evaluate(() => window.api.addWebAccount('Mem 2'))).account
  const memAcc3 = (await win.evaluate(() => window.api.addWebAccount('Mem 3'))).account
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
  await measureCase('3-pages-3-accounts', ['default', memAcc2.id, memAcc3.id])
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
