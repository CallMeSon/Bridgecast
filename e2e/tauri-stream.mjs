// The live picture of a web page or a slide show in the Tauri app: Freeze, HOLD, a take, a still
// page, a new size, a window that does not answer, a lost graphics context and what a layer leaves
// behind. The pictures come from this script instead of the capture, so it decides what arrives and
// when. Windows, Tauri only.
// Run: npm run test:e2e:tauri -- tauri-stream
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { encodeSolidPng, samplePngBuffer } from './driver/png.mjs'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-stream-'))
const OUTPUT_ID = 515151
const [WHITE, RED, GREEN, BLUE] = [
  [255, 255, 255],
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255]
]
// The middle and two far corners: a held picture has the full size of the live one.
const POINTS = [
  [960, 540],
  [60, 60],
  [1860, 1020]
]
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (await what()) return true
  }
  return false
}

const picture = path.join(userData, 'white.png')
fs.writeFileSync(picture, encodeSolidPng(1920, 1080, WHITE))
const slides = { id: randomUUID(), eventId: randomUUID() }
const slidesDir = path.join(userData, 'decks', slides.id)
fs.mkdirSync(slidesDir, { recursive: true })
for (const f of ['original.pptx', 'source.pptx']) fs.writeFileSync(path.join(slidesDir, f), 'v1')
fs.writeFileSync(path.join(slidesDir, '001.png'), encodeSolidPng(1920, 1080, RED))
fs.writeFileSync(
  path.join(slidesDir, 'deck.json'),
  JSON.stringify({
    id: slides.id,
    name: 'Slides',
    source: 'pptx',
    width: 1920,
    height: 1080,
    slides: [{ file: '001.png', notes: '' }],
    playback: 'native'
  })
)
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: slides.eventId, name: 'Slides', deckIds: [slides.id] }])
)

const app = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    PPT_ENGINE_FAKE: '1',
    PPT_OUTPUT_DUMP: path.join(userData, 'dump')
  }
})
await installConsoleGuard(app)
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const dispatch = (a) => page.evaluate((x) => window.api.dispatch(x), a)
  const state = async () => (await page.evaluate(() => window.api.getSession())).state
  const output = async () => {
    const f = await app.sampleWindowPixels('Bridgecast HDMI', POINTS, 1920, 1080)
    return f?.px.map((p) => p.slice(0, 3)) ?? null
  }
  const is = (px, c) => !!px && px.every((p) => p.every((v, i) => Math.abs(v - c[i]) < 40))
  const shows = (c) => until(async () => is(await output(), c))
  /** Every look at the output during `ms` finds `c` on all points. */
  const stays = async (c, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const px = await output()
      if (!is(px, c)) {
        console.log(`  saw ${JSON.stringify(px)}`)
        return false
      }
    }
    return true
  }

  await page.click('.newbtn')
  await page.fill('[data-testid=new-event-name]', 'Stream')
  await page.press('[data-testid=new-event-name]', 'Enter')
  await page.waitForSelector('.otab')
  // The tab is selected before the app has answered: wait until the session names the event.
  const session = async () => (await page.evaluate(() => window.api.getSession())).eventId
  await until(async () => (await session()) !== slides.eventId)
  const eventId = await session()
  await page.setInputFiles('[data-testid=file-input]', picture)
  const decks = () => page.evaluate((e) => window.api.listDecks(e), eventId)
  await until(async () => (await decks()).length === 1, 60_000)
  const [image] = await decks()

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
  // The event going on air sets the outputs to its own choice, so HDMI goes on after that.
  await dispatch({ type: 'selectDeck', deckId: image.id })
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  check(await shows(WHITE), 'the image deck is on the output')

  const web = await page.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u),
    [eventId, 'http://127.0.0.1:9/page']
  )
  const status = async () => (await app.getWebDebug())[web.id]?.status
  await until(async () => (await status()) === 'loading')
  await app.webFrame(web.id)
  await until(async () => (await status()) === 'ready')
  await app.feedStream(web.id)
  const send = (rgb, width = 640, height = 360) => app.feedStream(web.id, { rgb, width, height })
  const hdmi = (enabled) =>
    page.evaluate(
      ([e, id]) => window.api.setHdmi({ enabled: e, displayId: id }),
      [enabled, OUTPUT_ID]
    )
  /** Asks every page of the output: it can have a second one for a moment. */
  const inOutput = (ask) =>
    Promise.all(
      app.raw.context
        .pages()
        .filter((p) => p.url().includes('#/output') && !p.url().includes('role=omt'))
        .map(ask)
    )
  const stored = '.stream-layer[data-poster=true] > img[src*="001.png"]'
  const showsStored = async () => (await inOutput((p) => p.locator(stored).count())).includes(1)

  // The first frame is late: the slide on air stays until it is there.
  await dispatch({ type: 'selectDeck', deckId: web.id })
  check(await stays(WHITE, 1200), 'a take keeps the old slide until the first frame (no blank)')
  await send(RED)
  check(await shows(RED), 'the output shows the page')

  // Nothing moves on the page any more.
  await hdmi(false)
  await until(async () => !(await output()))
  await hdmi(true)
  check(await shows(RED), 'a window that opens on a still page gets its picture')

  await send(GREEN, 360, 640)
  const tall = async () => {
    const px = await output()
    return is(px?.slice(0, 1), GREEN) && !is(px.slice(1, 2), GREEN) && !is(px.slice(2), GREEN)
  }
  check(await until(tall), 'a picture of another size is shown whole, not stretched')
  await send(RED)
  check(await shows(RED), 'the old size is back')

  // The operator window is busy and answers for no picture.
  const busy = page.evaluate(() => {
    const end = Date.now() + 3000
    while (Date.now() < end);
  })
  let followed = 0
  const begin = Date.now()
  for (const colour of [GREEN, BLUE, RED, GREEN, BLUE]) {
    await send(colour)
    if (await until(async () => is(await output(), colour), 1000)) followed++
  }
  const took = Date.now() - begin
  check(followed === 5 && took < 3000, `a busy window holds up no other (${followed}, ${took} ms)`)
  await busy
  const monitor = async () => {
    const png = await page.locator('.screen .stream-layer canvas').first().screenshot()
    const s = samplePngBuffer(png, [[20, 20]], 40, 40)
    return s?.px.map((p) => p.slice(0, 3))
  }
  // As the capture of a real page does, which offers its newest picture again and again: one
  // that comes while the window still owes its answers is not kept for it.
  const offered = async () => {
    await send(BLUE)
    return is(await monitor(), BLUE)
  }
  check(await until(offered), 'then it shows the newest picture')

  // What a reset graphics driver does to a page.
  await inOutput((p) =>
    p.evaluate(() => {
      const gl = document.querySelector('.stream-layer canvas')?.getContext('webgl2')
      window.lost = gl?.getExtension('WEBGL_lose_context')
      window.lost?.loseContext()
    })
  )
  check(await until(showsStored), 'the stored picture stands in for a lost graphics context')
  await inOutput((p) => p.evaluate(() => window.lost?.restoreContext()))
  check(await shows(BLUE), 'the newest picture is drawn again after it')
  await send(RED)
  await shows(RED)

  await dispatch({ type: 'toggleFreeze' })
  await sleep(300)
  await send(GREEN)
  check(await stays(RED, 800), 'Freeze holds the picture at full size')
  await dispatch({ type: 'toggleFreeze' })
  check(await shows(GREEN), 'the page is live again after Freeze')

  await page.evaluate((id) => window.api.reloadWeb(id), web.id)
  check(await until(async () => (await state()).webHold), 'Reload of the page on air holds first')
  await send(BLUE)
  // The reloaded page reports ready.
  await app.webFrame(web.id)
  check(await stays(GREEN, 1500), 'HOLD keeps the last good frame')
  await dispatch({ type: 'resumeWeb' })
  check(await shows(BLUE), 'the page is back after Resume web')

  // An output that starts on Freeze or HOLD (as after a crash) has no held frame. The first one
  // of its new stream may be a loading page, so the page's picture stays until the operator goes on.
  await dispatch({ type: 'toggleFreeze' })
  await hdmi(false)
  await send(RED)
  await hdmi(true)
  check(
    await until(async () => (await app.feedStream(web.id)) > 1 && !!(await output())),
    'the new output asks for the page'
  )
  await sleep(2000)
  const held = await output()
  // The new output page shows the page's stored picture (black here), not the stream.
  check(await showsStored(), 'the frozen layer shows the stored picture')
  check(
    !is(held, RED),
    `a layer that starts frozen keeps the page's picture (${JSON.stringify(held)})`
  )
  await dispatch({ type: 'toggleFreeze' })
  check(await shows(RED), 'the page is live after unfreeze')

  await dispatch({ type: 'selectDeck', deckId: image.id })
  await shows(WHITE)
  const layers = await until(async () => (await app.feedStream(web.id)) === 0, 4000)
  check(layers, 'nothing shows the page after it leaves the screen')

  // Without WebGL the 2D canvas draws.
  await inOutput((p) =>
    p.evaluate(() => {
      const real = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, ...more) {
        return kind === 'webgl2' ? null : real.call(this, kind, ...more)
      }
    })
  )
  await dispatch({ type: 'selectDeck', deckId: web.id })
  check(await shows(RED), 'the output shows the page without WebGL')
  await dispatch({ type: 'selectDeck', deckId: image.id })
  await shows(WHITE)

  // PowerPoint: no window to capture yet, then one that gives pictures.
  const take = async (deckId, event) => {
    await page.evaluate((e) => window.api.selectEvent(e), event)
    await dispatch({ type: 'selectDeck', deckId })
  }
  await take(slides.id, slides.eventId)
  check(await shows(RED), 'a slide show that cannot be captured shows its slide')
  check(await stays(RED, 4000), 'the slide stays while there is no picture')
  await app.feedStream(slides.id, { rgb: [0, 0, 0], width: 640, height: 360 })
  check(await stays(RED, 4500), 'a black first picture does not replace the slide')
  const blue = () => app.feedStream(slides.id, { rgb: BLUE, width: 640, height: 360 })
  await blue()
  check(await shows(BLUE), 'a slide show that can be captured again is live by itself')
  await app.feedStream(slides.id, { lost: true })
  check(await shows(RED), 'a slide show whose capture ended shows its slide')
  await blue()
  await shows(BLUE)
  await dispatch({ type: 'toggleFreeze' })
  await app.feedStream(slides.id, { lost: true })
  check(await stays(BLUE, 4000), 'Freeze keeps the last picture when the capture ends')
  await dispatch({ type: 'toggleFreeze' })
  check(await shows(RED), 'its slide shows after Freeze')
  await blue()
  check(await shows(BLUE), 'and it is live again with its next picture')

  await take(image.id, eventId)
  check(await shows(WHITE), 'the image replaces the slide show')
  // Longer than a layer without a picture waits before it asks again.
  await sleep(4000)
  check((await app.feedStream(slides.id)) === 0, 'nothing asks for a slide show off the screen')
} finally {
  await app.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
