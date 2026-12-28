// End-to-end checks of native slideshow decks in real Electron (Playwright), with the
// in-memory FakeEngine (PPT_ENGINE_FAKE=1) instead of PowerPoint.
// Run: npm run test:e2e:native   (builds first, then launches out/main/index.js)
//
// Runs on both backends through the shared driver (`--backend=tauri` for the Tauri app).
// Separate from smoke.mjs on purpose: smoke is red at baseline ("a hidden output window
// mutes its video") and stops at its first failed check, so checks added there would
// never run. The library is seeded on disk (a native deck with clicks [3,0,1], a vector
// PDF deck, a PDF deck whose source.pdf is broken, a second native deck). The window
// ids of the FakeEngine are not real windows, so the capture never gives a frame and the
// output shows the slide's PNG under the stream layer: the checks read the HDMI window's
// real pixels and layer DOM. Hooks (only with PPT_OUTPUT_DUMP): globalThis.__pptEngine
// (opens, crash()) and an export stand-in for Edit in PowerPoint. What is NOT covered
// here (needs Windows): the real PowerPoint window capture, its sound path (the
// Black/KV silence of PowerPoint's sound is unit tested; the fake engine has no sound
// route to observe), click accuracy. See docs/test-checklist.md "Putar PPT asli".
// Headless Linux: xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:native
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { evidenceRecorderSrc, formatBlackFrameEvidence } from './frames.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmpDirs = []
const mkTmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
function check(cond, msg, got) {
  if (!cond) throw new Error(`ASSERT: ${msg}${got === undefined ? '' : ` (got ${got})`}`)
  console.log(`ok - ${msg}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const HDMI_TITLE = 'Bridgecast HDMI'
const PROBE_ID = 515151

// ---------------------------------------------------------------- fixtures on disk
const crcTable = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const crc32 = (buf) => {
  let c = -1
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
/** A solid-colour 192x108 PNG. */
function png([r, g, b]) {
  const w = 192
  const h = 108
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill([r, g, b]).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}
/** A large 3840x2160 PNG near `rgb` with per-pixel variation so decoding takes measurable time. */
function heavyPng([r, g, b]) {
  const w = 3840
  const h = 2160
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    let off = y * (w * 3 + 1)
    raw[off++] = 0
    for (let x = 0; x < w; x++) {
      const n = (x * 13 + y * 29 + (x ^ y)) & 15
      raw[off++] = Math.min(255, r + n)
      raw[off++] = Math.min(255, g + n)
      raw[off++] = Math.min(255, b + n)
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const RED = [220, 40, 40]
const GREEN = [40, 200, 60]
const BLUE = [40, 80, 220]
const colors = [RED, GREEN, BLUE]

function seed(userData) {
  const ids = {
    native: crypto.randomUUID(),
    native2: crypto.randomUUID(),
    vector: crypto.randomUUID(),
    broken: crypto.randomUUID(),
    brokenImg: crypto.randomUUID(),
    brokenFirst: crypto.randomUUID()
  }
  const mk = (id, name, source, playback, slides, files) => {
    const dir = path.join(userData, 'decks', id)
    fs.mkdirSync(dir, { recursive: true })
    slides.forEach((s, i) => fs.writeFileSync(path.join(dir, s.file), png(colors[i % 3])))
    for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), data)
    fs.writeFileSync(
      path.join(dir, 'deck.json'),
      JSON.stringify({ id, name, source, width: 1920, height: 1080, slides, playback })
    )
  }
  const slide = (i, clicks) => ({
    file: `${String(i + 1).padStart(3, '0')}.png`,
    notes: '',
    ...(clicks ? { clicks } : {})
  })
  const pptx = { 'original.pptx': 'v1', 'source.pptx': 'v1' }
  mk(ids.native, 'Native A', 'pptx', 'native', [slide(0, 3), slide(1, 0), slide(2, 1)], pptx)
  mk(ids.native2, 'Native B', 'pptx', 'native', [slide(0, 0), slide(1, 0)], pptx)
  mk(ids.vector, 'Vector', 'pdf', 'vector', [slide(0), slide(1), slide(2)], {
    'source.pdf': fs.readFileSync(path.join(root, 'fixtures/sample.pdf'))
  })
  mk(ids.broken, 'Broken PDF', 'pdf', 'vector', [slide(0), slide(1), slide(2), slide(3)], {
    'source.pdf': 'this is not a pdf',
    '003.png': 'not a valid png',
    '004.png': heavyPng(GREEN)
  })
  mk(ids.brokenImg, 'Broken Image', 'image', 'images', [slide(0), slide(1), slide(2)], {
    '002.png': 'not a valid png'
  })
  mk(ids.brokenFirst, 'Broken First', 'image', 'images', [slide(0)], {
    '001.png': 'not a valid png'
  })
  const eventId = crypto.randomUUID()
  fs.writeFileSync(
    path.join(userData, 'events.json'),
    JSON.stringify([
      {
        id: eventId,
        name: 'Native Event',
        deckIds: [ids.native, ids.native2, ids.vector, ids.broken, ids.brokenImg, ids.brokenFirst]
      }
    ])
  )
  return { ids, eventId, dir: (id) => path.join(userData, 'decks', id) }
}

// ---------------------------------------------------------------- app helpers
async function launch(userData) {
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: mkTmp('ppt-share-native-dump-'),
      PPT_ENGINE_FAKE: '1',
      PPT_SKIP_HOME: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  const errors = []
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.waitForSelector('.app')
  return { app, win, errors }
}
const session = (win) => win.evaluate(() => window.api.getSession())
const dispatch = async (win, a) => {
  await win.evaluate((x) => window.api.dispatch(x), a)
  return (await session(win)).state
}
async function until(fn, pred, what, timeout = 10_000) {
  const end = Date.now() + timeout
  let v = null
  while (Date.now() < end) {
    v = await fn()
    if (pred(v)) return v
    await sleep(100)
  }
  throw new Error(`ASSERT: ${what} (last: ${JSON.stringify(v)})`)
}
const waitState = (win, pred, what, t) =>
  until(async () => (await session(win)).state, pred, what, t)
const status = (win) => win.evaluate(() => window.api.slideshowStatus())
const waitEngine = (win, deckId, st) =>
  until(
    () => status(win),
    (s) => s.decks[deckId] === st,
    `deck ${st}`
  )

/** The HDMI window: layers (kind, canvas, img) and [r,g,b] of its centre pixel. */
const LAYERS_JS = `[...document.querySelectorAll('[data-state]')].map((l) => ({
  state: l.dataset.state, kind: l.dataset.kind || null,
  canvas: !!l.querySelector('canvas:not(.stream-still)'),
  stream: !!l.querySelector('.stream-layer, [data-source]'),
  poster: !!l.querySelector('img') }))`
const hdmi = async (app) => {
  const f = await app.sampleWindowPixels(HDMI_TITLE, [[50, 50]], 100, 100)
  if (!f) return null
  const layers = await app.evalInWindow(HDMI_TITLE, LAYERS_JS)
  if (!layers) return null
  return { px: f.px[0], layers }
}
const near = (px, c) => px.every((v, i) => Math.abs(v - c[i]) < 40)
const waitHdmi = (app, pred, what, t = 12_000) =>
  until(
    () => hdmi(app),
    (h) => h && pred(h),
    what,
    t
  )
const top = (h) => h.layers[h.layers.length - 1]

async function main() {
  const userData = mkTmp('ppt-share-native-')
  const fx = seed(userData)
  const { app, win, errors } = await launch(userData)
  try {
    await win.evaluate((e) => window.api.selectEvent?.(e), fx.eventId).catch(() => undefined)
    await win.locator('.deck', { hasText: 'Native A' }).waitFor()
    const { ids } = fx

    // ---- HDMI output on a simulated second display
    const prim = (await app.getDisplays()).primaryDisplay
    const b = prim.bounds
    await app.setFakeDisplays([
      {
        id: prim.id,
        label: 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
      {
        id: PROBE_ID,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
      }
    ])
    await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), PROBE_ID)
    await until(
      () => win.evaluate(() => window.api.getHdmiStatus()),
      (s) => s.state === 'showing',
      'HDMI showing',
      15_000
    )

    // ---- the operator position is on the first native deck: the engine opens it and the next one
    await win.locator('.deck', { hasText: 'Native A' }).click()
    // ---- the engine opens the native decks; the chips say Native · Ready
    await waitEngine(win, ids.native, 'ready')
    check((await app.getEngineInfo()).fake === true, 'the FakeEngine is the slide show engine')
    await win.locator('.deck', { hasText: 'Native A' }).getByText('Native · Ready').waitFor()
    check(true, 'the native deck chip says Native · Ready')

    // ---- take: native, slide 1 with 3 steps
    let st = await dispatch(win, { type: 'selectDeck', deckId: ids.native })
    check(st.shown?.playback === 'native' && st.shown.index === 0, 'take puts the native deck live')
    const take0 = st.take
    let h = await waitHdmi(app, (x) => near(x.px, RED), 'HDMI shows slide 1')
    check(near(h.px, RED), 'the output shows slide 1 (no black)')

    // ---- PowerPoint sound controls: enabled on Windows (0-100, Monitor off); locked on macOS
    if (process.platform === 'win32') {
      const trigger = win.getByTestId('transport-sound-trigger')
      await win.getByTestId('live-sound').or(trigger).first().waitFor({ timeout: 5000 })
      const inPopover = await trigger.isVisible()
      if (inPopover) await trigger.click()
      await win.getByTestId('live-sound').waitFor({ timeout: 5000 })
      check(
        (await win.getByTestId('live-sound-note').count()) === 0,
        'a PowerPoint deck on Windows shows the sound controls instead of the locked note'
      )
      check(
        (await win.getByTestId('live-mute').isEnabled()) &&
          (await win.getByTestId('transport-mute').isEnabled()),
        'a PowerPoint deck on Windows enables deck Mute and master Mute'
      )
      check(
        await win.getByTestId('transport-monitor').isDisabled(),
        'a PowerPoint deck on Windows keeps Monitor disabled'
      )
      const max = await win
        .locator('[data-testid=live-volume] input[type=range]')
        .getAttribute('max')
      check(max === '100', `a PowerPoint deck caps volume at 100% (max=${max})`)
      if (inPopover) await win.keyboard.press('Escape')
    } else if (process.platform === 'darwin') {
      // A narrow transport keeps the note in the Sound popover.
      const note = win.getByTestId('live-sound-note')
      const trigger = win.getByTestId('transport-sound-trigger')
      await note.or(trigger).first().waitFor({ timeout: 5000 })
      const inPopover = await trigger.isVisible()
      if (inPopover) await trigger.click()
      await note.first().waitFor({ timeout: 5000 })
      for (const id of ['transport-mute', 'transport-monitor'])
        check((await win.getByTestId(id).count()) === 0, `a PowerPoint deck on air has no ${id}`)
      if (inPopover) await win.keyboard.press('Escape')
    }

    // ---- Next walks the steps, take changes only at the slide change
    const upNext = win.locator('section[aria-label="Info"]')
    for (const n of [1, 2, 3]) {
      await upNext.getByText(`Next: step ${n} of 3 on this slide`).waitFor({ timeout: 8000 })
      check(true, `Up next says "Next: step ${n} of 3 on this slide"`)
      st = await dispatch(win, { type: 'next' })
      await waitState(win, (s) => s.shown?.step === n, `step ${n}`)
      await win.getByText(`step ${n}/3`).first().waitFor({ timeout: 5000 })
      check(true, `the step label says step ${n}/3`)
      st = (await session(win)).state
      check(
        st.shown.index === 0 && st.take === take0,
        `step ${n}: still slide 1, take unchanged (${st.take})`
      )
    }
    check(
      (await upNext.getByText(/Next: step/).count()) === 0,
      'no step text once the steps are done'
    )
    st = await dispatch(win, { type: 'next' })
    st = await waitState(win, (s) => s.shown?.index === 1, 'next slide')
    check(
      st.shown.playback === 'native' && st.take > take0,
      'the 4th Next moves to slide 2 (new take)'
    )
    await waitHdmi(app, (x) => near(x.px, GREEN), 'HDMI shows slide 2')

    // ---- engine crash: the output shows the PNG of the same slide, never black
    await app.crashEngine(4000)
    await win.getByTestId('native-warning').waitFor({ timeout: 8000 })
    const warnText = await win.getByTestId('native-warning').textContent({ timeout: 3000 })
    check(
      warnText.includes('PowerPoint is not responding'),
      'the fallback warning appears after the engine crashed'
    )
    st = (await session(win)).state
    check(
      st.shown.playback === 'images' && st.shown.index === 1,
      'fallen back: still slides, same slide'
    )
    for (let i = 0; i < 4; i++) {
      h = await hdmi(app)
      check(near(h.px, GREEN), `after the crash the output shows the same slide's PNG (${h.px})`)
      await sleep(250)
    }
    check(
      !top(h).kind && top(h).poster === true,
      `the layer is the PNG, not a stream (${JSON.stringify(top(h))})`
    )

    // ---- the engine restarts in the background; once the slide show is open again the deck
    // goes back to native by itself (the Resume button is for a session that was already open).
    await app.reopenEngine()
    st = await waitState(win, (s) => s.shown?.playback === 'native', 'native again', 20_000)
    check(
      st.shown.index === 1,
      `the slide show returns to native on the same slide (${JSON.stringify(st.shown)})`
    )
    await win.getByTestId('native-warning').waitFor({ state: 'detached' })
    check(true, 'the fallback warning is gone once the slide show is back')
    h = await waitHdmi(app, (x) => near(x.px, GREEN), 'output after the restart')
    check(top(h).kind === 'stream', 'the output layer is the slide show stream again')
    await waitEngine(win, ids.native, 'ready')

    // ---- Edit in PowerPoint while the deck is live: the saved edit stays pending
    await win.evaluate((d) => window.api.editDeck(d), ids.native)
    const edit = path.join(fx.dir(ids.native), 'edit.pptx')
    check(fs.existsSync(edit), 'Edit in PowerPoint prepared the working copy edit.pptx')
    fs.writeFileSync(edit, 'v2 edited')
    await win.getByText('Changes apply when this deck leaves air.').waitFor({ timeout: 15_000 })
    check(true, 'a save while live shows "Changes apply when this deck leaves air."')
    check(
      fs.readFileSync(path.join(fx.dir(ids.native), 'source.pptx'), 'utf8') === 'v1',
      'the live deck still uses its old file while the edit is pending'
    )
    // The deck leaves air: the pending version is applied.
    await dispatch(win, { type: 'selectDeck', deckId: ids.native2 })
    await win
      .getByText('Changes apply when this deck leaves air.')
      .waitFor({ state: 'detached', timeout: 15_000 })
    // The note goes when another deck is picked, before the swap has ended, and the swap renames
    // the old file away before the new one takes its place.
    const source = path.join(fx.dir(ids.native), 'source.pptx')
    await until(
      async () => (fs.existsSync(source) ? fs.readFileSync(source, 'utf8') : null),
      (t) => t === 'v2 edited',
      'the edit is applied once the deck left air',
      15_000
    )
    check(true, 'the pending edit is applied after the deck left air')
    check(
      fs.readFileSync(path.join(fx.dir(ids.native), 'original.pptx'), 'utf8') === 'v1',
      'original.pptx is never modified'
    )
    await win.evaluate((d) => window.api.editDeckDone(d), ids.native)
    check(
      (await win.evaluate((d) => window.api.isDeckEdited(d), ids.native)) === true,
      'a deck whose file was edited counts as edited'
    )
    // ---- Revert goes back to the imported file; the deck is off air, so it is applied at once
    await win.evaluate((d) => window.api.revertDeck(d), ids.native)
    await until(
      async () => fs.readFileSync(path.join(fx.dir(ids.native), 'source.pptx'), 'utf8'),
      (t) => t === 'v1',
      'Revert puts the imported file back',
      15_000
    )
    check(true, 'Revert puts the imported file back as the deck source')
    check(
      (await win.evaluate((d) => window.api.isDeckEdited(d), ids.native)) === false &&
        !fs.existsSync(path.join(fx.dir(ids.native), 'edit.pptx')),
      'after Revert the deck is no longer edited and the working copy is gone'
    )

    // ---- a PDF (vector) deck renders a <canvas> layer
    st = await dispatch(win, { type: 'selectDeck', deckId: ids.vector })
    // A narrow transport (small screen, as on CI) keeps the sound controls in the Sound popover.
    const soundTrigger = win.getByTestId('transport-sound-trigger')
    await win.getByTestId('live-sound').or(soundTrigger).waitFor({ timeout: 5000 })
    if (await soundTrigger.isVisible()) await soundTrigger.click()
    await win.getByTestId('live-sound').waitFor({ timeout: 5000 })
    check(
      (await win.getByTestId('transport-mute').isEnabled()) &&
        (await win.getByTestId('live-sound-note').count()) === 0,
      'another deck type on air keeps its sound controls'
    )
    if (await soundTrigger.isVisible()) await win.keyboard.press('Escape')
    check(st.shown?.playback === 'vector', 'the PDF deck goes live as vector')
    // The PNG is up first; the canvas takes over once the page is drawn.
    h = await waitHdmi(app, (x) => top(x).canvas && !top(x).poster, 'a canvas layer', 15_000)
    check(top(h).canvas && !top(h).poster, 'a vector deck renders a <canvas> layer on the output')

    // ---- a broken source.pdf falls back to that slide's PNG without a black frame
    const recordNoBlack = async (action) => {
      const ms = 900
      const opP = win.evaluate(evidenceRecorderSrc('.screen .pgm-layer', ms, 'Program'))
      const hdmiP = app.evalInWindow(HDMI_TITLE, evidenceRecorderSrc('.output-layer', ms, 'HDMI'))
      await sleep(100)
      await action()
      const [op, out] = await Promise.all([opP, hdmiP])
      const ok =
        op.total > 10 &&
        op.blackFrames.length === 0 &&
        out.total > 10 &&
        out.blackFrames.length === 0
      const details = ok ? '' : `\n${formatBlackFrameEvidence([op, out])}`
      return {
        ok,
        info: `(Program ${op.total} frames, min ${op.min}; HDMI ${out.total} frames, min ${out.min})${details}`
      }
    }
    const hdmiText = () => app.evalInWindow(HDMI_TITLE, 'document.body.innerText.trim()')

    st = await dispatch(win, { type: 'selectDeck', deckId: ids.broken })
    check(st.shown?.deckId === ids.broken, 'the broken PDF deck goes live')
    h = await waitHdmi(
      app,
      (x) => top(x).poster === true && !top(x).canvas && near(x.px, RED),
      'the broken page falls back to its PNG',
      15_000
    )
    check(true, 'a broken source.pdf shows the slide PNG (not black)')
    let nb = await recordNoBlack(() => dispatch(win, { type: 'goto', index: 3 }))
    check(
      nb.ok,
      `broken PDF page waits for heavy poster PNG before revealing (no black frame) ${nb.info}`
    )
    h = await waitHdmi(app, (x) => near(x.px, GREEN) && top(x).poster === true, 'slide 4 PNG')
    check(true, 'the next page of the broken PDF also shows its PNG')

    // ---- a broken source.pdf whose poster ALSO fails keeps the previous picture and alerts the operator
    nb = await recordNoBlack(() => dispatch(win, { type: 'goto', index: 2 }))
    check(
      nb.ok,
      `broken PDF page with broken poster keeps the previous picture (no black frame) ${nb.info}`
    )
    h = await waitHdmi(app, (x) => near(x.px, GREEN), 'slide 4 stays on HDMI')
    check(near(h.px, GREEN), 'broken PDF page with broken poster keeps slide 4 on HDMI')
    await win.getByTestId('slide-load-error').waitFor({ timeout: 5000 })
    check(
      (await win.getByTestId('slide-load-error').getAttribute('role')) === 'alert' &&
        (await win.getByTestId('slide-load-error').textContent()).includes('could not be shown'),
      'broken PDF + broken poster shows an operator alert'
    )
    check((await hdmiText()) === '', 'HDMI output never shows the slide-load alert text')

    // ---- a broken slide image keeps the last good picture and alerts the operator
    st = await dispatch(win, { type: 'selectDeck', deckId: ids.brokenImg })
    h = await waitHdmi(app, (x) => near(x.px, RED), 'broken-image deck slide 1 RED')
    await win.getByTestId('slide-load-error').waitFor({ state: 'detached', timeout: 5000 })
    check(true, 'moving to a working slide clears the slide-load alert')
    nb = await recordNoBlack(() => dispatch(win, { type: 'next' }))
    check(nb.ok, `broken slide image keeps the previous picture (no black frame) ${nb.info}`)
    h = await waitHdmi(app, (x) => near(x.px, RED), 'slide 1 RED stays on HDMI')
    check(near(h.px, RED), 'broken slide image keeps slide 1 on HDMI')
    await win.getByTestId('slide-load-error').waitFor({ timeout: 5000 })
    check(
      (await win.getByTestId('slide-load-error').textContent()).includes(
        'Keeping the previous picture'
      ),
      'broken slide image alerts the operator that the previous picture is kept'
    )
    check((await hdmiText()) === '', 'HDMI output never shows alert text on a broken image')
    await dispatch(win, { type: 'next' })
    h = await waitHdmi(app, (x) => near(x.px, BLUE), 'slide 3 BLUE shows on HDMI')
    await win.getByTestId('slide-load-error').waitFor({ state: 'detached', timeout: 5000 })
    check(
      near(h.px, BLUE),
      'advancing past a broken image shows the next valid slide and clears the alert'
    )

    // ---- first slide after STANDBY fails (no earlier picture): Program keeps Standby card, operator alerted
    await dispatch(win, { type: 'offAir' })
    await win.locator('.screen .end').waitFor({ timeout: 5000 })
    await dispatch(win, { type: 'selectDeck', deckId: ids.brokenFirst })
    await win.getByTestId('slide-load-error').waitFor({ timeout: 5000 })
    check(
      (await win.locator('.screen .end').count()) === 1,
      'broken first slide after STANDBY keeps the Standby card on Program (not black)'
    )
    check((await hdmiText()) === '', 'HDMI output shows no alert text after a broken first slide')

    // ---- Black still works cleanly after a failed slide and clears the alert
    await dispatch(win, { type: 'toggleBlack' })
    await win.getByTestId('slide-load-error').waitFor({ state: 'detached', timeout: 5000 })
    h = await waitHdmi(app, (x) => Math.max(...x.px) <= 8, 'Black turns HDMI black')
    check(Math.max(...h.px) <= 8, 'Black works after a failed slide and clears the alert')

    // ---- turning HDMI on while a broken slide is on air still becomes ready and visible
    await dispatch(win, { type: 'toggleBlack' })
    await win.evaluate((id) => window.api.setHdmi({ enabled: false, displayId: id }), PROBE_ID)
    await until(
      () => app.getHdmiDebug(),
      (d) => d && !d.exists && d.status.state === 'off',
      'HDMI off before starting on a broken slide',
      8000
    )
    await dispatch(win, { type: 'selectDeck', deckId: ids.brokenFirst })
    await win.getByTestId('slide-load-error').waitFor({ timeout: 5000 })
    await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), PROBE_ID)
    const hdBroken = await until(
      () => app.getHdmiDebug(),
      (d) => d && d.ready && d.visible && d.status.state === 'showing',
      'HDMI becomes ready and visible even when its first slide is broken',
      8000
    )
    check(
      hdBroken.ready && hdBroken.visible && hdBroken.status.state === 'showing',
      'turning HDMI on while a broken slide is on air still shows the HDMI window'
    )
    h = await waitHdmi(
      app,
      (x) => x.layers.length === 0 && Math.max(...x.px) <= 8,
      'HDMI shows clean black with no broken-image layer'
    )
    check(
      h.layers.length === 0 && Math.max(...h.px) <= 8 && (await hdmiText()) === '',
      'HDMI on a broken first slide shows no broken-image layer and no text'
    )
    await dispatch(win, { type: 'selectDeck', deckId: ids.brokenImg })
    h = await waitHdmi(app, (x) => near(x.px, RED), 'valid slide shows on HDMI after broken start')
    check(near(h.px, RED), 'a valid slide taken after a broken HDMI start renders normally')

    await deckMenuChecks(app, win, ids)

    check(errors.length === 0, `no page errors in the operator window ${JSON.stringify(errors)}`)
  } finally {
    await app.close().catch(() => undefined)
  }
}

/** F-038: the compact deck menu, its rows by pointer and by keyboard. */
async function deckMenuChecks(app, win, ids) {
  const menu = win.getByTestId('deck-menu')
  const deck = async (id) => {
    const { eventId } = await session(win)
    const decks = await win.evaluate((e) => window.api.listDecks(e), eventId)
    return decks.find((d) => d.id === id)
  }
  const row = (id) => win.locator(`.deck[data-deck-id="${id}"]`)
  const open = async (id) => {
    await row(id).click({ button: 'right' })
    await menu.waitFor()
  }
  const radio = (name) => menu.getByRole('menuitemradio', { name, exact: true })
  const still = menu.getByRole('menuitemcheckbox', { name: 'Still images', exact: true })
  const closed = () => menu.waitFor({ state: 'detached' })
  const escape = async () => {
    await win.keyboard.press('Escape')
    await closed()
  }

  // A PDF deck: one switch.
  await dispatch(win, { type: 'selectDeck', deckId: ids.vector })
  await open(ids.vector)
  check(
    (await still.getAttribute('aria-checked')) === 'false' && (await radio('Vector').count()) === 0,
    'a PDF deck has one Still images switch, off for Vector'
  )
  await still.click()
  await closed()
  await until(
    () => deck(ids.vector),
    (d) => d.playback === 'images',
    'the switch turns Still images on'
  )
  await open(ids.vector)
  check((await still.getAttribute('aria-checked')) === 'true', 'and the switch then reads on')
  await still.click()
  await until(
    () => deck(ids.vector),
    (d) => d.playback === 'vector',
    'the switch turns it off'
  )
  check(true, 'the Still images switch works both ways')

  // A PowerPoint deck: three modes in one row, the widest rows of the menu.
  await open(ids.native2)
  const cut = await menu
    .locator('header')
    .evaluateAll((all) =>
      all.filter((h) => h.scrollWidth > h.clientWidth).map((h) => h.textContent)
    )
  check(cut.length === 0, `no row label of the menu is cut off ${JSON.stringify(cut)}`)
  await escape()
  for (const [name, mode] of [
    ['Vector', 'vector'],
    ['Still images', 'images'],
    ['Native', 'native']
  ]) {
    await open(ids.native2)
    await radio(name).click()
    await closed()
    await until(
      () => deck(ids.native2),
      (d) => d.playback === mode,
      `${name} is chosen`
    )
    check(true, `the Playback row chooses ${name}`)
  }

  await open(ids.brokenFirst)
  check(
    (await still.count()) === 0 && (await radio('Still images').count()) === 0,
    'a deck that only has still images offers no Playback row'
  )
  check(
    (await menu.getByRole('menuitem', { name: 'Move down' }).getAttribute('aria-disabled')) ===
      'true',
    'Move down is disabled on the last deck'
  )
  await escape()

  for (const [name, mode] of [
    ['Fill', 'fill'],
    ['Stretch', 'stretch'],
    ['Fit', 'fit']
  ]) {
    await open(ids.vector)
    await radio(name).click()
    await closed()
    await until(
      () => deck(ids.vector),
      (d) => d.fit === mode,
      `${name} is saved`
    )
    check(true, `the Display mode row chooses ${name}`)
  }

  // Keyboard: rows with up and down, choices with left and right, nothing chosen by moving.
  const focused = () =>
    win.evaluate(() => {
      const el = document.activeElement
      return el?.getAttribute('aria-label') ?? el?.textContent
    })
  const press = async (key, want, what) => {
    await win.keyboard.press(key)
    const got = await focused()
    check(String(got).startsWith(want), `${key}: ${what}`, JSON.stringify(got))
  }
  const outputFit = () =>
    app.evalInWindow(
      'Bridgecast HDMI',
      `[...document.querySelectorAll('.output-layer')].at(-1)?.querySelector('[data-fit]')?.dataset.fit ?? [...document.querySelectorAll('.output-layer')].at(-1)?.dataset.fit`
    )
  // A key that arrives the moment the first item has the focus stays: nothing moves it back.
  await row(ids.vector).focus()
  await win.evaluate(() => {
    const onFocus = (e) => {
      if (e.target.getAttribute('role') !== 'menuitem') return
      document.removeEventListener('focusin', onFocus, true)
      const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
      queueMicrotask(() => e.target.dispatchEvent(down))
    }
    document.addEventListener('focusin', onFocus, true)
  })
  await win.keyboard.press('Shift+F10')
  await menu.waitFor()
  // Two frames: whatever the menu still does after opening has run.
  await win.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  )
  const early = await focused()
  check(
    String(early).startsWith('Sound'),
    'a key pressed as the menu opens is not undone',
    JSON.stringify(early)
  )
  await escape()

  // With no animation frame at all the first item still has the focus: a key pressed before the
  // next frame would otherwise go to the page and be lost.
  await row(ids.vector).focus()
  await win.evaluate(() => {
    const real = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
    window.__frames = () => (window.requestAnimationFrame = real)
  })
  await win.keyboard.press('Shift+F10')
  await menu.waitFor()
  const atOnce = await focused()
  await win.evaluate(() => window.__frames())
  check(
    String(atOnce).startsWith('Rename'),
    'the first item has the focus before the next frame',
    JSON.stringify(atOnce)
  )
  await escape()

  await row(ids.vector).focus()
  await win.keyboard.press('Shift+F10')
  await menu.waitFor()
  await until(focused, (f) => String(f).startsWith('Rename'), 'the menu opens on its first item')
  await press('ArrowDown', 'Sound', 'Sound')
  await press('ArrowDown', 'Add section above', 'Add section above')
  await press('ArrowDown', 'Move ', 'the Move row')
  await press('ArrowRight', 'Move ', 'the other Move button')
  await press('ArrowDown', 'Fit', 'the chosen Display mode')
  const before = await outputFit()
  await press('ArrowRight', 'Fill', 'the next mode')
  await press('ArrowRight', 'Stretch', 'the last mode')
  await sleep(300)
  check(
    (await deck(ids.vector)).fit === 'fit' && (await outputFit()) === before,
    'left and right alone change nothing, also on the output'
  )
  await press('ArrowDown', 'Still images', 'the Still images switch')
  await press('ArrowDown', 'Remove deck', 'Remove deck is last')
  await press('ArrowUp', 'Still images', 'back up')
  await press('ArrowUp', 'Fit', 'up lands on the chosen mode')
  await press('ArrowRight', 'Fill', 'Fill')
  await win.keyboard.press('Enter')
  await closed()
  await until(
    () => deck(ids.vector),
    (d) => d.fit === 'fill',
    'Enter chooses the focused mode'
  )
  await until(
    () => win.evaluate(() => document.activeElement?.dataset.deckId),
    (id) => id === ids.vector,
    'focus returns to the deck'
  )
  check(true, 'Enter chooses and focus returns to the deck')
  await win.keyboard.press('Shift+F10')
  await menu.waitFor()
  await escape()
}

try {
  await main()
  console.log('all native end-to-end checks passed')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
}
