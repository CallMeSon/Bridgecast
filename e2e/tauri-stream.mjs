// The captured-page layer of the Tauri app (MJPEG frames): Freeze, HOLD, a take and the
// connections it leaves behind; for PowerPoint, the retry of a stream that fails. The frames come
// from this script instead of the capture, so it decides what arrives and when. Windows, Tauri only.
// Run: npm run test:e2e:tauri -- tauri-stream
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { encodeSolidPng } from './driver/png.mjs'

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

const clients = new Set()
let frame = null
const part = (res) => {
  res.write(`--f\r\nContent-Type: image/png\r\nContent-Length: ${frame.length}\r\n\r\n`)
  res.write(frame)
  res.write('\r\n')
}
/** Sends a new picture to every open stream. Chromium shows a part once the next one starts. */
const send = (colour) => {
  frame = encodeSolidPng(640, 360, colour)
  for (const res of clients) {
    part(res)
    part(res)
  }
}
/** Every address asked for at `/gone`, a stream that cannot be loaded. */
const gone = []
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/gone')) {
    gone.push(req.url)
    res.writeHead(404, { connection: 'close' })
    res.end()
    return
  }
  if (!req.url.startsWith('/stream')) {
    res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
    res.end('<!doctype html><title>Stream page</title>')
    return
  }
  res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=f' })
  clients.add(res)
  res.on('close', () => clients.delete(res))
  if (frame) {
    part(res)
    part(res)
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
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
    [eventId, `${base}/page`]
  )
  const status = async () => (await app.getWebDebug())[web.id]?.status
  await until(async () => (await status()) === 'loading')
  await app.webFrame(web.id)
  await until(async () => (await status()) === 'ready')
  await app.setStreamUrl(web.id, `${base}/stream`)

  // The first frame is late: the slide on air stays until it is there.
  await dispatch({ type: 'selectDeck', deckId: web.id })
  check(await stays(WHITE, 1200), 'a take keeps the old slide until the first frame (no blank)')
  send(RED)
  check(await shows(RED), 'the output shows the page')

  await dispatch({ type: 'toggleFreeze' })
  await sleep(300)
  send(GREEN)
  check(await stays(RED, 800), 'Freeze holds the picture at full size')
  await dispatch({ type: 'toggleFreeze' })
  check(await shows(GREEN), 'the page is live again after Freeze')

  await page.evaluate((id) => window.api.reloadWeb(id), web.id)
  check(await until(async () => (await state()).webHold), 'Reload of the page on air holds first')
  send(BLUE)
  // The reloaded page reports ready, which used to ask for the stream again.
  await app.webFrame(web.id)
  check(await stays(GREEN, 1500), 'HOLD keeps the last good frame')
  await dispatch({ type: 'resumeWeb' })
  check(await shows(BLUE), 'the page is back after Resume web')

  // An output that starts on Freeze or HOLD (as after a crash) has no held frame. The first one
  // of its new stream may be a loading page, so the page's picture stays until the operator goes on.
  await dispatch({ type: 'toggleFreeze' })
  const hdmi = (enabled) =>
    page.evaluate(
      ([e, id]) => window.api.setHdmi({ enabled: e, displayId: id }),
      [enabled, OUTPUT_ID]
    )
  await hdmi(false)
  send(RED)
  await hdmi(true)
  check(
    await until(async () => clients.size > 0 && !!(await output())),
    'the new output asks again'
  )
  await sleep(2000)
  const held = await output()
  // The new output page shows the page's stored picture (black here), not the stream.
  const posters = app.raw.context
    .pages()
    .filter((p) => p.url().includes('#/output') && !p.url().includes('role=omt'))
    .map((p) => p.locator('.stream-layer[data-poster=true] > img[src*="001.png"]').count())
  check((await Promise.all(posters)).includes(1), 'the frozen layer shows the stored picture')
  check(
    !is(held, RED),
    `a layer that starts frozen keeps the page's picture (${JSON.stringify(held)})`
  )
  await dispatch({ type: 'toggleFreeze' })
  check(await shows(RED), 'the page is live after unfreeze')

  await dispatch({ type: 'selectDeck', deckId: image.id })
  await shows(WHITE)
  check(
    await until(async () => clients.size === 0, 4000),
    `no stream connection is left after the page leaves the screen (${clients.size})`
  )

  // PowerPoint: no capture yet, then a stream that cannot be loaded, then one that works.
  const take = async (deckId, event) => {
    await page.evaluate((e) => window.api.selectEvent(e), event)
    await dispatch({ type: 'selectDeck', deckId })
  }
  await take(slides.id, slides.eventId)
  check(await shows(RED), 'a slide show that cannot be captured shows its slide')
  await app.setStreamUrl(slides.id, `${base}/gone`)
  // Two windows show it: a third request is one that came after an error.
  check(await until(() => gone.length > 2, 12_000), 'the stream is asked for again')
  check(
    gone.every((u) => gone.filter((v) => v === u).length <= 2),
    `each window asks at a new address every time (${gone})`
  )
  check(await stays(RED, 1000), 'the slide stays while the stream cannot be loaded')
  frame = encodeSolidPng(640, 360, BLUE)
  await app.setStreamUrl(slides.id, `${base}/stream`)
  check(await shows(BLUE), 'a slide show that can be captured again is live by itself')

  await take(image.id, eventId)
  check(await shows(WHITE), 'the image replaces the slide show')
  await app.setStreamUrl(slides.id, `${base}/gone`)
  const before = gone.length
  await take(slides.id, slides.eventId)
  check(await until(() => gone.length > before + 1), 'both windows ask for the stream')
  await take(image.id, eventId)
  check(await shows(WHITE), 'the image replaces the slide show that has no stream')
  const left = gone.length
  await sleep(4000)
  check(gone.length === left, 'nothing is asked for once the slide show left the screen')
} finally {
  await app.close()
  server.closeAllConnections()
  server.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
