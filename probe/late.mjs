// Probe only: where the time goes when a heavy slide is taken.
// node probe/late.mjs <label> <electron|tauri> <smoke|take,quick>
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp } from '../e2e/driver/index.mjs'

const [label, backend, parts] = process.argv.slice(2)
const media = path.join(os.tmpdir(), 'bc-late-media')
const slideLog = path.join(os.tmpdir(), `bc-late-${label}.log`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))
const num = (i) => String(i + 1).padStart(3, '0')

/** The same bytes on every runner. */
const random = (() => {
  const stream = crypto.createCipheriv('aes-128-ctr', Buffer.alloc(16), Buffer.alloc(16))
  return (n) => stream.update(Buffer.alloc(n))
})()

const crcT = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const chunk = (t, d) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(d.length)
  const body = Buffer.concat([Buffer.from(t), d])
  let c = -1
  for (const b of body) c = crcT[(c ^ b) & 0xff] ^ (c >>> 8)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE((c ^ -1) >>> 0)
  return Buffer.concat([len, body, crc])
}
function noise(w, h, level, bits = 8) {
  const ih = Buffer.alloc(13)
  ih.writeUInt32BE(w, 0)
  ih.writeUInt32BE(h, 4)
  ih[8] = 8
  ih[9] = 2
  const rows = []
  for (let y = 0; y < h; y++) {
    const row = random(w * 3)
    // Fewer random bits make a smaller file that still has to be decoded in full.
    if (bits < 8) for (let x = 0; x < row.length; x++) row[x] = (row[x] >> (8 - bits)) + ((x / 48 + y / 8) % 200)
    rows.push(Buffer.from([0]), row)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ih),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
/** About 140 MB, as in PR 213: every page is one raw noise picture. */
function bigPdf(pages) {
  const w = 1600
  const h = 970
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages} >>`
  ]
  for (let i = 0; i < pages; i++) {
    const n = 3 + i * 3
    const draw = 'q 1920 0 0 1080 0 0 cm /I Do Q'
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1920 1080] /Contents ${n + 1} 0 R /Resources << /XObject << /I ${n + 2} 0 R >> >> >>`)
    objects.push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
    objects.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${w * h * 3} >>\nstream\n`), random(w * h * 3), Buffer.from('\nendstream')]))
  }
  const out = [Buffer.from('%PDF-1.7\n')]
  let at = out[0].length
  const xref = objects.map((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from('\nendobj\n')])
    out.push(b)
    const line = `${String(at).padStart(10, '0')} 00000 n \n`
    at += b.length
    return line
  })
  out.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`))
  return Buffer.concat(out)
}

// The same files for every app.
if (!fs.existsSync(path.join(media, 'ready'))) {
  fs.mkdirSync(media, { recursive: true })
  fs.writeFileSync(path.join(media, 'source.pdf'), bigPdf(30))
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(media, `pdf-${num(i)}.png`), noise(640, 540, 0))
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(media, `still-${num(i)}.png`), noise(3840, 2160, 1))
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(media, `normal-${num(i)}.png`), noise(1920, 1080, 1, 4))
  fs.writeFileSync(path.join(media, 'ready'), '')
}

const data = tmp('bc-late-data-')
const seed = (name, source, prefix, count, extra = {}, files = [], unique = count) => {
  const id = crypto.randomUUID()
  const dir = path.join(data, 'decks', id)
  fs.mkdirSync(dir, { recursive: true })
  const slides = Array.from({ length: count }, (_, i) => ({ file: `${num(i)}.png`, notes: '' }))
  slides.forEach((s, i) => fs.linkSync(path.join(media, `${prefix}-${num(i % unique)}.png`), path.join(dir, s.file)))
  for (const f of files) fs.copyFileSync(path.join(media, f), path.join(dir, f))
  fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify({ id, name, source, width: 1920, height: 1080, slides, ...extra }))
  return { id, slides }
}
const pdf = seed('PDF', 'pdf', 'pdf', 30, { playback: 'vector' }, ['source.pdf'])
const stills = seed('Stills', 'folder', 'still', 100, {}, [], 6)
const normal = seed('Normal', 'folder', 'normal', 100, {}, [], 6)
const eventId = crypto.randomUUID()
fs.writeFileSync(path.join(data, 'events.json'), JSON.stringify([{ id: eventId, name: 'Late', deckIds: [pdf.id, stills.id, normal.id] }]))
fs.rmSync(slideLog, { force: true })

const results = {}
const add = (key, value) => (results[key] ??= []).push(value)
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)]
const spread = (a) =>
  a.length
    ? `n=${a.length} med ${Math.round(median(a))} min ${Math.round(Math.min(...a))} max ${Math.round(Math.max(...a))}`
    : 'n=0'

const app = await launchApp({
  backend,
  env: {
    PPT_SHARE_USER_DATA: data,
    PPT_OUTPUT_DUMP: path.join(tmp('bc-late-dump-'), 'dump.json'),
    PPT_ENGINE_FAKE: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: 'missing',
    PPT_KEY_HOOK_FAKE: '',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    SLIDE_LOG: slideLog,
    ELECTRON_RENDERER_URL: ''
  }
})

let logAt = 0
/** Slide replies the app logged since the last call: asked of the app, handler done, sent on. */
const handled = () => {
  const all = fs.existsSync(slideLog) ? fs.readFileSync(slideLog, 'utf8').split('\n').filter(Boolean) : []
  const rows = all.slice(logAt).map((l) => l.split(' '))
  logAt = all.length
  return rows.map(([p, bytes, i, done, ui]) => ({ path: p.replace(/[?#].*$/, ''), bytes: +bytes, in: +i, done: +done, ui: +ui }))
}

try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await sleep(1500)
  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  await app.setFakeDisplays([
    { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    { id: 515151, label: 'E2E OUTPUT', width: 1920, height: 1080, primary: false, bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 } }
  ])
  await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))
  await sleep(3000)
  const dispatch = (a) => win.evaluate((x) => window.api.dispatch(x), a)
  const canvas = (w, h) => win.evaluate(([e, v]) => window.api.setEventCanvas(e, v), [eventId, { width: w, height: h }])
  const output = (js) => app.evalInWindow('Bridgecast HDMI', js)
  const windows = {
    hdmi: ['.output-layer', output],
    omt: ['.output-layer', (js) => app.evalInWindow('Bridgecast OMT', js)],
    monitor: ['.screen .pgm-layer', (js) => win.evaluate(js)]
  }
  // When each slide's layer is added, its PNG has loaded, and the layer is on screen.
  const PROBE = (layer) => `(() => {
    window.__first = {}
    window.__seen = []
    window.__long = []
    window.__res = []
    new PerformanceObserver((l) => l.getEntries().forEach((e) => {
      if (e.name.includes('slide') || e.name.includes(':47613')) window.__res.push([e.name, performance.timeOrigin + e.startTime, performance.timeOrigin + e.responseEnd])
    })).observe({ type: 'resource' })
    const now = () => performance.timeOrigin + performance.now()
    const note = (phase, url) => { window.__first[phase + ' ' + url.replace(/^.*?([0-9a-f-]{36}\\/\\d+\\.png).*$/, '$1')] ??= now() }
    const urlOf = (l) => l.querySelector('.pdf-box')?.dataset.slide ?? l.querySelector('img')?.getAttribute('src')
    let last
    const tick = () => {
      for (const l of document.querySelectorAll('${layer}')) {
        const u = urlOf(l)
        if (u) note('added', u)
      }
      const top = [...document.querySelectorAll('${layer}:not([data-state=pending])')].at(-1)
      const u = (top && urlOf(top)) || ''
      if (u) note('shown', u)
      if (u !== last) { last = u; window.__seen.push([now(), u]) }
    }
    document.addEventListener('load', (e) => { const u = e.target.getAttribute?.('src'); if (u) note('loaded', u) }, true)
    new MutationObserver(tick).observe(document.body, { subtree: true, childList: true, attributes: true })
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ entryTypes: ['longtask'] })
    return true
  })()`
  await dispatch({ type: 'take', deckId: stills.id, file: stills.slides[0].file })
  await sleep(4000)
  for (const [layer, run] of Object.values(windows)) await run(PROBE(layer))

  await win.evaluate(() => {
    window.__keys = []
    addEventListener('keydown', () => window.__keys.push(performance.timeOrigin + performance.now()), true)
  })
  await canvas(1920, 1080)
  const take = async (deck, file) => {
    for (const [, run] of Object.values(windows)) await run('(window.__first = {}, window.__long = [], window.__res = [], true)')
    handled()
    const t = await win.evaluate(async (a) => {
      const t = performance.timeOrigin + performance.now()
      await window.api.dispatch(a)
      return t
    }, { type: 'take', deckId: deck.id, file })
    await sleep(5000)
    const seen = {}
    const asks = []
    for (const [name, [, run]] of Object.entries(windows)) {
      for (const [url, asked, had] of await run('window.__res')) asks.push({ w: name, url: url.replace(/[?#].*$/, ''), asked, had })
      const first = await run('window.__first')
      const at = (phase) => first[`${phase} ${deck.id}/${file}`]
      seen[name] = { added: at('added') - t, loaded: at('loaded') - t, shown: at('shown') - t }
      seen[name].long = Math.max(0, ...(await run('window.__long')))
    }
    return { seen, asks: asks.sort((a, b) => a.asked - b.asked), t }
  }
  const timeline = (title, { asks, t }, rows) => {
    const ms = (v) => Math.round(v - t)
    const short = (u) => u.replace(/([0-9a-f]{4})[0-9a-f-]{32}\//, '$1/')
    for (const a of asks) console.log(`TIMELINE ${label} ${title}: page ${a.w} ${short(a.url)} asked ${ms(a.asked)} had ${ms(a.had)}`)
    for (const r of rows) console.log(`TIMELINE ${label} ${title}: app ${short(r.path)} ${r.bytes} B in ${ms(r.in)} done ${ms(r.done)} sent ${ms(r.ui)}`)
  }
  if (parts === 'smoke') {
    const got = await take(pdf, pdf.slides[3].file)
    const { seen } = got
    timeline('smoke', got, handled())
    console.log(`SMOKE ${label}: take to picture on HDMI ${Math.round(seen.hdmi.shown)} ms`)
    if (!Number.isFinite(seen.hdmi.shown)) throw new Error('no picture')
  }
  if (parts.includes('take')) {
    const cases = [
      // As PR 213 measured it: a still on air, then a take of a PDF slide.
      ['pdf-140MB', pdf, (i) => (i * 7) % 30, (i) => [stills, i % 4]],
      // Every take a slide nothing has prepared: four further than the last one.
      ['image-25MB', stills, (i) => 5 + i * 4, (i) => [pdf, i]],
      ['image-3MB', normal, (i) => 5 + i * 4, (i) => [pdf, i]]
    ]
    for (const [name, deck, index, before] of cases) {
      console.log(`MEDIA ${name}: ${(fs.statSync(path.join(data, 'decks', deck.id, deck.slides[0].file)).size / 1e6).toFixed(1)} MB per slide PNG`)
      for (let i = 0; i < 20; i++) {
        const [base, at] = before(i)
        await dispatch({ type: 'take', deckId: base.id, file: base.slides[at].file })
        await sleep(2500)
        const file = deck.slides[index(i)].file
        const got = await take(deck, file)
        const { seen } = got
        for (const [w, row] of Object.entries(seen)) {
          for (const k of ['added', 'loaded', 'shown']) {
            if (Number.isFinite(row[k])) add(`${name} ${w} ${k}`, row[k])
            else add(`${name} ${w} ${k} missing`, 1)
          }
          add(`${name} ${w} longest main-thread task`, row.long)
          if (Number.isFinite(row.shown - row.added)) add(`${name} ${w} wait`, row.shown - row.added)
        }
        const rows = handled()
        if (i < 2) timeline(`${name} take ${i}`, got, rows)
        // One request of the taken slide, window by window: the k-th ask is the k-th reply.
        const want = `${deck.id}/${file}`
        const asked = got.asks.filter((a) => a.url.endsWith(want))
        const replied = rows.filter((r) => r.path.endsWith(want)).sort((a, b) => a.in - b.in)
        for (const [k, a] of asked.entries()) {
          add(`${name} ${a.w} req 0 ask to page has it`, a.had - a.asked)
          const r = asked.length === replied.length && replied[k]
          if (!r) continue
          add(`${name} ${a.w} req 1 ask to app`, r.in - a.asked)
          add(`${name} ${a.w} req 2 handler`, r.done - r.in)
          add(`${name} ${a.w} req 3 handler to sent`, r.ui - r.done)
          add(`${name} ${a.w} req 4 sent to page`, a.had - r.ui)
        }
        if (asked.length !== replied.length) add(`${name} unmatched requests`, asked.length - replied.length)
      }
    }
  }

  if (parts.includes('quick')) {
    const firstAt = (list, t, want) => {
      if (list.filter((e) => e[0] < t).at(-1)?.[1].includes(want)) return 0
      const hit = list.find((e) => e[0] >= t && e[1].includes(want))
      return hit ? Math.round(hit[0] - t) : 99999
    }
    for (let n = 0; n < 3; n++) {
      await dispatch({ type: 'take', deckId: stills.id, file: stills.slides[0].file })
      await sleep(5000)
      for (let i = 0; i < 10; i++) {
        await win.keyboard.press('ArrowRight')
        await sleep(70)
      }
      await sleep(8000)
      const keys = (await win.evaluate(() => window.__keys)).slice(-10)
      for (const [w, [, run]] of Object.entries(windows)) {
        const list = await run('window.__seen')
        const at = (t) => {
          const v = list.filter((e) => e[0] <= t).at(-1)?.[1] ?? ''
          return stills.slides.findIndex((x) => v.includes(`${stills.id}/${x.file}`))
        }
        add(`quick-25MB ${w} after last key`, firstAt(list, keys[9], `${stills.id}/${stills.slides[10].file}`))
        add(`quick-25MB ${w} slides behind`, Math.max(...keys.map((t, i) => i - at(t))))
      }
    }
  }

  for (const [k, v] of Object.entries(results)) console.log(`RESULT ${label} ${k}: ${spread(v)}`)
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
process.exit(0)
