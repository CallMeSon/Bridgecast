// The show journey: imports PPT, PDF, video, image and KV, drives the show from the
// operator window, and after every step checks that both outputs (the HDMI window and
// the offscreen network renderer) show the right slide, with no cursor, video controls,
// sliders or operator UI on them.
//
// Run: npm run test:e2e:journey        (small fixtures, a quick check without the owner's media)
//      npm run test:e2e:real-media    (the owner's C:/bridgecast-test-media folder; also
//                                     BRIDGECAST_TEST_MEDIA=<folder>; part of test:e2e:all)
//
// Native PowerPoint playback is not part of the journey (manual Windows check): the
// PowerPoint deck plays as still images, set before it is taken. The real engine stays
// in place because the PPT import path needs it (LibreOffice on Linux, PowerPoint COM
// on Windows); it is never asked to open a slide show.
//
// On Tauri (`node e2e/driver/run-tauri.mjs journey-show`) the PowerPoint export is simulated,
// so no PowerPoint runs, and the web page matrix is skipped: it needs a real page.
//
// e2e/compare-show.mjs sets JOURNEY_FACTS=<file> to record what each step showed, and
// JOURNEY_FAKE_PPT=1 to simulate the PowerPoint export on Electron too.
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp, waitForAnswer } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { check, frameTools, grid, isBlack, notBlack, recorderSrc, sleep } from './frames.mjs'
import { selectOption, waitForOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REAL_DIR =
  process.env.BRIDGECAST_TEST_MEDIA ??
  (process.argv.includes('--real-media') ? 'C:/bridgecast-test-media' : null)
const real = REAL_DIR !== null
const TAURI = getBackend() === 'tauri'
const FACTS = process.env.JOURNEY_FACTS
const FAKE_PPT = TAURI || process.env.JOURNEY_FAKE_PPT === '1'
const facts = []
// Where an output's key visual comes from (Tauri serves the `slide` scheme over http), and its
// deck files, which the Tauri app reads from the decks folder itself.
const SLIDE = TAURI ? 'http://slide.localhost/' : 'slide://'
const DECK_FILES = TAURI ? 'https://bridgecast-slides.example/' : 'slide://'
const fixtureDir = path.join(root, 'fixtures/journey')
const media = {
  ppt: real ? path.join(REAL_DIR, 'PPT test.pptx') : path.join(root, 'fixtures/sample-12.pptx'),
  pdf: real ? path.join(REAL_DIR, 'PDF test.pdf') : path.join(root, 'fixtures/sample.pdf'),
  video: real ? path.join(REAL_DIR, 'Video Test.mp4') : path.join(fixtureDir, 'clip.mp4'),
  image: real ? path.join(REAL_DIR, 'KV test.jpg') : path.join(fixtureDir, 'kv.jpg'),
  kv: real ? path.join(REAL_DIR, 'KV test.jpg') : path.join(fixtureDir, 'kv.jpg')
}
const IMPORT_TIMEOUT = real ? 600_000 : 180_000
// Large real decks draw their first page slowly; the small fixtures are quick.
const FRAME_TIMEOUT = real ? 60_000 : 10_000

if (real) {
  const missing = ['ppt', 'pdf', 'video', 'image'].filter((k) => !fs.existsSync(media[k]))
  if (missing.length) {
    console.error(
      `ASSERT: real media folder has all four files: missing ${missing
        .map((k) => path.basename(media[k]))
        .join(', ')} in ${REAL_DIR}`
    )
    process.exit(1)
  }
  check(true, 'real media folder has all four files')
}

const HDMI_TITLE = 'Bridgecast HDMI'
const OMT_TITLE = 'Bridgecast OMT'
const PROBE_ID = 515151
const GRID = grid(16, 9)
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-journey-'))
const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-journey-frames-'))
const started = Date.now()

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: frameDir,
    PPT_OMT_FAKE: '1',
    // The Electron page window: the journey reads the page's innerWidth there.
    PPT_WEB_BACKEND: 'electron',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ...(process.env.JOURNEY_FAKE_PPT === '1' ? { PPT_ENGINE_FAKE: '1' } : {}),
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)

let failed = true
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  if (FAKE_PPT) {
    await app.setFakePptxImport({
      png: path.join(fixtureDir, 'kv.jpg'),
      msg: 'journey: simulated PowerPoint export'
    })
  }

  const HDMI = frameTools({ app, title: HDMI_TITLE })
  const OMT = frameTools({ app, title: OMT_TITLE })
  const session = () => win.evaluate(() => window.api.getSession())
  const state = async () => (await session()).state
  const tallyText = async () => (await win.getByTestId('tally').textContent()).trim()
  /** A show key: focus leaves any control first (shortcuts are ignored in inputs/buttons). */
  let keyAt = 0
  const key = async (k) => {
    await win.evaluate(() => document.activeElement?.blur())
    if (FACTS) {
      // Time from the key to the frame that shows the first change of the HDMI page's content.
      // Some attribute is rewritten all the time, so compare the markup, not just "a mutation
      // happened".
      await app.evalInWindow(
        HDMI_TITLE,
        `(() => { window.__obs?.disconnect(); window.__first = 0
          const before = document.body.innerHTML
          window.__obs = new MutationObserver(() => { if (document.body.innerHTML === before) return
            window.__obs.disconnect()
            requestAnimationFrame(() => requestAnimationFrame(() => (window.__first = Date.now()))) })
          window.__obs.observe(document.body, { subtree: true, childList: true, attributes: true }) })()`
      )
      keyAt = Date.now()
    }
    await win.keyboard.press(k)
  }

  // --- Outputs on, through their popovers (an event saves the outputs that are on now) ---
  const openPopover = async (chip) => {
    const pop = win.locator(`[data-testid=output-popover][data-popover=${chip}]`)
    if (!(await pop.isVisible().catch(() => false))) {
      await win.getByTestId(`output-chip-${chip}`).click()
    }
    await pop.waitFor()
    return pop
  }
  const primary = (await app.getDisplays()).primaryDisplay
  const b = primary.bounds
  await app.setFakeDisplays([
    {
      id: primary.id,
      label: primary.label || 'Display 1',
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
  {
    const pop = await openPopover('hdmi')
    const select = pop.getByLabel('Target display')
    await waitForOption(select, (o) => o.value === String(PROBE_ID), 10_000, () =>
      openPopover('hdmi')
    )
    await selectOption(select, String(PROBE_ID))
    await pop.getByTestId('hdmi-switch').click()
    await win.locator('[data-testid=hdmi-status][data-tone=ok]').waitFor({ timeout: 15_000 })
    await win.keyboard.press('Escape')
    check(true, 'journey: HDMI output on a simulated second display')
  }
  {
    const pop = await openPopover('omt')
    await pop.getByTestId('omt-switch').click()
    await waitForAnswer(
      win,
      () => window.api.getOmtStatus().then((s) => s.state === 'running'),
      null,
      { timeout: 15_000 }
    )
    await win.keyboard.press('Escape')
    check(true, 'journey: OMT sender running')
  }

  // --- Reads a window's picture and DOM. It runs inside the window, never in Node. ---
  const pageState = async () => {
    const s = (await window.api.getSession()).state
    const rootEl = document.querySelector('.output')
    const layers = [...document.querySelectorAll('.output-layer')]
    const top = layers.filter((l) => Number(getComputedStyle(l).opacity) === 1).pop()
    const media = top?.querySelector('video, img, canvas')
    const controls = [
      ...document.querySelectorAll(
        'input, button, select, textarea, video[controls], [role=slider], [role=button]'
      )
    ].filter((e) => e.getClientRects().length > 0)
    const stage = document.querySelector('.output-stage')
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const natural = (el) =>
      el.tagName === 'VIDEO'
        ? [el.videoWidth, el.videoHeight]
        : el.tagName === 'CANVAS'
          ? [el.width, el.height]
          : [el.naturalWidth, el.naturalHeight]
    return {
      shown: s.shown
        ? {
            deckId: s.shown.deckId,
            index: s.shown.index,
            file: s.shown.file,
            playback: s.shown.playback ?? null
          }
        : null,
      black: s.black,
      kv: s.kv,
      kvUrl: s.kvUrl,
      frozen: s.frozen,
      take: s.take,
      cursor: rootEl ? getComputedStyle(rootEl).cursor : null,
      topCursor: top ? getComputedStyle(top).cursor : null,
      top: media
        ? { kind: media.tagName.toLowerCase(), src: media.getAttribute('src') }
        : null,
      controls: controls.map((e) => e.tagName.toLowerCase()),
      operatorUi:
        !!document.querySelector('.app') ||
        !!document.querySelector('[data-testid=tally]') ||
        !!document.querySelector('.transport'),
      centre: !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.output'),
      // What the fit matrix measures: the stage (the canvas area), the slide's box, its own
      // size and how CSS places it inside the box (object-fit).
      window: { w: innerWidth, h: innerHeight },
      geom:
        stage && media
          ? {
              stage: box(stage),
              box: box(media),
              nat: natural(media),
              objectFit: getComputedStyle(media).objectFit,
              canvas: stage.getAttribute('data-canvas'),
              layerFit: top?.getAttribute('data-fit') ?? null
            }
          : null
    }
  }

  /** pageState() of the window titled `title`. */
  const windowState = (title) => app.evalInWindow(title, `(${pageState.toString()})()`)

  /** Runs `src` in a window titled `title`. */
  const windowJs = (title, src) => app.evalInWindow(title, src)

  const sameShown = (a, b) =>
    a?.deckId === b?.deckId && a?.index === b?.index && a?.file === b?.file
  const sameProgram = (o, s) =>
    sameShown(o.shown, s.shown) &&
    o.black === s.black &&
    o.kv === s.kv &&
    o.frozen === s.frozen

  /** Waits until the output window reports the operator's Program state. */
  async function waitWindow(title, want, timeout = 10_000) {
    const end = Date.now() + timeout
    let st = null
    while (Date.now() < end) {
      st = await windowState(title)
      if (st && sameProgram(st, want)) return st
      await sleep(100)
    }
    throw new Error(
      `ASSERT: ${title} never matched Program ${JSON.stringify(want.shown)} ` +
        `(black ${want.black}, kv ${want.kv}, frozen ${want.frozen}); last ${JSON.stringify(st)}`
    )
  }

  const matches = (s, e) =>
    (!('deckId' in e || 'index' in e || 'file' in e) ||
      (s.shown !== null &&
        (!('deckId' in e) || s.shown.deckId === e.deckId) &&
        (!('index' in e) || s.shown.index === e.index) &&
        (!('file' in e) || s.shown.file === e.file))) &&
    (!e.standby || s.shown === null) &&
    (!('black' in e) || s.black === e.black) &&
    (!('kv' in e) || s.kv === e.kv) &&
    (!('frozen' in e) || s.frozen === e.frozen)

  const describe = (s) =>
    s.shown
      ? `${s.shown.deckId.slice(0, 8)}/${s.shown.file}${s.black ? ' black' : ''}${
          s.kv ? ' kv' : ''
        }${s.frozen ? ' frozen' : ''}`
      : `${s.black ? 'black' : 'standby'}${s.kv ? ' kv' : ''}`

  /**
   * One journey step's checks. Waits for the operator state to match `want`, then for
   * each output window to report the same Program state, checks the never-on-screen
   * rules there, and checks its picture: black only when the output really is black
   * or STANDBY without a KV, otherwise content (at least 5% of sampled pixels not
   * black) on both.
   */
  async function verifyStep(name, want = {}) {
    await checkStep(name, want)
    if (FACTS) await recordFacts(name)
  }

  /** What the operator and the audience get after a step; written after every step. */
  async function recordFacts(name) {
    const changed = keyAt ? await windowJs(HDMI_TITLE, 'window.__first || 0') : 0
    const keyToPictureMs = changed ? changed - keyAt : null
    keyAt = 0
    const s = await state()
    const hdmi = await windowState(HDMI_TITLE)
    const omt = (await app.getOmtDebug())?.frames?.targets?.find((t) => t.id === 'omt')?.last
    const droppedFrames = await windowJs(
      HDMI_TITLE,
      `[...document.querySelectorAll('video')].reduce((n, v) => n + v.getVideoPlaybackQuality().droppedVideoFrames, 0)`
    )
    // The level moves: take the highest of a second of readings. A video may start silent (the
    // owner's is for 6 s), so wait up to 8 s for the first sound.
    let soundLevel = 0
    let soundState = null
    const maxReads = real && hdmi?.top?.kind === 'video' && !s.black ? 80 : 10
    for (let i = 0; i < maxReads && !(i >= 10 && soundLevel > 0); i++) {
      const m = await win.evaluate(() => {
        const el = document.querySelector('[data-testid=audio-meter]')
        return el && { level: Number(el.getAttribute('aria-valuenow')), state: el.dataset.state }
      })
      soundLevel = Math.max(soundLevel, m?.level ?? 0)
      soundState = m?.state === 'live' ? 'live' : (soundState ?? m?.state ?? null)
      await sleep(100)
    }
    const frame = await HDMI.dumpFrame(GRID)
    facts.push({
      step: name,
      index: s.shown?.index ?? null,
      file: s.shown?.file ?? null,
      playback: s.shown?.playback ?? null,
      black: s.black,
      kv: s.kv,
      frozen: s.frozen,
      tally: await tallyText(),
      hdmiSize: hdmi ? `${hdmi.window.w}x${hdmi.window.h}` : null,
      topLayer: hdmi?.top?.kind ?? null,
      pictureSize: hdmi?.geom ? hdmi.geom.nat.join('x') : null,
      fit: hdmi?.geom?.objectFit ?? null,
      omtSize: omt ? `${omt.width}x${omt.height}` : null,
      keyToPictureMs,
      droppedFrames,
      soundLevel,
      soundState,
      frameHash: frame
        ? createHash('sha1').update(JSON.stringify(frame.px.map((p) => p.map((c) => c >> 4)))).digest('hex').slice(0, 10)
        : null,
      pixels: frame?.px ?? null
    })
    fs.writeFileSync(FACTS, JSON.stringify(facts))
  }

  async function checkStep(name, want = {}) {
    const end = Date.now() + 10_000
    let s = await state()
    while (!matches(s, want)) {
      if (Date.now() > end) {
        throw new Error(
          `ASSERT: ${name}: Program is ${describe(s)}, expected ${JSON.stringify(want)}`
        )
      }
      await sleep(100)
      s = await state()
    }
    const wantTally =
      want.tally ??
      (s.black ? 'BLACK' : s.kv ? 'KV' : s.frozen ? 'FROZEN' : s.shown ? 'LIVE' : 'STANDBY')
    // The tally follows main's state by a frame or two: give it a moment, then check it.
    const tallyEnd = Date.now() + 5000
    let tally = await tallyText()
    while (tally !== wantTally && Date.now() < tallyEnd) {
      await sleep(50)
      tally = await tallyText()
    }
    check(tally === wantTally, `${name}: tally is ${wantTally} (got ${tally})`)

    // What the picture must be: the KV while it is on air, the slide otherwise.
    const kvOnAir = s.kv || (s.shown === null && s.kvUrl !== null)
    const vector = !!s.shown && s.shown.playback === 'vector' && !kvOnAir
    // The renderers may lag a frame behind main: wait until both show the expected layer.
    await Promise.all([waitWindow(HDMI_TITLE, s), waitWindow(OMT_TITLE, s)])
    let hdmi = null
    let omt = null
    {
      const end = Date.now() + FRAME_TIMEOUT
      const right = (st) => {
        // A new window answers before it has drawn its page.
        if (!st || st.cursor === null) return false
        if (s.black || (s.shown === null && !kvOnAir)) return true
        if (kvOnAir) return !!st.top?.src?.startsWith(`${SLIDE}kv/`)
        // A vector PDF draws a canvas; a page that takes too long falls back to its PNG poster.
        if (vector)
          return (
            st.top?.kind === 'canvas' || !!st.top?.src?.startsWith(`${DECK_FILES}${s.shown?.deckId}/`)
          )
        return !!st.top?.src?.startsWith(`${DECK_FILES}${s.shown?.deckId}/`)
      }
      const sameTop = (h, o) => h.top?.kind === o.top?.kind && h.top?.src === o.top?.src
      // A vector PDF draws a canvas; a page that takes too long falls back to its PNG poster.
      const pdfTop = (st) =>
        st.top?.kind === 'canvas' || !!st.top?.src?.startsWith(`${DECK_FILES}${s.shown?.deckId}/`)
      for (;;) {
        ;[hdmi, omt] = await Promise.all([windowState(HDMI_TITLE), windowState(OMT_TITLE)])
        // Both show the expected layer, and the same one (their renderers may lag differently).
        if (
          right(hdmi) &&
          right(omt) &&
          (sameTop(hdmi, omt) || (vector && pdfTop(hdmi) && pdfTop(omt)))
        ) {
          break
        }
        if (Date.now() > end) {
          throw new Error(
            `${name}: the outputs never showed the expected layer (HDMI ${JSON.stringify(
              hdmi?.top
            )}, OMT ${JSON.stringify(omt?.top)})`
          )
        }
        await sleep(100)
      }
    }
    for (const [who, st] of [
      ['HDMI', hdmi],
      ['OMT', omt]
    ]) {
      check(st.cursor === 'none', `${name}: ${who} output window has cursor none`)
      check(
        st.topCursor === null || st.topCursor === 'none',
        `${name}: ${who} top slide layer has cursor none`
      )
      check(
        st.controls.length === 0,
        `${name}: ${who} output has no video controls, slider or UI element (${JSON.stringify(st.controls)})`
      )
      check(!st.operatorUi, `${name}: ${who} output shows no operator UI`)
      check(st.centre, `${name}: ${who} output covers its centre point`)
    }
    // The same deck and slide on both, to the pixel sampler's extent: identical layer, or
    // both showing the same vector PDF page (one may still be on its poster).
    check(
      (hdmi.top?.kind === omt.top?.kind && hdmi.top?.src === omt.top?.src) ||
        (vector &&
          [hdmi, omt].every(
            (st) =>
              st.top?.kind === 'canvas' ||
              !!st.top?.src?.startsWith(`${DECK_FILES}${s.shown?.deckId}/`)
          )),
      `${name}: HDMI and OMT show the same layer (${JSON.stringify(hdmi.top)} = ${JSON.stringify(omt.top)})`
    )

    if (s.black || (s.shown === null && !kvOnAir)) {
      for (const [who, frames] of [
        ['HDMI', HDMI],
        ['OMT', OMT]
      ]) {
        await frames.waitFrame(
          GRID,
          (px) => px.every(isBlack),
          `${name}: ${who} output is black`,
          FRAME_TIMEOUT
        )
        check(true, `${name}: ${who} output is black`)
      }
      return
    }
    if (kvOnAir) {
      check(
        hdmi.top?.src?.startsWith(`${SLIDE}kv/`),
        `${name}: the KV layer is on the output (${hdmi.top?.src})`
      )
    } else if (vector) {
      check(
        true,
        `${name}: the PDF page is on the output (${
          hdmi.top?.kind === 'canvas' ? 'vector canvas' : `PNG poster ${hdmi.top?.src}`
        })`
      )
    } else {
      check(
        hdmi.top?.src?.startsWith(`${DECK_FILES}${s.shown?.deckId}/`),
        `${name}: the top layer is the shown slide (${hdmi.top?.src})`
      )
    }
    for (const [who, frames] of [
      ['HDMI', HDMI],
      ['OMT', OMT]
    ]) {
      const f = await frames.waitFrame(
        GRID,
        (px) => notBlack(px) >= 0.05,
        `${name}: ${who} output shows content`,
        FRAME_TIMEOUT
      )
      check(
        true,
        `${name}: ${who} output shows content (${Math.round(notBlack(f.px) * 100)}% of ${f.px.length} sampled pixels not black)`
      )
    }
  }

  // --- New event ---
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Journey Show')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Journey Show' }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = (await session()).eventId
  check(!!eventId, 'journey: the event is open')
  await verifyStep('journey: a new event starts at STANDBY', { standby: true, tally: 'STANDBY' })

  // --- Import the four media (PPT, PDF, video, image) ---
  await win.setInputFiles('[data-testid=file-input]', [
    media.ppt,
    media.pdf,
    media.video,
    media.image
  ])
  const decks = await (async () => {
    const end = Date.now() + IMPORT_TIMEOUT
    let list = []
    while (Date.now() < end) {
      const rows = await win.$$eval('[data-testid=import-error]', (els) =>
        els.map((e) => ({
          meta: e.querySelector('.meta')?.textContent ?? '',
          text: e.textContent
        }))
      )
      // A finished import with a message is a warning (missing fonts), not a failure:
      // the deck is there. Anything else is fatal.
      const fatal = rows.filter((r) => r.meta !== 'Imported, check the fonts')
      if (fatal.length) throw new Error(`ASSERT: an import failed: ${fatal.map((r) => r.text).join(' | ')}`)
      list = await win.evaluate((id) => window.api.listDecks(id), eventId)
      if (list.length === 4 && list.every((d) => d.slides.length > 0)) {
        if (rows.length) console.log(`  (import warning: ${rows.map((r) => r.meta).join(', ')})`)
        return list
      }
      await sleep(250)
    }
    throw new Error(
      `ASSERT: 4 decks imported within ${IMPORT_TIMEOUT} ms (have: ${list
        .map((d) => `${d.name} (${d.slides.length})`)
        .join(', ')})`
    )
  })()
  check(true, `journey: four decks imported (${decks.map((d) => d.name).join(', ')})`)
  await verifyStep('journey: importing does not change the output', {
    standby: true,
    tally: 'STANDBY'
  })

  const findDeck = (file) => {
    const name = path.basename(file, path.extname(file))
    const deck = decks.find((d) => d.name === name)
    if (!deck) {
      throw new Error(
        `ASSERT: no deck named "${name}" (decks: ${decks.map((d) => d.name).join(', ')})`
      )
    }
    return deck
  }
  const ppt = findDeck(media.ppt)
  const pdf = findDeck(media.pdf)
  const video = findDeck(media.video)
  const image = findDeck(media.image)

  // The PowerPoint deck plays still images (no native slideshow in the journey), and the
  // decks are put in a known order so each D jump is predictable: PPT, PDF, video, image.
  await win.evaluate(([e, d]) => window.api.setDeckPlayback(e, d, 'images'), [eventId, ppt.id])
  await win.evaluate(
    ([e, ids]) => window.api.reorderDecks(e, ids.map((deck) => ({ deck }))),
    [eventId, [ppt.id, pdf.id, video.id, image.id]]
  )
  {
    const order = (await win.evaluate((id) => window.api.listDecks(id), eventId)).map((d) => d.id)
    check(
      order.join() === [ppt.id, pdf.id, video.id, image.id].join(),
      `journey: deck order is PPT, PDF, video, image (${order.join(', ')})`
    )
  }

  // --- Set the KV (the same JPG is the image deck) ---
  await win.setInputFiles('[data-testid=kv-input]', media.kv)
  await win.locator('[data-testid=kv-thumb] img').waitFor({ timeout: 15_000 })
  await verifyStep('journey: KV set at STANDBY shows the KV, the tally stays STANDBY', {
    standby: true,
    kv: false,
    tally: 'STANDBY'
  })

  // --- Take slide 1 of the PowerPoint deck ---
  await win.locator(`.deck[data-deck-id="${ppt.id}"]`).click()
  await verifyStep('journey: PPT deck slide 1 goes live', {
    deckId: ppt.id,
    index: 0,
    tally: 'LIVE'
  })

  // --- Next and Prev (on a deck with more than one slide) ---
  let nav = ppt
  if (ppt.slides.length < 2) {
    nav = pdf
    await win.locator(`.deck[data-deck-id="${pdf.id}"]`).click()
    await waitForAnswer(
      win,
      ([id, i]) =>
        window.api.getSession().then((x) => x.state.shown?.deckId === id && x.state.shown?.index === i),
      [pdf.id, 0]
    )
  }
  await key('ArrowRight')
  await verifyStep('journey: Next takes the next slide', { deckId: nav.id, index: 1, tally: 'LIVE' })
  await key('ArrowLeft')
  await verifyStep('journey: Prev returns to the first slide', {
    deckId: nav.id,
    index: 0,
    tally: 'LIVE'
  })

  // --- Freeze, move the preview, unfreeze ---
  const held = await HDMI.dumpFrame(GRID)
  await key('f')
  await verifyStep('journey: Freeze holds the output', {
    deckId: nav.id,
    index: 0,
    frozen: true,
    tally: 'FROZEN'
  })
  await key('ArrowRight')
  await win.waitForFunction(
    () => /^02 \//.test(document.querySelector('[data-testid=pos]')?.textContent ?? '')
  )
  await sleep(800) // time for a wrong frame to land
  const previewFrame = await HDMI.dumpFrame(GRID)
  check(
    previewFrame.px.every((p, i) => p.every((c, k) => Math.abs(c - held.px[i][k]) <= 12)),
    'journey: moving the preview while frozen never changes the output'
  )
  check(
    (await win.locator('aside.right .ptl').textContent()) === 'Frozen',
    'journey: the Next panel is titled Frozen while frozen'
  )
  await key('f')
  await verifyStep('journey: Unfreeze keeps the held slide and returns the position', {
    deckId: nav.id,
    index: 0,
    tally: 'LIVE'
  })

  // --- Black and Black off ---
  await key('b')
  await verifyStep('journey: B turns the output black', { black: true, tally: 'BLACK' })
  await key('b')
  await verifyStep('journey: Black off returns the slide', { black: false, tally: 'LIVE' })

  // --- KV and KV off ---
  await key('k')
  await verifyStep('journey: K puts the KV on the output', { kv: true, tally: 'KV' })
  await key('k')
  await verifyStep('journey: K again returns to the slide', { kv: false, tally: 'LIVE' })

  // --- Jump decks with D: PDF, video, image ---
  // A one-slide PowerPoint deck made Next and Prev run on the PDF deck: D counts from the PPT.
  if (nav !== ppt) {
    await win.locator(`.deck[data-deck-id="${ppt.id}"]`).click()
    await verifyStep('journey: back to the PPT deck', { deckId: ppt.id, index: 0, tally: 'LIVE' })
  }
  await key('d')
  await verifyStep('journey: D jumps to the PDF deck', {
    deckId: pdf.id,
    index: 0,
    tally: 'LIVE'
  })
  await key('d')
  await verifyStep('journey: D jumps to the video deck', {
    deckId: video.id,
    index: 0,
    tally: 'LIVE'
  })
  // Review focus: Black off on a playing video keeps its frame, with no replay and no controls.
  await (async () => {
    const readVideo = async () => {
      const end = Date.now() + 10_000
      let v = null
      while (Date.now() < end) {
        v = await windowJs(
          HDMI_TITLE,
          `(() => {
            const el = [...document.querySelectorAll('.output-layer video')].pop()
            return el ? { src: el.getAttribute('src'), t: el.currentTime, paused: el.paused } : null
          })()`
        )
        if (v && v.t > 0.5) return v
        await sleep(150)
      }
      return v
    }
    const before = await readVideo()
    check(!!before && before.t > 0.5, `journey: the video is playing (t=${before?.t})`)
    const st0 = await state()
    await key('b')
    await verifyStep('journey: B blacks out the video', { black: true, tally: 'BLACK' })
    await key('b')
    await verifyStep('journey: Black off shows the video again', { black: false, tally: 'LIVE' })
    const st1 = await state()
    check(st1.take === st0.take, 'journey: Black off does not retake the video slide')
    check(
      !!st0.media && !!st1.media && st1.media.since === st0.media.since && st1.media.seek === st0.media.seek,
      'journey: Black off does not restart the video clock'
    )
    // The layer is rebuilt after Black, so it starts before the clock catches it up: wait for
    // it to reach the position it had before Black (a replay from the start would not).
    const caught = await (async () => {
      const end = Date.now() + 3000
      let v = null
      while (Date.now() < end) {
        v = await readVideo()
        if (v && v.t >= before.t - 0.05) return v
        await sleep(100)
      }
      return v
    })()
    check(
      caught?.src === before.src && caught.t >= before.t - 0.05,
      `journey: Black off returns the same video frame without replay (${before?.t} -> ${caught?.t})`
    )
  })()
  await key('d')
  await verifyStep('journey: D jumps to the image deck', {
    deckId: image.id,
    index: 0,
    tally: 'LIVE'
  })

  // --- Canvas and fit matrix (spec 4.5b) ---
  // Every non-web deck in Fit, Fill and Stretch on every canvas (the default up to the
  // limits), then a web page on every canvas: its viewport, the captured frame sizes and
  // a CSS media query layout that switches at 2000 px.
  // Skipped when recording facts: it records none, and its 4K and 8K canvases take gigabytes.
  // (The block is not indented, to keep the diff small.)
  if (!FACTS) {
  await win.evaluate(() => window.api.setNetworkContentOnly(false))
  const ALL_CANVASES = [
    { width: 1920, height: 1080 },
    { width: 2520, height: 1080 },
    { width: 1440, height: 1080 },
    { width: 1080, height: 1920 },
    { width: 3840, height: 2160 },
    { width: 7680, height: 1080 }
  ]
  // CI runs the two owner canvases: the LibreOffice/font install for the real import
  // paths already takes a large part of the 30 min job. The full six-canvas matrix runs
  // in real-media (and every local run); JOURNEY_CANVASES=full asks for it in CI too.
  const canvases =
    process.env.CI && process.env.JOURNEY_CANVASES !== 'full'
      ? [ALL_CANVASES[0], ALL_CANVASES[1]]
      : ALL_CANVASES
  const FIT_CSS = { fit: 'contain', fill: 'cover', stretch: 'fill' }
  const FIT_NAME = { fit: 'Fit', fill: 'Fill', stretch: 'Stretch' }
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol
  const aspectDiff = (a, b) => Math.abs(a / b - 1)

  /** Sets the event canvas through the Canvas chip's own IPC and waits for both outputs. */
  async function setCanvas(c) {
    await win.evaluate(([e, cv]) => window.api.setEventCanvas(e, cv), [eventId, c])
    const want = `${c.width}x${c.height}`
    for (const title of [HDMI_TITLE, OMT_TITLE]) {
      const end = Date.now() + FRAME_TIMEOUT
      for (;;) {
        const got = await windowJs(
          title,
          `document.querySelector('.output-stage')?.dataset.canvas ?? null`
        )
        if (got === want) break
        if (Date.now() > end) {
          throw new Error(`ASSERT: matrix: ${title} stage is ${got}, wanted ${want}`)
        }
        await sleep(100)
      }
    }
    // The network sender follows the canvas too (it restarts on a size change).
    const end = Date.now() + FRAME_TIMEOUT
    let last = null
    while (Date.now() < end) {
      last = (await app.getOmtDebug())?.frames?.targets?.find((t) => t.id === 'omt')?.last ?? null
      if (last && last.width === c.width && last.height === c.height) return
      await sleep(150)
    }
    throw new Error(`ASSERT: matrix: the OMT sender is ${JSON.stringify(last)}, wanted ${want}`)
  }

  /** Sets a deck's Display mode through its deck menu, like the operator. */
  async function setFit(deckId, mode) {
    await win.locator(`.deck[data-deck-id="${deckId}"]`).click({ button: 'right' })
    const menu = win.getByTestId('deck-menu')
    await menu.waitFor()
    await menu.getByRole('menuitemradio', { name: FIT_NAME[mode], exact: true }).click()
    await menu.waitFor({ state: 'detached' })
  }

  /** The rect the slide's picture really covers in the stage, from its box, own size and object-fit. */
  const contentRect = (g) => {
    const { stage, nat, objectFit } = g
    if (!(nat[0] > 0) || !(nat[1] > 0) || !(stage.w > 0) || !(stage.h > 0)) return null
    if (objectFit === 'fill') return { x: stage.x, y: stage.y, w: stage.w, h: stage.h }
    const s =
      objectFit === 'cover'
        ? Math.max(stage.w / nat[0], stage.h / nat[1])
        : Math.min(stage.w / nat[0], stage.h / nat[1])
    const w = nat[0] * s
    const h = nat[1] * s
    return { x: stage.x + (stage.w - w) / 2, y: stage.y + (stage.h - h) / 2, w, h }
  }

  /** Why a window's geometry does not match the fit mode, or null when it does. */
  const fitProblem = (g, mode) => {
    if (!g) return 'no slide layer'
    const c = contentRect(g)
    if (!c) return 'no rendered size'
    const { stage, nat } = g
    const natA = nat[0] / nat[1]
    const stageA = stage.w / stage.h
    const same = aspectDiff(natA, stageA) <= 0.01
    const at = `${c.w.toFixed(0)}x${c.h.toFixed(0)} in ${stage.w.toFixed(0)}x${stage.h.toFixed(0)}`
    if (mode === 'fit') {
      if (g.objectFit !== 'contain') return `object-fit ${g.objectFit}`
      if (same) return near(c.w, stage.w) && near(c.h, stage.h) ? null : `not the whole canvas (${at})`
      const pillarbox = stageA > natA
      if (pillarbox) return near(c.h, stage.h) && c.w < stage.w - 1 ? null : `not pillarboxed (${at})`
      return near(c.w, stage.w) && c.h < stage.h - 1 ? null : `not letterboxed (${at})`
    }
    if (mode === 'fill') {
      if (g.objectFit !== 'cover') return `object-fit ${g.objectFit}`
      return c.w >= stage.w - 1 && c.h >= stage.h - 1 ? null : `does not cover (${at})`
    }
    if (g.objectFit !== 'fill') return `object-fit ${g.objectFit}`
    return near(c.w, stage.w) && near(c.h, stage.h) ? null : `does not fill (${at})`
  }

  /** The shape of a deck's first slide picture (its PNG): what a vector PDF page keeps in Fit and Fill. */
  const slideAspect = (deck) =>
    win.evaluate(async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      return img.naturalWidth / img.naturalHeight
    }, `${DECK_FILES}${deck.id}/${deck.slides[0].file}`)

  /**
   * Waits until both outputs show `deckId` with the fit applied, and returns their states.
   * A vector PDF page is a canvas that is drawn again for each Fit mode (Stretch draws the
   * stage's shape, Fit and Fill the page's), a moment after the CSS object-fit changes. Read
   * early, the canvas still has the previous mode's size; `deck` makes the wait cover that.
   */
  async function waitFit(c, mode, deckId, deck = null) {
    const want = `${c.width}x${c.height}`
    const wantAspect = deck
      ? mode === 'stretch'
        ? c.width / c.height
        : await slideAspect(deck)
      : null
    const end = Date.now() + FRAME_TIMEOUT
    let h = null
    let o = null
    for (;;) {
      ;[h, o] = await Promise.all([windowState(HDMI_TITLE), windowState(OMT_TITLE)])
      const ok = (st) =>
        !!st?.geom &&
        st.geom.canvas === want &&
        st.geom.objectFit === FIT_CSS[mode] &&
        st.geom.nat[0] > 0 &&
        st.geom.nat[1] > 0 &&
        st.shown?.deckId === deckId &&
        (wantAspect === null ||
          st.top?.kind !== 'canvas' ||
          aspectDiff(st.geom.nat[0] / st.geom.nat[1], wantAspect) <= 0.01)
      if (ok(h) && ok(o)) return [h, o]
      if (Date.now() > end) {
        throw new Error(
          `ASSERT: matrix: ${want} ${mode}: outputs not settled (wanted aspect ${wantAspect}, HDMI ${JSON.stringify(
            h?.geom && { canvas: h.geom.canvas, fit: h.geom.objectFit, nat: h.geom.nat, top: h.top?.kind }
          )}, OMT ${JSON.stringify(
            o?.geom && { canvas: o.geom.canvas, fit: o.geom.objectFit, nat: o.geom.nat, top: o.top?.kind }
          )})`
        )
      }
      await sleep(100)
    }
  }

  /** Why an output window is not clean (4.3), or null. */
  const cleanProblem = (st) =>
    st.cursor !== 'none'
      ? `cursor ${st.cursor}`
      : st.topCursor !== null && st.topCursor !== 'none'
        ? `layer cursor ${st.topCursor}`
        : st.controls.length
          ? `controls ${JSON.stringify(st.controls)}`
          : st.operatorUi
            ? 'operator UI visible'
            : !st.centre
              ? 'centre is not the output'
              : null

  /** One combination's never-on-screen and content checks on both outputs. */
  async function checkOutputs(name, h, o) {
    const hp = cleanProblem(h)
    const op = cleanProblem(o)
    check(
      hp === null && op === null,
      `${name}: outputs are clean, no cursor, controls or UI${hp ? ` (HDMI: ${hp})` : ''}${
        op ? ` (OMT: ${op})` : ''
      }`
    )
    const fh = await HDMI.waitFrame(
      GRID,
      (px) => notBlack(px) >= 0.05,
      `${name}: HDMI shows content`,
      FRAME_TIMEOUT
    )
    const fo = await OMT.waitFrame(
      GRID,
      (px) => notBlack(px) >= 0.05,
      `${name}: OMT shows content`,
      FRAME_TIMEOUT
    )
    check(
      true,
      `${name}: outputs show content (HDMI ${Math.round(notBlack(fh.px) * 100)}%, OMT ${Math.round(
        notBlack(fo.px) * 100
      )}% not black)`
    )
  }

  /**
   * Runs `action` while the HDMI output records its layers: no black frame on the HDMI
   * window, and a live video keeps its take and clock. (The network output is checked
   * for content right after, like every matrix combination; its sender is designed to
   * repeat the last good frame, and its 2-point pixel sample cannot tell a Fit bar from
   * a black frame.)
   */
  async function noBlackDuring(action, what) {
    const st0 = await state()
    const rec = windowJs(HDMI_TITLE, recorderSrc('.output-layer', 2000))
    await sleep(150)
    await action()
    const fh = await rec
    check(
      fh.length > 10 && fh.every((n) => n === 1),
      `${what}: no black frame on HDMI (${fh.length} frames, min ${Math.min(...fh)})`
    )
    const st1 = await state()
    check(
      st1.take === st0.take && st1.media?.since === st0.media?.since,
      `${what}: the video did not replay`
    )
  }

  // Canvas changes on a live video first (no black frame, no replay), then the matrix.
  await win.locator(`.deck[data-deck-id="${video.id}"]`).click()
  await waitForAnswer(
    win,
    ([id, i]) =>
      window.api.getSession().then((s) => s.state.shown?.deckId === id && s.state.shown?.index === i),
    [video.id, 0]
  )
  for (const c of [ALL_CANVASES[1], ALL_CANVASES[0]]) {
    await noBlackDuring(
      () => setCanvas(c),
      `matrix: ${c.width}x${c.height} canvas change on a live video`
    )
  }

  for (const c of canvases) {
    await setCanvas(c)
    for (const [short, deck] of [
      ['ppt', ppt],
      ['pdf', pdf],
      ['video', video],
      ['image', image]
    ]) {
      await win.locator(`.deck[data-deck-id="${deck.id}"]`).click()
      await waitForAnswer(
        win,
        ([id, i]) =>
          window.api
            .getSession()
            .then((s) => s.state.shown?.deckId === id && s.state.shown?.index === i),
        [deck.id, 0]
      )
      const rects = []
      let aspectsMatch = false
      for (const mode of ['fit', 'fill', 'stretch']) {
        if (short === 'video') {
          await noBlackDuring(
            () => setFit(deck.id, mode),
            `matrix: ${c.width}x${c.height} video ${mode} change`
          )
        } else {
          await setFit(deck.id, mode)
        }
        const [h, o] = await waitFit(c, mode, deck.id, short === 'pdf' ? deck : null)
        const hp = fitProblem(h.geom, mode)
        const op = fitProblem(o.geom, mode)
        const what =
          mode === 'fit'
            ? 'shows the whole slide with bars'
            : mode === 'fill'
              ? 'covers without bars'
              : 'stretches to the canvas'
        check(
          hp === null && op === null,
          `matrix: ${c.width}x${c.height} ${short} ${mode} ${what}${hp ? ` (HDMI: ${hp})` : ''}${
            op ? ` (OMT: ${op})` : ''
          }`
        )
        rects.push(contentRect(h.geom))
        if (mode === 'fit') {
          aspectsMatch =
            aspectDiff(h.geom.nat[0] / h.geom.nat[1], h.geom.stage.w / h.geom.stage.h) <= 0.01
        }
        await checkOutputs(`matrix: ${c.width}x${c.height} ${short} ${mode}`, h, o)
      }
      if (aspectsMatch) {
        check(
          rects.every((r) => near(r.w, rects[0].w) && near(r.h, rects[0].h)),
          `matrix: ${c.width}x${c.height} ${short} fit, fill and stretch are the same (slide matches the canvas)`
        )
      }
    }
  }

  if (TAURI) {
    console.log('skip - web page on every canvas (needs a real page; not on quiet Tauri)')
  } else {
    // Web page on every canvas: its viewport is the canvas, the captured frame has the
    // canvas size on both outputs, and the media query layout follows the width.
    await setCanvas(ALL_CANVASES[0])
    const server = http.createServer((req, res) => {
      const file = req.url === '/canvas.html' ? 'canvas.html' : 'index.html'
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' })
      res.end(fs.readFileSync(path.join(root, 'fixtures/web', file)))
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const webUrl = `http://127.0.0.1:${server.address().port}/canvas.html`
    const webDecks = () => app.getWebDebug()
    const pageEval = (part, js) =>
      app.raw.evaluate(
        async ({ BrowserWindow }, [p, code]) => {
          const w = BrowserWindow.getAllWindows().find(
            (x) => !x.isDestroyed() && x.webContents.getURL().includes(p)
          )
          return w ? w.webContents.executeJavaScript(code) : null
        },
        [part, js]
      )
    try {
      let webDeck = null
      for (const c of canvases) {
        await setCanvas(c)
        const want = `${c.width}x${c.height}`
        // A fresh page per canvas: a page capture keeps the format it was opened with while
        // it lives, so the previous deck (its page and every capture of it) is removed first.
        if (webDeck) {
          await win.evaluate(([e, id]) => window.api.removeDeck(e, id), [eventId, webDeck.id])
          const end = Date.now() + FRAME_TIMEOUT
          while ((await webDecks())[webDeck.id]) {
            if (Date.now() > end) throw new Error('ASSERT: matrix: the old web page did not close')
            await sleep(100)
          }
        }
        webDeck = await win.evaluate(
          ([e, u]) => window.api.addWebDeck(e, u, 'Canvas page'),
          [eventId, webUrl]
        )
        // The page window follows the canvas: wait for it before capturing.
        const waitContentSize = async () => {
          const end = Date.now() + FRAME_TIMEOUT
          let size = null
          while (Date.now() < end) {
            size = (await webDecks())[webDeck.id]?.contentSize ?? null
            if (size && size[0] === c.width && size[1] === c.height) return size
            await sleep(150)
          }
          throw new Error(
            `ASSERT: matrix: web page window is ${JSON.stringify(size)}, wanted ${want}`
          )
        }
        const cs = await waitContentSize()
        check(true, `matrix: ${want} web page window is the canvas (${cs})`)
        const layout = c.width >= 2000 ? 'B' : 'A'
        const waitInner = async () => {
          const end = Date.now() + FRAME_TIMEOUT
          let got = null
          while (Date.now() < end) {
            got = await pageEval(
              'canvas.html',
              `[innerWidth, innerHeight, getComputedStyle(document.querySelector('.a')).display !== 'none' ? 'A' : 'B']`
            )
            if (got && got[0] === c.width && got[1] === c.height) return got
            await sleep(150)
          }
          throw new Error(
            `ASSERT: matrix: page reports ${JSON.stringify(got?.slice(0, 2))}, wanted ${want}`
          )
        }
        const inner = await waitInner()
        check(
          true,
          `matrix: ${want} web page reports innerWidth x innerHeight = the canvas (${JSON.stringify(
            inner.slice(0, 2)
          )})`
        )
        check(inner[2] === layout, `matrix: ${want} media query layout is ${layout} (${inner[2]})`)
        {
          // The ready gate: the outputs must have captured the new page once.
          const end = Date.now() + 30_000
          let st = null
          while (Date.now() < end) {
            st = (await webDecks())[webDeck.id]
            if (st?.status === 'ready') break
            await sleep(150)
          }
          check(st?.status === 'ready', `matrix: ${want} the web page is ready (${st?.status})`)
        }
        await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), webDeck.id)
        await waitForAnswer(
          win,
          (id) =>
            window.api.getSession().then((s) => s.state.shown?.deckId === id && !s.state.webHold),
          webDeck.id
        )
        const streamSize = async (title) =>
          windowJs(
            title,
            `(() => {
              const v = [...document.querySelectorAll('.stream-layer video')].pop()
              if (v && v.videoWidth) return [v.videoWidth, v.videoHeight]
              const c = [...document.querySelectorAll('.stream-layer canvas.stream-still')].pop()
              return c && c.width ? [c.width, c.height] : null
            })()`
          )
        const waitStreamSize = async (title, cv) => {
          const end = Date.now() + (real ? 60_000 : 20_000)
          let got = null
          while (Date.now() < end) {
            got = await streamSize(title)
            if (got && got[0] === cv.width && got[1] === cv.height) return got
            await sleep(150)
          }
          throw new Error(
            `ASSERT: matrix: ${title} stream is ${JSON.stringify(got)}, wanted ${cv.width}x${cv.height}`
          )
        }
        const hs = await waitStreamSize(HDMI_TITLE, c)
        const os = await waitStreamSize(OMT_TITLE, c)
        check(
          true,
          `matrix: ${want} captured frame is the canvas on HDMI and OMT (${JSON.stringify(
            hs
          )} / ${JSON.stringify(os)})`
        )
        const h = await windowState(HDMI_TITLE)
        const o = await windowState(OMT_TITLE)
        // The page's red half (layout A) or blue half (layout B) at a quarter and three quarters.
        const g = h.geom
        const framePts = [0.25, 0.75].map((f) => [
          ((g.stage.x + g.stage.w * f) * 1920) / h.window.w,
          ((g.stage.y + g.stage.h / 2) * 1080) / h.window.h
        ])
        const isA = (p) => p[0] > p[1] + 60 && p[0] > p[2] + 60
        const isB = (p) => p[2] > p[0] + 60 && p[2] > p[1] + 60
        const f = await HDMI.waitFrame(
          framePts,
          (px) => px.every((p) => (layout === 'A' ? isA(p) : isB(p))),
          `matrix: ${want} web page shows layout ${layout}`,
          FRAME_TIMEOUT
        )
        check(true, `matrix: ${want} web page shows layout ${layout} (${JSON.stringify(f.px)})`)
        const hp = cleanProblem(h)
        const op = cleanProblem(o)
        check(
          hp === null && op === null,
          `matrix: ${want} web outputs are clean, no cursor, controls or UI${
            hp ? ` (HDMI: ${hp})` : ''
          }${op ? ` (OMT: ${op})` : ''}`
        )
      }
    } finally {
      server.close()
      server.closeAllConnections?.()
    }
  }
  }

  // --- Off air ---
  await win.getByTestId('header-offair').click()
  const confirm = win.getByTestId('header-offair-confirm')
  await confirm.waitFor()
  await confirm.getByRole('button', { name: 'Take off air' }).click()
  await verifyStep('journey: Off air returns the output to STANDBY', {
    standby: true,
    black: false,
    tally: 'STANDBY'
  })

  failed = false
  console.log(
    `JOURNEY PASSED in ${((Date.now() - started) / 1000).toFixed(1)}s with ${
      real ? `real media from ${REAL_DIR}` : 'fixtures'
    }`
  )
} catch (e) {
  console.error(e)
} finally {
  await app.close().catch(() => {})
  fs.rmSync(userData, { recursive: true, force: true })
  if (failed) {
    console.error(`JOURNEY FAILED (output frames kept in ${frameDir})`)
    process.exit(1)
  }
  fs.rmSync(frameDir, { recursive: true, force: true })
}
