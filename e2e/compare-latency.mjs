// Time from a key to the picture on the HDMI output, and how long the operator's slide label runs
// ahead of that picture: single Next, quick clicking, and jumps to the video and image decks, on a
// vector PDF and on the same PDF as images. Both apps. Quiet.
//
// Run: node e2e/compare-latency.mjs             BRIDGECAST_TEST_MEDIA (the heavy PDF)
//      node e2e/compare-latency.mjs --fixtures  the small files in fixtures/
//      --backend=electron|tauri  --out=<dir>
// The picture is read back from the window, so times are only as fine as `sample` (ms per read).
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { grid, sleep } from './frames.mjs'
import {
  arg,
  backends,
  fakeEnv,
  guardMemory,
  importFile,
  median,
  newEvent,
  outDir,
  pixelDistance,
  strayApps,
  table,
  showOnOutput
} from './compare-lib.mjs'

guardMemory()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = outDir('compare-latency-')
const real = !process.argv.includes('--fixtures')
// The short test: `--files=<large PDF>;<normal picture>;<25 MB picture>`, and only those cases.
const short = arg('files')?.split(path.delimiter)
const dir = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const fixture = (f) => path.join(root, 'fixtures', f)
const FILES =
  short ??
  (real
    ? ['PDF test.pdf', 'Video Test.mp4', 'KV test.jpg'].map((f) => path.join(dir, f))
    : ['sample.pdf', 'journey/clip.mp4', 'journey/kv.jpg'].map(fixture))
const imports = {}
const HDMI = 'Bridgecast HDMI'
const GRID = grid(32, 18)
// The short test times what the output's own page shows, as e2e/slide-latency.mjs reads it: the slide
// is there when the newest layer on screen names it, and sharp when no stand-in lies over it (no PNG
// over a PDF page, no small picture over a slide).
const WATCH = `(() => {
  const read = () => {
    const layer = [...document.querySelectorAll('.output-layer:not([data-state=pending])')].at(-1)
    if (!layer) return null
    const box = layer.querySelector('.pdf-box')
    const slide = box ? box.dataset.slide : (layer.querySelector('img')?.src ?? '')
    const sharp = box ? !box.querySelector('img') : !layer.querySelector('img[src*="/thumbs/"]')
    return [slide, sharp]
  }
  window.__seen?.observer.disconnect()
  const list = []
  const note = () => {
    const now = read()
    if (now && String(now) !== String(list.at(-1)?.slice(1))) list.push([Date.now(), ...now])
  }
  const observer = new MutationObserver(note)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true })
  window.__seen = { list, observer }
  note()
  return true
})()`

async function run(backend) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-latency-data-'))
  const app = await launchApp({
    backend,
    env: fakeEnv(data)
  })
  const cases = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    await newEvent(win, 'Latency')
    const event = await win.evaluate(async () =>
      (await window.api.listEvents()).find((e) => e.name === 'Latency')
    )
    const decks = () => win.evaluate((id) => window.api.listDecks(id), event.id)
    for (const [n, file] of FILES.entries()) {
      // The page's own call: the driver gives Tauri a file from disk only through it, not through a
      // locator, and the app cannot import a video it has no path for.
      const started = Date.now()
      await importFile(
        win,
        file,
        async () => (await decks()).filter((d) => d.slides.length).length > n
      )
      ;(imports[backend] ??= []).push(
        `${path.basename(file)} ${Math.round((Date.now() - started) / 1000)} s`
      )
    }
    const [pdf, video] = await decks()
    await showOnOutput(app, win)
    await sleep(2000)
    const frame = async () => (await app.sampleWindowPixels(HDMI, GRID, 1920, 1080)).px
    const press = async (k) => {
      await win.evaluate(() => document.activeElement?.blur())
      await win.keyboard.press(k)
    }

    /** Presses `keys` `gap` ms apart and times label and picture from the last one. */
    const measure = async (keys, gap, moving = false) => {
      const before = short ? null : await frame()
      if (short) await app.evalInWindow(HDMI, WATCH)
      await win.evaluate(() => {
        const text = () => document.querySelector('[data-testid=pos]')?.textContent
        let last = text()
        window.__label = 0
        window.__labelWatch?.disconnect()
        window.__labelWatch = new MutationObserver(() => {
          if (text() === last) return
          last = text()
          window.__label = Date.now()
        })
        window.__labelWatch.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true
        })
      })
      const samples = []
      let done = false
      const sampler = (async () => {
        while (!short && !done) {
          const px = await frame()
          samples.push([Date.now(), px])
        }
      })()
      let t0 = 0
      for (const [i, k] of keys.entries()) {
        if (i) await sleep(gap)
        t0 = Date.now()
        await press(k)
      }
      await sleep(4500)
      done = true
      await sampler
      const label = await win.evaluate(() => window.__label)
      if (short) {
        const { shown } = (await win.evaluate(() => window.api.getSession())).state
        const deck = (await decks()).find((d) => d.id === shown.deckId)
        const name = deck.slides[shown.index].file.replace(/\.\w+$/, '')
        const ofSlide = (src) => src.includes(deck.id) && src.includes(`/${name}.`)
        const seen = await app.evalInWindow(HDMI, 'window.__seen.list')
        /** The first change from which the output stays as asked, from the last key. */
        const since = (keep) => {
          let i = seen.length
          while (i > 0 && keep(seen[i - 1])) i--
          return i < seen.length && seen[i][0] >= t0 ? seen[i][0] - t0 : null
        }
        return {
          label: label ? label - t0 : null,
          right: since(([, src]) => ofSlide(src)),
          sharp: since(([, src, sharp]) => ofSlide(src) && sharp)
        }
      }
      const final = samples.at(-1)[1]
      let picture = null
      if (moving) {
        picture = samples.find(([t, px]) => t >= t0 && pixelDistance(px, before) > 5)?.[0] ?? null
      } else if (pixelDistance(final, before) > 2) {
        // The first read from which the output stays at its final picture.
        let i = samples.length - 1
        while (i > 0 && pixelDistance(samples[i - 1][1], final) <= 2) i--
        picture = samples[i][0]
      }
      return {
        label: label ? label - t0 : null,
        picture: picture === null ? null : picture - t0,
        sample: Math.round((samples.at(-1)[0] - samples[0][0]) / Math.max(1, samples.length - 1))
      }
    }
    const record = async (name, times, action) => {
      const list = []
      for (let i = 0; i < times; i++) list.push(await action(i))
      cases.push({ name, list })
      fs.writeFileSync(path.join(out, `latency-${backend}.json`), JSON.stringify(cases))
      console.log(`[${backend}] ${name} ${JSON.stringify(list)}`)
    }

    if (short) {
      await win.locator(`.deck[data-deck-id="${pdf.id}"]`).click()
      await sleep(3000)
      const singles = Math.min(5, pdf.slides.length - 1)
      await record('large PDF: Next', singles, () => measure(['ArrowRight'], 0))
      const burst = Math.min(10, pdf.slides.length - 1 - singles)
      if (burst > 1) {
        await record(`large PDF: ${burst} quick Next`, 1, () =>
          measure(Array(burst).fill('ArrowRight'), 120)
        )
      }
      // The two pictures are the next two decks: `d` takes the next one, `Shift+D` the one before.
      await record('picture: show first time', 1, () => measure(['d'], 0))
      await record('25 MB picture: show first time', 1, () => measure(['d'], 0))
      for (let i = 0; i < 3; i++) {
        await record(`picture: show again ${i + 1}`, 1, () => measure(['Shift+D'], 0))
        await record(`25 MB picture: show again ${i + 1}`, 1, () => measure(['d'], 0))
      }
      return cases
    }

    const burst = Math.min(5, Math.floor((pdf.slides.length - 1) / 2))
    for (const playback of ['vector', 'images']) {
      if (playback === 'images') {
        await win.evaluate(
          ([e, d]) => window.api.setDeckPlayback(e, d, 'images'),
          [event.id, pdf.id]
        )
      }
      await win.locator(`.deck[data-deck-id="${pdf.id}"]`).click()
      await sleep(3000)
      const singles = Math.min(8, pdf.slides.length - 1)
      await record(`PDF ${playback}: Next`, singles, () => measure(['ArrowRight'], 0))
      await record(`PDF ${playback}: Prev`, Math.min(4, singles), () => measure(['ArrowLeft'], 0))
      if (burst > 1) {
        await record(`PDF ${playback}: ${burst} quick Next`, 2, () =>
          measure(Array(burst).fill('ArrowRight'), 120)
        )
        await record(`PDF ${playback}: ${burst} quick Prev`, 2, () =>
          measure(Array(burst).fill('ArrowLeft'), 120)
        )
      }
    }
    await record('video deck: take', 1, async () => {
      await press('Escape')
      return measure(['d'], 0, true)
    })
    await record('image deck: take', 1, () => measure(['d'], 0))
    await record('PDF deck: take from the image deck', 1, () =>
      measure(['Shift+D', 'Shift+D'], 120)
    )
    console.log(`[${backend}] video deck was ${video.name}; PDF has ${pdf.slides.length} pages`)
  } finally {
    await app.close().catch(() => undefined)
    await sleep(3000)
    if (strayApps().length) console.log(`${new Date().toISOString()} ${backend} restarted itself`)
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  }
  return cases
}

const results = {}
for (const backend of backends()) {
  try {
    results[backend] = await run(backend)
  } catch (e) {
    console.log(`${backend} stopped: ${String(e.message ?? e).split('\n')[0]}`)
  }
}
const stats = (list, key) => {
  const v = list.map((x) => x[key]).filter((n) => n !== null)
  return v.length ? `${median(v)} / ${Math.max(...v)}` : '-'
}
// The picture the label is compared with, then the other column: the sharp slide, or how often the
// window was read.
const [picture, other] = short ? ['right', 'sharp'] : ['picture', 'sample']
const rows = Object.entries(results).flatMap(([backend, cases]) =>
  cases.map(({ name, list }) => [
    name,
    backend,
    list.length,
    stats(list, 'label'),
    stats(list, picture),
    stats(
      list.map((x) => ({
        ahead: x.label === null || x[picture] === null ? null : x[picture] - x.label
      })),
      'ahead'
    ),
    stats(list, other)
  ])
)
rows.sort((a, b) => a[0].localeCompare(b[0]))
const report = [
  `# Key to picture and label to picture, HDMI output (${real ? dir : 'fixtures'})`,
  table(
    ['case', 'app', 'runs', 'label ms', `${picture} ms`, 'label ahead ms', `${other} ms`].map(
      (c) => (c === 'right ms' ? 'right slide ms' : c)
    ),
    rows
  ),
  'Each cell is median / worst, counted from the last key pressed.',
  ...(short
    ? [
        "Read from the output page itself: right slide = its newest layer on screen names the slide (the slide's PNG or small picture counts); sharp = the drawn PDF page or full picture, with nothing over it."
      ]
    : []),
  ...Object.entries(imports).map(([backend, list]) => `Import, ${backend}: ${list.join(', ')}.`)
].join('\n\n')
fs.writeFileSync(path.join(out, 'latency-all.json'), JSON.stringify(results))
fs.writeFileSync(path.join(out, 'latency.md'), `${report}\n`)
console.log(`\n${report}\n\nwritten to ${path.join(out, 'latency.md')}`)
// A run that stopped must not read as a result.
process.exit(backends().every((b) => results[b]) ? 0 : 1)
