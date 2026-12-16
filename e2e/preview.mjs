// End-to-end checks of the Preview switch (F-049) in real Electron, in quiet mode.
// Run: npm run test:e2e:preview   (builds first)
//
// The library is seeded on disk: an image deck, a native deck on the FakeEngine, a video deck,
// a web deck whose page never loads, and a deck with a slide that cannot be decoded. A simulated
// second display and the fake OMT sender give two real output windows to read pixels from.
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { launchElectron } from './launch.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmpDirs = []
const mkTmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
function check(cond, msg, detail = '') {
  if (!cond) throw new Error(`ASSERT: ${msg} ${detail}`)
  console.log(`ok - ${msg}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, pred, what, timeout = 12_000) {
  const end = Date.now() + timeout
  let v = null
  while (Date.now() < end) {
    v = await fn()
    if (pred(v)) return v
    await sleep(100)
  }
  throw new Error(`ASSERT: ${what} (last: ${JSON.stringify(v)})`)
}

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
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))),
    chunk('IEND', Buffer.alloc(0))
  ])
}
const RED = [220, 40, 40]
const GREEN = [40, 200, 60]
const BLUE = [40, 80, 220]
const colors = [RED, GREEN, BLUE]
const near = (px, c) => !!px && px.every((v, i) => Math.abs(v - c[i]) < 40)

function seed(userData) {
  const ids = {}
  const mk = (key, name, meta, slides, files = {}) => {
    const id = (ids[key] = crypto.randomUUID())
    const dir = path.join(userData, 'decks', id)
    fs.mkdirSync(dir, { recursive: true })
    slides.forEach((s, i) => fs.writeFileSync(path.join(dir, s.file), png(colors[i % 3])))
    for (const [f, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), data)
    fs.writeFileSync(
      path.join(dir, 'deck.json'),
      JSON.stringify({ id, name, width: 1920, height: 1080, slides, ...meta })
    )
  }
  const slide = (n, extra = {}) => ({ file: `00${n}.png`, notes: '', ...extra })
  mk('alpha', 'Alpha', { source: 'pdf', playback: 'images' }, [
    slide(1),
    slide(2, { notes: 'Alpha two' }),
    slide(3, { notes: 'Alpha three' })
  ])
  mk(
    'native',
    'Native',
    { source: 'pptx', playback: 'native' },
    [slide(1, { clicks: 3 }), slide(2)],
    { 'original.pptx': 'v1', 'source.pptx': 'v1' }
  )
  mk('clip', 'Clip', { source: 'folder' }, [slide(1, { video: '001.mp4', duration: 75 })], {
    '001.mp4': fs.readFileSync(path.join(root, 'fixtures/journey/clip.mp4'))
  })
  mk('web', 'Lobby', { source: 'web', web: { url: 'http://127.0.0.1:9/' } }, [slide(1)])
  mk('broken', 'Broken', { source: 'pdf', playback: 'images' }, [slide(1)])
  fs.writeFileSync(path.join(userData, 'decks', ids.broken, '001.png'), 'not a picture')
  const event = {
    id: crypto.randomUUID(),
    name: 'Preview Event',
    deckIds: [ids.alpha, ids.native, ids.clip, ids.web, ids.broken],
    sections: [{ id: crypto.randomUUID(), name: 'Part 2', at: 2 }]
  }
  const other = { id: crypto.randomUUID(), name: 'Other Event', deckIds: [] }
  fs.writeFileSync(path.join(userData, 'events.json'), JSON.stringify([event, other]))
  return { ids, event, other }
}

const userData = mkTmp('ppt-share-preview-')
const fx = seed(userData)
const { ids } = fx
const app = await launchElectron({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: path.join(mkTmp('ppt-share-preview-dump-'), 'dump.json'),
    PPT_ENGINE_FAKE: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: 'missing',
    PPT_KEY_HOOK_FAKE: '',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))

const program = () => win.evaluate(async () => (await window.api.getSession()).state)
const dispatch = (a) => win.evaluate((x) => window.api.dispatch(x), a)
const waitProgram = (pred, what) => until(program, pred, what)
/** Centre pixel of an output window. */
const pixel = (title) =>
  app.evaluate(async ({ BrowserWindow }, t) => {
    const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.getTitle() === t)
    if (!w) return null
    const img = await w.webContents.capturePage()
    const { width, height } = img.getSize()
    if (!width || !height) return null
    const bmp = img.toBitmap() // BGRA
    const i = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
    return [bmp[i + 2], bmp[i + 1], bmp[i]]
  }, title)
const hdmi = () => pixel('Bridgecast HDMI')
const omt = () => pixel('Bridgecast OMT')
const inHdmi = (js) =>
  app.evaluate(
    async ({ BrowserWindow }, code) => {
      const w = BrowserWindow.getAllWindows().find(
        (x) => !x.isDestroyed() && x.getTitle() === 'Bridgecast HDMI'
      )
      return w ? w.webContents.executeJavaScript(code) : null
    },
    js
  )
const picture = () =>
  win.evaluate(() => {
    const p = document.querySelector('[data-testid=preview-picture]')
    if (!p) return null
    return {
      file: p.dataset.file,
      deck: document.querySelector('.program .ptitle .nm')?.textContent,
      videos: p.querySelectorAll('video').length,
      streams: p.querySelectorAll('.stream-layer').length
    }
  })
const waitPicture = (deck, file, what) =>
  until(picture, (p) => p?.deck === deck && p.file === file, what)
const deckRow = (name) => win.locator('.deck', { hasText: name })
const mode = (name) =>
  win.getByTestId('preview-switch').getByRole('radio', { name, exact: true }).click()
const key = async (k) => {
  await win.keyboard.press(k)
  await sleep(250)
}
const putLive = () => win.getByTestId('put-live')
/** Outline drawn over a picture: its ::after border. */
const outline = (selector) =>
  win
    .locator(selector)
    .first()
    .evaluate((e) => {
      const s = getComputedStyle(e, '::after')
      return `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor} ${s.borderTopLeftRadius}`
    })

try {
  await win.waitForSelector('.app')
  await deckRow('Alpha').waitFor()

  const prim = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay()
    return { id: d.id, bounds: d.bounds }
  })
  const b = prim.bounds
  await app.evaluate(
    (_e, l) => globalThis.__pptHdmiFakeDisplays(l),
    [
      { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
      {
        id: 515151,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
      }
    ]
  )
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))

  // ---- Live is the start
  const sw = win.getByTestId('preview-switch')
  check(
    await win.evaluate(
      () => document.querySelector('aside.left > :first-child')?.matches('.decks-switch') === true
    ),
    'the switch is the first row of the Decks panel'
  )
  check(
    (await sw.getByRole('radio', { name: 'Live', exact: true }).getAttribute('aria-checked')) ===
      'true',
    'a fresh start has Live selected'
  )

  await deckRow('Alpha').click()
  await dispatch({ type: 'goto', index: 1 })
  let st = await waitProgram((s) => s.shown?.index === 1, 'Alpha slide 2 is on air')
  const take0 = st.take
  await until(hdmi, (p) => near(p, GREEN), 'HDMI shows Alpha slide 2', 20_000)
  await until(omt, (p) => near(p, GREEN), 'OMT shows Alpha slide 2', 20_000)

  // Every frame both output windows show while Preview is used, sampled until `stop`.
  const watching = { on: true, frames: 0, bad: [] }
  const watcher = (async () => {
    while (watching.on) {
      const [h, o] = [await hdmi(), await omt()]
      watching.frames++
      if (!near(h, GREEN) || !near(o, GREEN)) watching.bad.push({ h, o })
      await sleep(120)
    }
  })().catch((e) => void watching.bad.push({ error: String(e) }))

  // ---- entering
  await mode('Preview')
  await waitPicture('Alpha', '002.png', 'Preview starts at the slide on air')
  check(
    (await win.getByTestId('preview-chip').textContent()).includes('PREVIEW') &&
      (await win.locator('.program .ptitle .sub').textContent()).trim() === '/ Preview',
    'Preview titles the main panel Preview and shows the slide on air'
  )
  const info = win.locator('aside.up-next-panel')
  await info.locator('[data-testid=live-picture]').waitFor()
  check(
    (await info.getByRole('button', { name: 'Prev', exact: true }).count()) === 1 &&
      (await info.getByRole('button', { name: 'Next', exact: true }).count()) === 1,
    'Info shows the audience picture with Prev and Next'
  )
  check(
    (await win.getByTestId('preview-notice').textContent()).includes('slide 2') &&
      (await win.getByTestId('preview-notice').getByRole('button').count()) === 1,
    'the notice names what the audience sees and has Back to Live and no close button'
  )
  check(
    (await putLive().textContent()) === 'On air' && (await putLive().isDisabled()),
    'on the slide that is on air Put live reads On air and is disabled'
  )

  const liveOutline = await outline('[data-testid=live-picture]')
  check(
    liveOutline.startsWith('2px solid') && !liveOutline.endsWith(' 0px'),
    'the audience picture in Info has the rounded live outline',
    liveOutline
  )
  check(
    (await outline('[data-testid=preview-picture]')).startsWith('2px solid'),
    'when the live slide is also the previewed slide its outline is solid'
  )

  // ---- clicks move the preview
  await win.locator('.th[data-file="003.png"]').click()
  await waitPicture('Alpha', '003.png', 'a strip click moves the preview')
  check(
    (await win.locator('.th[data-file="003.png"]').getAttribute('data-role')) === 'preview',
    'the previewed slide carries the PREVIEW mark in the strip'
  )
  check(
    (await win.locator('.th[data-file="002.png"]').getAttribute('data-role')) === 'live',
    'the slide on air keeps its LIVE mark in the strip'
  )
  check((await win.locator('.th[data-role="next"]').count()) === 0, 'the strip has no NEXT mark')
  check(
    (await outline('[data-testid=preview-picture]')).startsWith('2px dashed') &&
      (await outline('.th[data-role="preview"] .im')).startsWith('2px dashed') &&
      (await outline('[data-testid=live-picture]')) === liveOutline,
    'a previewed slide that is not on air has the dashed outline, in the panel and the strip'
  )

  // ---- keys
  await win.locator('.th[data-file="001.png"]').click()
  await waitPicture('Alpha', '001.png', 'strip back to slide 1')
  await win.evaluate(() => document.activeElement?.blur())
  await key('Space')
  await waitPicture('Alpha', '002.png', 'Space moves the preview')
  await key('ArrowRight')
  await waitPicture('Alpha', '003.png', 'ArrowRight moves the preview')
  await key('ArrowLeft')
  await waitPicture('Alpha', '002.png', 'ArrowLeft moves the preview back')
  await key('d')
  await waitPicture('Native', '001.png', 'D moves the preview to the next deck')
  check(
    (await win.getByTestId('preview-note').textContent()) === "Animations don't play here.",
    'an animated PowerPoint slide is a picture with "Animations don\'t play here."'
  )
  await key('n')
  await waitPicture('Clip', '001.png', 'N moves the preview to the next section')
  st = await program()
  check(
    st.take === take0 && st.shown.deckId === ids.alpha && st.shown.index === 1,
    'Space, arrows, D and N move the preview and not the show'
  )

  // ---- deck types start nothing
  let p = await picture()
  check(
    p.videos === 0 && (await win.getByTestId('preview-note').textContent()).startsWith('Video, 1:15'),
    'a previewed video slide is its poster with the duration and no <video> element'
  )
  await deckRow('Lobby').click()
  await waitPicture('Lobby', '001.png', 'a deck click previews that deck')
  p = await picture()
  check(
    p.streams === 0 &&
      (await win.getByTestId('preview-note').textContent()) ===
        'Snapshot. Use Prepare to work in the page.',
    'a previewed web deck is its snapshot and opens no capture'
  )
  check(
    (await putLive().textContent()) === 'Web page not ready' && (await putLive().isDisabled()),
    'Put live is disabled for a web page that is not ready'
  )
  check(
    await deckRow('Lobby').evaluate((e) => e.classList.contains('preview')),
    'the previewed deck row has the selected style'
  )
  check(
    await deckRow('Alpha').evaluate((e) => e.classList.contains('live')),
    'the live deck row stays live'
  )
  check(
    await win.evaluate(() => {
      // Resolve the tokens on the rows themselves, without their background transition.
      const look = (sel, token) => {
        const row = document.querySelector(sel)
        const probe = row.appendChild(document.createElement('i'))
        probe.style.background = `var(${token})`
        const want = getComputedStyle(probe).backgroundColor
        probe.remove()
        row.style.transition = 'none'
        const got = getComputedStyle(row).backgroundColor
        row.style.transition = ''
        return got === want
      }
      return (
        (look('.deck.preview', '--color-bg-tertiary') ||
          look('.deck.preview', '--color-bg-quaternary')) &&
        look('.deck.live', '--accent-soft')
      )
    }),
    'the previewed deck row is neutral and the live deck row keeps the accent'
  )
  await deckRow('Broken').click()
  await win.getByText("This slide can't be shown here.").waitFor()
  check(
    (await win.getByRole('button', { name: 'Try again' }).count()) === 1,
    'a slide that cannot be drawn says so and offers Try again'
  )
  const opens = () => app.evaluate(() => JSON.stringify(globalThis.__pptEngine.opens))
  const opensBefore = await opens()
  await deckRow('Native').click()
  await waitPicture('Native', '001.png', 'the native deck is previewed')
  await win.locator('.th[data-file="002.png"]').click()
  await waitPicture('Native', '002.png', 'an animated deck is browsed')
  await sleep(1500)
  check(
    (await opens()) === opensBefore,
    'previewing an animated PowerPoint deck opens nothing in the slide show engine'
  )

  // ---- notes follow the preview
  await deckRow('Alpha').click()
  await win.locator('.th[data-file="003.png"]').click()
  await waitPicture('Alpha', '003.png', 'Alpha slide 3 is previewed')
  await win.locator('.dv-tab', { hasText: 'Notes' }).click()
  await win.getByText('Alpha three').waitFor()
  check(true, 'Notes shows the notes of the previewed slide')

  watching.on = false
  await watcher
  st = await program()
  check(st.take === take0, 'the take counter did not change while browsing')
  check(
    watching.frames > 5 && watching.bad.length === 0,
    'HDMI and OMT showed the live slide in every sampled frame while decks were browsed',
    JSON.stringify({ samples: watching.frames, bad: watching.bad.slice(0, 3) })
  )

  // ---- the show's own controls
  await win.evaluate(() => document.activeElement?.blur())
  await key('PageDown')
  st = await waitProgram((s) => s.shown?.index === 2, 'PageDown advances the show')
  check(st.take === take0 + 1, 'PageDown advances the show once')
  await waitPicture('Alpha', '003.png', 'PageDown leaves the preview where it was')
  check(true, 'PageDown does not move the preview')
  await key('PageUp')
  await waitProgram((s) => s.shown?.index === 1, 'PageUp takes the show back')
  await info.getByRole('button', { name: 'Next', exact: true }).click()
  await waitProgram((s) => s.shown?.index === 2, 'Next in Info advances the show')
  await waitPicture('Alpha', '003.png', 'Next in Info leaves the preview where it was')
  check(true, 'Next in Info advances the show and not the preview')
  await info.getByRole('button', { name: 'Prev', exact: true }).click()
  await waitProgram((s) => s.shown?.index === 1, 'Prev in Info takes the show back')

  await key('b')
  await waitProgram((s) => s.black, 'B blacks the show')
  await until(
    () => putLive().textContent(),
    (t) => t === 'Put live, Black off',
    'Put live names Black'
  )
  await key('.')
  await waitProgram((s) => !s.black, '. ends Black')
  await key('f')
  await waitProgram((s) => s.frozen, 'F freezes the show')
  check(true, 'B, . and F act on the show in Preview')
  await until(
    () => putLive().textContent(),
    (t) => t === 'Put live, unfreeze',
    'Put live names Freeze'
  )
  check(
    await info.getByRole('button', { name: 'Next', exact: true }).isDisabled(),
    'Next in Info is disabled while frozen'
  )
  await key('f')
  await waitProgram((s) => !s.frozen, 'F unfreezes')

  // ---- the background clicker goes to the show
  const before = await program()
  const setFocus = (on) =>
    app.evaluate(({ BrowserWindow, app: a }, f) => {
      BrowserWindow.prototype.isFocused = () => f
      a.emit(f ? 'browser-window-focus' : 'browser-window-blur', {}, BrowserWindow.getAllWindows()[0])
    }, on)
  await win.evaluate(() => window.api.setClicker(true))
  await setFocus(false)
  await until(
    () => app.evaluate(() => globalThis.__pptClicker.press('PageDown')),
    (ok) => ok === true,
    'a background clicker key is claimed'
  )
  st = await waitProgram((s) => s.take > before.take, 'the clicker advances the show')
  await waitPicture('Alpha', '003.png', 'the clicker leaves the preview where it was')
  check(st.shown.index === 2, 'a background clicker press advances the show, not the preview')
  await setFocus(true)
  await win.evaluate(() => window.api.setClicker(false))

  // ---- Space right after a click on the switch or a Preview button
  await mode('Live')
  await win.getByTestId('preview-notice').waitFor({ state: 'detached' })
  await dispatch({ type: 'goto', index: 0 })
  await waitProgram((s) => s.shown?.index === 0, 'slide 1 on air')
  await mode('Preview')
  await waitPicture('Alpha', '001.png', 'a new Preview starts at the slide on air again')
  const t1 = (await program()).take
  await key('Space')
  await waitPicture('Alpha', '002.png', 'Space after a click on the switch acts on the preview')
  await win.getByRole('button', { name: 'Next slide' }).click()
  await waitPicture('Alpha', '003.png', 'Next moves the preview')
  await win.locator('.th[data-file="001.png"]').click()
  await waitPicture('Alpha', '001.png', 'back to slide 1')
  await win.evaluate(() => document.activeElement?.blur())
  await win.getByRole('button', { name: 'Next slide' }).click()
  await waitPicture('Alpha', '002.png', 'Next again')
  await key('Space')
  await waitPicture('Alpha', '003.png', 'Space after a click on Next moves once')
  check(
    (await program()).take === t1,
    'Space right after the switch or a Preview button acts once, on the preview'
  )

  // ---- Put live
  await deckRow('Native').click()
  await waitPicture('Native', '001.png', 'Native previewed')
  await win.locator('.th[data-file="002.png"]').click()
  await waitPicture('Native', '002.png', 'Native slide 2 previewed')
  check((await putLive().textContent()) === 'Put live', 'Put live reads Put live for another slide')
  await putLive().click()
  st = await waitProgram(
    (s) => s.shown?.deckId === ids.native && s.shown.index === 1,
    'Put live puts the previewed slide on air'
  )
  await win.getByTestId('preview-notice').waitFor({ state: 'detached' })
  check(
    (await sw.getByRole('radio', { name: 'Live', exact: true }).getAttribute('aria-checked')) ===
      'true',
    'Put live puts the slide on the output and the switch is back on Live'
  )

  for (const [label, keys] of [
    ['Put live, Black off', ['b']],
    ['Put live, Black off, unfreeze', ['f', 'b']]
  ]) {
    await dispatch({ type: 'selectDeck', deckId: ids.alpha })
    await waitProgram((s) => s.shown?.deckId === ids.alpha, 'Alpha on air')
    await mode('Preview')
    await win.locator('.th[data-file="003.png"]').click()
    await waitPicture('Alpha', '003.png', 'Alpha slide 3 previewed')
    await win.evaluate(() => document.activeElement?.blur())
    for (const k of keys) await key(k)
    await until(
      () => putLive().textContent(),
      (t) => t === label,
      label
    )
    await putLive().click()
    st = await waitProgram(
      (s) => !s.black && !s.frozen && s.shown?.file === '003.png',
      `${label}: one press`
    )
    check(true, `${label}: one click ends it and the previewed slide is on the output`)
    await until(hdmi, (px) => near(px, BLUE), 'HDMI shows the slide that was put live')
  }

  check(true, 'Put live names Black and Freeze, and one click turns both off')

  // ---- a running video stays one element that keeps playing
  await dispatch({ type: 'selectDeck', deckId: ids.clip })
  await until(
    () =>
      inHdmi(
        `(() => { const v = document.querySelector('.output-layer video'); if (!v) return null; v.loop = true; window.__same = v; return !v.paused })()`
      ),
    (playing) => playing === true,
    'the video plays on HDMI',
    20_000
  )
  const tv = (await program()).take
  const sound = () =>
    inHdmi(
      `(() => { const v = document.querySelector('.output-layer video'); return v && { muted: v.muted, volume: v.volume } })()`
    )
  const soundBefore = await sound()
  await mode('Preview')
  await deckRow('Alpha').click()
  await waitPicture('Alpha', '001.png', 'Alpha previewed over a running video')
  for (const f of ['002.png', '003.png', '001.png']) {
    await win.locator(`.th[data-file="${f}"]`).click()
    await sleep(400)
  }
  const video = await inHdmi(
    `(() => { const v = document.querySelector('.output-layer video'); return v && { same: v === window.__same, paused: v.paused, muted: v.muted } })()`
  )
  check(
    video?.same === true && video.paused === false && (await program()).take === tv,
    'a video on air keeps playing in the same element while Preview is used'
  )
  check(
    JSON.stringify(await sound()) === JSON.stringify(soundBefore),
    'the sound of the video on air is unchanged while Preview is used'
  )

  // ---- Info closed: the corner box
  await win.getByRole('button', { name: 'Close Info', exact: true }).click()
  const corner = win.getByTestId('preview-corner')
  await corner.waitFor()
  check(
    (await corner.getByRole('button', { name: 'Prev', exact: true }).count()) === 1 &&
      (await corner.getByRole('button', { name: 'Next', exact: true }).count()) === 1,
    'with Info closed the running show is in a corner box with Prev and Next'
  )
  for (const name of ['Slide strip', 'Decks']) {
    const close = win.getByRole('button', { name: `Close ${name}`, exact: true })
    if (await close.count()) await close.click()
  }
  check(
    await win.getByTestId('preview-notice').isVisible(),
    'the notice stays with Decks, Slide strip and Info closed'
  )
  await win.getByTestId('preview-notice').getByRole('button', { name: 'Back to Live' }).click()
  await win.getByTestId('preview-notice').waitFor({ state: 'detached' })
  check(true, 'Back to Live leaves Preview')

  // ---- a layout saved before the rename, and a small window
  await sleep(1500) // the working layout is stored with a delay
  await win.evaluate(() => localStorage.removeItem('dock-working'))
  await win.reload()
  await deckRow('Alpha').waitFor()
  await win.locator('.dv-tab', { hasText: 'Info' }).waitFor()
  const renamed = await until(
    () =>
      win.evaluate(() => {
        const raw = localStorage.getItem('dock-working')
        if (!raw || !raw.includes('"Info"')) return false
        localStorage.setItem('dock-working', raw.replaceAll('"Info"', '"Up next"'))
        return true
      }),
    (ok) => ok,
    'the working layout is stored'
  )
  check(renamed, 'a layout with the old title is in place')
  await win.reload()
  await deckRow('Alpha').waitFor()
  await win.locator('.dv-tab', { hasText: 'Info' }).waitFor()
  check(
    (await win.locator('.dv-tab', { hasText: 'Up next' }).count()) === 0,
    'a layout saved before the rename loads with the panel titled Info'
  )

  check(
    (await win.locator('[data-testid=strip] .sbar').count()) === 0 &&
      (await win.getByTestId('strip-info').textContent()).includes('slide'),
    'the Slide strip has no footer row and names its deck in the tab row'
  )

  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 640,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(1200)
  await mode('Preview')
  await win.getByTestId('preview-notice').waitFor()
  await sleep(800)
  const fits = await win.evaluate(() => {
    const box = (e) => e?.getBoundingClientRect()
    const inside = (e) => {
      const r = box(e)
      const pr = box(document.querySelector('.program'))
      return !!r && r.width > 0 && r.top >= pr.top && r.bottom <= pr.bottom + 1
    }
    const black = [...document.querySelectorAll('.transport button')].find((x) =>
      x.textContent.includes('Black')
    )
    return {
      notice: inside(document.querySelector('[data-testid=preview-notice]')),
      noticeHeight: box(document.querySelector('[data-testid=preview-notice]'))?.height,
      putLive: inside(document.querySelector('[data-testid=put-live]')),
      black: inside(black),
      picture: box(document.querySelector('[data-testid=preview-picture]'))?.height
    }
  })
  check(
    fits.notice && fits.putLive && fits.black,
    'at 1024x640 the notice, Put live and Black are visible without scrolling',
    JSON.stringify(fits)
  )
  check(fits.noticeHeight <= 64, 'at 1024x640 the notice is one line', `${fits.noticeHeight} px`)
  await cdp.send('Emulation.clearDeviceMetricsOverride')

  // ---- deleting the previewed deck, and switching events
  await deckRow('Broken').click()
  await win.getByText("This slide can't be shown here.").waitFor()
  const live = await program()
  await deckRow('Broken').click({ button: 'right' })
  await win.getByTestId('deck-menu').getByRole('menuitem', { name: 'Remove deck…' }).click()
  await win.getByTestId('confirm-remove').getByRole('button', { name: 'Remove' }).click()
  await until(
    picture,
    (x) => x && x.deck !== 'Broken',
    'deleting the previewed deck moves the preview to a deck that exists'
  )
  check(
    (await program()).take === live.take,
    'deleting the previewed deck leaves the output as it was'
  )
  await win.getByTestId('home-btn').click()
  await win.getByText('Other Event', { exact: true }).first().click()
  await win.getByTestId('preview-notice').waitFor({ state: 'detached' })
  check((await program()).take === live.take, 'opening another event returns to Live')
  check(
    (await sw.getByRole('radio', { name: 'Preview', exact: true }).getAttribute('aria-disabled')) ===
      'true',
    'an event without decks has Preview disabled'
  )

  check(errors.length === 0, `no page errors (${errors.join('; ')})`)
} finally {
  await app.close().catch(() => undefined)
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
}
