// Captures what the HDMI output shows for a 16:9 slide and a 4:3 slide (Fit letterbox) and writes
// both pictures to $OUTPUT_PIXELS_DIR/<backend>-<name>.png. Quiet mode only: the output window is
// off-screen. `e2e/output-compare.mjs` runs this on both backends and compares the pictures.
// Run: node e2e/output-pixels.mjs --backend=tauri|electron
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { getBackend, isQuietMode, launchApp } from './driver/index.mjs'
import { encodePng } from './driver/png.mjs'

if (!isQuietMode()) throw new Error('output-pixels runs quiet only (no real windows)')

const backend = getBackend()
const outDir =
  process.env.OUTPUT_PIXELS_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pixels-out-'))
fs.mkdirSync(outDir, { recursive: true })
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-pixels-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Four colour quadrants, a white 8 px frame on every edge and a black cross in the middle. */
function pattern(w, h) {
  const px = Buffer.alloc(w * h * 3)
  const quad = [
    [220, 40, 40],
    [40, 200, 60],
    [40, 80, 220],
    [230, 200, 40]
  ]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = quad[(y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1)]
      if (x < 8 || y < 8 || x >= w - 8 || y >= h - 8) c = [255, 255, 255]
      else if (Math.abs(x - w / 2) < 4 || Math.abs(y - h / 2) < 4) c = [0, 0, 0]
      px.set(c, (y * w + x) * 3)
    }
  }
  return encodePng(w, h, px, 3)
}

function seed() {
  const decks = {}
  for (const [key, w, h] of [
    ['wide', 1920, 1080],
    ['four3', 1440, 1080]
  ]) {
    const id = (decks[key] = crypto.randomUUID())
    const dir = path.join(tmp, 'decks', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '001.png'), pattern(w, h))
    fs.writeFileSync(
      path.join(dir, 'deck.json'),
      JSON.stringify({
        id,
        name: key,
        width: w,
        height: h,
        source: 'pdf',
        playback: 'images',
        slides: [{ file: '001.png', notes: '' }]
      })
    )
  }
  const event = { id: crypto.randomUUID(), name: 'Pixels', deckIds: Object.values(decks) }
  fs.writeFileSync(path.join(tmp, 'events.json'), JSON.stringify([event]))
  return { decks, event }
}

const { decks, event } = seed()
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: tmp,
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump.json'),
    PPT_ENGINE_FAKE: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: 'missing',
    PPT_KEY_HOOK_FAKE: '',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
const win = await app.firstWindow()
const dispatch = (a) => win.evaluate((x) => window.api.dispatch(x), a)
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}

try {
  await win.waitForSelector('.app')
  await win.evaluate((id) => window.api.selectEvent(id), event.id)
  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  await app.setFakeDisplays([
    { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: 515151,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width, y: b.y, width: 1920, height: 1080 }
    }
  ])
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))

  for (const name of ['wide', 'four3']) {
    await dispatch({ type: 'selectDeck', deckId: decks[name] })
    await sleep(300)
    let shot = null
    for (let i = 0; i < 80 && !shot; i++) {
      const f = await app.sampleWindowPixels('Bridgecast HDMI', [[960, 540]], 1920, 1080, {
        savePng: true
      })
      // the centre of the picture is the black cross: wait until the slide is drawn
      if (f?.png && f.px[0][0] < 20 && f.px[0][1] < 20 && f.px[0][2] < 20) shot = f
      else await sleep(250)
    }
    check(!!shot, `${backend}: the ${name} slide is on the output`)
    if (shot) fs.writeFileSync(path.join(outDir, `${backend}-${name}.png`), shot.png)
  }
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(tmp, { recursive: true, force: true })
}
if (failed) process.exit(1)
