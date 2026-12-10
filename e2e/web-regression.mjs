// Web decks as the operator uses them: custom canvas, Fit/Fill/Stretch, Interact on the monitor,
// Mute and volume, a clean picture. Runs the app's real page backend (on Windows:
// web-bridge/WebView2 when built; PPT_WEB_BACKEND=electron for the built-in one).
// Media is real, from BRIDGECAST_TEST_MEDIA (default C:/bridgecast-test-media): the film plays in
// a local web page, and the film and the PowerPoint are imported as decks. The sound checks are
// Windows only (audio session meters), also play a YouTube page (network), and are audible.
// Takes about 15 minutes.
// Run: npm run build:web-bridge:win && npm run test:e2e:web-regression
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { linuxArgs } from './launch-args.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const media = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const [film, pptx] = ['Video Test.mp4', 'PPT test.pptx'].map((f) => path.join(media, f))
for (const f of [film, pptx]) if (!fs.existsSync(f)) throw new Error(`missing test media: ${f}`)
const YOUTUBE = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' // Big Buck Bunny, Blender
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-regression-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
function check(cond, msg) {
  console.log(`${cond ? 'ok' : 'FAIL'} - ${msg}`)
  if (!cond) failures.push(msg)
}

// The owner's film (started past its silent intro, with sound after the first click) under one
// colour per corner (a cropped or rescaled picture loses them). Reports viewport, clicks and keys.
const page = `<!doctype html><html><body style="margin:0;width:100vw;height:100vh;overflow:hidden;background:#808080">
<style>i{position:fixed;width:10vw;height:10vh}video{width:100vw;height:100vh;object-fit:cover}</style>
<video src="/film.mp4#t=60" autoplay muted loop></video>
<i style="left:0;top:0;background:#f00"></i><i style="right:0;top:0;background:#0f0"></i>
<i style="left:0;bottom:0;background:#00f"></i><i style="right:0;bottom:0;background:#ff0"></i>
<script>
const say = (o) => fetch('/e', { method: 'POST', body: JSON.stringify(o) })
const size = () => say({ type: 'size', w: innerWidth, h: innerHeight })
size(); addEventListener('resize', size)
addEventListener('mousedown', (e) => {
  say({ type: 'click', x: e.clientX / innerWidth, y: e.clientY / innerHeight })
  const v = document.querySelector('video'); v.muted = false; v.play()
})
addEventListener('keydown', (e) => say({ type: 'key', key: e.key }))
</script></body></html>`
const events = []
const server = http.createServer((req, res) => {
  if (req.url === '/film.mp4') {
    const { size } = fs.statSync(film)
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? 'bytes=0-')
    const end = to ? Number(to) : size - 1
    res.writeHead(206, {
      'content-type': 'video/mp4',
      'content-length': end - from + 1,
      'content-range': `bytes ${from}-${end}/${size}`
    })
    return fs.createReadStream(film, { start: Number(from), end }).pipe(res)
  }
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    if (req.url === '/e') events.push(JSON.parse(body))
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(page)
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const last = (type) => events.filter((e) => e.type === type).at(-1)
const count = (type) => events.filter((e) => e.type === type).length

const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()

async function until(fn, ms = 20_000) {
  const end = Date.now() + ms
  let v
  while (Date.now() < end) {
    if ((v = await fn())) return v
    await sleep(150)
  }
  return v
}
const state = () => win.evaluate(() => window.api.getSession().then((s) => s.state))
const take = (id) => win.evaluate((d) => window.api.dispatch({ type: 'selectDeck', deckId: d }), id)

/** The monitor's web picture: frame size, box aspect, four corner colours and the centre. */
const picture = () =>
  win.evaluate(() => {
    const v = document.querySelector('.screen .stream-layer video:not([data-incoming])')
    if (!v?.videoWidth) return null
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(v, 0, 0)
    const at = (x, y) => [...g.getImageData(x * (c.width - 1), y * (c.height - 1), 1, 1).data]
    const name = ([r, gr, b]) =>
      `${r > 160 ? 'R' : ''}${gr > 160 ? 'G' : ''}${b > 160 ? 'B' : ''}` || '-'
    const box = document.querySelector('.screen').getBoundingClientRect()
    return {
      w: c.width,
      h: c.height,
      aspect: box.width / box.height,
      corners: [at(0.02, 0.02), at(0.98, 0.02), at(0.02, 0.98), at(0.98, 0.98)].map(name).join(),
      black: [at(0.02, 0.02), at(0.98, 0.02), at(0.02, 0.98)].every((p) => name(p) === '-')
    }
  })
const CORNERS = 'R,G,B,RG'

try {
  await win.waitForSelector('.app')
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Web regression')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web regression' }).waitFor()
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  /** A new web deck, ready, clicked once off air (sound needs a gesture), taken. */
  async function openPage(address = url, name = 'Corners') {
    const d = await win.evaluate(
      ([e, u, n]) => window.api.addWebDeck(e, u, n),
      [eventId, address, name]
    )
    const ready = () =>
      app.evaluate(() => globalThis.__pptWeb).then((w) => w?.[d.id]?.status === 'ready')
    if (!(await until(ready))) throw new Error('the web page never became ready')
    await win.evaluate(async (id) => {
      for (const type of ['mouseDown', 'mouseUp'])
        await window.api.webInput(id, {
          kind: 'mouse',
          type,
          x: 0.35,
          y: 0.4,
          button: 'left',
          clickCount: 1
        })
    }, d.id)
    await until(async () => {
      await take(d.id)
      return (await state()).shown?.web?.deckId === d.id
    })
    return d
  }
  let deck = await openPage()

  console.log('# custom canvas')
  for (const [w, h] of [
    [2550, 1080],
    [1280, 720]
  ]) {
    const at = `canvas ${w}x${h}:`
    await win.evaluate(([width, height]) => window.api.setDefaultCanvas({ width, height }), [w, h])
    // While the canvas changes, the monitor must keep a picture (never black).
    let blacks = 0
    for (let i = 0; i < 30; i++) {
      if ((await picture())?.black) blacks++
      await sleep(100)
    }
    check(blacks === 0, `${at} no black frame during the change (${blacks} of 30 samples)`)
    const p = await until(async () => {
      const q = await picture()
      return q?.w === w && q.h === h && q.corners === CORNERS ? q : null
    }, 8000)
    const q = p ?? (await picture())
    check(q?.w === w && q?.h === h, `${at} output frame is the canvas (${q?.w}x${q?.h})`)
    const s = last('size')
    check(s?.w === w && s?.h === h, `${at} page renders at canvas resolution (${s?.w}x${s?.h})`)
    check(q?.corners === CORNERS, `${at} all four page corners are in the picture (${q?.corners})`)
    check(
      q && Math.abs(q.aspect - w / h) < 0.02,
      `${at} preview has the canvas aspect (${q?.aspect.toFixed(3)} vs ${(w / h).toFixed(3)})`
    )
  }

  await win.evaluate(() => window.api.setDefaultCanvas({ width: 2550, height: 1080 }))
  await sleep(2000)
  // A page opened after the canvas was set: separates a wrong canvas from a late change.
  await win.evaluate(([e, d]) => window.api.removeDeck(e, d), [eventId, deck.id])
  deck = await openPage()
  await sleep(2000)
  const fresh = await picture()
  check(
    fresh?.w === 2550 && fresh.h === 1080,
    `canvas 2550x1080 set before the page opened: output frame is the canvas (${fresh?.w}x${fresh?.h})`
  )

  console.log('# Interact on the monitor, canvas 2550x1080')
  await win.click('.pgm-interact-btn')
  await win.locator('.screen[data-interact=true]').waitFor()
  const box = await win.locator('.screen').boundingBox()
  for (const [x, y] of [
    [0.25, 0.25],
    [0.9, 0.9]
  ]) {
    const n = count('click')
    await win.mouse.click(box.x + x * box.width, box.y + y * box.height)
    await until(() => count('click') > n, 3000)
    const c = count('click') > n ? last('click') : null
    const over = await win.evaluate(
      ([px, py]) => document.elementFromPoint(px, py)?.closest('[class]')?.getAttribute('class'),
      [box.x + x * box.width, box.y + y * box.height]
    )
    if (!c) console.log(`# on top of the preview at ${x},${y}: ${over}`)
    check(
      c && Math.abs(c.x - x) < 0.01 && Math.abs(c.y - y) < 0.01,
      `Interact: a click at ${x},${y} of the preview lands there in the page (${c ? `${c.x.toFixed(3)},${c.y.toFixed(3)}` : 'no click'})`
    )
  }
  // Back on a free spot of the picture, so the keys go to it.
  await win.mouse.click(box.x + 0.25 * box.width, box.y + 0.25 * box.height)
  const before = await state()
  await win.keyboard.press('Space')
  await win.keyboard.press('b')
  await until(() => events.some((e) => e.type === 'key' && e.key === 'b'), 3000)
  const during = await state()
  check(
    events.some((e) => e.type === 'key' && e.key === 'b'),
    'Interact: keys reach the page'
  )
  check(
    during.take === before.take && during.black === before.black,
    'Interact: show keys (Space, B) do not drive the show'
  )
  await win.keyboard.press('Escape')
  check(
    !!(await until(() => win.locator('.screen[data-interact=false]').count(), 3000)),
    'Interact: Esc turns it off'
  )
  const clicksAfter = count('click')
  await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await sleep(800)
  check(count('click') === clicksAfter, 'Interact off: a click on the preview does not reach it')

  console.log('# Display mode of a web deck')
  for (const fit of ['fill', 'stretch', 'fit']) {
    await win.evaluate(([e, d, f]) => window.api.setDeckFit(e, d, f), [eventId, deck.id, fit])
    const saved = await win.evaluate(
      ([e, d]) => window.api.listDecks(e).then((l) => l.find((x) => x.id === d).fit ?? 'fit'),
      [eventId, deck.id]
    )
    check(saved === fit, `display mode ${fit} is saved on the web deck (${saved})`)
  }
  // A canvas-sized page has nothing to fit: what Fit/Fill/Stretch should change on screen is the
  // owner's decision, so this only checks that the choice is offered at all.
  await win.locator(`.deck[data-deck-id="${deck.id}"]`).click({ button: 'right' })
  const offered = await win.getByRole('menuitemradio', { name: 'Stretch' }).count()
  check(offered > 0, 'the deck menu of a web deck offers Display mode (Fit, Fill, Stretch)')
  await win.keyboard.press('Escape')

  if (process.platform === 'win32') {
    console.log('# Mute (Windows audio session meters)')
    await win.evaluate(() => window.api.patchAudio({ muted: false, masterVolume: 100 }))
    // Sessions of the app's processes that can be heard now, with their peak level.
    const sessions = () =>
      JSON.parse(
        execFileSync(
          'powershell',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            path.join(root, 'e2e/audio-sessions.ps1'),
            '-Root',
            String(app.process().pid),
            '-Ms',
            '3000'
          ],
          { encoding: 'utf8' }
        )
      ).filter((s) => s.peak > 0.001 && !s.muted && s.volume > 0)
    const names = (l) => l.map((s) => s.name).join()
    const level = (l) => Math.max(0, ...l.map((s) => s.peak * s.volume))
    const heard = (tries = 20) => {
      let l = []
      for (let i = 0; i < tries && !l.length; i++) l = sessions()
      return l
    }
    const soundChecks = async (kind, deckId) => {
      const master = (patch) => win.evaluate((p) => window.api.patchAudio(p), patch)
      const own = (a) =>
        win.evaluate(
          ([e, d, v]) => window.api.setDeckAudio(e, d, v),
          [eventId, deckId, { volume: 100, muted: false, ...a }]
        )
      const loud = heard()
      check(loud.length > 0, `${kind}: sound is audible when not muted (${names(loud)})`)
      if (!loud.length) return
      for (const [what, off, on] of [
        ['Mute output sound', () => master({ muted: true }), () => master({ muted: false })],
        ['deck Mute', () => own({ muted: true }), () => own({})]
      ]) {
        await off()
        await sleep(1500)
        const left = sessions()
        check(!left.length, `${kind}: silent with ${what} (still playing: ${names(left)})`)
        await on()
        await sleep(1000)
        check(heard(5).length > 0, `${kind}: sound is back after ${what} is off`)
      }
      for (const [what, low, full] of [
        [
          'master volume 5%',
          () => master({ masterVolume: 5 }),
          () => master({ masterVolume: 100 })
        ],
        ['deck volume 5%', () => own({ volume: 5 }), () => own({})]
      ]) {
        const before = level(heard(5))
        await low()
        await sleep(1500)
        const after = level(sessions())
        await full()
        await sleep(1000)
        check(
          after < before * 0.5,
          `${kind}: ${what} makes it quieter (peak ${before.toFixed(3)} to ${after.toFixed(3)})`
        )
      }
    }
    await soundChecks('web deck (film)', deck.id)

    const youtube = await openPage(YOUTUBE, 'YouTube')
    // The click that opened it may have paused an autoplaying player: click again off air.
    if (!heard(4).length) {
      await take(deck.id)
      await win.evaluate(async (id) => {
        for (const type of ['mouseDown', 'mouseUp'])
          await window.api.webInput(id, {
            kind: 'mouse',
            type,
            x: 0.35,
            y: 0.4,
            button: 'left',
            clickCount: 1
          })
      }, youtube.id)
      await take(youtube.id)
    }
    await soundChecks('web deck (YouTube)', youtube.id)

    await win.setInputFiles('[data-testid=file-input]', [film, pptx])
    const decks = await until(async () => {
      const l = await win.evaluate((e) => window.api.listDecks(e), eventId)
      return l.filter((d) => d.source !== 'web').length === 2 ? l : null
    }, 300_000)
    const all = decks ?? (await win.evaluate((e) => window.api.listDecks(e), eventId))
    const video = all.find((d) => d.name === 'Video Test')
    const ppt = all.find((d) => d.name === 'PPT test')
    if (video) {
      await take(video.id)
      await soundChecks('video deck', video.id)
    } else console.log('# not importable in this build: video deck')
    // PowerPoint itself plays the film on slide 2 (stills have no sound). Needs ppt-bridge built.
    await win.evaluate(([e, d]) => window.api.setDeckPlayback(e, d, 'native'), [eventId, ppt.id])
    await take(ppt.id)
    await sleep(5000)
    await win.evaluate(() => window.api.dispatch({ type: 'next' }))
    // The film may wait for a click in the show.
    if (!heard(8).length) await win.evaluate(() => window.api.dispatch({ type: 'next' }))
    const shown = (await state()).shown
    console.log(`# PowerPoint: playback ${shown?.playback}, slide ${shown?.index + 1}`)
    await soundChecks('PowerPoint deck', ppt.id)
  }
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
if (failures.length) {
  console.log(`\n${failures.length} web regression checks failed:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('\nall web regression checks passed')
