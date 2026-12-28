// A heavy PDF page must not hold back a take (AC-026.5): quick Next, then picture and label agree
// while pdf.js is still drawing. Run: npm run test:e2e:slide-latency (builds first)
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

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
const PAGES = 7

/** A PDF whose every page takes pdf.js seconds: hundreds of thousands of small rectangles. */
function heavyPdf(rects = 250_000) {
  let ops = ''
  for (let i = 0; i < rects; i++) ops += `${(i * 7) % 1900} ${(i * 13) % 1060} 9 9 re f\n`
  const stream = zlib.deflateSync(ops)
  const kids = Array.from({ length: PAGES }, (_, i) => `${i + 4} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${PAGES} >>`,
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`),
      stream,
      Buffer.from('\nendstream')
    ]),
    ...Array(PAGES).fill(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1920 1080] /Contents 3 0 R >>'
    )
  ]
  let out = Buffer.from('%PDF-1.7\n')
  const at = objects.map((o, i) => {
    const offset = out.length
    out = Buffer.concat([
      out,
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.from(o),
      Buffer.from('\nendobj\n')
    ])
    return offset
  })
  const xref = at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  return Buffer.concat([
    out,
    Buffer.from(
      `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${xref}` +
        `trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`
    )
  ])
}

const userData = mkTmp('ppt-share-latency-')
const deckId = crypto.randomUUID()
const deckDir = path.join(userData, 'decks', deckId)
fs.mkdirSync(deckDir, { recursive: true })
const slides = Array.from({ length: PAGES }, (_, i) => ({ file: `00${i + 1}.png`, notes: '' }))
for (const s of slides) fs.writeFileSync(path.join(deckDir, s.file), png([40, 80, 220]))
fs.writeFileSync(path.join(deckDir, 'source.pdf'), heavyPdf())
fs.writeFileSync(
  path.join(deckDir, 'deck.json'),
  JSON.stringify({
    id: deckId,
    name: 'Heavy',
    source: 'pdf',
    playback: 'vector',
    width: 1920,
    height: 1080,
    slides
  })
)
const pictures = crypto.randomUUID()
const picturesDir = path.join(userData, 'decks', pictures)
fs.mkdirSync(picturesDir)
const stills = Array.from({ length: 20 }, (_, i) => ({
  file: `${String(i + 1).padStart(3, '0')}.png`,
  notes: ''
}))
for (const [i, s] of stills.entries())
  fs.writeFileSync(path.join(picturesDir, s.file), png([12 * i, 200, 90]))
fs.writeFileSync(
  path.join(picturesDir, 'deck.json'),
  JSON.stringify({
    id: pictures,
    name: 'Pictures',
    source: 'folder',
    width: 1920,
    height: 1080,
    slides: stills
  })
)
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: crypto.randomUUID(), name: 'Latency', deckIds: [deckId, pictures] }])
)

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: path.join(mkTmp('ppt-share-latency-dump-'), 'dump.json'),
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

/** What a surface shows: the slide of its newest layer that is on screen. */
const TOP = (layer) =>
  `[...document.querySelectorAll('${layer}:not([data-state=pending]) .pdf-box')].at(-1)?.dataset.slide ?? ''`

try {
  await win.waitForSelector('.app')
  const row = win.locator('.deck', { hasText: 'Heavy' })
  await row.waitFor()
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
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
  await row.click()
  const monitor = () => win.evaluate(TOP('.screen .pgm-layer'))
  const output = () => app.evalInWindow('Bridgecast HDMI', TOP('.output-layer'))
  const label = () => win.evaluate(() => document.querySelector('.pgm-status .note')?.textContent)
  const has = async (read, file) => String(await read()).includes(file)

  for (let i = 0; i < 100 && !(await has(output, '/001.png')); i++) await sleep(100)
  check(await has(output, '/001.png'), 'the first slide is on the output')

  for (let i = 0; i < 4; i++) {
    await win.keyboard.press('ArrowRight')
    await sleep(60)
  }
  // Far less than the seconds pdf.js needs for one of these pages, with room for a slow CI PC.
  await sleep(600)
  check(
    await has(output, '/005.png'),
    'quick Next on a heavy PDF: the output shows the last slide',
    await output()
  )
  check(await has(monitor, '/005.png'), 'and so does the Program monitor', await monitor())
  check((await label()) === 'Audience sees slide 5', 'and the label names it', await label())
  // Without the mark the output waits 1.5 s before it reports ready. pdf.js keeps the page busy,
  // so wait for the entry rather than a fixed time.
  const painted = await app.evalInWindow(
    'Bridgecast HDMI',
    `new Promise((res) => {
      new PerformanceObserver((l) => {
        if (l.getEntries().some((e) => e.url.endsWith('/005.png'))) res(true)
      }).observe({ type: 'element', buffered: true })
      setTimeout(() => res(false), 10000)
    })`
  )
  check(painted, 'the PDF slide picture reports its paint')

  // The browser answers decodes one after another, so a slide that is ready must not queue behind
  // its neighbours: here the queue never answers again. Rust app only.
  if (app.backend === 'tauri') {
    const inHdmi = (js) => app.evalInWindow('Bridgecast HDMI', js)
    await inHdmi(`(() => {
      const decode = HTMLImageElement.prototype.decode
      window.__decoded = []
      HTMLImageElement.prototype.decode = function () {
        const done = window.__stuck ? new Promise(() => {}) : decode.call(this)
        done.then(() => window.__decoded.push(this.src), () => {})
        return done
      }
      return true
    })()`)
    await win.locator('.deck', { hasText: 'Pictures' }).click()
    const ahead = `window.__decoded.some((u) => u.includes('${pictures}/002.png'))`
    for (let i = 0; i < 100 && !(await inHdmi(ahead)); i++) await sleep(100)
    check(await inHdmi(ahead), 'the next slide is decoded ahead')
    await inHdmi('(window.__stuck = true)')
    await win.keyboard.press('ArrowRight')
    const up = () =>
      inHdmi(
        `[...document.querySelectorAll('.output-layer:not([data-state=pending]) img')].at(-1)?.src ?? ''`
      )
    // Its full or its small picture: a window kept busy by the PDF may take the small one.
    for (let i = 0; i < 50 && !(await up()).includes('/002.'); i++) await sleep(100)
    check(
      (await up()).includes(`${pictures}/`) && (await up()).includes('/002.'),
      'a slide decoded ahead goes up without waiting for the decode queue',
      await up()
    )

    // The small pictures are loaded for the slides around the one on air.
    const small = `performance.getEntriesByType('resource').some((e) => e.name.includes('${pictures}/thumbs/012.jpg') && e.responseEnd)`
    for (let i = 0; i < 100 && !(await inHdmi(small)); i++) await sleep(100)
    for (let i = 0; i < 10; i++) {
      await win.keyboard.press('ArrowRight')
      await sleep(60)
    }
    for (let i = 0; i < 50 && !(await up()).includes('/012.'); i++) await sleep(100)
    check(
      (await up()).includes(`${pictures}/`) && (await up()).includes('/012.'),
      'quick Next to a slide not decoded yet shows it, small first',
      await up()
    )
    const read = await inHdmi(
      `performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('${pictures}/0')).map((n) => n.split('/').pop())`
    )
    check(
      !['007.png', '008.png', '009.png', '010.png'].some((f) => read.includes(f)),
      'and the slides passed by are never read',
      read.join(' ')
    )
    await inHdmi('(window.__stuck = false, true)')
  }
} finally {
  await app.close().catch(() => undefined)
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
}
