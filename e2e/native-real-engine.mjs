// Windows only: the REAL PowerPoint engine (ppt-bridge.exe) behind the output, on both apps.
// Run: node e2e/native-real-engine.mjs [--backend=tauri] --show-windows
// Needs PowerPoint, and no other PowerPoint running (the kill step ends it). PowerPoint opens
// windows (parked off every display) and may flash a splash: run it only when the owner agreed.
// The fake output display sits to the RIGHT of every real display, never on the owner's screen.
// On Tauri the real engine is off under test unless PPT_ENGINE_REAL=1, which this suite sets.
//
// Covered: import as Native, engine ready, take, the output shows the live picture (never black),
// click steps, Black and back, PowerPoint killed while live (the slide's picture stays, the show
// comes back, never black), and on Tauri the level PowerPoint's session gets (deck x master, at
// most 100%, muted by Mute and Black, put back when the deck leaves air).
// NOT covered here: the sound itself (docs/test-checklist.md "Putar PPT asli"), Edit in PowerPoint.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp, skipIfQuiet } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { decodePng } from './driver/png.mjs'

skipIfQuiet('native-real-engine opens a real PowerPoint slide show')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const HDMI_TITLE = 'Bridgecast HDMI'
const PROBE_ID = 515151
const tauri = getBackend() === 'tauri'
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}
const pptRunning = () =>
  execSync('tasklist /FI "IMAGENAME eq POWERPNT.EXE" /NH').toString().includes('POWERPNT.EXE')
if (process.platform !== 'win32') {
  console.log('Windows only.')
  process.exit(2)
}
if (pptRunning()) {
  console.log(
    'A PowerPoint is already running. Close it first; this suite would share (and kill) it.'
  )
  process.exit(2)
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-real-engine-'))
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'dump-')),
    PPT_ENGINE_REAL: '1',
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()
win.on('pageerror', (e) => console.log('PAGEERROR', String(e)))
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
const LAYERS_JS = `[...document.querySelectorAll('[data-state]')].map((l) => ({
  state: l.dataset.state, kind: l.dataset.kind || null,
  stream: !!l.querySelector('[data-source="desktop"]'),
  poster: !!l.querySelector('[data-source="desktop"][data-poster]') }))`
/** The HDMI window: its layers and the brightest channel over a few pixels. */
const hdmi = async () => {
  const f = await app.sampleWindowPixels(
    HDMI_TITLE,
    [
      [20, 20],
      [50, 50],
      [80, 80],
      [20, 80]
    ],
    100,
    100
  )
  if (!f) return null
  const layers = (await app.evalInWindow(HDMI_TITLE, LAYERS_JS)) ?? []
  return { bright: Math.max(...f.px.flat()), layers }
}
const topLayer = (h) => h?.layers[h.layers.length - 1]
const sound = () => app.getPowerPoint()
const soundIs = (pred, what) => until(sound, (s) => s.real && pred(s), what, 10000)

try {
  const ev = await api(() => window.api.createEvent('Native real'))
  await api((e) => window.api.selectEvent(e), ev.id)
  await api(
    ([e, i, p]) => window.api.importDecks(e, [{ id: i, path: p }]),
    [ev.id, crypto.randomUUID(), path.join(root, 'fixtures', 'sample-anim.pptx')]
  )
  const [deck] = await until(
    () => api((e) => window.api.listDecks(e), ev.id),
    (d) => d.length >= 1,
    'import',
    240000
  )
  check(deck.playback === 'native', 'the animated deck imports as Native')

  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  await app.setFakeDisplays([
    { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    {
      id: PROBE_ID,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width + 200, y: b.y, width: 960, height: 540 }
    }
  ])
  await api((id) => window.api.setHdmi({ enabled: true, displayId: id }), PROBE_ID)
  await until(
    () => api(() => window.api.getHdmiStatus()),
    (s) => s.state === 'showing',
    'HDMI',
    20000
  )

  // ---- take: the engine opens PowerPoint, the output shows its picture
  // The library points the program at the first deck, so its slide show opens by itself. Taking
  // it before that finishes plays images first and resumes with every click built (so the first
  // Next leaves the slide); an operator takes a deck that is ready.
  await until(status, (s) => s.decks[deck.id] === 'ready', 'engine ready', 120000)
  await dispatch({ type: 'selectDeck', deckId: deck.id })
  let st = await state()
  check(st.shown?.playback === 'native' && st.shown.index === 0, 'take puts the native deck live')
  const live = await until(
    hdmi,
    (h) => h && topLayer(h)?.stream && h.bright > 60 && !(tauri && topLayer(h)?.poster),
    'the output shows the live picture',
    30000
  )
  check(!!live, 'the output shows the live PowerPoint picture, not black')

  // The live picture must match the slide's own picture (the PNG the output falls back to):
  // no bar on a side, no grey strip on top, no offset. Compared at 96 x 54 samples.
  const shot = await app.sampleWindowPixels(HDMI_TITLE, [[1, 1]], 2, 2, { savePng: true })
  const slidePng = decodePng(fs.readFileSync(path.join(userData, 'decks', deck.id, '001.png')))
  const shotPng = decodePng(shot.png)
  let sum = 0
  let edge = 0
  const cols = 96
  const rows = 54
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const at = (img) => {
        const x = Math.min(img.width - 1, Math.floor(((i + 0.5) * img.width) / cols))
        const y = Math.min(img.height - 1, Math.floor(((j + 0.5) * img.height) / rows))
        return img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)
      }
      const a = at(slidePng)
      const c = at(shotPng)
      const d = Math.max(Math.abs(a[0] - c[0]), Math.abs(a[1] - c[1]), Math.abs(a[2] - c[2]))
      sum += d
      if ((i < 2 || i >= cols - 2 || j < 2) && d > 60) edge++
    }
  }
  check(
    sum / (cols * rows) < 12,
    `the live picture matches the slide picture (mean ${(sum / (cols * rows)).toFixed(1)})`
  )
  check(edge === 0, `no bar or strip on the left, right or top edge (${edge} samples off)`)

  // ---- click steps
  const steps = []
  for (let i = 0; i < 4; i++) {
    st = await dispatch({ type: 'next' })
    await sleep(1200)
    steps.push(`${st.shown.index}:${st.shown.step ?? 0}`)
  }
  check(steps.join(',') === '0:1,0:2,0:3,1:0', `Next walks the click steps (${steps.join(',')})`)
  if (steps.join(',') !== '0:1,0:2,0:3,1:0' && tauri)
    console.log('engine state:', JSON.stringify(await app.getPowerPoint()))

  // ---- sound: the level PowerPoint's session gets
  if (tauri) {
    let s = await soundIs((x) => x.sound, 'the level is set while the native deck is on air')
    check(
      s.sound.volume === 1 && s.sound.muted === false,
      `deck 100% x master 100% (${JSON.stringify(s.sound)})`
    )
    check(s.lastSoundReply?.ok === true, 'the helper answered the level command')
    await api(() => window.api.patchAudio({ masterVolume: 50 }))
    s = await soundIs((x) => x.sound?.volume === 0.5, 'master 50%')
    await api(
      (a) => window.api.setDeckAudio(a[0], a[1], { volume: 80, muted: false }),
      [ev.id, deck.id]
    )
    s = await soundIs((x) => Math.abs(x.sound?.volume - 0.4) < 1e-9, 'deck 80% x master 50%')
    check(true, 'the level is deck times master (0.4)')
    await api(
      (a) => window.api.setDeckAudio(a[0], a[1], { volume: 400, muted: false }),
      [ev.id, deck.id]
    )
    await api(() => window.api.patchAudio({ masterVolume: 100 }))
    s = await soundIs((x) => x.sound?.volume === 1, 'boost is capped')
    check(s.sound.volume === 1, 'a boosted deck never goes above 100% of the session')
    await api(() => window.api.patchAudio({ muted: true }))
    s = await soundIs((x) => x.sound?.muted === true, 'master Mute')
    check(s.sound.muted, 'master Mute mutes the session')
    await api(() => window.api.patchAudio({ muted: false }))
    await soundIs((x) => x.sound?.muted === false, 'master unmuted')
    await dispatch({ type: 'toggleBlack' })
    s = await soundIs((x) => x.sound?.muted === true, 'Black mutes')
    check(s.sound.muted, 'Black mutes the session')
    await dispatch({ type: 'toggleBlack' })
    await soundIs((x) => x.sound?.muted === false, 'Black off unmutes')
    await api(
      (a) => window.api.setDeckAudio(a[0], a[1], { volume: 100, muted: false }),
      [ev.id, deck.id]
    )
  }

  // ---- Black and back
  await dispatch({ type: 'toggleBlack' })
  const black = await until(hdmi, (h) => h && h.bright < 10, 'Black on air', 8000).catch(() => null)
  check(!!black, 'Black puts a black frame on air')
  await dispatch({ type: 'toggleBlack' })
  await until(hdmi, (h) => h && h.bright > 60, 'Black off', 8000)
  check(true, 'Black off returns the slide')

  // ---- PowerPoint killed while live: the picture never goes black or to the desktop
  execSync('taskkill /F /IM POWERPNT.EXE')
  const t0 = Date.now()
  let dark = 0
  let sawImages = false
  let backNative = false
  while (Date.now() - t0 < 60000) {
    const s2 = await state()
    const ss = await status()
    if (s2.shown?.playback === 'images') sawImages = true
    const h = await hdmi()
    if (h && h.bright < 10) dark++
    if (sawImages && s2.shown?.playback === 'native' && ss.decks[deck.id] === 'ready') {
      const hh = await hdmi()
      if (hh && topLayer(hh)?.stream && hh.bright > 60) {
        backNative = true
        break
      }
    }
    await sleep(150)
  }
  check(sawImages, 'killing PowerPoint falls back to the PNG slide')
  check(backNative, `the slide show returns to native (${Date.now() - t0} ms)`)
  check(dark === 0, `the output never went black while PowerPoint was down (${dark} dark samples)`)

  // ---- the deck leaves air: PowerPoint's own level is put back
  if (tauri) {
    await dispatch({ type: 'offAir' })
    const s = await soundIs((x) => x.sound === null, 'Off air puts the level back')
    check(s.lastSoundReply?.ok === true, "Off air puts PowerPoint's own level back (restoreVolume)")
  }
} catch (e) {
  failed++
  console.log('FAIL - exception:', e.message)
} finally {
  await app.close().catch(() => {})
  await sleep(1500)
  if (pptRunning()) {
    try {
      execSync('taskkill /F /IM POWERPNT.EXE', { stdio: 'ignore' })
    } catch {
      // nothing left to stop
    }
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
