// E2E of the app:// origin: all four windows load over it, fonts, thumbnails, vector PDF and
// CORS video work, and preferences saved under file:// are carried over once.
// PPT_E2E_EXE=<packaged executable> runs the packaged build instead of out/.
// Run: npm run test:e2e:app-scheme
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { launchElectron, skipIfQuiet } from './launch.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { selectOption, waitForOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const exe = process.env.PPT_E2E_EXE ? path.resolve(process.env.PPT_E2E_EXE) : null
if (exe) skipIfQuiet('packaged app-scheme run ignores PPT_QUIET_E2E and opens visible windows')

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

async function until(fn, what, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(150)
  }
  throw new Error(`ASSERT: ${what}`)
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-app-'))
const dump = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-app-dump-'))
const env = {
  ...process.env,
  PPT_SHARE_USER_DATA: userData,
  PPT_OUTPUT_DUMP: dump,
  PPT_SKIP_HOME: '1',
  PPT_OMT_FAKE: '1',
  ELECTRON_RENDERER_URL: '',
  // A packaged build must never download or install a real update from a test run.
  ...(exe ? { PPT_UPDATE_FAKE: '1' } : {})
}

// Old preferences under file:// (the seed script runs in the dev Electron on the same data).
const electronExe = createRequire(import.meta.url)('electron')
execFileSync(electronExe, [...linuxArgs, path.join(root, 'e2e/fixtures/seed-file-ls.cjs')], { env })

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end('<!doctype html><title>page</title><p>page</p>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

const APP_PAGE = 'app://bridgecast/index.html'
const launch = async () => {
  const app = await launchElectron(exe ? { executablePath: exe, env } : { env })
  await installConsoleGuard(app)
  return app
}

/** The window whose URL passes `pred`; the hidden storage windows come and go before it. */
const windowWhere = (app, pred, what) =>
  until(async () => app.windows().find((w) => pred(w.url())), what)
const operatorOf = async (app) => {
  const win = await windowWhere(
    app,
    (u) => u.startsWith(APP_PAGE) && !/#\/(output|prepare)/.test(u),
    `the operator window starts with ${APP_PAGE}`
  )
  await win.waitForSelector('.app')
  return win
}
const theme = (win) => win.evaluate(() => document.documentElement.dataset.theme)

let app = await launch()
try {
  const logs = []
  const watch = (page) => {
    page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`))
    page.on('pageerror', (e) => logs.push(`pageerror: ${e}`))
  }
  app.on('window', watch)
  let win = await operatorOf(app)
  check(win.url().startsWith(APP_PAGE), `operator window on ${win.url()}`)
  for (const page of app.windows()) watch(page)
  // Reload so that load-time refusals (CSP, CORS) are seen too.
  await win.reload()
  await win.waitForSelector('.app')
  check(true, 'operator window loaded')
  check(fs.existsSync(path.join(userData, 'ls-migrated')), 'the ls-migrated marker is written')
  const stored = await win.evaluate(() => localStorage.getItem('theme'))
  check(
    stored === 'light' && (await theme(win)) === 'light',
    'the theme saved under file:// is carried over'
  )

  const fonts = await win.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].map((f) => f.status)
  })
  check(fonts.includes('loaded') && !fonts.includes('error'), 'fonts loaded')

  // The permission handlers get the full page URL: a microphone request must not be denied.
  const mic = await win.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (s) => {
        for (const t of s.getTracks()) t.stop()
        return 'granted'
      },
      (e) => e.name
    )
  )
  check(mic !== 'NotAllowedError', `getUserMedia under app:// is not denied (${mic})`)

  // --- Event, PDF, thumbnail ---
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Scheme Event')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Scheme Event' }).waitFor()

  // --- HDMI output on a simulated second display ---
  const p = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay()
    return { id: d.id, label: d.label, bounds: d.bounds }
  })
  const b = p.bounds
  await app.evaluate(
    (_e, l) => globalThis.__pptHdmiFakeDisplays(l),
    [
      {
        id: p.id,
        label: p.label || 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
      {
        id: 515151,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
      }
    ]
  )
  const pop = win.locator('[data-testid=output-popover][data-popover=hdmi]')
  if (!(await pop.isVisible().catch(() => false))) await win.getByTestId('output-chip-hdmi').click()
  await pop.waitFor()
  const select = pop.getByLabel('Target display')
  await waitForOption(select, (o) => o.value === '515151')
  await selectOption(select, '515151')
  await pop.getByTestId('hdmi-switch').click()
  await win.locator('[data-testid=hdmi-status][data-tone=ok]').waitFor({ timeout: 15_000 })
  await win.keyboard.press('Escape')
  const hdmi = await windowWhere(app, (u) => u === `${APP_PAGE}#/output`, 'HDMI window URL')
  check(true, `HDMI window on ${hdmi.url()}`)

  await win.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample.pdf'))
  await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })
  await until(
    () =>
      win.evaluate(() =>
        [...document.querySelectorAll('img')].some(
          (i) => i.src.includes('/thumbs/') && i.naturalWidth > 0
        )
      ),
    'a slide thumbnail has naturalWidth > 0'
  )
  check(true, 'PDF imported; thumbnail drawn')

  await win.keyboard.press('Space')
  await until(
    () =>
      hdmi.evaluate(() =>
        [...document.querySelectorAll('.output-layer canvas')].some((c) => c.width > 0)
      ),
    'a vector PDF page renders on the output'
  )
  check(true, 'vector PDF page on the output (source.pdf fetched cross-origin)')

  // --- Video with crossorigin (needed for Web Audio) ---
  await win.evaluate(
    async (dir) => {
      const { eventId } = await window.api.getSession()
      await window.api.importDecks(eventId, [{ id: 'e2e-app-video', path: dir }])
    },
    path.join(root, 'fixtures/video-deck')
  )
  const videoDeck = win.locator('.deck:not(.busy):not(.err)', {
    has: win.locator('.name', { hasText: /^video-deck$/ })
  })
  await videoDeck.waitFor({ timeout: 60_000 })
  await videoDeck.click()
  const video = await until(
    () =>
      hdmi.evaluate(() => {
        const v = document.querySelector('.output-layer video')
        return v && v.videoWidth > 0 ? { cors: v.crossOrigin, src: v.currentSrc } : null
      }),
    'a video renders on the output'
  )
  check(video.cors === 'anonymous', `<video crossorigin> renders (${video.src})`)

  // --- OMT and Prepare windows ---
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))
  await windowWhere(app, (u) => u === `${APP_PAGE}#/output?role=omt`, 'OMT window URL')
  check(true, 'OMT window on app://')
  await win.evaluate(async (url) => {
    const { eventId } = await window.api.getSession()
    const deck = await window.api.addWebDeck(eventId, url)
    await window.api.openPrepare(deck.id)
  }, `http://127.0.0.1:${server.address().port}/`)
  const prep = await windowWhere(
    app,
    (u) => u.startsWith(`${APP_PAGE}#/prepare`),
    'Prepare window URL'
  )
  check(true, `Prepare window on ${prep.url()}`)

  // --- The handler refuses traversal ---
  for (const url of ['app://bridgecast/../x', 'app://bridgecast/%2e%2e%2fx.js']) {
    const status = await win.evaluate((u) => fetch(u).then((r) => r.status), url)
    check(status >= 400 && status < 500, `fetch ${url} answers ${status}`)
  }
  // The two refused fetches above are logged by Chromium as failed resources, not as these.
  const refused = logs.filter((l) => /Refused|CORS|pageerror/i.test(l))
  check(refused.length === 0, `no Refused/CORS console error ${refused.join(' | ')}`)

  // --- A changed preference stays after a restart (the copy does not run again) ---
  await win.evaluate(() => localStorage.setItem('theme', 'dark'))
  await app.close()
  app = await launch()
  win = await operatorOf(app)
  check((await theme(win)) === 'dark', 'the changed theme is kept after a relaunch')
  console.log('app-scheme e2e passed')
} finally {
  await app.close().catch(() => {})
  server.close()
}
