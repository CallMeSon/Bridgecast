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
import { backends, guardMemory, outDir, strayApps, table } from './compare-lib.mjs'

guardMemory()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = outDir('compare-latency-')
const real = !process.argv.includes('--fixtures')
const dir = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'
const fixture = (f) => path.join(root, 'fixtures', f)
const FILES = real
  ? ['PDF test.pdf', 'Video Test.mp4', 'KV test.jpg'].map((f) => path.join(dir, f))
  : ['sample.pdf', 'journey/clip.mp4', 'journey/kv.jpg'].map(fixture)
const HDMI = 'Bridgecast HDMI'
const GRID = grid(32, 18)
const distance = (a, b) =>
  a.reduce((s, p, i) => s + p.reduce((t, c, j) => t + Math.abs(c - b[i][j]), 0), 0) / (a.length * 3)

async function run(backend) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-latency-data-'))
  const app = await launchApp({
    backend,
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'compare-latency-dump-')),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  const cases = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    // Through the UI: an event made with window.api is not the one the console imports into.
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Latency')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Latency' }).waitFor()
    const event = await win.evaluate(async () =>
      (await window.api.listEvents()).find((e) => e.name === 'Latency')
    )
    const input = win.locator('[data-testid=file-input]')
    const decks = () => win.evaluate((id) => window.api.listDecks(id), event.id)
    for (const [n, file] of FILES.entries()) {
      await input.setInputFiles([file])
      for (let i = 0; (await decks()).filter((d) => d.slides.length).length <= n; i++) {
        if (i > (real ? 600 : 120)) {
          const why = await win.$$eval('[data-testid=import-error]', (els) =>
            els.map((e) => e.textContent)
          )
          const have = (await decks()).map((d) => `${d.name}:${d.slides.length}`)
          throw new Error(
            `import of ${path.basename(file)} did not finish; decks ${have.join(', ')}; ` +
              `screen says: ${why.join(' | ') || 'nothing'}`
          )
        }
        await sleep(1000)
      }
    }
    const [pdf, video] = await decks()
    const prim = (await app.getDisplays()).primaryDisplay
    const b = prim.bounds
    await app.setFakeDisplays([
      {
        id: prim.id,
        label: 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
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
    await sleep(2000)
    const frame = async () => (await app.sampleWindowPixels(HDMI, GRID, 1920, 1080)).px
    const press = async (k) => {
      await win.evaluate(() => document.activeElement?.blur())
      await win.keyboard.press(k)
    }

    /** Presses `keys` `gap` ms apart and times label and picture from the last one. */
    const measure = async (keys, gap, moving = false) => {
      const before = await frame()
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
        while (!done) {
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
      const final = samples.at(-1)[1]
      let picture = null
      if (moving) {
        picture = samples.find(([t, px]) => t >= t0 && distance(px, before) > 5)?.[0] ?? null
      } else if (distance(final, before) > 2) {
        // The first read from which the output stays at its final picture.
        let i = samples.length - 1
        while (i > 0 && distance(samples[i - 1][1], final) <= 2) i--
        picture = samples[i][0]
      }
      const label = await win.evaluate(() => window.__label)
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
  const v = list
    .map((x) => x[key])
    .filter((n) => n !== null)
    .sort((a, b) => a - b)
  return v.length ? `${v[Math.floor(v.length / 2)]} / ${v.at(-1)}` : '-'
}
const rows = Object.entries(results).flatMap(([backend, cases]) =>
  cases.map(({ name, list }) => [
    name,
    backend,
    list.length,
    stats(list, 'label'),
    stats(list, 'picture'),
    stats(
      list.map((x) => ({
        ahead: x.label === null || x.picture === null ? null : x.picture - x.label
      })),
      'ahead'
    ),
    stats(list, 'sample')
  ])
)
rows.sort((a, b) => a[0].localeCompare(b[0]))
const report = [
  `# Key to picture and label to picture, HDMI output (${real ? dir : 'fixtures'})`,
  table(['case', 'app', 'runs', 'label ms', 'picture ms', 'label ahead ms', 'sample ms'], rows),
  'Each cell is median / worst, counted from the last key pressed.'
].join('\n\n')
fs.writeFileSync(path.join(out, 'latency.md'), `${report}\n`)
console.log(`\n${report}\n\nwritten to ${path.join(out, 'latency.md')}`)
// A run that stopped must not read as a result.
process.exit(backends().every((b) => results[b]) ? 0 : 1)
