// The show journey: imports PPT, PDF, video, image and KV, drives the show from the
// operator window, and after every step checks that both outputs (the HDMI window and
// the offscreen network renderer) show the right slide, with no cursor, video controls,
// sliders or operator UI on them.
//
// Run: npm run test:e2e:journey        (small fixtures, also in test:e2e:all / CI)
//      npm run test:e2e:real-media    (the owner's C:/bridgecast-test-media folder; also
//                                     BRIDGECAST_TEST_MEDIA=<folder>)
//
// Native PowerPoint playback is not part of the journey (manual Windows check): the
// PowerPoint deck plays as still images, and PPT_ENGINE_FAKE keeps the engine out.
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { check, frameTools, grid, isBlack, notBlack, sleep } from './frames.mjs'
import { selectOption, waitForOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REAL_DIR =
  process.env.BRIDGECAST_TEST_MEDIA ??
  (process.argv.includes('--real-media') ? 'C:/bridgecast-test-media' : null)
const real = REAL_DIR !== null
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

const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: frameDir,
    PPT_OMT_FAKE: '1',
    PPT_ENGINE_FAKE: '1',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})

let failed = true
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')

  const HDMI = frameTools({ app, title: HDMI_TITLE })
  const OMT = frameTools({ app, title: OMT_TITLE })
  const session = () => win.evaluate(() => window.api.getSession())
  const state = async () => (await session()).state
  const tallyText = async () => (await win.getByTestId('tally').textContent()).trim()
  /** A show key: focus leaves any control first (shortcuts are ignored in inputs/buttons). */
  const key = async (k) => {
    await win.evaluate(() => document.activeElement?.blur())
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
  const primary = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay()
    return { id: d.id, label: d.label, bounds: d.bounds }
  })
  const b = primary.bounds
  await app.evaluate((_e, list) => globalThis.__pptHdmiFakeDisplays(list), [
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
    await win.waitForFunction(() => window.api.getOmtStatus().then((s) => s.state === 'running'), null, {
      timeout: 15_000
    })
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
      centre: !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.output')
    }
  }

  /** pageState() of the window titled `title`, in main. */
  const windowState = (title) =>
    app.evaluate(
      async ({ BrowserWindow }, [t, src]) => {
        const w = BrowserWindow.getAllWindows().find(
          (x) => !x.isDestroyed() && x.getTitle() === t
        )
        return w ? w.webContents.executeJavaScript(src) : null
      },
      [title, `(${pageState.toString()})()`]
    )

  /** Runs `src` in a window titled `title`. */
  const windowJs = (title, src) =>
    app.evaluate(
      async ({ BrowserWindow }, [t, s]) => {
        const w = BrowserWindow.getAllWindows().find(
          (x) => !x.isDestroyed() && x.getTitle() === t
        )
        return w ? w.webContents.executeJavaScript(s) : null
      },
      [title, src]
    )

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
        if (!st) return false
        if (s.black || (s.shown === null && !kvOnAir)) return true
        if (kvOnAir) return !!st.top?.src?.startsWith('slide://kv/')
        // A vector PDF draws a canvas; a page that takes too long falls back to its PNG poster.
        if (vector)
          return (
            st.top?.kind === 'canvas' || !!st.top?.src?.startsWith(`slide://${s.shown?.deckId}/`)
          )
        return !!st.top?.src?.startsWith(`slide://${s.shown?.deckId}/`)
      }
      for (;;) {
        ;[hdmi, omt] = await Promise.all([windowState(HDMI_TITLE), windowState(OMT_TITLE)])
        if (right(hdmi) && right(omt)) break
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
              !!st.top?.src?.startsWith(`slide://${s.shown?.deckId}/`)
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
        hdmi.top?.src?.startsWith('slide://kv/'),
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
        hdmi.top?.src?.startsWith(`slide://${s.shown?.deckId}/`),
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
      const errors = await win.$$eval('[data-testid=import-error], .import-error', (els) =>
        els.map((e) => e.textContent)
      )
      if (errors.length) throw new Error(`ASSERT: an import failed: ${errors.join(' | ')}`)
      list = await win.evaluate((id) => window.api.listDecks(id), eventId)
      if (list.length === 4 && list.every((d) => d.slides.length > 0)) return list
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
    await win.waitForFunction(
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
    (await win.locator('aside.right .ptl').textContent()) === 'Preview',
    'journey: the Next panel is titled Preview while frozen'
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
