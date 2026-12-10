// Canvas and Display mode (Fit, Fill, Stretch) judged by pixels, on the real HDMI output, the OMT
// network frame (NDI shares its renderer; fake libomt) and the operator preview, for the owner's decks (BRIDGECAST_TEST_MEDIA, default C:/bridgecast-test-media): PowerPoint as stills
// and in PowerPoint itself, PDF and image, at 16:9, 4:3 and 2550x1080. The output is compared
// with the deck's first slide drawn the three ways; the closest one must be the chosen mode.
// Needs PowerPoint and `npm run build:helpers` (run by the npm script) for the native part.
// A web deck (the owner's KV picture with a colour per corner) is checked on the same three, plus
// the Prepare window, for the frame size and the four corners.
// Run: npm run test:e2e:display-mode
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { linuxArgs } from './launch-args.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const media = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const files = ['PPT test.pptx', 'PDF test.pdf', 'KV test.jpg'].map((f) => path.join(media, f))
for (const f of files) if (!fs.existsSync(f)) throw new Error(`missing test media: ${f}`)
const film = path.join(media, 'Video Test.mp4')
// A web page of the owner's KV picture with one colour per corner.
const page = `<!doctype html><body style="margin:0;width:100vw;height:100vh;overflow:hidden;background:url(/kv.jpg) center/cover">
<style>i{position:fixed;width:10vw;height:10vh}</style>
<i style="left:0;top:0;background:#f00"></i><i style="right:0;top:0;background:#0f0"></i>
<i style="left:0;bottom:0;background:#00f"></i><i style="right:0;bottom:0;background:#ff0"></i>`
const server = http.createServer((req, res) => {
  const kv = req.url === '/kv.jpg'
  res.writeHead(200, { 'content-type': kv ? 'image/jpeg' : 'text/html', connection: 'close' })
  res.end(kv ? fs.readFileSync(files[2]) : page)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-display-mode-'))
const data = path.join(tmp, 'data')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
function check(cond, msg) {
  console.log(`${cond ? 'ok' : 'FAIL'} - ${msg}`)
  if (!cond) failures.push(msg)
}

const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: data,
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    PPT_OMT_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()

/** The same JavaScript in an output window, or in the operator window for the preview. */
const inSurface = (surface, code) =>
  surface === 'preview'
    ? win.evaluate(code)
    : app.evaluate(
        ({ BrowserWindow }, [t, c]) =>
          BrowserWindow.getAllWindows()
            .find((x) => x.getTitle() === t)
            .webContents.executeJavaScript(c),
        [`Bridgecast ${surface}`, code]
      )
/** A video deck moves: its reference is the frame the surface is showing, held for the check. */
const videoFrame = (surface) =>
  inSurface(
    surface,
    `(async () => {
      const v = [...document.querySelectorAll('${surface === 'preview' ? '.screen' : '.output-stage'} video')].at(-1)
      v.pause()
      await new Promise((r) => setTimeout(r, 300))
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
      c.getContext('2d').drawImage(v, 0, 0)
      return c.toDataURL()
    })()`
  )

/** A PNG data URL of what a surface shows of the canvas: an output window's stage, or the preview. */
async function shot(surface) {
  // A first window screenshot: without it an element screenshot can come from a stale frame.
  if (surface === 'preview') await win.screenshot()
  if (surface === 'preview')
    return `data:image/png;base64,${(await win.locator('.screen').screenshot()).toString('base64')}`
  return app.evaluate(
    async ({ BrowserWindow }, title) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === title)
      const r = await w.webContents.executeJavaScript(
        `(() => { const r = document.querySelector('.output-stage').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`
      )
      const rect = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)]))
      return (await w.webContents.capturePage(rect)).toDataURL()
    },
    surface === 'HDMI' ? 'Bridgecast HDMI' : 'Bridgecast OMT'
  )
}

/** Mean difference (0-255 per channel) between two shots of a surface. */
const changed = (one, two) =>
  win.evaluate(
    async (srcs) => {
      const [a, b] = await Promise.all(
        srcs.map(async (src) => {
          const i = new Image()
          i.src = src
          await i.decode()
          const c = document.createElement('canvas')
          c.width = 160
          c.height = 90
          const g = c.getContext('2d')
          g.drawImage(i, 0, 0, 160, 90)
          return g.getImageData(0, 0, 160, 90).data
        })
      )
      let sum = 0
      for (let i = 0; i < a.length; i += 4)
        for (let k = 0; k < 3; k++) sum += Math.abs(a[i + k] - b[i + k])
      return sum / (160 * 90 * 3)
    },
    [one, two]
  )

/**
 * How far (0-255, mean per channel) a surface is from `slide` drawn into it as Fit, Fill and
 * Stretch, and the surface's own aspect.
 */
const compare = async (surface, slide) =>
  win.evaluate(
    async ([got_, png]) => {
      const load = async (src) => {
        const i = new Image()
        i.src = src
        await i.decode()
        return i
      }
      const out = await load(got_)
      const slide = await load(png)
      const W = 160
      const H = Math.round((160 * out.height) / out.width)
      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      const g = c.getContext('2d', { willReadFrequently: true })
      const pixels = (img, dw, dh) => {
        g.fillStyle = '#000'
        g.fillRect(0, 0, W, H)
        g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh)
        return g.getImageData(0, 0, W, H).data
      }
      const got = pixels(out, W, H)
      const sx = W / slide.width
      const sy = H / slide.height
      const diff = (dw, dh) => {
        const want = pixels(slide, dw, dh)
        let sum = 0
        for (let i = 0; i < got.length; i += 4)
          for (let k = 0; k < 3; k++) sum += Math.abs(got[i + k] - want[i + k])
        return sum / (W * H * 3)
      }
      const min = Math.min(sx, sy)
      const max = Math.max(sx, sy)
      return {
        fit: diff(slide.width * min, slide.height * min),
        fill: diff(slide.width * max, slide.height * max),
        stretch: diff(W, H),
        aspect: out.width / out.height,
        slideAspect: slide.width / slide.height
      }
    },
    [await shot(surface), slide]
  )

try {
  await win.waitForSelector('.app')
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Display mode')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Display mode' }).waitFor()
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  await win.setInputFiles('[data-testid=file-input]', [...files, film])
  let decks = []
  // Builds from before image and video decks import two of the four: wait until no more arrive.
  for (let quiet = 0; decks.length < 4 && quiet < 180; await sleep(1000)) {
    const n = decks.length
    decks = await win.evaluate((e) => window.api.listDecks(e), eventId)
    quiet = decks.length > n ? 0 : quiet + 1
  }
  const deck = (n) => decks.find((d) => d.name === n)
  const [ppt, pdf, image, video] = [
    deck('PPT test'),
    deck('PDF test'),
    deck('KV test'),
    deck('Video Test')
  ]

  // An HDMI window on a made-up second display, small enough to sit on this screen.
  await app.evaluate(({ screen }) => {
    const p = screen.getPrimaryDisplay()
    globalThis.__pptHdmiFakeDisplays([
      { id: p.id, label: 'Primary', bounds: p.bounds, scaleFactor: 1, primary: true },
      {
        id: 515151,
        label: 'Probe',
        bounds: { x: p.bounds.x, y: p.bounds.y, width: 1600, height: 900 },
        scaleFactor: 1,
        primary: false
      }
    ])
  })
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))
  // Otherwise a Fit deck's network frame is cut to the slide, not the canvas.
  await win.evaluate(() => window.api.setNetworkContentOnly?.(false))
  await sleep(2000)

  const take = (id) =>
    win.evaluate((d) => window.api.dispatch({ type: 'selectDeck', deckId: d }), id)
  const shown = () => win.evaluate(() => window.api.getSession().then((s) => s.state.shown))

  const CASES = [
    ['PPT stills', ppt, 'images'],
    ['PPT native', ppt, 'native'],
    ['PDF', pdf, 'vector'],
    ['image', image, null],
    ['video', video, null]
  ].filter(([kind, d]) => d || console.log(`# not importable in this build: ${kind}`))
  const page = await win.evaluate(
    ([e, u]) => window.api.addWebDeck(e, u, 'Corners'),
    [eventId, url]
  )
  for (const [w, h] of [
    [1920, 1080],
    [1440, 1080],
    [2550, 1080]
  ]) {
    await win.evaluate(
      ([e, c]) => window.api.setEventCanvas(e, c),
      [eventId, { width: w, height: h }]
    )
    await sleep(1000)
    for (const [kind, d, playback] of CASES) {
      const first = d.slides[0].file
      const png = `data:image/png;base64,${fs.readFileSync(path.join(data, 'decks', d.id, first)).toString('base64')}`
      for (const fit of ['fit', 'fill', 'stretch']) {
        // Away and back, so the take picks up the canvas, the playback and the mode.
        await take(d.id === pdf.id ? ppt.id : pdf.id)
        if (playback)
          await win.evaluate(
            ([e, id, p]) => window.api.setDeckPlayback(e, id, p),
            [eventId, d.id, playback]
          )
        await win.evaluate(([e, id, f]) => window.api.setDeckFit(e, id, f), [eventId, d.id, fit])
        await take(d.id)
        await sleep(playback ? 6000 : 2000) // PowerPoint, and the heavy PDF, are slow
        const how = (await shown())?.playback ?? 'images'
        if (playback === 'native' && how !== 'native') {
          check(false, `${w}x${h} ${kind} ${fit}: PowerPoint did not take the deck (${how})`)
          continue
        }
        for (const surface of ['HDMI', 'OMT', 'preview']) {
          const m = await compare(surface, kind === 'video' ? await videoFrame(surface) : png)
          // A slide with the canvas shape looks the same in every mode.
          const same = Math.abs(m.slideAspect / m.aspect - 1) < 0.01
          const best = Math.min(m.fit, m.fill, m.stretch)
          const closest = ['fit', 'fill', 'stretch'].find((k) => m[k] === best)
          check(
            m[fit] < (surface === 'preview' ? 17 : 14) && (same || m[fit] <= best + 0.5),
            `${w}x${h} ${kind} ${fit} ${surface}: the slide in ${fit} (diff ${m[fit].toFixed(1)}, closest ${closest} ${best.toFixed(1)})`
          )
        }
        const size = await app.evaluate(
          () => globalThis.__pptOmt?.frames?.targets?.find((t) => t.id === 'omt')?.last
        )
        if (size?.width)
          check(
            size.width === w && size.height === h,
            `${w}x${h} ${kind} ${fit} OMT: frame size is the canvas (${size?.width}x${size?.height})`
          )
      }
    }
    // The film on slide 2 of the owner's PowerPoint plays in PowerPoint itself.
    await take(pdf.id)
    await win.evaluate(([e, id]) => window.api.setDeckPlayback(e, id, 'native'), [eventId, ppt.id])
    await win.evaluate(([e, id]) => window.api.setDeckFit(e, id, 'fit'), [eventId, ppt.id])
    await take(ppt.id)
    await sleep(5000)
    await win.evaluate(() => window.api.dispatch({ type: 'goto', index: 1 }))
    await sleep(3000)
    for (const surface of ['HDMI', 'OMT', 'preview']) {
      const moved = async () => {
        const a = await shot(surface)
        await sleep(1500)
        return changed(a, await shot(surface))
      }
      let diff = await moved()
      // The film may wait for a click in the show.
      if (diff < 1) {
        await win.evaluate(() => window.api.dispatch({ type: 'next' }))
        await sleep(1500)
        diff = await moved()
      }
      check(diff >= 1, `${w}x${h} PPT native ${surface}: the video in the slide plays (diff ${diff.toFixed(1)})`)
    }
    // The web deck: set the canvas first, then take (already open: a live canvas change).
    await take(pdf.id)
    await take(page.id)
    await sleep(3000)
    await win.evaluate((id) => window.api.openPrepare(id), page.id)
    await sleep(6000)
    const prepare = app.windows().find((p) => /prepare/i.test(p.url()))
    const read = `(() => {
      const v = [...document.querySelectorAll('video')].find((x) => x.videoWidth && !x.dataset.incoming && !x.closest('.web-precapture'))
      if (!v) return null
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
      const g = c.getContext('2d'); g.drawImage(v, 0, 0)
      const name = (x, y) => { const [r, gr, b] = g.getImageData(x * (c.width - 1), y * (c.height - 1), 1, 1).data; return (r > 160 ? 'R' : '') + (gr > 160 ? 'G' : '') + (b > 160 ? 'B' : '') || '-' }
      const box = v.getBoundingClientRect()
      return { w: c.width, h: c.height, box: box.width / box.height, corners: [name(0.02, 0.02), name(0.98, 0.02), name(0.02, 0.98), name(0.98, 0.98)].join() }
    })()`
    const inWindow = (title) =>
      app.evaluate(
        ({ BrowserWindow }, [t, code]) =>
          BrowserWindow.getAllWindows()
            .find((x) => x.getTitle() === t)
            .webContents.executeJavaScript(code),
        [title, read]
      )
    for (const [surface, got] of [
      ['HDMI', await inWindow('Bridgecast HDMI')],
      ['OMT', await inWindow('Bridgecast OMT')],
      ['preview', await win.evaluate(read)],
      [
        'Prepare',
        prepare
          ? ((await prepare.evaluate(read)) ??
            console.log(
              '# Prepare window without a live picture:',
              await prepare.evaluate(() => document.querySelector('main')?.innerHTML.slice(0, 900))
            ))
          : console.log(
              '# no Prepare window',
              app.windows().map((p) => p.url())
            )
      ]
    ]) {
      check(
        got?.w === w && got.h === h && got.corners === 'R,G,B,RG',
        `${w}x${h} web ${surface}: whole page at canvas size (${got?.w}x${got?.h}, corners ${got?.corners})`
      )
      check(
        got && Math.abs(got.box / (w / h) - 1) < 0.01,
        `${w}x${h} web ${surface}: shown in the canvas shape (${got?.box.toFixed(3)} vs ${(w / h).toFixed(3)})`
      )
    }
    await prepare?.close()
  }
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
if (failures.length) {
  console.log(`\n${failures.length} display mode checks failed:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('\nall display mode checks passed')
