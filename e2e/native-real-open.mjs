// Windows only, PowerPoint may ALREADY be open (nothing here kills or closes it; native-real.mjs refuses
// that state). Takes a native deck (fixtures/sample-anim.pptx, or DECK=<file>) to a fake second display and
// checks the picture the output gets. Part 1 (Canvas 1920x1080 on a 960x540 display, so the capture is the output):
// stream is the Canvas size, no scroll bar / frame / border / uncovered strip on any edge, the show stays under the
// output. Part 2 (Canvas = display size): PowerPoint's own window is above the output window only while Program shows
// that deck live; for Black, KV, Freeze, Zoom, another deck and HDMI off the output window is on top first. The
// keyboard focus is never taken, and the operator's own PowerPoint windows are left as they were. PowerPoint may also
// be on its Home screen without a file (normal, maximized or minimized): the first show takes that window.
// The test never moves the mouse. SECOND=<file> is the other deck of part 2 (fixtures/sample-anim.pptx).
// Run: electron-vite build && node e2e/native-real-open.mjs
import { _electron as electron } from 'playwright'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { installConsoleGuard } from './console-guard.mjs'

if (process.platform !== 'win32') {
  console.log('Windows only.')
  process.exit(2)
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const deckFile = process.env.DECK || path.join(root, 'fixtures', 'sample-anim.pptx')
const outDir = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'native-open-'))
fs.mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}
// Window facts straight from user32: which windows there are, their order, and what is at a screen point.
const koffi = createRequire(import.meta.url)('koffi')
const u32 = koffi.load('user32.dll')
const dwm = koffi.load('dwmapi.dll')
koffi.struct('RECT', { l: 'long', t: 'long', r: 'long', b: 'long' })
const GetWindow = u32.func('intptr __stdcall GetWindow(intptr h, uint cmd)')
const GetTopWindow = u32.func('intptr __stdcall GetTopWindow(intptr h)')
const GetClassNameW = u32.func('int __stdcall GetClassNameW(intptr h, _Out_ uint16_t *s, int max)')
const GetWindowTextW = u32.func(
  'int __stdcall GetWindowTextW(intptr h, _Out_ uint16_t *s, int max)'
)
const IsWindowVisible = u32.func('bool __stdcall IsWindowVisible(intptr h)')
const GetWindowLongW = u32.func('long __stdcall GetWindowLongW(intptr h, int i)')
const GetWindowRect = u32.func('bool __stdcall GetWindowRect(intptr h, _Out_ RECT *r)')
const IsWindow = u32.func('bool __stdcall IsWindow(intptr h)')
koffi.struct('POINT', { x: 'long', y: 'long' })
const GetCursorPos = u32.func('bool __stdcall GetCursorPos(_Out_ POINT *p)')
const GetForegroundWindow = u32.func('intptr __stdcall GetForegroundWindow()')
const DwmGetWindowAttribute = dwm.func(
  'int __stdcall DwmGetWindowAttribute(intptr h, uint a, _Out_ int *v, uint n)'
)
u32.func('bool __stdcall SetProcessDPIAware()')()
/** All visible top-level windows, topmost first. */
const order = () => {
  const out = []
  for (let h = GetTopWindow(0); h && out.length < 2000; h = GetWindow(h, 2))
    if (IsWindowVisible(h)) out.push(Number(h))
  return out
}
const className = (h) => {
  const s = new Uint16Array(64)
  const n = GetClassNameW(h, s, 64)
  return String.fromCharCode(...s.slice(0, n))
}
// A document window is titled "<file> - PowerPoint"; the Home window is just "PowerPoint" (no " - " in either language).
const onHome = (h) => {
  const s = new Uint16Array(256)
  return !String.fromCharCode(...s.slice(0, GetWindowTextW(h, s, 256))).includes(' - ')
}
const rect = (h) => {
  const r = {}
  GetWindowRect(h, r)
  return `${r.l},${r.t},${r.r},${r.b}`
}
const frameOf = (h) => `${h}:${GetWindowLongW(h, -16)}:${GetWindowLongW(h, -20)}:${rect(h)}`
const pptWindows = () => order().filter((h) => className(h) === 'PPTFrameClass')
const frames = () => pptWindows().map(frameOf).sort().join(' ')
const topmost = (h) => !!(GetWindowLongW(h, -20) & 8)
// DWMWA_CLOAKED (14): a window the shell hides (virtual desktops, UWP hosts) still counts as visible.
const cloaked = (h) => {
  const v = [0]
  return DwmGetWindowAttribute(h, 14, v, 4) === 0 && v[0] !== 0
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-open-ud-'))
let mirrorHwnd = 0
const mirrorPaths = []
const framesBefore = frames()
const homeBefore = pptWindows().length === 1 && onHome(pptWindows()[0])
console.log(`PowerPoint windows before: ${framesBefore || '(none)'}`)
const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'dump-')),
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
let stderrBuf = ''
app.process()?.stderr?.on('data', (chunk) => {
  stderrBuf += String(chunk)
  let nl
  while ((nl = stderrBuf.indexOf('\n')) >= 0) {
    const line = stderrBuf.slice(0, nl).trim()
    stderrBuf = stderrBuf.slice(nl + 1)
    const m = /mirror: (dwm|wgc|none)/.exec(line)
    if (m) mirrorPaths.push(m[1])
  }
})
const win = await app.firstWindow()
await win.waitForSelector('.app')
const api = (fn, arg) => win.evaluate(fn, arg)
const state = async () => (await api(() => window.api.getSession())).state
const dispatch = async (a) => {
  await api((x) => window.api.dispatch(x), a)
  return state()
}
const status = () => api(() => window.api.slideshowStatus())
async function until(fn, pred, what, t = 30000) {
  const end = Date.now() + t
  let v
  while (Date.now() < end) {
    v = await fn()
    if (pred(v)) return v
    await sleep(150)
  }
  throw new Error(`TIMEOUT ${what}: ${JSON.stringify(v)}`)
}
const hdmi = () =>
  app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find(
      (x) => !x.isDestroyed() && x.getTitle() === 'Bridgecast HDMI'
    )
    if (!w) return null
    const img = await w.webContents.capturePage()
    const { width, height } = img.getSize()
    const dom = await w.webContents.executeJavaScript(
      `[...document.querySelectorAll('[data-state]')].map((l)=>({kind:l.dataset.kind||null,video:(()=>{const v=l.querySelector('video');return v?{w:v.videoWidth,h:v.videoHeight}:null})()}))`
    )
    return {
      width,
      height,
      bmp: img.toBitmap().toString('base64'),
      png: img.toPNG().toString('base64'),
      layers: dom
    }
  })
const top = (h) => h?.layers[h.layers.length - 1]
const px = (h, bmp, x, y) => {
  const i = (y * h.width + x) * 4
  return [bmp[i + 2], bmp[i + 1], bmp[i]]
}
// Mean colour distance of the outermost pixel line to the line 4 px inside, per side.
function edgeDiffs(h) {
  const bmp = Buffer.from(h.bmp, 'base64')
  const { width: w, height: ht } = h
  const side = (at, inner, n) => {
    let d = 0
    for (let i = 0; i < n; i += 2) {
      const a = at(i)
      const b = inner(i)
      d += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
    }
    return d / (n / 2) / 3
  }
  // The 4 corner pixels (Windows 11 rounds window corners: they would be dark) against 4 px inside.
  const corner = (x, y, ix, iy) => {
    const a = px(h, bmp, x, y)
    const b = px(h, bmp, ix, iy)
    return (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3
  }
  return {
    corners: Math.max(
      corner(0, 0, 4, 4),
      corner(w - 1, 0, w - 5, 4),
      corner(0, ht - 1, 4, ht - 5),
      corner(w - 1, ht - 1, w - 5, ht - 5)
    ),
    top: side(
      (x) => px(h, bmp, x, 0),
      (x) => px(h, bmp, x, 4),
      w
    ),
    bottom: side(
      (x) => px(h, bmp, x, ht - 1),
      (x) => px(h, bmp, x, ht - 5),
      w
    ),
    left: side(
      (y) => px(h, bmp, 0, y),
      (y) => px(h, bmp, 4, y),
      ht
    ),
    right: side(
      (y) => px(h, bmp, w - 1, y),
      (y) => px(h, bmp, w - 5, y),
      ht
    )
  }
}

try {
  const ev = await api(() => window.api.createEvent('Native open'))
  await api((e) => window.api.selectEvent(e), ev.id)
  const id = crypto.randomUUID()
  await api(([e, i, p]) => window.api.importDecks(e, [{ id: i, path: p }]), [ev.id, id, deckFile])
  const deck = await until(
    async () => {
      try {
        const e = JSON.parse(fs.readFileSync(path.join(userData, 'events.json'), 'utf8')).find(
          (x) => x.id === ev.id
        )
        return JSON.parse(
          fs.readFileSync(path.join(userData, 'decks', e.deckIds[0], 'deck.json'), 'utf8')
        )
      } catch {
        return null
      }
    },
    (d) => !!d,
    'import',
    240000
  )
  check(deck.playback === 'native', 'the deck imports as Native')
  const prim = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay()
    return { id: d.id, bounds: d.bounds }
  })
  const b = prim.bounds
  await app.evaluate(
    (_e, l) => globalThis.__pptHdmiFakeDisplays(l),
    [
      {
        id: prim.id,
        label: 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
      {
        id: 515151,
        label: 'E2E OUTPUT',
        width: 960,
        height: 540,
        primary: false,
        bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
      }
    ]
  )
  await api(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
  await until(
    () => api(() => window.api.getHdmiStatus()),
    (s) => s.state === 'showing',
    'HDMI',
    20000
  )

  await dispatch({ type: 'selectDeck', deckId: deck.id })
  await until(status, (s) => s.decks[deck.id] === 'ready', 'engine ready', 120000)
  check((await state()).shown?.playback === 'native', 'the take is Native (not the PNG fallback)')
  await until(
    hdmi,
    (h) => top(h)?.kind === 'stream' && top(h).video?.w,
    'stream on the output',
    30000
  )
  await sleep(1500)

  // A show is a PowerPoint frame that did not exist before, or one that did and was changed (stripped): a PowerPoint
  // with no document (Home screen) turns its one blank frame into the show instead of opening a new window.
  const newShows = () => pptWindows().filter((h) => !framesBefore.split(' ').includes(frameOf(h)))
  const out = Number(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((x) => !x.isDestroyed() && x.getTitle() === 'Bridgecast HDMI')
        .getNativeWindowHandle()
        .readBigUInt64LE()
        .toString()
    )
  )
  const above = (a, c) => {
    const o = order()
    return o.includes(a) && o.indexOf(a) < (o.includes(c) ? o.indexOf(c) : Infinity)
  }
  const h1 = await hdmi()
  check(
    top(h1)?.video?.w === 1920 && top(h1)?.video?.h === 1080,
    `stream is 1920x1080 (${JSON.stringify(top(h1)?.video)})`
  )
  const srcId = await api((d) => window.api.slideshowSourceId(d), deck.id)
  mirrorHwnd = Number(String(srcId).split(':')[1] || 0)
  const mr = {}
  const gotMr = mirrorHwnd > 0 && IsWindow(mirrorHwnd) && GetWindowRect(mirrorHwnd, mr)
  const physDisplays = await app.evaluate(({ screen }) =>
    screen.getAllDisplays().map((d) => screen.dipToScreenRect(null, d.bounds))
  )
  const mirrorOutside =
    gotMr &&
    physDisplays.every(
      (d) => mr.r <= d.x || mr.l >= d.x + d.width || mr.b <= d.y || mr.t >= d.y + d.height
    )
  const cur = {}
  const gotCur = GetCursorPos(cur)
  const cursorOutsideMirror =
    gotMr && gotCur && !(cur.x >= mr.l && cur.x < mr.r && cur.y >= mr.t && cur.y < mr.b)
  check(
    gotMr && !newShows().includes(mirrorHwnd) && mr.r - mr.l === 1920 && mr.b - mr.t === 1080,
    `mirror window ${mirrorHwnd} exists, is not the show, and is 1920x1080 (${mr.l},${mr.t},${mr.r},${mr.b})`
  )
  check(mirrorOutside && cursorOutsideMirror, 'mirror window lies outside every display and cursor')
  check(
    Number(GetForegroundWindow()) !== mirrorHwnd,
    'mirror window did not take keyboard focus'
  )
  console.log(`info - mirror path: ${mirrorPaths.join(', ') || '(none logged)'}`)
  if (process.env.PPT_BRIDGE_FORCE_WGC === '1') {
    check(mirrorPaths.includes('wgc'), `PPT_BRIDGE_FORCE_WGC=1 used WGC path (${mirrorPaths.join(', ')})`)
  }
  // Pointer check: if the OS pointer happens to sit over the show window, verify the captured
  // output stream's region around the pointer matches the clean slide PNG (no cursor embedded).
  const show0 = newShows()[0]
  const sr = {}
  const ptr = {}
  if (show0 && GetWindowRect(show0, sr) && GetCursorPos(ptr) && ptr.x >= sr.l && ptr.x < sr.r && ptr.y >= sr.t && ptr.y < sr.b) {
    const stPtr = await state()
    const slideFile = deck.slides?.[stPtr.shown?.index ?? 0]?.file
    const ref = slideFile
      ? await app.evaluate(({ nativeImage }, p) => {
          const img = nativeImage.createFromPath(p)
          const { width: w, height: h } = img.getSize()
          return w && h ? { w, h, bmp: img.toBitmap().toString('base64') } : null
        }, path.join(userData, 'decks', deck.id, slideFile))
      : null
    const relX = (ptr.x - sr.l) / Math.max(1, sr.r - sr.l)
    const relY = (ptr.y - sr.t) / Math.max(1, sr.b - sr.t)
    const baseBmp = Buffer.from(h1.bmp, 'base64')
    const refBmp = ref ? Buffer.from(ref.bmp, 'base64') : null
    const boxRatio = (bmpA, wA, hA, bmpB, wB, hB) => {
      const cxA = Math.round(relX * wA)
      const cyA = Math.round(relY * hA)
      const cxB = Math.round(relX * wB)
      const cyB = Math.round(relY * hB)
      let bad = 0
      let total = 0
      for (let dy = -24; dy < 24; dy++) {
        for (let dx = -24; dx < 24; dx++) {
          const xA = cxA + dx
          const yA = cyA + dy
          const xB = cxB + dx
          const yB = cyB + dy
          if (xA < 0 || xA >= wA || yA < 0 || yA >= hA || xB < 0 || xB >= wB || yB < 0 || yB >= hB) continue
          const iA = (yA * wA + xA) * 4
          const iB = (yB * wB + xB) * 4
          const diff =
            Math.abs(bmpA[iA] - bmpB[iB]) +
            Math.abs(bmpA[iA + 1] - bmpB[iB + 1]) +
            Math.abs(bmpA[iA + 2] - bmpB[iB + 2])
          if (diff > 75) bad++
          total++
        }
      }
      return total ? bad / total : 0
    }
    let worstRefRatio = 0
    let maxMotionRatio = 0
    for (let g = 0; g < 3; g++) {
      await sleep(150)
      const hg = await hdmi()
      const capBmp = Buffer.from(hg.bmp, 'base64')
      if (refBmp) worstRefRatio = Math.max(worstRefRatio, boxRatio(capBmp, hg.width, hg.height, refBmp, ref.w, ref.h))
      maxMotionRatio = Math.max(maxMotionRatio, boxRatio(capBmp, hg.width, hg.height, baseBmp, h1.width, h1.height))
    }
    const clean = (refBmp ? worstRefRatio < 0.05 : true) || maxMotionRatio > 0.02
    check(
      clean,
      `pointer check: no cursor in captured stream at (${Math.round(relX * h1.width)},${Math.round(relY * h1.height)}) (pngDiff ${(worstRefRatio * 100).toFixed(1)}%, streamMotion ${(maxMotionRatio * 100).toFixed(1)}%)`
    )
  } else {
    console.log('skip - pointer check: pointer not over the show')
  }
  // Edges, on every slide (hidden slides are skipped by Next; the deck is walked to its end).
  const seen = new Set()
  for (let i = 0; i < 12; i++) {
    const h = await hdmi()
    const st = await state()
    const key = `${st.shown.index}:${st.shown.step ?? 0}`
    if (!seen.has(key)) {
      seen.add(key)
      fs.writeFileSync(
        path.join(outDir, `slide-${key.replace(':', '-')}.png`),
        Buffer.from(h.png, 'base64')
      )
      const e = edgeDiffs(h)
      const worst = Math.max(e.top, e.bottom, e.left, e.right, e.corners)
      check(
        worst < 25,
        `slide ${key}: edges are the slide (no bar/frame/strip), diffs ${JSON.stringify(
          Object.fromEntries(Object.entries(e).map(([k, v]) => [k, Math.round(v)]))
        )}`
      )
    }
    const next = await dispatch({ type: 'next' })
    await sleep(1500)
    if (`${next.shown.index}:${next.shown.step ?? 0}` === key) break
  }
  check(seen.size >= 2, `walked ${seen.size} positions`)

  check(
    newShows().length > 0 && newShows().every((h) => above(out, h)),
    'Canvas is not the display size: the output window stays above every show'
  )

  // ---- Part 2: Canvas = display size, so PowerPoint's own window is the HDMI picture.
  const file2 = process.env.SECOND || path.join(root, 'fixtures', 'sample-anim.pptx')
  const id2 = crypto.randomUUID()
  await api(([e, i, p]) => window.api.importDecks(e, [{ id: i, path: p }]), [ev.id, id2, file2])
  const deck2 = await until(
    async () =>
      JSON.parse(fs.readFileSync(path.join(userData, 'events.json'), 'utf8'))
        .find((x) => x.id === ev.id)
        .deckIds.find((d) => d !== deck.id),
    (d) => !!d,
    'second deck',
    240000
  )
  const kvFile = path.join(outDir, 'kv.png')
  fs.copyFileSync(path.join(userData, 'decks', deck.id, '001.png'), kvFile)
  await api(([e, p]) => window.api.setKv(e, p), [ev.id, kvFile])
  await dispatch({ type: 'offAir' })
  await api((c) => window.api.setDefaultCanvas(c), { width: 960, height: 540 })
  await sleep(1000)

  // Which of our windows is in front, sampled all the time: every change with its time, and the focus.
  const changes = []
  const stolen = new Set()
  const view = () => {
    const o = order()
    return o.find((h) => h === out || (newShows().includes(h) && topmost(h))) ?? 0
  }
  let last = null
  const watch = setInterval(() => {
    const v = view()
    if (v !== last) changes.push({ t: Date.now(), v })
    last = v
    const fg = Number(GetForegroundWindow())
    if (fg === out || fg === mirrorHwnd || newShows().includes(fg)) stolen.add(fg)
  }, 10)
  const at = { x: b.x + b.width - 480, y: b.y + b.height - 270 }
  // The top window that really paints `at`: cloaked and click-through (WS_EX_TRANSPARENT) ones do not.
  const rootAt = () =>
    order().find((h) => {
      if (cloaked(h) || GetWindowLongW(h, -20) & 0x20) return false
      const r = {}
      return GetWindowRect(h, r) && at.x >= r.l && at.x < r.r && at.y >= r.t && at.y < r.b
    }) ?? 0
  let shot = 0
  /** A real screen grab (without the pointer) of the output display. */
  const grab = (name) => {
    const f = path.join(outDir, `${name}-${shot++}.png`)
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap 960,540; [Drawing.Graphics]::FromImage($b).CopyFromScreen(${b.x + b.width - 960},${b.y + b.height - 540},0,0,$b.Size); $b.Save('${f}')`
    ])
    return f
  }
  const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex')
  const raised = async (what) => {
    const t0 = Date.now()
    await until(
      async () => view(),
      (v) => v !== out && v !== 0,
      `PowerPoint on top (${what})`,
      15000
    )
    const show = view()
    const bars = order().filter((h) => className(h).startsWith('Shell_'))
    check(
      bars.every((h) => above(show, h) && above(out, h)),
      `${what}: the taskbar is under both`
    )
    const root = rootAt()
    check(
      root === show && above(show, out) && topmost(out),
      `${what}: PowerPoint is on top after ${Date.now() - t0} ms, the output window directly under it stays topmost` +
        ` [rootAt ${root} (show ${show}, out ${out}, class ${className(root)}, rect ${rect(root)}, cloaked ${cloaked(root)}, exstyle 0x${(GetWindowLongW(root, -20) >>> 0).toString(16)}), showAboveOut ${above(show, out)}, outTopmost ${topmost(out)}]`
    )
    return show
  }
  /** Does `act`, and expects the output window on top from right after it until `hold` ms later. */
  // `hiddenOk`: the output window may already be hidden by design (HDMI off); a show on top is still a failure.
  const covered = async (what, act, hold = 1500, hiddenOk = false) => {
    const t0 = Date.now()
    await act()
    const t1 = Date.now()
    const v = view()
    check(
      v === out || (hiddenOk && v === 0 && !order().includes(out)),
      `${what}: the output window is on top at once${hiddenOk ? ' (or already hidden)' : ''} (${t1 - t0} ms)`
    )
    if (!hold) return
    await sleep(hold)
    const late = changes.filter((c) => c.t > t1 && c.v !== out)
    check(late.length === 0 && rootAt() === out, `${what}: it stays on top`)
    grab(what.replace(/\W+/g, '-'))
  }

  await dispatch({ type: 'selectDeck', deckId: deck.id })
  await until(status, (s) => s.decks[deck.id] === 'ready', 'engine ready', 120000)
  const st0 = await state()
  if (st0.shown?.playback !== 'native') await dispatch({ type: 'selectDeck', deckId: deck.id })
  const show1 = await raised('take')
  check(
    rect(show1) ===
      `${b.x + b.width - 960},${b.y + b.height - 540},${b.x + b.width},${b.y + b.height}`,
    `the show covers the output display exactly (${rect(show1)})`
  )
  check(
    newShows().every((h) => h === show1 || (!topmost(h) && above(out, h))),
    `other shows stay at the bottom (${newShows().length} open)`
  )
  grab('raised')
  await covered('Black', () => dispatch({ type: 'toggleBlack' }))
  await dispatch({ type: 'toggleBlack' })
  await raised('Black off')
  await covered('KV', () => dispatch({ type: 'toggleKv' }))
  await dispatch({ type: 'toggleKv' })
  await raised('KV off')
  await covered('Freeze', () => dispatch({ type: 'toggleFreeze' }))
  await dispatch({ type: 'toggleFreeze' })
  await raised('Freeze off')
  await covered('Zoom', () => dispatch({ type: 'zoomSet', scale: 2, cx: 0.5, cy: 0.5 }))
  await dispatch({ type: 'zoomReset' })
  await raised('Zoom off')

  // Moving slides: PowerPoint's own picture changes on the screen while it is on top.
  for (let i = 0, key = ''; i < 12; i++) {
    const s = await dispatch({ type: 'next' })
    await sleep(1500)
    const now = `${s.shown.index}:${s.shown.step ?? 0}`
    if (now === key) break
    key = now
    const shots = []
    for (let n = 0; n < 8; n++) shots.push(hash(grab(`next-${now.replace(':', '-')}`)))
    const stay = view() === show1 && rootAt() === show1
    check(
      stay,
      `position ${now}: PowerPoint stays on top, ${new Set(shots).size} of 8 grabs differ`
    )
  }

  await dispatch({ type: 'setTransition', transition: 'fade' })
  await until(status, (s) => s.decks[deck2] === 'ready', 'second deck ready', 120000)
  await covered('take of another deck', () => dispatch({ type: 'selectDeck', deckId: deck2 }), 0)
  const show2 = await raised('the other native deck')
  check(
    show2 !== show1 && (!newShows().includes(show1) || (!topmost(show1) && above(out, show1))),
    'the first show went down'
  )

  await covered(
    'HDMI off',
    () => api(() => window.api.setHdmi({ enabled: false, displayId: 515151 })),
    0,
    true
  )
  await until(
    async () => ({ shows: newShows(), outShown: order().includes(out) }),
    ({ shows, outShown }) =>
      !outShown && shows.every((h) => !topmost(h) && rect(h).startsWith('0,0,')),
    'shows back at the origin and the output window gone',
    5000
  )
  check(
    !order().includes(out),
    `the shows are back at the bottom of the desktop and the output window is gone [out ${out} visible ${order().includes(out)}, shows ${newShows().map((h) => `${h}:${rect(h)}:${topmost(h)}`)}]`
  )
  const bad = changes.filter((c, i) => c.v === 0 && i > 0 && i < changes.length - 1)
  check(bad.length === 0, 'the output display was never without the output window or a show')
  clearInterval(watch)
  check(stolen.size === 0, 'neither the show nor the output window ever had the keyboard focus')
} catch (e) {
  failed++
  console.log('FAIL - exception:', e.message)
} finally {
  await app.close().catch(() => {})
  await sleep(1500)
  if (mirrorHwnd) {
    check(!IsWindow(mirrorHwnd), `mirror window ${mirrorHwnd} is gone after close`)
  }
  const after = frames()
  console.log(`PowerPoint windows after: ${after || '(none)'}`)
  // Every window that existed before is still there with the same style and rectangle. PowerPoint's blank Home window
  // can be another HWND: the two decks of this test take it, and PowerPoint keeps the window of the show that ends last.
  const was = framesBefore.split(' ').filter(Boolean)
  const is = after.split(' ').filter(Boolean)
  const bare = (f) => f.slice(f.indexOf(':') + 1)
  const swapped = homeBefore && was.length === 1 && is.length === 1 && bare(was[0]) === bare(is[0])
  const missing = swapped ? [] : was.filter((f) => !is.includes(f))
  check(!was.length || is.length === was.length, `no window is left over (${is.length})`)
  check(
    missing.length === 0,
    `the operator's PowerPoint windows are unchanged (${missing.join(' ') || 'ok'})`
  )
  console.log(`screenshots: ${outDir}`)
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
