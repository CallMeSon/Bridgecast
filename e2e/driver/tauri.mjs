// Tauri 2 + WebView2 CDP backend for the shared E2E driver (Windows).
//
// Why WebView2 CDP + localhost Rust control API (and not tauri-driver / msedgedriver):
// - Reuses Playwright's full Page API (locators, getByRole, setInputFiles, CDP focus emulation)
//   with zero new npm dependencies and without rewriting 31 Playwright suites to WebDriverIO.
// - Exposes every Tauri WebView2 window (operator, output, prepare) as a Playwright Page.
// - Immune to evergreen WebView2 <-> msedgedriver version-mismatch breakage on Windows.
// - Keeps off-screen quiet mode working via Emulation.setFocusEmulationEnabled without ever
//   stealing OS focus or touching the pointer.
// - Never hardcodes debugging ports in tauri.conf.json: sets WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
//   per test process only (and ppt.rs strips it before spawning child WebView2 helpers), while the
//   localhost control server is compiled only under Cargo's opt-in `e2e` feature.
import { guardScreen, NO_KEYBOARD_TOOLTIPS, suppressTooltips } from './screen-guard.mjs'
import { execFileSync, spawn } from 'node:child_process'
import * as crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { isQuietMode } from '../launch.mjs'
import { samplePngBuffer } from './png.mjs'

const DEFAULT_TARGET_DIR = 'C:\\Users\\PC\\.cache\\bridgecast-target'

/** Error raised when a suite reaches a feature not yet ported to the Tauri Rust core. */
export class TauriGapError extends Error {
  constructor(feature, reason) {
    super(`TAURI_GAP [${feature}]: ${reason}`)
    this.name = 'TauriGapError'
    this.feature = feature
    this.reason = reason
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

export function resolveTauriBinary(env = process.env) {
  if (env.BRIDGECAST_TAURI_BIN) return env.BRIDGECAST_TAURI_BIN
  const targetDir = env.CARGO_TARGET_DIR || DEFAULT_TARGET_DIR
  return path.join(targetDir, 'debug', 'bridgecast-tauri.exe')
}

async function attachFocusEmulation(page) {
  try {
    if (page.url().includes('#/output')) return
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  } catch {
    // Page closed before CDP attached or does not support focus emulation.
  }
}

function matchPageByTitle(pages, title) {
  if (title === 'Bridgecast HDMI') {
    return pages.find((p) => p.url().includes('#/output') && !p.url().includes('role=omt')) ?? null
  }
  if (title === 'Bridgecast OMT') {
    return pages.find((p) => p.url().includes('role=omt')) ?? null
  }
  return null
}

export async function launchTauriDriver(options = {}) {
  if (process.platform !== 'win32') {
    throw new TauriGapError('platform', 'Tauri E2E driver is Windows-only during phase 1')
  }
  const { env = {}, quiet = isQuietMode() } = options
  const bin = resolveTauriBinary({ ...process.env, ...env })
  if (!fs.existsSync(bin)) {
    throw new Error(
      `Tauri e2e binary not found at ${bin}. Build it first with: npm run build:tauri:e2e`
    )
  }

  const cdpPort = await getFreePort()
  const ownDataDir = env.PPT_SHARE_USER_DATA
    ? null
    : fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-tauri-data-'))
  const dataDir = env.PPT_SHARE_USER_DATA || ownDataDir
  // Key WebView2's profile folder by dataDir in os.tmpdir() so restarts with the same
  // PPT_SHARE_USER_DATA keep localStorage (theme, tour, layouts) while keeping locked EBWebView
  // files out of the suite's userData directory (which suites delete synchronously in finally).
  const dirKey = crypto.createHash('sha1').update(path.resolve(dataDir)).digest('hex').slice(0, 12)
  const wvUserData = path.join(os.tmpdir(), `bridgecast-wv2-${dirKey}`)
  fs.mkdirSync(wvUserData, { recursive: true })

  // The runner turns animations off, and the app reads that at its first render: asking after
  // the page has loaded (emulateMedia) is too late for rows and the thumb already on screen.
  const browserArgs = [`--remote-debugging-port=${cdpPort}`, '--force-prefers-no-reduced-motion']
  if (quiet) browserArgs.push('--mute-audio', NO_KEYBOARD_TOOLTIPS)

  const childEnv = {
    ...process.env,
    ...env,
    BRIDGECAST_TAURI_QUIET: quiet ? '1' : '0',
    BRIDGECAST_TAURI_DATA: dataDir,
    BRIDGECAST_TAURI_CONTROL_PORT: '0',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: browserArgs.join(' '),
    // The app's own setting, not WebView2's override: a window that misses it has no debug port
    // and no suite can see it.
    BRIDGECAST_TAURI_WEBVIEW_DIR: wvUserData
  }

  if (quiet) await guardScreen()
  const child = spawn(bin, [], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let ctrlPort = null
  let closing = false
  let quitting = false
  let stderrTail = ''
  let crashLogFile = null

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString()
    const m = /BRIDGECAST_TAURI_CONTROL_PORT=(\d+)/.exec(text)
    if (m) ctrlPort = Number(m[1])
  })
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-2000)
    if (process.env.E2E_ECHO_STDERR) process.stderr.write(chunk)
  })
  child.on('exit', (code, signal) => {
    if (!closing && !quitting && crashLogFile) {
      try {
        fs.appendFileSync(
          crashLogFile,
          `${JSON.stringify({
            kind: 'tauri-process-exit',
            text: `unexpected exit code=${code} signal=${signal ?? 'none'}`
          })}\n`
        )
      } catch {
        // Best-effort crash log.
      }
    }
  })

  const killAndCleanup = () => {
    closing = true
    if (child.exitCode === null) {
      try {
        child.kill()
      } catch {
        // Already exited.
      }
    }
    if (ownDataDir) {
      try {
        fs.rmSync(wvUserData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      } catch {
        // WebView2 helper processes may briefly hold a lock in temp on Windows.
      }
      try {
        fs.rmSync(ownDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }

  let browser = null
  let context = null
  try {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(
          `bridgecast-tauri exited early with code ${child.exitCode}: ${stderrTail.trim()}`
        )
      }
      if (ctrlPort) {
        try {
          const res = await fetch(`http://127.0.0.1:${ctrlPort}/status`)
          const cdpRes = await fetch(`http://127.0.0.1:${cdpPort}/json/version`)
          if (res.ok && cdpRes.ok) break
        } catch {
          // Still starting.
        }
      }
      await new Promise((r) => setTimeout(r, 120))
    }
    if (!ctrlPort) {
      throw new Error(
        `Timed out waiting for bridgecast-tauri control port / CDP on ${cdpPort}. stderr: ${stderrTail.trim()}`
      )
    }

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
    context = browser.contexts()[0]
    if (!context) throw new Error('Tauri WebView2 CDP returned no BrowserContext')
    if (quiet) await suppressTooltips(context)
  } catch (e) {
    if (browser) await browser.close().catch(() => {})
    killAndCleanup()
    throw e
  }

  const emitter = new EventEmitter()
  const focusAttached = new WeakSet()
  const diskInputs = new WeakSet()
  // Over CDP, Playwright sends a file's contents, which makes a `File` that is not on disk. A file
  // dialog gives disk files, so Chromium is told which files were picked, as the dialog does. The
  // app is not told: it has to learn each path itself.
  const pickFromDisk = (page) => {
    if (diskInputs.has(page)) return
    diskInputs.add(page)
    const inMemory = page.setInputFiles.bind(page)
    page.setInputFiles = async (selector, files, options) => {
      const list = [files].flat()
      if (!list.every((f) => typeof f === 'string')) return inMemory(selector, files, options)
      await page.waitForSelector(selector, { state: 'attached', ...options })
      const cdp = await page.context().newCDPSession(page)
      try {
        const { result } = await cdp.send('Runtime.evaluate', {
          expression: `document.querySelector(${JSON.stringify(selector)})`
        })
        await cdp.send('DOM.setFileInputFiles', {
          objectId: result.objectId,
          files: list.map((f) => path.resolve(f))
        })
      } finally {
        await cdp.detach().catch(() => {})
      }
    }
  }
  const targetIds = new WeakMap()
  const smallShots = new WeakMap()
  async function targetIdOf(ctx, page) {
    if (targetIds.has(page)) return targetIds.get(page)
    try {
      const session = await ctx.newCDPSession(page)
      const info = await session.send('Target.getTargetInfo')
      await session.detach().catch(() => {})
      targetIds.set(page, info.targetInfo.targetId)
      return info.targetInfo.targetId
    } catch {
      return null
    }
  }
  const wirePage = (page) => {
    pickFromDisk(page)
    if (page.context() === context) void targetIdOf(context, page)
    if (quiet && !focusAttached.has(page)) {
      focusAttached.add(page)
      void attachFocusEmulation(page)
    }
  }
  for (const p of context.pages()) wirePage(p)
  context.on('page', (page) => {
    wirePage(page)
    // A popup is first an about:blank page that is replaced when it navigates: report the real one.
    void (async () => {
      const end = Date.now() + 3000
      while (!page.isClosed() && page.url() === 'about:blank' && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 50))
      }
      if (!page.isClosed()) emitter.emit('window', page)
    })()
  })

  // WebView2 never reports a page opened by `window.open` (a pop-out) to a CDP client that was
  // already connected: it is in /json/list, but Playwright's context never gets it. A fresh
  // connection does list it, so the watcher adopts such pages from a new connection. Only those:
  // every connection gets every page's events, and one opened for a window that the first
  // connection was about to list doubles them, until clicks time out.
  const adopted = new Map() // targetId -> { page, browser }
  let watching = false
  async function adoptMissingPages() {
    if (watching || closing || quitting) return
    watching = true
    try {
      const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json())
      const popouts = list.filter((t) => t.type === 'page' && t.url.includes('/popout.html'))
      const ids = popouts.map((t) => t.id)
      for (const [id, a] of adopted) {
        if (!a.page.isClosed() && ids.includes(id)) continue
        adopted.delete(id)
        if (![...adopted.values()].some((b) => b.browser === a.browser))
          await a.browser.close().catch(() => {})
      }
      const known = new Set(adopted.keys())
      for (const p of context.pages()) {
        const id = await targetIdOf(context, p)
        if (id) known.add(id)
      }
      if (!ids.some((id) => !known.has(id))) return
      const extra = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
      const ctx = extra.contexts()[0]
      let took = false
      for (const p of ctx?.pages() ?? []) {
        const id = await targetIdOf(ctx, p)
        // A popup starts as about:blank and is replaced once it navigates: wait for the real page.
        // A pop-out still on about:blank is not listed as one yet: the next tick takes it.
        if (!id || known.has(id) || !ids.includes(id) || p.url() === 'about:blank') continue
        adopted.set(id, { page: p, browser: extra })
        took = true
        wirePage(p)
        emitter.emit('window', p)
      }
      if (!took) await extra.close().catch(() => {})
    } catch {
      // The app is quitting or CDP is busy: try again on the next tick.
    } finally {
      watching = false
    }
  }
  const watcher = setInterval(() => void adoptMissingPages(), 300)
  watcher.unref()
  // A window the watcher adopted can reach the first connection late: it is listed once.
  // A page whose renderer the suite killed stays listed until its window goes, and a screenshot of
  // it throws: the app answers with a new window.
  const crashed = new WeakSet()
  const allPages = () => {
    const own = context.pages()
    const ids = new Set(own.map((p) => targetIds.get(p)))
    const extra = [...adopted].filter(([id]) => !ids.has(id)).map(([, a]) => a.page)
    return [...own, ...extra].filter((p) => !crashed.has(p))
  }

  const ctrlBase = `http://127.0.0.1:${ctrlPort}`
  async function ctrlJson(method, route, body) {
    const res = await fetch(`${ctrlBase}${route}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(
        `Tauri control ${method} ${route} failed (${res.status}): ${data.error ?? ''}`
      )
    }
    return data
  }

  async function findPage(title) {
    const pages = allPages()
    const direct = matchPageByTitle(pages, title)
    if (direct) return direct
    for (const p of pages) {
      try {
        if ((await p.title()) === title) return p
      } catch {
        // Page closed.
      }
    }
    return null
  }

  function resolveLabel(target) {
    if (typeof target === 'object' && target?.title === 'Bridgecast HDMI') return 'output'
    if (typeof target === 'object' && target?.label) return target.label
    return 'main'
  }

  return {
    backend: 'tauri',
    raw: { browser, context, child, ctrlPort, cdpPort },

    async firstWindow(opts = {}) {
      const timeout = opts.timeout ?? 30_000
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        const op = context.pages().find((p) => {
          const u = p.url()
          return u.includes('index.html') && !u.includes('#/output') && !u.includes('#/prepare')
        })
        if (op) {
          if (quiet) await attachFocusEmulation(op)
          return op
        }
        await new Promise((r) => setTimeout(r, 100))
      }
      throw new Error(`Timed out waiting for Tauri operator window (${timeout}ms)`)
    },

    windows: () => allPages().filter((p) => !p.isClosed()),
    on: (event, listener) => emitter.on(event, listener),
    waitForEvent: (event, opts = {}) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          emitter.off(event, onEvent)
          reject(new Error(`Timeout ${opts.timeout ?? 30000}ms waiting for "${event}"`))
        }, opts.timeout ?? 30_000)
        const onEvent = (v) => {
          clearTimeout(t)
          resolve(v)
        }
        emitter.once(event, onEvent)
      }),

    // Native windows whose page URL starts with `urlPrefix` (pop-outs, ...).
    async nativeWindows(urlPrefix = '') {
      const data = await ctrlJson('GET', '/e2e/windows')
      return (data.windows ?? []).filter(
        (w) =>
          (w.url ?? '').startsWith(urlPrefix) &&
          (urlPrefix.includes('#/') || !/#\/(output|prepare)/.test(w.url ?? ''))
      )
    },

    async setBoundsOf(urlPrefix, b) {
      const w = (await this.nativeWindows(urlPrefix))[0]
      if (w) await ctrlJson('POST', '/e2e/window/bounds', { label: w.label, ...b })
    },

    // The colour the app last gave a pop-out (Windows cannot be asked for it).
    async getBackgroundColorOf(urlPrefix) {
      const w = (await this.nativeWindows(urlPrefix))[0]
      if (!w) return null
      const q = `label=${encodeURIComponent(w.label)}`
      return (await ctrlJson('GET', `/e2e/window/background?${q}`)).colour
    },

    /** state: 'minimize' | 'restore' */
    async setWindowStateOf(urlPrefix, state) {
      const w = (await this.nativeWindows(urlPrefix))[0]
      if (!w) return null
      await ctrlJson('POST', '/e2e/window/state', { label: w.label, state })
      return state
    },

    async setContentSizeOf(urlPrefix, width, height) {
      const w = (await this.nativeWindows(urlPrefix))[0]
      if (w) await ctrlJson('POST', '/e2e/window/size', { label: w.label, width, height })
    },

    async closeWindowOf(urlPrefix) {
      const w = (await this.nativeWindows(urlPrefix))[0]
      if (w) await ctrlJson('POST', '/e2e/window/close', { label: w.label })
    },

    async close() {
      if (closing) return
      closing = true
      clearInterval(watcher)
      const gone = async () => {
        const deadline = Date.now() + 5000
        while (child.exitCode === null && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 100))
        }
        return child.exitCode !== null
      }
      try {
        // Close the console as the operator does: only then do its pages get `beforeunload`,
        // which saves what was changed a moment ago. `/quit` is for an app without that window.
        const closed = await ctrlJson('POST', '/e2e/window/close', { label: 'main' }).then(
          () => gone(),
          () => false
        )
        if (!closed) await fetch(`${ctrlBase}/quit`, { method: 'POST' }).catch(() => {})
        await browser.close().catch(() => {})
        await gone()
      } finally {
        killAndCleanup()
      }
    },

    async setWindowSize(target, width, height, opts = {}) {
      const label = resolveLabel(target)
      await ctrlJson('POST', '/e2e/window/size', {
        label,
        width,
        height,
        minWidth: opts.minWidth ?? null,
        minHeight: opts.minHeight ?? null
      })
    },

    async getWindowSize(target) {
      const label = resolveLabel(target)
      const data = await ctrlJson('GET', `/e2e/window/size?label=${encodeURIComponent(label)}`)
      return data.size
    },

    async closeWindow(title) {
      const label = title === 'Bridgecast HDMI' ? 'output' : 'main'
      await ctrlJson('POST', '/e2e/window/close', { label })
    },

    async listWindowsByTitle(title) {
      const data = await ctrlJson('GET', '/e2e/windows')
      const wantOutput = title === 'Bridgecast HDMI'
      return (data.windows ?? []).filter(
        (w) => w.title === title || (wantOutput && w.label?.startsWith('output'))
      )
    },

    async evalInWindow(title, jsSource) {
      const page = await findPage(title)
      if (!page) return null
      return page.evaluate((code) => (0, eval)(code), jsSource)
    },

    async captureSmallPng(title, width, height, scale) {
      const page = await findPage(title)
      if (!page) return null
      let cdp = smallShots.get(page)
      if (!cdp) smallShots.set(page, (cdp = await page.context().newCDPSession(page)))
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
        clip: { x: 0, y: 0, width, height, scale }
      })
      return Buffer.from(data, 'base64')
    },

    async captureWindowPng(title) {
      const page = await findPage(title)
      if (!page) return null
      return page.screenshot({ type: 'png' })
    },

    // Every picture the window shows until `stop()`, as PNGs. A screenshot waits for the page and
    // can take longer than a whole fade; these come from the compositor.
    async castWindow(title) {
      const page = await findPage(title)
      if (!page) throw new Error(`no window "${title}" to record`)
      const cdp = await page.context().newCDPSession(page)
      const frames = []
      cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        frames.push(Buffer.from(data, 'base64'))
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
      })
      await cdp.send('Page.startScreencast', { format: 'png' })
      return async () => {
        await cdp.send('Page.stopScreencast')
        await cdp.detach()
        return frames
      }
    },

    async sampleWindowPixels(title, points, refW, refH, opts = {}) {
      // `scale` below 1: a small picture of the whole window, encoded fast, for timing runs.
      const png = opts.scale
        ? await this.captureSmallPng(title, refW, refH, opts.scale)
        : await this.captureWindowPng(title)
      if (!png) return null
      const sampled = samplePngBuffer(png, points, refW, refH)
      if (!sampled) return null
      return {
        width: sampled.width,
        height: sampled.height,
        px: sampled.px,
        png: opts.savePng ? png : null
      }
    },

    async sampleWindowLuminanceLoop(excludeTitle, points, iw, ih, ms) {
      const op = await this.firstWindow()
      const out = []
      // Only the box around the points is captured: a whole window is too slow to sample often.
      const xs = points.map(([px]) => px)
      const ys = points.map(([, py]) => py)
      const x = Math.floor(Math.min(...xs))
      const y = Math.floor(Math.min(...ys))
      const clip = {
        x,
        y,
        width: Math.ceil(Math.max(...xs)) - x + 1,
        height: Math.ceil(Math.max(...ys)) - y + 1
      }
      const inside = points.map(([px, py]) => [px - x, py - y])
      const end = Date.now() + ms
      while (Date.now() < end) {
        const png = await op.screenshot({ type: 'png', clip, scale: 'css' })
        const sampled = samplePngBuffer(png, inside, clip.width, clip.height)
        if (sampled) {
          const lums = sampled.px.map(([r, g, b]) => Math.max(r, g, b))
          out.push(Math.max(...lums))
        }
      }
      return out
    },

    // Really kills the renderer, so the app's own ProcessFailed watch has to notice it.
    async crashWindowRenderer(title) {
      const page = await findPage(title)
      if (!page) throw new Error(`no window "${title}" to crash`)
      const cdp = await page.context().newCDPSession(page)
      // The answer never comes: the target is gone.
      cdp.send('Page.crash').catch(() => {})
      crashed.add(page)
    },

    async getDisplays() {
      return ctrlJson('GET', '/e2e/displays')
    },

    async getOmtDebug() {
      return ctrlJson('GET', '/e2e/omt')
    },

    async getWebDebug() {
      return ctrlJson('GET', '/e2e/web')
    },

    async getWebEngine() {
      return ctrlJson('GET', '/e2e/web-engine')
    },

    async killWebEngine() {
      await ctrlJson('POST', '/e2e/web-engine-kill', {})
    },

    async webFrame(deckId) {
      await ctrlJson('POST', '/e2e/web-frame', { deckId })
    },

    /** Refuses every capture of the network window until it is called with false. */
    async refuseCapture(refuse) {
      await ctrlJson('POST', '/e2e/refuse-capture', { refuse })
    },

    /** Lets the next `times` windows whose label starts with `label` fail while they are made. */
    async failWindows(label, times) {
      await ctrlJson('POST', '/e2e/fail-windows', { label, times })
    },

    async getNetDebug() {
      return ctrlJson('GET', '/e2e/net')
    },

    // The operator closing the main window, as Windows delivers it. Resolves with whether the
    // whole process ended.
    async closeMainWindowAndWait(timeoutMs = 10_000) {
      quitting = true
      clearInterval(watcher)
      const script = fileURLToPath(new URL('close-window.ps1', import.meta.url))
      execFileSync('powershell', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-ProcessId',
        String(child.pid),
        '-Title',
        'Bridgecast'
      ])
      const t0 = Date.now()
      while (child.exitCode === null && Date.now() - t0 < timeoutMs) {
        await new Promise((r) => setTimeout(r, 100))
      }
      return { exited: child.exitCode !== null, code: child.exitCode, ms: Date.now() - t0 }
    },

    async quitAndWait(timeoutMs = 10_000) {
      quitting = true // a quit the suite asked for is not a crash
      clearInterval(watcher)
      const exited = new Promise((resolve) => {
        if (child.exitCode !== null) resolve({ code: child.exitCode, signal: child.signalCode })
        else child.once('exit', (code, signal) => resolve({ code, signal }))
      })
      const t0 = Date.now()
      await fetch(`${ctrlBase}/quit`, { method: 'POST' }).catch(() => {})
      const r = await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
      ])
      return {
        exited: r !== null,
        code: r?.code ?? null,
        signal: r?.signal ?? null,
        ms: Date.now() - t0
      }
    },

    async getHdmiDebug() {
      return ctrlJson('GET', '/e2e/hdmi-debug')
    },

    async setFakeDisplays(list) {
      await ctrlJson('POST', '/e2e/fake-displays', { displays: list ?? null })
    },

    /** Per window label: does WebView2 take what Windows drags over it. */
    async getExternalDrop() {
      return ctrlJson('GET', '/e2e/external-drop')
    },

    async getQuietInfo() {
      return ctrlJson('GET', '/e2e/quiet')
    },

    async setDispatchError(message) {
      await ctrlJson('POST', '/e2e/dispatch-error', { message: message ?? null })
    },

    /** `web_stream` answers with this URL of MJPEG frames for the deck. */
    async setStreamUrl(deckId, url) {
      await ctrlJson('POST', '/e2e/stream', { deckId, url })
    },

    /** How many windows take PowerPoint's sound. */
    async getAudioSinks() {
      return (await ctrlJson('GET', '/e2e/audio-sinks')).sinks
    },

    async holdStateLock(ms) {
      return (await ctrlJson('POST', '/e2e/hold-lock', { ms })).blocks
    },

    async setFakePptxImport(config) {
      await ctrlJson('POST', '/e2e/fake-pptx-import', config ?? {})
    },

    async getEngineOpens() {
      return (await ctrlJson('GET', '/e2e/engine')).opens
    },

    async getEngineInfo() {
      const e = await ctrlJson('GET', '/e2e/engine')
      return { fake: e.fake, helperError: e.helperError }
    },

    /** The real PowerPoint engine's level, route and sound blocks (`real: false` without one). */
    async getPowerPoint() {
      return ctrlJson('GET', '/e2e/powerpoint')
    },

    async crashEngine(reopenMs = 0) {
      await ctrlJson('POST', '/e2e/engine-crash', { reopenMs })
    },

    async reopenEngine() {
      await ctrlJson('POST', '/e2e/engine-reopen', {})
    },

    async setAppFocus(focused) {
      await ctrlJson('POST', '/e2e/app-focus', { focused })
    },

    async pressClicker(key) {
      return (await ctrlJson('POST', '/e2e/clicker-press', { accelerator: key })).pressed
    },

    async getClickerStatus() {
      return ctrlJson('GET', '/e2e/clicker')
    },

    async pressKeyHook(vk) {
      return (await ctrlJson('POST', '/e2e/key-hook-press', { vk })).taken
    },

    async installCrashWatcher(logFile) {
      crashLogFile = logFile
    }
  }
}
