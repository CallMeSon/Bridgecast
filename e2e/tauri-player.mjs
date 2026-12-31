// Native PowerPoint playback in the Tauri app driven by our own `ppt-player-host` helper
// (saved `pptPlayer: "bridgecast"` setting or `BRIDGECAST_PPT_PLAYER=1`, Windows, Tauri only).
// Checks: saved setting startup, canvas size (1920x1080, not the small output window), local audio
// plan on default device, open-time `playerReport` refresh in Deck settings without restart, take
// in operator monitor and HDMI output, Next through animation, Back, jump, last slide hold, Freeze,
// Black, sound on output and half-level scaling while next deck is open in advance, held second
// deck staying at slide 1 until take, killing helper on air (never black + native recovery),
// 22-press latency vs FakeEngine, real PowerPoint-less `.pptx` import (animated + static with
// missing font report & warning), take/Next/Back on the imported deck, and Edit refusal.
// Run: node e2e/tauri-player.mjs --backend=tauri
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { launchApp } from './driver/index.mjs'
import { decodePng, encodeSolidPng } from './driver/png.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helper = path.join(root, 'native/ppt-player/target/release/ppt-player-host.exe')
if (process.platform !== 'win32' || !fs.existsSync(helper)) {
  console.log(`skip - tauri-player needs Windows and built ${helper}`)
  process.exit(0)
}

const shotsDir = process.env.PPT_PLAYER_SCREENSHOTS_DIR
  ? path.resolve(process.env.PPT_PLAYER_SCREENSHOTS_DIR)
  : null
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true })

const OUTPUT_ID = 515151
const HDMI = 'Bridgecast HDMI'
// Bright magenta fallback stills so any real `ppt-player-host` slide is unmistakable from fallback.
const FALLBACK_MAGENTA = [255, 0, 255]
const BLACK = [0, 0, 0]

let failed = 0
const check = (ok, msg, detail = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${msg}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, ms = 15_000, every = 100) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const val = await what()
    if (val) return val
  }
  return null
}

/** Decoded PNG fraction of pixels close to `rgb`. */
function solidFraction(pngBuf, rgb, tol = 25) {
  const { width, height, data } = decodePng(pngBuf)
  let total = 0
  let hits = 0
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      const i = (y * width + x) * 4
      total++
      if (
        Math.abs(data[i] - rgb[0]) <= tol &&
        Math.abs(data[i + 1] - rgb[1]) <= tol &&
        Math.abs(data[i + 2] - rgb[2]) <= tol
      ) {
        hits++
      }
    }
  }
  return total ? hits / total : 0
}

/** Fraction of sampled pixels differing by more than `tol` in any RGB channel. */
function diffFraction(pngA, pngB, tol = 12) {
  const a = decodePng(pngA)
  const b = decodePng(pngB)
  if (a.width !== b.width || a.height !== b.height) return 1
  let total = 0
  let diff = 0
  for (let y = 0; y < a.height; y += 4) {
    for (let x = 0; x < a.width; x += 4) {
      const i = (y * a.width + x) * 4
      total++
      if (
        Math.abs(a.data[i] - b.data[i]) > tol ||
        Math.abs(a.data[i + 1] - b.data[i + 1]) > tol ||
        Math.abs(a.data[i + 2] - b.data[i + 2]) > tol
      ) {
        diff++
      }
    }
  }
  return total ? diff / total : 0
}

const isLiveSlide = (png) =>
  !!png && solidFraction(png, FALLBACK_MAGENTA) < 0.5 && solidFraction(png, BLACK) < 0.95

const saveShot = (name, png) => {
  if (!shotsDir || !png) return
  const out = path.join(shotsDir, name)
  fs.writeFileSync(out, png)
  console.log(`saved output picture: ${out}`)
}

/** Copies `srcPptx` to `dstPptx` and inserts an auto-advance transition (`advTmMs`) on slide 1. */
function makeAutoAdvanceDeck(srcPptx, dstPptx, advTmMs) {
  fs.copyFileSync(srcPptx, dstPptx)
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
        `$z = [System.IO.Compression.ZipFile]::Open('${dstPptx.replace(/'/g, "''")}', 'Update'); ` +
        `$e = $z.GetEntry('ppt/slides/slide1.xml'); ` +
        `$r = New-Object System.IO.StreamReader($e.Open()); $xml = $r.ReadToEnd(); $r.Close(); ` +
        `$xml = $xml.Replace('</p:sld>', '<p:transition advClick="1" advTm="${advTmMs}"/></p:sld>'); ` +
        `$e.Delete(); $ne = $z.CreateEntry('ppt/slides/slide1.xml'); ` +
        `$w = New-Object System.IO.StreamWriter($ne.Open(), [System.Text.UTF8Encoding]::new($false)); ` +
        `$w.Write($xml); $w.Close(); $z.Dispose()`
    ],
    { encoding: 'utf8' }
  )
}

/** Copies `srcPptx` to `dstPptx` and replaces Calibri Light in theme1.xml with a missing font. */
function makeMissingFontDeck(srcPptx, dstPptx) {
  fs.copyFileSync(srcPptx, dstPptx)
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
        `$z = [System.IO.Compression.ZipFile]::Open('${dstPptx.replace(/'/g, "''")}', 'Update'); ` +
        `$e = $z.GetEntry('ppt/theme/theme1.xml'); ` +
        `$r = New-Object System.IO.StreamReader($e.Open()); $xml = $r.ReadToEnd(); $r.Close(); ` +
        `$xml = $xml.Replace('typeface="Calibri Light"', 'typeface="MissingTestFont"'); ` +
        `$e.Delete(); $ne = $z.CreateEntry('ppt/theme/theme1.xml'); ` +
        `$w = New-Object System.IO.StreamWriter($ne.Open(), [System.Text.UTF8Encoding]::new($false)); ` +
        `$w.Write($xml); $w.Close(); $z.Dispose()`
    ],
    { encoding: 'utf8' }
  )
}

function summarize(vals) {
  const s = [...vals].sort((a, b) => a - b)
  const n = s.length
  const min = s[0]
  const med = s[Math.floor(n / 2)]
  const p95 = s[Math.min(n - 1, Math.max(0, Math.ceil(n * 0.95) - 1))]
  const max = s[n - 1]
  return { n, min, med, p95, max }
}

/** Creates a fake-imported native deck folder with real `.pptx` source and distinct fallback PNGs. */
function writeNativeDeck(userData, { id, name, srcPptx, slides, distinctFallbacks = false }) {
  const dir = path.join(userData, 'decks', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(srcPptx, path.join(dir, 'original.pptx'))
  fs.copyFileSync(srcPptx, path.join(dir, 'source.pptx'))
  const solid = encodeSolidPng(1920, 1080, FALLBACK_MAGENTA)
  slides.forEach((s, i) => {
    const png = distinctFallbacks
      ? encodeSolidPng(1920, 1080, [240 - i * 16, 40 + i * 18, 220 - i * 12])
      : solid
    fs.writeFileSync(path.join(dir, s.file), png)
  })
  fs.writeFileSync(
    path.join(dir, 'deck.json'),
    JSON.stringify({ id, name, source: 'pptx', playback: 'native', width: 1920, height: 1080, slides })
  )
}

/**
 * Installs WebGL2 upload/draw timestamp hooks in a WebView2 page (test-only, no product edits).
 * Records each `texSubImage2D` -> `drawArrays` pair on `window.__paintLog` using the page's
 * high-resolution monotonic wall clock (`performance.timeOrigin + performance.now()`).
 */
async function installPaintHook(targetPage) {
  await targetPage.evaluate(() => {
    if (window.__paintHooked) return
    window.__paintHooked = true
    window.__paintLog = []
    window.__pendingUpload = null
    window.__onPaint = null
    const now = () => performance.timeOrigin + performance.now()
    const origSub = WebGL2RenderingContext.prototype.texSubImage2D
    WebGL2RenderingContext.prototype.texSubImage2D = function (...args) {
      const start = now()
      origSub.apply(this, args)
      window.__pendingUpload = { start, end: now() }
    }
    const origDraw = WebGL2RenderingContext.prototype.drawArrays
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      const drawStart = now()
      origDraw.apply(this, args)
      const drawEnd = now()
      const up = window.__pendingUpload
      window.__pendingUpload = null
      window.__paintLog.push({
        uploadStart: up ? up.start : drawStart,
        uploadEnd: up ? up.end : drawStart,
        drawStart,
        drawEnd
      })
      if (window.__onPaint) {
        const fn = window.__onPaint
        window.__onPaint = null
        fn()
      }
    }
  })
}

/**
 * Measures 22 presses (11 `next` + 11 `prev`) on a 12-slide deck, breaking down each press
 * across Rust trace events, WebGL upload/draw in both windows, and optional CDP screencast.
 */
async function measurePresses(
  app,
  page,
  label,
  { trackWebgl = false, screencast = true, trace = false } = {}
) {
  const hdmiPage = app.raw.context
    .pages()
    .find((p) => p.url().includes('#/output') && !p.url().includes('role=omt'))
  if (!hdmiPage) throw new Error(`${label}: HDMI output page not found`)

  if (trackWebgl) {
    await installPaintHook(hdmiPage)
    await installPaintHook(page)
  }

  const ctrlBase = `http://127.0.0.1:${app.raw.ctrlPort}`
  const clearTrace = async () =>
    fetch(`${ctrlBase}/e2e/press-trace/clear`, { method: 'POST' }).then((r) => r.json())
  const takeTrace = async () =>
    fetch(`${ctrlBase}/e2e/press-trace`).then((r) => r.json())

  let nodeVsRustMs = 0
  let hdmiDateOffsetMs = 0
  let opDateOffsetMs = 0
  if (trace) {
    const a = performance.timeOrigin + performance.now()
    const r = await clearTrace()
    const b = performance.timeOrigin + performance.now()
    nodeVsRustMs = (a + b) / 2 - r.nowMs
    hdmiDateOffsetMs = await hdmiPage.evaluate(
      () => Date.now() - (performance.timeOrigin + performance.now())
    )
    opDateOffsetMs = await page.evaluate(
      () => Date.now() - (performance.timeOrigin + performance.now())
    )
  }

  // Record what else is running during this measurement case.
  const openDecks = await page.evaluate(() => window.api.slideshowStatus()).catch(() => null)
  const omtDebug = await app.getOmtDebug().catch(() => null)
  const winUrls = app.raw.context.pages().map((p) => p.url())
  if (trace) {
    console.log(
      `PRESS_CASE_ENV case=${label} screencast=${screencast} openDecks=${JSON.stringify(openDecks?.decks ?? {})} ` +
        `omtRunning=${omtDebug?.omt?.state ?? 'off'} windows=${JSON.stringify(winUrls)} ` +
        `clockSkewMs=${JSON.stringify({
          nodeVsRust: Number(nodeVsRustMs.toFixed(2)),
          hdmiVsDate: Number(hdmiDateOffsetMs.toFixed(2)),
          opVsDate: Number(opDateOffsetMs.toFixed(2))
        })}`
    )
  }

  let cdp = null
  const frames = []
  let prevBuf = null
  if (screencast) {
    cdp = await hdmiPage.context().newCDPSession(hdmiPage)
    cdp.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
      frames.push({ buf: Buffer.from(data, 'base64'), at: metadata.timestamp * 1000 })
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'png' })
    await sleep(300)
    prevBuf = await hdmiPage.screenshot({ type: 'png' })
  }

  const samples = []
  const cmds = [...Array(11).fill('next'), ...Array(11).fill('prev')]
  for (let i = 0; i < cmds.length; i++) {
    await sleep(250)
    frames.length = 0
    if (trackWebgl) {
      await hdmiPage.evaluate(() => {
        window.__paintLog = []
        window.__pendingUpload = null
      })
      await page.evaluate(() => {
        window.__paintLog = []
        window.__pendingUpload = null
      })
    }
    if (trace) await clearTrace()

    const t0 = performance.timeOrigin + performance.now()
    const { jsStart, jsEnd } = await page.evaluate(async (x) => {
      const s = performance.timeOrigin + performance.now()
      await window.api.dispatch(x)
      const e = performance.timeOrigin + performance.now()
      return { jsStart: s, jsEnd: e }
    }, { type: cmds[i] })
    const tDispNode = performance.timeOrigin + performance.now() - t0

    let changed = null
    if (screencast) {
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        while (frames.length) {
          const f = frames.shift()
          if (f.at >= t0 - 20 && diffFraction(prevBuf, f.buf) > 0.002) {
            changed = f
            break
          }
        }
        if (changed) break
        await sleep(5)
      }
      if (!changed) {
        throw new Error(`${label}: press ${i + 1}/${cmds.length} (${cmds[i]}) never changed output`)
      }
      prevBuf = changed.buf
    }

    let hdmiPaints = []
    let opPaints = []
    if (trackWebgl) {
      if (!screencast) {
        hdmiPaints = await hdmiPage.evaluate(
          () =>
            new Promise((resolve) => {
              if (window.__paintLog.length) return resolve(window.__paintLog)
              const timer = setTimeout(() => resolve(window.__paintLog), 5000)
              window.__onPaint = () => {
                clearTimeout(timer)
                resolve(window.__paintLog)
              }
            })
        )
        if (!hdmiPaints.length) {
          throw new Error(`${label}: press ${i + 1}/${cmds.length} (${cmds[i]}) never painted HDMI`)
        }
      } else {
        hdmiPaints = await hdmiPage.evaluate(() => window.__paintLog)
      }
      opPaints = await page.evaluate(() => window.__paintLog)
    }

    const rustEvents = trace ? (await takeTrace()).events ?? [] : []
    const first = (tag, pred = null) =>
      rustEvents.find((e) => e.tag === tag && (!pred || pred(e)))?.at ?? null
    const isOut = (e) => e.detail === 'output' || e.detail.startsWith('output-')

    const dispEnter = first('dispatch_enter')
    const afterReduce = first('after_reduce')
    const dispDone = first('dispatch_done')
    const driveStart = first('drive_start')
    const cmdSend = first('cmd_send')
    const cmdReply = first('cmd_reply')
    const picEvent = first('pic_event')
    const putStart = first('put_start')
    const putCopied = first('put_copied')
    const tellEnqOut = first('tell_enqueued', isOut)
    const tellPostOut = first('tell_posted', isOut)
    const tellEnqMain = first('tell_enqueued', (e) => e.detail === 'main')
    const tellPostMain = first('tell_posted', (e) => e.detail === 'main')

    const hp = hdmiPaints[hdmiPaints.length - 1] ?? null
    const op = opPaints[opPaints.length - 1] ?? null
    const diff = (b, a) => (b != null && a != null ? b - a : null)

    samples.push({
      press: i + 1,
      cmd: cmds[i],
      compositor: changed ? Math.max(0, changed.at - t0) : null,
      paint: hp ? Math.max(0, hp.drawEnd - t0) : null,
      paintFromJs: hp ? Math.max(0, hp.drawEnd - jsStart) : null,
      dispatch: tDispNode,
      dispatchJs: jsEnd - jsStart,
      parts: {
        nodeToJs: jsStart - t0,
        jsToDispatch: diff(dispEnter, jsStart),
        reduce: diff(afterReduce, dispEnter),
        emitOutputs: diff(dispDone, afterReduce),
        dispatchToDrive: diff(driveStart, afterReduce),
        driveToCmdSend: diff(cmdSend, driveStart),
        pressToCmdSend: diff(cmdSend, t0),
        jsToCmdSend: diff(cmdSend, jsStart),
        cmdToReply: diff(cmdReply, cmdSend),
        cmdToPicEvent: diff(picEvent, cmdSend),
        replyToPicEvent: diff(picEvent, cmdReply),
        eventToPutStart: diff(putStart, picEvent),
        putCopy: diff(putCopied, putStart),
        eventToCopied: diff(putCopied, picEvent),
        copiedToTellEnq: diff(tellEnqOut, putCopied),
        tellEnqToPost: diff(tellPostOut, tellEnqOut),
        copiedToSent: diff(tellPostOut, putCopied),
        sentToUpload: diff(hp?.uploadStart, tellPostOut),
        webglUpload: diff(hp?.uploadEnd, hp?.uploadStart),
        webglDraw: diff(hp?.drawEnd, hp?.uploadEnd),
        sentToDrawn: diff(hp?.drawEnd, tellPostOut),
        drawnToCompositor: changed && hp ? changed.at - hp.drawEnd : null,
        opWebgl: diff(op?.drawEnd, op?.uploadStart),
        mainTellQueue: diff(tellPostMain, tellEnqMain)
      },
      counts: {
        hdmiPaints: hdmiPaints.length,
        opPaints: opPaints.length,
        tellOut: rustEvents.filter((e) => e.tag === 'tell_enqueued' && isOut(e)).length
      }
    })
  }

  if (cdp) {
    await cdp.send('Page.stopScreencast')
    await cdp.detach()
  }

  const partSummary = {}
  if (trace) {
    const keys = Object.keys(samples[0].parts)
    for (const k of keys) {
      const vals = samples.map((s) => s.parts[k]).filter((v) => v !== null)
      if (vals.length) {
        const st = summarize(vals)
        partSummary[k] = {
          n: st.n,
          med: Number(st.med.toFixed(2)),
          p95: Number(st.p95.toFixed(2)),
          max: Number(st.max.toFixed(2))
        }
      }
    }
    const maxCounts = {
      hdmiPaintsMax: Math.max(...samples.map((s) => s.counts.hdmiPaints)),
      opPaintsMax: Math.max(...samples.map((s) => s.counts.opPaints)),
      tellOutMax: Math.max(...samples.map((s) => s.counts.tellOut))
    }
    console.log(`PRESS_BREAKDOWN case=${label} counts=${JSON.stringify(maxCounts)}`)
    for (const [k, v] of Object.entries(partSummary)) {
      console.log(`  PART case=${label} ${k.padEnd(20)} n=${v.n} med=${v.med.toFixed(2)}ms p95=${v.p95.toFixed(2)}ms max=${v.max.toFixed(2)}ms`)
    }
  }

  const compVals = samples.map((s) => s.compositor).filter((v) => v !== null)
  const paintVals = samples.map((s) => s.paint).filter((v) => v !== null)
  const paintJsVals = samples.map((s) => s.paintFromJs).filter((v) => v !== null)
  const sortKey = compVals.length ? 'compositor' : 'paint'
  const slowest = [...samples]
    .sort((a, b) => (b[sortKey] ?? 0) - (a[sortKey] ?? 0))
    .slice(0, 3)
    .map((s) => ({
      press: s.press,
      cmd: s.cmd,
      compositor: s.compositor != null ? Number(s.compositor.toFixed(1)) : null,
      paint: s.paint != null ? Number(s.paint.toFixed(1)) : null,
      dispatch: Number(s.dispatch.toFixed(1)),
      dispatchJs: Number(s.dispatchJs.toFixed(1)),
      pressToCmd: s.parts.pressToCmdSend != null ? Number(s.parts.pressToCmdSend.toFixed(1)) : null,
      cmdToPic: s.parts.cmdToPicEvent != null ? Number(s.parts.cmdToPicEvent.toFixed(1)) : null,
      evToCopy: s.parts.eventToCopied != null ? Number(s.parts.eventToCopied.toFixed(1)) : null,
      copyToSent: s.parts.copiedToSent != null ? Number(s.parts.copiedToSent.toFixed(1)) : null,
      sentToDraw: s.parts.sentToDrawn != null ? Number(s.parts.sentToDrawn.toFixed(1)) : null,
      drawToComp: s.parts.drawnToCompositor != null ? Number(s.parts.drawnToCompositor.toFixed(1)) : null
    }))
  return {
    compositor: compVals.length ? summarize(compVals) : null,
    paint: paintVals.length ? summarize(paintVals) : null,
    paintFromJs: paintJsVals.length ? summarize(paintJsVals) : null,
    dispatch: summarize(samples.map((s) => s.dispatch)),
    dispatchJs: summarize(samples.map((s) => s.dispatchJs)),
    parts: partSummary,
    slowest
  }
}

// ---- Main player E2E run ----
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-player-'))
const eventId = randomUUID()
const anim = { id: randomUUID() }
const autoDeck = { id: randomUUID() }
const twelve = { id: randomUUID() }

const animSrc = path.join(root, 'fixtures/sample-anim.pptx')
const twelveSrc = path.join(root, 'fixtures/sample-12.pptx')
const fourByThreeSrc = path.join(root, 'fixtures/sample-4x3.pptx')
const autoSrc = path.join(userData, 'auto-advance.pptx')
const missingFontSrc = path.join(userData, 'missing-font-static.pptx')
makeAutoAdvanceDeck(twelveSrc, autoSrc, 3000)
makeMissingFontDeck(fourByThreeSrc, missingFontSrc)

writeNativeDeck(userData, {
  id: anim.id,
  name: 'Sample Anim',
  srcPptx: animSrc,
  slides: [
    { file: '001.png', notes: '', clicks: 3 },
    { file: '002.png', notes: '', clicks: 1 },
    { file: '003.png', notes: '', clicks: 0 },
    { file: '004.png', notes: '', clicks: 0, hidden: true },
    { file: '005.png', notes: '', clicks: 0 },
    { file: '006.png', notes: '', clicks: 0 }
  ]
})
const twelveSlides = Array.from({ length: 12 }, (_, i) => ({
  file: `${String(i + 1).padStart(3, '0')}.png`,
  notes: '',
  clicks: 0
}))
writeNativeDeck(userData, {
  id: autoDeck.id,
  name: 'Auto Held',
  srcPptx: autoSrc,
  slides: twelveSlides
})
writeNativeDeck(userData, {
  id: twelve.id,
  name: 'Sample 12',
  srcPptx: twelveSrc,
  slides: twelveSlides
})
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: eventId, name: 'Player', deckIds: [anim.id, autoDeck.id, twelve.id] }])
)
// Launch the main run via the saved `pptPlayer` setting (no `BRIDGECAST_PPT_PLAYER` env switch).
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ pptPlayer: 'bridgecast' })
)

const app = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    PPT_PRESS_TRACE: '1',
    BRIDGECAST_NATIVE_ROOT: root,
    PPT_OMT_FAKE: '1',
    PPT_OUTPUT_DUMP: path.join(userData, 'dump')
  }
})
await installConsoleGuard(app)

let playerBench = null
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const dispatch = (a) => page.evaluate((x) => window.api.dispatch(x), a)
  const state = async () => (await page.evaluate(() => window.api.getSession())).state
  const showStatus = () => page.evaluate(() => window.api.slideshowStatus())
  const hdmiPng = () => app.captureWindowPng(HDMI)
  const monitorPng = async () => {
    const loc = page.locator('.screen .stream-layer canvas').first()
    if ((await loc.count()) === 0) return null
    return loc.screenshot({ type: 'png' })
  }

  const { primaryDisplay: p } = await app.getDisplays()
  const b = p.bounds
  await app.setFakeDisplays([
    { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])

  const ctrlBase = `http://127.0.0.1:${app.raw.ctrlPort}`
  const startTimeline = async (label, targetDeckId) => {
    await fetch(`${ctrlBase}/e2e/press-trace/clear`, { method: 'POST' })
    const t0 = performance.timeOrigin + performance.now()
    await page.evaluate(
      ([lbl, did]) => {
        if (window.__diagStop) window.__diagStop()
        const entries = []
        const now = () => performance.timeOrigin + performance.now()
        let lastProg = ''
        let lastStatus = ''
        const fmtProg = (s) =>
          `deck=${s?.deckId ?? null} idx=${s?.index ?? null} frozen=${s?.frozen ?? null} ` +
          `shown=${s?.shown?.deckId ?? null}:${s?.shown?.index ?? null}:${s?.shown?.step ?? null}:${s?.shown?.playback ?? null}`
        const push = (src, text) => entries.push({ at: now(), src, text })
        const offP = window.api.onProgramState((s) => {
          const k = fmtProg(s)
          if (k !== lastProg) {
            lastProg = k
            push('prog', k)
          }
        })
        const offS = window.api.onSlideshowStatus((st) => {
          const v = st?.decks?.[did] ?? 'none'
          if (v !== lastStatus) {
            lastStatus = v
            push('status', `decks[${did}]=${v}`)
          }
        })
        window.__diag = { label: lbl, entries, push }
        window.__diagStop = () => {
          offP()
          offS()
          window.__diagStop = null
        }
      },
      [label, targetDeckId]
    )
    const mark = (text) =>
      page.evaluate((t) => window.__diag?.push('mark', t), text)
    const finish = async () => {
      const ui = await page.evaluate(() => {
        if (window.__diagStop) window.__diagStop()
        return window.__diag?.entries ?? []
      })
      const rust = (await fetch(`${ctrlBase}/e2e/press-trace`).then((r) => r.json())).events ?? []
      const merged = [
        ...ui.map((e) => ({ at: e.at, kind: e.src, text: e.text })),
        ...rust
          .filter(
            (e) =>
              e.tag === 'mgr_resumeNative' ||
              e.tag === 'mgr_nativeFallback' ||
              e.tag === 'mgr_enginePosition' ||
              e.tag === 'reducer_step'
          )
          .map((e) => ({ at: e.at, kind: e.tag, text: e.detail }))
      ].sort((a, b) => a.at - b.at)
      console.log(`DIAG_TIMELINE_BEGIN label=${label} deck=${targetDeckId} events=${merged.length}`)
      for (const ev of merged) {
        const dt = (ev.at - t0).toFixed(1).padStart(8)
        console.log(`  T+${dt}ms [${ev.kind}] ${ev.text}`)
      }
      console.log(`DIAG_TIMELINE_END label=${label}`)
    }
    return { mark, finish }
  }

  const animTimeline = await startTimeline('part2-handwritten', anim.id)
  await animTimeline.mark('selectDeck')
  await dispatch({ type: 'selectDeck', deckId: anim.id })
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await page.evaluate(() =>
    window.api.patchAudio({ route: 'both', masterVolume: 100, muted: false })
  )

  const ready = await until(async () => (await showStatus())?.decks?.[anim.id] === 'ready', 20_000)
  check(!!ready, 'ppt-player-host opens sample-anim deck to ready')
  const stAfterOpen = await showStatus()
  check(
    stAfterOpen?.engine === 'player',
    'saved pptPlayer setting starts the Bridgecast player (engine=player)',
    `engine=${stAfterOpen?.engine}`
  )
  const liveNative = await until(async () => (await state()).shown?.playback === 'native', 10_000)
  check(!!liveNative, 'shown slide enters native playback')

  // Open-time `playerReport`: `anim` started without `playerReport` in deck.json; after opening,
  // Deck settings updates in place without a restart or disturbing the deck on air.
  const deckSettingsTab = page.locator('.dv-tab', { hasText: 'Deck settings' })
  if (await deckSettingsTab.count()) await deckSettingsTab.first().click()
  const openReportOk = await until(async () => {
    const loc = page.getByTestId('player-report')
    if ((await loc.count()) === 0) return false
    const txt = (await loc.textContent()) ?? ''
    return txt.includes('Nothing found that looks different.')
  }, 10_000)
  const animMetaAfterOpen = (
    await page.evaluate((id) => window.api.listDecks(id), eventId)
  ).find((d) => d.id === anim.id)
  check(
    !!openReportOk && Array.isArray(animMetaAfterOpen?.playerReport),
    'deck without playerReport gets its report in Deck settings after open without restart',
    JSON.stringify(animMetaAfterOpen?.playerReport)
  )

  // Local audio plan on the default device: with the Bridgecast player, the HDMI output window
  // plays sound locally (`data-local="true"`) rather than deferring to PowerPoint.
  const localPlan = await until(
    async () =>
      (await app.evalInWindow(
        HDMI,
        `document.querySelector('.output')?.getAttribute('data-local')`
      )) === 'true',
    10_000
  )
  check(!!localPlan, 'with player and default audio device, output window audio plan is local')

  // Reset cleanly to slide 1 step 0 (resumeNative lands on the last click of slide 1 if take raced open).
  await animTimeline.mark('goto 0')
  await dispatch({ type: 'goto', index: 0 })
  await until(async () => {
    const s = (await state()).shown
    return s?.index === 0 && (s?.step ?? 0) === 0
  }, 5000)
  await sleep(250)

  // 1. Take shows the real rendered slide in both the operator Program monitor and the HDMI output.
  const slide1Out = await until(async () => {
    const png = await hdmiPng()
    return isLiveSlide(png) ? png : null
  }, 15_000)
  check(!!slide1Out, 'take shows the real rendered slide on HDMI output (not fallback or black)')
  const slide1Mon = await until(async () => {
    const png = await monitorPng()
    return isLiveSlide(png) ? png : null
  }, 15_000)
  check(!!slide1Mon, 'take shows the real rendered slide in the operator Program monitor')
  saveShot('output-1-slide1.png', slide1Out)

  // 1b. Pictures have the size of the event canvas (1920x1080), not the 960x540 test output window.
  const picSize = await app.evalInWindow(
    HDMI,
    `(() => { const c = document.querySelector('.stream-layer canvas'); return c ? { width: c.width, height: c.height } : null })()`
  )
  check(
    picSize?.width === 1920 && picSize?.height === 1080,
    'deck pictures match event canvas 1920x1080 (not the 960x540 test output window)',
    JSON.stringify(picSize)
  )

  // 2. Next through an animation changes the output picture (Slide 1 click 1: Appear).
  await animTimeline.mark('next')
  await dispatch({ type: 'next' })
  let animStepDiff = 0
  const slide1Step1 = await until(async () => {
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    animStepDiff = diffFraction(slide1Out, png)
    return animStepDiff > 0.001 ? png : null
  }, 10_000)
  await animTimeline.mark(`after next (diff=${(animStepDiff * 100).toFixed(2)}%)`)
  await animTimeline.finish()
  check(
    !!slide1Step1,
    'Next through an animation changes the output picture',
    `diff=${(animStepDiff * 100).toFixed(2)}%`
  )

  // Advance remaining clicks on slide 1 (clicks 2, 3) and onto slide 2.
  await dispatch({ type: 'next' })
  await sleep(600)
  await dispatch({ type: 'next' })
  await sleep(700)
  const slide1End = await hdmiPng()
  await dispatch({ type: 'next' })
  let slide2Diff = 0
  const slide2Out = await until(async () => {
    const s = (await state()).shown
    if (s?.index !== 1) return null
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    slide2Diff = diffFraction(slide1End, png)
    return slide2Diff > 0.002 ? png : null
  }, 10_000)
  check(!!slide2Out, 'Next after last click moves to slide 2', `diff=${(slide2Diff * 100).toFixed(2)}%`)

  // 3. Back returns to slide 1 (step 3), and jump (goto) moves straight to slide 5 (video) and slide 6.
  await dispatch({ type: 'prev' })
  let backDiff = 1
  const backOut = await until(async () => {
    const s = (await state()).shown
    if (s?.index !== 0) return null
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    backDiff = diffFraction(slide1End, png)
    return backDiff < 0.01 ? png : null
  }, 10_000)
  check(!!backOut, 'Back returns to the previous slide picture', `diff_vs_s1=${(backDiff * 100).toFixed(2)}%`)

  // Confirm next deck (`autoDeck`) opened in advance while `anim` stays on air.
  const preloadedReady = await until(
    async () => (await showStatus())?.decks?.[autoDeck.id] === 'ready',
    15_000
  )
  check(!!preloadedReady, 'second deck opens in advance while first deck is on air')
  const preloadedAt = Date.now()

  await dispatch({ type: 'goto', index: 4 })
  let slide5Diff = 0
  const slide5Out = await until(async () => {
    const s = (await state()).shown
    if (s?.index !== 4) return null
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    slide5Diff = diffFraction(backOut ?? slide1End, png)
    return slide5Diff > 0.05 ? png : null
  }, 10_000)
  check(!!slide5Out, 'Jump (goto) shows slide 5 video on the output', `diff=${(slide5Diff * 100).toFixed(2)}%`)
  saveShot('output-2-slide5.png', slide5Out)

  // 4. Sound of the deck on air reaches the output (even with second deck open in advance),
  // and at half level it is half as loud. Enable OMT only for the sound check so software WebGL
  // on a 4-core GPU-less runner does not contend with HDMI screenshots during video playback.
  await dispatch({ type: 'goto', index: 1 })
  await until(async () => (await state()).shown?.index === 1, 5000)
  await page.evaluate(() => window.api.setOmt({ enabled: true, name: 'Player', fps: 10 }))
  // Wait for `minBlocks` new 10 ms PCM blocks so the fake OMT sender's 100-block peak ring buffer
  // (`KEPT_FRAMES = 100`) reflects only blocks produced after the level change.
  const readAudioPeak = async (minBlocks) => {
    const b0 = (await app.getOmtDebug())?.frames?.audioBlocks ?? 0
    await until(
      async () => ((await app.getOmtDebug())?.frames?.audioBlocks ?? 0) >= b0 + minBlocks,
      6000,
      50
    )
    const f = (await app.getOmtDebug())?.frames
    return { blocks: (f?.audioBlocks ?? 0) - b0, peak: f?.audioPeak ?? 0 }
  }
  await until(async () => ((await app.getOmtDebug())?.frames?.audioBlocks ?? 0) > 0, 10_000, 100)
  // Enter slide 5 fresh (no HDMI screenshot in between) so the 5 s AAC clip starts right at t=0.
  await dispatch({ type: 'goto', index: 4 })
  await sleep(300)
  const fullAudio = await readAudioPeak(50)
  check(
    fullAudio.blocks >= 50 && fullAudio.peak > 0.02,
    'sound of the deck on air reaches the output while second deck is open in advance',
    `blocks=${fullAudio.blocks}, peak=${fullAudio.peak.toFixed(4)}`
  )
  await page.evaluate(
    ([e, d]) => window.api.setDeckAudio(e, d, { volume: 50, muted: false }),
    [eventId, anim.id]
  )
  // Flush the 100-block (~1 s) peak window plus ramp/pipe latency (~250 ms) -> 130 blocks.
  const halfAudio = await readAudioPeak(130)
  const ratio = fullAudio.peak > 0 ? halfAudio.peak / fullAudio.peak : 0
  check(
    halfAudio.blocks >= 130 && ratio >= 0.35 && ratio <= 0.65,
    'at half deck volume the sound reaching the output is half as loud',
    `half=${halfAudio.peak.toFixed(4)}, full=${fullAudio.peak.toFixed(4)}, ratio=${ratio.toFixed(3)}`
  )
  await page.evaluate(
    ([e, d]) => window.api.setDeckAudio(e, d, { volume: 100, muted: false }),
    [eventId, anim.id]
  )
  await page.evaluate(() => window.api.setOmt({ enabled: false, name: 'Player', fps: 10 }))
  await sleep(300)

  await dispatch({ type: 'goto', index: 5 })
  let slide6Diff = 0
  const lastSlideOut = await until(async () => {
    const s = (await state()).shown
    if (s?.index !== 5) return null
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    slide6Diff = diffFraction(slide5Out, png)
    return slide6Diff > 0.05 ? png : null
  }, 10_000)
  check(!!lastSlideOut, 'Jump (goto) shows slide 6 on the output', `diff=${(slide6Diff * 100).toFixed(2)}%`)

  // 5. Last slide holds on Next (never black, picture unchanged).
  await dispatch({ type: 'next' })
  await sleep(600)
  const afterLastNext = await hdmiPng()
  const lastHoldDiff = afterLastNext && lastSlideOut ? diffFraction(lastSlideOut, afterLastNext) : 1
  check(
    isLiveSlide(afterLastNext) && lastHoldDiff < 0.005,
    'Next past the last slide holds its picture without going black',
    `diff=${(lastHoldDiff * 100).toFixed(3)}%`
  )

  // 6. Freeze holds the picture while the live video deck keeps going underneath, then unfreeze shows live video.
  await dispatch({ type: 'goto', index: 4 })
  await until(async () => {
    const png = await hdmiPng()
    return isLiveSlide(png) && diffFraction(lastSlideOut, png) > 0.05
  }, 10_000)
  await sleep(250)
  await dispatch({ type: 'toggleFreeze' })
  await sleep(250)
  const frozenFrame = await hdmiPng()
  await sleep(700)
  const stillFrozen = await hdmiPng()
  const freezeHoldDiff = frozenFrame && stillFrozen ? diffFraction(frozenFrame, stillFrozen) : 1
  check(
    isLiveSlide(stillFrozen) && freezeHoldDiff < 0.002,
    'Freeze holds the output picture while the video plays on',
    `diff=${(freezeHoldDiff * 100).toFixed(3)}%`
  )
  await dispatch({ type: 'toggleFreeze' })
  let unfreezeDiff = 0
  const afterUnfreeze = await until(async () => {
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    unfreezeDiff = diffFraction(frozenFrame, png)
    return unfreezeDiff > 0.001 ? png : null
  }, 10_000)
  check(
    !!afterUnfreeze,
    'Unfreeze resumes live playback showing the later video frame',
    `diff=${(unfreezeDiff * 100).toFixed(3)}%`
  )

  // 7. Black covers the output, and Black off brings the live slide back.
  await dispatch({ type: 'goto', index: 1 })
  const beforeBlack = await until(async () => {
    const png = await hdmiPng()
    return isLiveSlide(png) && diffFraction(slide2Out, png) < 0.02 ? png : null
  }, 10_000)
  await dispatch({ type: 'toggleBlack' })
  const blackOk = await until(async () => {
    const png = await hdmiPng()
    return !!png && solidFraction(png, BLACK) > 0.98
  }, 10_000)
  check(!!blackOk, 'Black turns the output black')
  await dispatch({ type: 'toggleBlack' })
  const backFromBlack = await until(async () => {
    const png = await hdmiPng()
    return isLiveSlide(png) && diffFraction(beforeBlack ?? slide2Out, png) < 0.02
  }, 10_000)
  check(!!backFromBlack, 'Black off restores the live slide on the output')

  // 8. Second deck opened in advance (`autoDeck`, 3000 ms auto-advance on slide 1) stayed at its
  // start while waiting off air, then starts and advances to slide 2 only after the take.
  const heldWaitMs = Math.max(0, 5000 - (Date.now() - preloadedAt))
  if (heldWaitMs > 0) await sleep(heldWaitMs)
  await dispatch({ type: 'selectDeck', deckId: autoDeck.id })
  const autoAtTake = (await state()).shown
  const autoSlide1Png = await hdmiPng()
  check(
    autoAtTake?.deckId === autoDeck.id && autoAtTake?.index === 0,
    'second deck opened in advance is still on slide 1 right after take',
    `index=${autoAtTake?.index}, waited=${Date.now() - preloadedAt}ms`
  )
  const autoAdvanced = await until(async () => {
    const s = (await state()).shown
    if (s?.deckId !== autoDeck.id || s?.index !== 1) return false
    const png = await hdmiPng()
    return isLiveSlide(png) && autoSlide1Png && diffFraction(autoSlide1Png, png) > 0.002
  }, 8000)
  check(!!autoAdvanced, 'second deck auto-advances to slide 2 after take starts its clock')

  // 9. Helper killed on air: output never turns black and native playback returns.
  await dispatch({ type: 'selectDeck', deckId: anim.id })
  await until(async () => (await state()).shown?.deckId === anim.id && (await showStatus())?.decks?.[anim.id] === 'ready', 15_000)
  await dispatch({ type: 'goto', index: 1 })
  await until(async () => isLiveSlide(await hdmiPng()) && (await state()).shown?.index === 1, 10_000)
  await sleep(250)

  const stopCast = await app.castWindow(HDMI)
  const appPid = app.raw.child.pid
  const helperPids = () =>
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `@(Get-CimInstance Win32_Process -Filter "Name='ppt-player-host.exe' AND ParentProcessId=${appPid}" | Select-Object -ExpandProperty ProcessId) -join ','`
      ],
      { encoding: 'utf8' }
    ).trim()
  const killed = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='ppt-player-host.exe' AND ParentProcessId=${appPid}" | ` +
        `ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }`
    ],
    { encoding: 'utf8' }
  ).trim()
  check(killed !== '', 'killed this run ppt-player-host helper on air', `pid=${killed}`)

  const recovered = await until(async () => {
    const pids = helperPids()
    if (!pids || pids === killed) return false
    const st = await state()
    const ss = await showStatus()
    if (st.shown?.playback !== 'native' || ss?.decks?.[anim.id] !== 'ready') return false
    return isLiveSlide(await hdmiPng())
  }, 20_000, 200)
  const crashFrames = await stopCast()
  const anyBlack = crashFrames.some((f) => solidFraction(f, BLACK) > 0.95)
  check(
    !anyBlack,
    'killing helper on air never shows a black frame on HDMI output',
    `frames=${crashFrames.length}`
  )
  check(!!recovered, 'native playback recovers automatically after helper kill')

  // Confirm navigation works again after recovery.
  const afterRecoverPng = await hdmiPng()
  await dispatch({ type: 'next' })
  const movedAfterRecover = await until(async () => {
    const png = await hdmiPng()
    return isLiveSlide(png) && afterRecoverPng && diffFraction(afterRecoverPng, png) > 0.001
  }, 10_000)
  check(!!movedAfterRecover, 'Next works again after helper recovery')

  // 10. Press latency benchmark: 22 presses on `sample-12.pptx` at 1920x1080.
  await dispatch({ type: 'selectDeck', deckId: twelve.id })
  await until(async () => {
    const st = await state()
    const ss = await showStatus()
    return (
      st.shown?.deckId === twelve.id &&
      st.shown?.playback === 'native' &&
      ss?.decks?.[twelve.id] === 'ready' &&
      isLiveSlide(await hdmiPng())
    )
  }, 20_000)
  playerBench = await measurePresses(app, page, 'full-suite', {
    trackWebgl: true,
    screencast: true,
    trace: true
  })
  console.log(
    `PLAYER_PRESS_MS compositor: n=${playerBench.compositor.n} min=${playerBench.compositor.min.toFixed(1)} ` +
      `med=${playerBench.compositor.med.toFixed(1)} p95=${playerBench.compositor.p95.toFixed(1)} max=${playerBench.compositor.max.toFixed(1)} | ` +
      `paint: ${playerBench.paint ? `min=${playerBench.paint.min.toFixed(1)} med=${playerBench.paint.med.toFixed(1)} p95=${playerBench.paint.p95.toFixed(1)} max=${playerBench.paint.max.toFixed(1)}` : 'n/a'} | ` +
      `dispatch_med=${playerBench.dispatch.med.toFixed(1)} dispatch_js_med=${playerBench.dispatchJs.med.toFixed(1)} | ` +
      `slowest=${JSON.stringify(playerBench.slowest)}`
  )
  check(
    playerBench.compositor.n >= 20,
    `measured ${playerBench.compositor.n} presses on ppt-player`,
    `compositor med=${playerBench.compositor.med.toFixed(1)}ms max=${playerBench.compositor.max.toFixed(1)}ms`
  )

  // 11. Real PowerPoint-less import (no fake import, no PowerPoint on the runner), playback of the
  // imported deck (take, Next, Back), playerReport + import warning, and Edit refusal.
  const importRealPptx = (filePath) =>
    page.evaluate(
      ([evId, p]) =>
        new Promise((resolve, reject) => {
          const id = `real-imp-${Date.now()}-${Math.random().toString(16).slice(2)}`
          const timer = setTimeout(() => {
            off()
            reject(new Error(`import timed out for ${p}`))
          }, 60_000)
          const off = window.api.onImportProgress((ev) => {
            if (ev.id !== id) return
            if (ev.status === 'done' || ev.status === 'error') {
              clearTimeout(timer)
              off()
              resolve(ev)
            }
          })
          window.api.importDecks(evId, [{ id, path: p }]).catch((err) => {
            clearTimeout(timer)
            off()
            reject(err)
          })
        }),
      [eventId, filePath]
    )

  const impAnimRes = await importRealPptx(animSrc)
  check(
    impAnimRes?.status === 'done' && !!impAnimRes?.deckId,
    'real import of sample-anim.pptx succeeds without PowerPoint or fake import',
    JSON.stringify(impAnimRes)
  )
  const impAnimId = impAnimRes.deckId
  const impAnimDeck = (await page.evaluate((id) => window.api.listDecks(id), eventId)).find(
    (d) => d.id === impAnimId
  )
  check(
    impAnimDeck?.source === 'pptx' &&
      impAnimDeck?.playback === 'native' &&
      impAnimDeck?.slides?.length === 6 &&
      impAnimDeck?.slides?.[0]?.notes === 'Notes of slide 1' &&
      impAnimDeck?.slides?.[0]?.clicks === 3 &&
      impAnimDeck?.slides?.[3]?.hidden === true &&
      Array.isArray(impAnimDeck?.playerReport),
    'real imported deck stores slides, notes, clicks, hidden, native playback and playerReport',
    JSON.stringify({
      source: impAnimDeck?.source,
      playback: impAnimDeck?.playback,
      slides: impAnimDeck?.slides?.length,
      notes0: impAnimDeck?.slides?.[0]?.notes,
      clicks0: impAnimDeck?.slides?.[0]?.clicks,
      hidden3: impAnimDeck?.slides?.[3]?.hidden,
      report: impAnimDeck?.playerReport
    })
  )
  const exportedSlide3 = fs.readFileSync(path.join(userData, 'decks', impAnimId, '003.png'))
  const exportedSlide3Info = decodePng(exportedSlide3)
  check(
    exportedSlide3Info.width === 1920 &&
      exportedSlide3Info.height === 1080 &&
      isLiveSlide(exportedSlide3),
    'real import writes 1920x1080 rendered slide PNGs',
    `${exportedSlide3Info.width}x${exportedSlide3Info.height}`
  )

  // Take the real imported deck, press Next through an animation, and press Back.
  const impTimeline = await startTimeline('step11-imported', impAnimId)
  await impTimeline.mark('selectDeck')
  await dispatch({ type: 'selectDeck', deckId: impAnimId })
  const impReady = await until(
    async () =>
      (await showStatus())?.decks?.[impAnimId] === 'ready' &&
      (await state()).shown?.deckId === impAnimId &&
      (await state()).shown?.playback === 'native',
    20_000
  )
  check(!!impReady, 'real imported deck opens and takes into native playback')
  // Wait for the live canvas (not the exported static poster) and reset cleanly to slide 1 step 0
  // via slide 3 -> slide 1 so `resumeNative`'s last-click walk on slide 1 has fully settled.
  await impTimeline.mark('goto 2')
  await dispatch({ type: 'goto', index: 2 })
  await until(async () => {
    const s = (await state()).shown
    return s?.deckId === impAnimId && s?.index === 2
  }, 10_000)
  await until(
    async () =>
      (await app.evalInWindow(
        HDMI,
        `(() => { const el = [...document.querySelectorAll('.stream-layer')].at(-1); return !!el && !el.hasAttribute('data-poster') })()`
      )) === true,
    10_000
  )
  await sleep(250)
  const impSlide3Out = await hdmiPng()
  await impTimeline.mark('goto 0')
  await dispatch({ type: 'goto', index: 0 })
  await until(async () => {
    const s = (await state()).shown
    return s?.deckId === impAnimId && s?.index === 0 && (s?.step ?? 0) === 0
  }, 10_000)
  let slide1LastFail = 'none'
  let slide1LastPng = null
  const impSlide1Out = await until(async () => {
    const png = await hdmiPng()
    slide1LastPng = png
    if (!isLiveSlide(png)) {
      slide1LastFail = 'isLiveSlide=false'
      return null
    }
    const d = impSlide3Out ? diffFraction(impSlide3Out, png) : -1
    if (d <= 0.01) {
      slide1LastFail = `diff_vs_slide3=${(d * 100).toFixed(3)}%`
      return null
    }
    return png
  }, 10_000)
  if (!impSlide1Out) {
    console.log(`DIAG_WAIT_TIMEOUT wait=impSlide1Out lastFail=${slide1LastFail}`)
    saveShot('diag-imp-slide1-timeout.png', slide1LastPng)
  }
  await sleep(300)
  await impTimeline.mark('next')
  await dispatch({ type: 'next' })
  let impNextDiff = 0
  let nextLastFail = 'none'
  let nextLastPng = null
  const impSlide1Step1 = await until(async () => {
    const s = (await state()).shown
    if (s?.deckId !== impAnimId || s?.index !== 0 || s?.step !== 1) {
      nextLastFail = `position=${s?.deckId}:${s?.index}:${s?.step}:${s?.playback}`
      return null
    }
    const png = await hdmiPng()
    nextLastPng = png
    if (!isLiveSlide(png) || !impSlide1Out) {
      nextLastFail = `isLiveSlide=${isLiveSlide(png)} hasSlide1Out=${!!impSlide1Out}`
      return null
    }
    impNextDiff = diffFraction(impSlide1Out, png)
    if (impNextDiff <= 0.001) {
      nextLastFail = `diff=${(impNextDiff * 100).toFixed(3)}%`
      return null
    }
    return png
  }, 10_000)
  if (!impSlide1Step1) {
    console.log(`DIAG_WAIT_TIMEOUT wait=impSlide1Step1 lastFail=${nextLastFail}`)
    saveShot('diag-imp-next-timeout.png', nextLastPng ?? (await hdmiPng()))
  }
  check(
    !!impSlide1Step1,
    'Next advances the real imported deck on the output',
    `diff=${(impNextDiff * 100).toFixed(2)}%`
  )
  await impTimeline.mark('prev')
  await dispatch({ type: 'prev' })
  let impBackDiff = 1
  let backLastFail = 'none'
  let backLastPng = null
  const impBackOut = await until(async () => {
    const s = (await state()).shown
    if (s?.deckId !== impAnimId || s?.index !== 0 || (s?.step ?? 0) !== 0) {
      backLastFail = `position=${s?.deckId}:${s?.index}:${s?.step}:${s?.playback}`
      return null
    }
    const png = await hdmiPng()
    backLastPng = png
    if (!isLiveSlide(png) || !impSlide1Out) {
      backLastFail = `isLiveSlide=${isLiveSlide(png)} hasSlide1Out=${!!impSlide1Out}`
      return null
    }
    impBackDiff = diffFraction(impSlide1Out, png)
    if (impBackDiff >= 0.0005) {
      backLastFail = `diff=${(impBackDiff * 100).toFixed(3)}%`
      return null
    }
    return png
  }, 10_000)
  if (!impBackOut) {
    console.log(`DIAG_WAIT_TIMEOUT wait=impBackOut lastFail=${backLastFail}`)
    saveShot('diag-imp-back-timeout.png', backLastPng ?? (await hdmiPng()))
  }
  await impTimeline.mark('done')
  await impTimeline.finish()
  check(
    !!impBackOut,
    'Back returns the real imported deck to its previous output picture',
    `diff=${(impBackDiff * 100).toFixed(3)}%`
  )

  // Real import of a static deck with a missing font: stays native (no PDF), saves playerReport,
  // emits the import warning, and shows the report in Deck settings.
  const impStaticRes = await importRealPptx(missingFontSrc)
  const impStaticDeck = (await page.evaluate((id) => window.api.listDecks(id), eventId)).find(
    (d) => d.id === impStaticRes?.deckId
  )
  const expectedWarn =
    impStaticDeck?.playerReport?.length === 1
      ? '1 thing looks different from PowerPoint. See Deck settings.'
      : `${impStaticDeck?.playerReport?.length ?? 0} things look different from PowerPoint. See Deck settings.`
  check(
    impStaticRes?.status === 'done' &&
      impStaticDeck?.playback === 'native' &&
      impStaticDeck?.importStatic === true &&
      impStaticDeck?.playerReport?.some(
        (r) => r.slide === 0 && r.text.includes('MissingTestFont')
      ) &&
      impStaticRes?.message === expectedWarn,
    'static deck imported with player stays native, saves missing-font playerReport and emits warning',
    JSON.stringify({
      playback: impStaticDeck?.playback,
      importStatic: impStaticDeck?.importStatic,
      message: impStaticRes?.message,
      report: impStaticDeck?.playerReport
    })
  )

  // Edit refusal safety net: rejects at once with exact copy and creates no working copy.
  const editErr = await page.evaluate(async (id) => {
    try {
      await window.api.editDeck(id)
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }, impAnimId)
  check(
    editErr === 'Editing needs PowerPoint. Choose PowerPoint in Settings and restart Bridgecast.' &&
      !fs.existsSync(path.join(userData, 'decks', impAnimId, 'edit.pptx')),
    'Edit answers at once with the player refusal text and copies nothing',
    `err=${editErr}`
  )
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// ---- Isolated single-deck runs: Case 2 (one deck alone, screencast on) & Case 3 (screencast off) ----
const soloData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-solo-lat-'))
const soloEventId = randomUUID()
const soloDeckId = randomUUID()
writeNativeDeck(soloData, {
  id: soloDeckId,
  name: 'Solo 12',
  srcPptx: twelveSrc,
  slides: twelveSlides
})
fs.writeFileSync(
  path.join(soloData, 'events.json'),
  JSON.stringify([{ id: soloEventId, name: 'Solo', deckIds: [soloDeckId] }])
)
const soloApp = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: soloData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    BRIDGECAST_PPT_PLAYER: '1',
    PPT_PRESS_TRACE: '1',
    BRIDGECAST_NATIVE_ROOT: root,
    PPT_OUTPUT_DUMP: path.join(soloData, 'dump')
  }
})
await installConsoleGuard(soloApp)
try {
  const sPage = await soloApp.firstWindow()
  await sPage.waitForSelector('header')
  const { primaryDisplay: p } = await soloApp.getDisplays()
  const b = p.bounds
  await soloApp.setFakeDisplays([
    { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  await sPage.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), soloDeckId)
  await sPage.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await until(async () => {
    const ss = await sPage.evaluate(() => window.api.slideshowStatus())
    const st = (await sPage.evaluate(() => window.api.getSession())).state
    return (
      ss?.decks?.[soloDeckId] === 'ready' &&
      st.shown?.playback === 'native' &&
      isLiveSlide(await soloApp.captureWindowPng(HDMI))
    )
  }, 20_000)
  await sPage.evaluate(() => window.api.dispatch({ type: 'goto', index: 0 }))
  await sleep(300)

  const soloCast = await measurePresses(soloApp, sPage, 'one-deck-screencast', {
    trackWebgl: true,
    screencast: true,
    trace: true
  })
  console.log(
    `SOLO_SCREENCAST_MS compositor: n=${soloCast.compositor.n} min=${soloCast.compositor.min.toFixed(1)} ` +
      `med=${soloCast.compositor.med.toFixed(1)} p95=${soloCast.compositor.p95.toFixed(1)} max=${soloCast.compositor.max.toFixed(1)} | ` +
      `paint: min=${soloCast.paint.min.toFixed(1)} med=${soloCast.paint.med.toFixed(1)} p95=${soloCast.paint.p95.toFixed(1)} max=${soloCast.paint.max.toFixed(1)} | ` +
      `dispatch_med=${soloCast.dispatch.med.toFixed(1)} dispatch_js_med=${soloCast.dispatchJs.med.toFixed(1)} | ` +
      `slowest=${JSON.stringify(soloCast.slowest)}`
  )

  await sleep(300)
  const soloNoCast = await measurePresses(soloApp, sPage, 'one-deck-no-screencast', {
    trackWebgl: true,
    screencast: false,
    trace: true
  })
  console.log(
    `SOLO_NO_SCREENCAST_MS paint: n=${soloNoCast.paint.n} min=${soloNoCast.paint.min.toFixed(1)} ` +
      `med=${soloNoCast.paint.med.toFixed(1)} p95=${soloNoCast.paint.p95.toFixed(1)} max=${soloNoCast.paint.max.toFixed(1)} | ` +
      `paint_from_js_med=${soloNoCast.paintFromJs.med.toFixed(1)} max=${soloNoCast.paintFromJs.max.toFixed(1)} | ` +
      `dispatch_med=${soloNoCast.dispatch.med.toFixed(1)} dispatch_js_med=${soloNoCast.dispatchJs.med.toFixed(1)} | ` +
      `slowest=${JSON.stringify(soloNoCast.slowest)}`
  )
} catch (e) {
  console.log('FAIL - solo latency breakdown:', e?.stack ?? e)
  failed++
} finally {
  await soloApp.close().catch(() => undefined)
  fs.rmSync(soloData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// ---- Same-run FakeEngine comparison (22 presses on the same 12-slide deck) ----
const fakeData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-fake-lat-'))
const fakeEventId = randomUUID()
const fakeDeckId = randomUUID()
writeNativeDeck(fakeData, {
  id: fakeDeckId,
  name: 'Fake 12',
  srcPptx: twelveSrc,
  slides: twelveSlides,
  distinctFallbacks: true
})
fs.writeFileSync(
  path.join(fakeData, 'events.json'),
  JSON.stringify([{ id: fakeEventId, name: 'Fake', deckIds: [fakeDeckId] }])
)
const fakeApp = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: fakeData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    PPT_ENGINE_FAKE: '1',
    PPT_OUTPUT_DUMP: path.join(fakeData, 'dump')
  }
})
await installConsoleGuard(fakeApp)
try {
  const fPage = await fakeApp.firstWindow()
  await fPage.waitForSelector('header')
  const { primaryDisplay: p } = await fakeApp.getDisplays()
  const b = p.bounds
  await fakeApp.setFakeDisplays([
    { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: OUTPUT_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  await fPage.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), fakeDeckId)
  await fPage.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  await until(async () => !!(await fakeApp.captureWindowPng(HDMI)), 10_000)
  await sleep(400)

  const fakeBench = await measurePresses(fakeApp, fPage, 'fake-engine', {
    trackWebgl: false,
    screencast: true,
    trace: false
  })
  console.log(
    `FAKE_ENGINE_PRESS_MS compositor: n=${fakeBench.compositor.n} min=${fakeBench.compositor.min.toFixed(1)} ` +
      `med=${fakeBench.compositor.med.toFixed(1)} p95=${fakeBench.compositor.p95.toFixed(1)} max=${fakeBench.compositor.max.toFixed(1)} | ` +
      `dispatch_med=${fakeBench.dispatch.med.toFixed(1)}`
  )
} catch (e) {
  console.log('FAIL - fake-engine latency comparison:', e?.stack ?? e)
  failed++
} finally {
  await fakeApp.close().catch(() => undefined)
  fs.rmSync(fakeData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
