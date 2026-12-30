// Native PowerPoint playback in the Tauri app driven by our own `ppt-player-host` helper
// (`BRIDGECAST_PPT_PLAYER=1`, Windows, Tauri only).
// Step 6b order step 2: picture checks (take, Next through animation, Back, jump, last slide hold,
// Freeze, Black) and two output PNGs saved when `PPT_PLAYER_SCREENSHOTS_DIR` is set.
// Run: node e2e/tauri-player.mjs --backend=tauri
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

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-player-'))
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

// Fake-import `fixtures/sample-anim.pptx` as a native deck (real `.pptx` + magenta fallback PNGs).
const anim = { id: randomUUID(), eventId: randomUUID() }
const animDir = path.join(userData, 'decks', anim.id)
fs.mkdirSync(animDir, { recursive: true })
const animSrc = path.join(root, 'fixtures/sample-anim.pptx')
fs.copyFileSync(animSrc, path.join(animDir, 'original.pptx'))
fs.copyFileSync(animSrc, path.join(animDir, 'source.pptx'))
const fallbackPng = encodeSolidPng(1920, 1080, FALLBACK_MAGENTA)
const animSlides = [
  { file: '001.png', notes: '', clicks: 3 },
  { file: '002.png', notes: '', clicks: 1 },
  { file: '003.png', notes: '', clicks: 0 },
  { file: '004.png', notes: '', clicks: 0, hidden: true },
  { file: '005.png', notes: '', clicks: 0 },
  { file: '006.png', notes: '', clicks: 0 }
]
for (const s of animSlides) fs.writeFileSync(path.join(animDir, s.file), fallbackPng)
fs.writeFileSync(
  path.join(animDir, 'deck.json'),
  JSON.stringify({
    id: anim.id,
    name: 'Sample Anim',
    source: 'pptx',
    playback: 'native',
    width: 1920,
    height: 1080,
    slides: animSlides
  })
)
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: anim.eventId, name: 'Player', deckIds: [anim.id] }])
)

const app = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    BRIDGECAST_PPT_PLAYER: '1',
    BRIDGECAST_NATIVE_ROOT: root,
    PPT_OUTPUT_DUMP: path.join(userData, 'dump')
  }
})
await installConsoleGuard(app)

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

  await dispatch({ type: 'selectDeck', deckId: anim.id })
  await page.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)

  const ready = await until(async () => (await showStatus())?.decks?.[anim.id] === 'ready', 20_000)
  check(!!ready, 'ppt-player-host opens sample-anim deck to ready')
  const liveNative = await until(async () => (await state()).shown?.playback === 'native', 10_000)
  check(!!liveNative, 'shown slide enters native playback')

  // Reset cleanly to slide 1 step 0 (resumeNative lands on the last click of slide 1 if take raced open).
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

  // 2. Next through an animation changes the output picture (Slide 1 click 1: Appear).
  await dispatch({ type: 'next' })
  let animStepDiff = 0
  const slide1Step1 = await until(async () => {
    const png = await hdmiPng()
    if (!isLiveSlide(png)) return null
    animStepDiff = diffFraction(slide1Out, png)
    return animStepDiff > 0.001 ? png : null
  }, 10_000)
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

  // 4. Last slide holds on Next (never black, picture unchanged).
  await dispatch({ type: 'next' })
  await sleep(600)
  const afterLastNext = await hdmiPng()
  const lastHoldDiff = afterLastNext && lastSlideOut ? diffFraction(lastSlideOut, afterLastNext) : 1
  check(
    isLiveSlide(afterLastNext) && lastHoldDiff < 0.005,
    'Next past the last slide holds its picture without going black',
    `diff=${(lastHoldDiff * 100).toFixed(3)}%`
  )

  // 5. Freeze holds the picture while the live video deck keeps going underneath, then unfreeze shows live video.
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

  // 6. Black covers the output, and Black off brings the live slide back.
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
} catch (e) {
  console.log('FAIL - exception:', e?.stack ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

process.exit(failed ? 1 : 0)
