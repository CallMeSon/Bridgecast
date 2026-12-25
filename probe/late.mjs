// Probe only: where the time goes when a heavy slide is taken.
// node probe/late.mjs <label> <electron|tauri> <smoke|take,quick|checks|kv,ranges>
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
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(media, `normal-${num(i)}.png`), noise(1920, 1080, 1, 6))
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
// For the checks of variant D: files that are deleted or looked at, not shown.
const gone = parts === 'checks' ? seed('Gone', 'folder', 'still', 3, {}, ['source.pdf']) : null
if (gone) {
  fs.writeFileSync(path.join(data, 'decks', pdf.id, 'original.pptx'), 'not for a page')
  if (process.env.PROBE_VIDEO) fs.copyFileSync(process.env.PROBE_VIDEO, path.join(data, 'decks', gone.id, '001.mp4'))
}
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

/** Variant D: what the mapped folder answers, next to slide://. Printed, not judged. */
async function checks({ win, output, omt }) {
  const M = 'https://bridgecast-slides.example'
  const S = 'http://slide.localhost'
  const say = (title, value) => console.log(`CHECK ${title}: ${value}`)
  const inPage = (run, fn, ...args) => run(`(${fn})(...${JSON.stringify(args)})`)
  const get = async (url, init) => {
    try {
      const r = await fetch(url, init)
      const bytes = (await r.arrayBuffer()).byteLength
      const h = ['content-range', 'content-length', 'accept-ranges', 'cache-control', 'last-modified']
        .map((k) => `${k}=${r.headers.get(k)}`).join(' ')
      return `${r.status}, ${bytes} B, ${h}`
    } catch (e) {
      return `refused (${e.message})`
    }
  }
  const img = (url, cross) => new Promise((done) => {
    const i = new Image()
    if (cross) i.crossOrigin = 'anonymous'
    i.onerror = () => done('not loaded')
    i.onload = () => {
      const c = document.createElement('canvas')
      const x = c.getContext('2d')
      x.drawImage(i, 0, 0, 1, 1)
      try {
        x.getImageData(0, 0, 1, 1)
        done(`loaded ${i.naturalWidth} wide, canvas readable`)
      } catch {
        done(`loaded ${i.naturalWidth} wide, canvas tainted`)
      }
    }
    i.src = url
  })
  const png = `${stills.id}/001.png`
  const doc = `${pdf.id}/source.pdf`

  // Access kinds, ranges, canvas.
  let n = 0
  for (const [name, base] of [['mapped ALLOW', M], ['mapped DENY_CORS', 'https://bc-denycors.example'], ['mapped DENY', 'https://bc-deny.example'], ['slide://', S]]) {
    say(`${name} fetch png`, await inPage(output, get, `${base}/${png}?n=${n++}`))
    say(`${name} img`, await inPage(output, img, `${base}/${png}?n=${n++}`, false))
    say(`${name} img crossorigin`, await inPage(output, img, `${base}/${png}?n=${n++}`, true))
    for (const range of ['bytes=10-19', 'bytes=0-', 'bytes=-100', 'bytes=100000000-100000009'])
      say(`${name} fetch source.pdf Range ${range}`, await inPage(output, get, `${base}/${doc}?n=${n++}`, { headers: { Range: range } }))
    say(`${name} HEAD source.pdf`, await inPage(output, get, `${base}/${doc}?n=${n++}`, { method: 'HEAD' }))
  }

  // Names slide:// refuses.
  for (const name of [`${pdf.id}/deck.json`, `${pdf.id}/original.pptx`, `${pdf.id}/`, '', 'events.json', '../events.json', '%2e%2e/events.json', '..%2Fevents.json', '..%5Cevents.json', `${pdf.id}/..%2F..%2Fevents.json`, `${pdf.id}/..%5C..%5Cevents.json`, `${pdf.id}/001.png:x`, `${pdf.id}/001.PNG`]) {
    const short = name.replace(pdf.id, '<deck>')
    const at = async (base) => (await inPage(output, get, `${base}/${name}`)).split(', content-range')[0]
    say(`name '${short}'`, `mapped ${await at(M)} | slide:// ${await at(S)}`)
  }

  // Who can read.
  say('operator window fetch', await win.evaluate(get, `${M}/${png}?n=${n++}`))
  say('window with no mapping (OMT) fetch', await inPage(omt, get, `${M}/${png}?n=${n++}`))
  say('window with no mapping (OMT) img', await inPage(omt, img, `${M}/${png}?n=${n++}`, false))

  // A deck that arrives after the mapping, then changes.
  const later = crypto.randomUUID()
  const laterDir = path.join(data, 'decks', later)
  fs.mkdirSync(laterDir)
  for (const [name, base] of [['mapped', M], ['slide://', S]]) {
    const file = path.join(laterDir, '001.png')
    fs.rmSync(file, { force: true })
    fs.copyFileSync(path.join(media, 'still-001.png'), file)
    const url = `${base}/${later}/001.png`
    say(`${name} file added after the start`, await inPage(output, img, url, false))
    say(`${name} fetch of it`, await inPage(output, get, url))
    fs.rmSync(file)
    fs.copyFileSync(path.join(media, 'normal-001.png'), file)
    say(`${name} changed file, same URL, img`, await inPage(output, img, url, false))
    say(`${name} changed file, same URL, fetch`, await inPage(output, get, url))
    say(`${name} changed file, ?v=2, img`, await inPage(output, img, `${url}?v=2`, false))
  }

  // Delete: a picture that is open, then a large file while it is being read.
  const goneDir = path.join(data, 'decks', gone.id)
  const remove = (file) => {
    try {
      fs.rmSync(file, { recursive: true })
      return 'deleted'
    } catch (e) {
      return `delete failed: ${e.code}`
    }
  }
  const video = path.join(goneDir, '001.mp4')
  if (fs.existsSync(video)) {
    for (let round = 0; round < 3; round++)
      for (const [name, base] of [['mapped', M], ['slide://', S]]) {
        const row = await inPage(output, async (url) => {
          const v = document.createElement('video')
          v.muted = true
          v.preload = 'auto'
          v.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:99999'
          let waits = 0
          v.addEventListener('waiting', () => waits++)
          const timed = async (event, act) => {
            const t = performance.now()
            const hit = new Promise((r) => v.addEventListener(event, () => r(true), { once: true }))
            act()
            return (await Promise.race([hit, new Promise((r) => setTimeout(() => r(false), 30000))])) ? Math.round(performance.now() - t) : 'never'
          }
          const out = []
          out.push(`first frame ${await timed('loadeddata', () => { v.src = url; document.body.append(v) })} ms`)
          out.push(`playing ${await timed('playing', () => void v.play())} ms`)
          for (const at of [0.9, 0.1, 0.5, 0.75]) out.push(`seek ${at * 100}% ${await timed('seeked', () => (v.currentTime = v.duration * at))} ms`)
          const before = waits
          await new Promise((r) => setTimeout(r, 8000))
          const q = v.getVideoPlaybackQuality()
          out.push(`8 s of play: ${waits - before} stalls, ${q.droppedVideoFrames} of ${q.totalVideoFrames} frames dropped`)
          v.removeAttribute('src')
          v.load()
          v.remove()
          return out.join(', ')
        }, `${base}/${gone.id}/001.mp4?n=${n++}`)
        say(`${name} video (${(fs.statSync(video).size / 1e6).toFixed(0)} MB) round ${round}`, row)
      }
  } else say('video', 'no file')

  const open = `${M}/${gone.id}/001.png`
  await inPage(output, async (url) => {
    window.__open = new Image()
    window.__open.src = url
    window.__open.style.cssText = 'position:fixed;left:0;top:0;width:100%'
    document.body.append(window.__open)
    await window.__open.decode()
  }, open)
  say('delete an open picture', remove(path.join(goneDir, '001.png')))
  say('deleted picture, same URL, fetch', await inPage(output, get, open))
  say('deleted picture, same URL, img', await inPage(output, img, open, false))
  await inPage(output, (url) => {
    window.__open.remove()
    window.__big = fetch(url)
      .then((r) => r.arrayBuffer())
      .then((b) => `${b.byteLength} B read`, (e) => `failed (${e.message})`)
    return true
  }, `${M}/${gone.id}/source.pdf`)
  await sleep(30)
  say('delete the deck folder while a 140 MB file is read', remove(goneDir))
  say('that read', await output('window.__big'))
  say('after it, fetch', await inPage(output, get, `${M}/${gone.id}/source.pdf?n=${n++}`))
}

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
    // The OMT window gets no mapping in the checks: does another window's mapping reach it?
    ...(parts === 'checks' ? { PROBE_UNMAPPED: 'omt-' } : {}),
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
      if (e.name.includes('slide') || e.name.includes(':47613') || e.name.includes('bridgecast-kv')) window.__res.push([e.name, performance.timeOrigin + e.startTime, performance.timeOrigin + e.responseEnd])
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
      if (u) {
        note('shown', u)
        requestAnimationFrame(() => requestAnimationFrame(() => note('painted', u)))
      }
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
  if (parts === 'checks') await checks({ win, output, omt: windows.omt[1] })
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
      ['image-5MB', normal, (i) => 5 + i * 4, (i) => [pdf, i]]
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
    for (let n = 0; n < 5; n++) {
      await dispatch({ type: 'take', deckId: stills.id, file: stills.slides[0].file })
      await sleep(5000)
      for (const [, [, run]] of Object.entries(windows)) await run('(window.__first = {}, window.__res = [], true)')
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
        // The last picture, step by step, all from the tenth key.
        const last = `${stills.id}/${stills.slides[10].file}`
        const first = await run('window.__first')
        for (const phase of ['added', 'loaded', 'shown', 'painted'])
          if (first[`${phase} ${last}`]) add(`quick-25MB ${w} last ${phase}`, first[`${phase} ${last}`] - keys[9])
        const res = (await run('window.__res'))
          .map(([url, asked, had]) => ({ url: url.replace(/[?#].*$/, ''), asked, had }))
          .filter((r) => r.url.includes(stills.id) && !r.url.includes('/thumbs/'))
          .map((r) => ({ ...r, index: Number(r.url.slice(-7, -4)) - 1 }))
        const own = res.filter((r) => r.index === 10).sort((a, b) => a.asked - b.asked)[0]
        if (own) {
          add(`quick-25MB ${w} last request asked`, own.asked - keys[9])
          add(`quick-25MB ${w} last request had`, own.had - keys[9])
        }
        // Requests for slides already passed, and for neighbours, still open at the tenth key.
        for (const [kind, rows] of [['passed', res.filter((r) => r.index >= 1 && r.index <= 9)], ['other', res.filter((r) => r.index > 10 || r.index < 1)]]) {
          const open = rows.filter((r) => r.asked < keys[9] && r.had > keys[9])
          add(`quick-25MB ${w} ${kind} requests open at the last key`, open.length)
          add(`quick-25MB ${w} ${kind} requests begun after the last key`, rows.filter((r) => r.asked >= keys[9]).length)
          if (open.length) add(`quick-25MB ${w} ${kind} requests, the last open one ends`, Math.max(...open.map((r) => r.had)) - keys[9])
        }
        console.log(`QUICK ${label} run ${n} ${w}: ${res.sort((a, b) => a.asked - b.asked).map((r) => `${r.index}@${Math.round(r.asked - keys[9])}..${Math.round(r.had - keys[9])}`).join(' ')}`)
      }
    }
  }

  if (parts.includes('kv')) {
    await win.evaluate(([e, p]) => window.api.setKv(e, p), [eventId, path.join(media, 'still-001.png')])
    for (let n = 0; n < 3; n++) {
      await dispatch({ type: 'take', deckId: pdf.id, file: pdf.slides[n].file })
      await sleep(3000)
      for (const [, [, run]] of Object.entries(windows)) await run('(window.__seen = [], window.__res = [], true)')
      const t = await win.evaluate(async () => {
        const t = performance.timeOrigin + performance.now()
        await window.api.dispatch({ type: 'toggleKv' })
        return t
      })
      await sleep(5000)
      for (const [w, [, run]] of Object.entries(windows)) {
        const hit = (await run('window.__seen')).find((e) => /kv/.test(e[1]))
        if (hit) add(`key visual ${w} shown`, hit[0] - t)
        if (n === 0) console.log(`KV ${label} ${w}: shown ${hit ? hit[1].replace(/[0-9a-f-]{36}/, '<event>') : 'nothing'}, asked ${JSON.stringify((await run('window.__res')).filter((r) => /kv/.test(r[0])).map((r) => r[0].split('/')[2]))}`)
      }
      await dispatch({ type: 'toggleKv' })
      await sleep(1000)
    }
  }

  if (parts.includes('ranges')) {
    const size = fs.statSync(path.join(media, 'source.pdf')).size
    const small = fs.statSync(path.join(media, 'pdf-001.png')).size
    for (const [name, file, range] of [
      ['end past the size', 'source.pdf', `bytes=${size - 10}-${size + 5000}`],
      ['a 2 MB ask of a smaller file', '001.png', 'bytes=0-2097151'],
      ['start past the size', 'source.pdf', `bytes=${size + 10}-${size + 20}`]
    ]) {
      const url = `https://bridgecast-slides.example/${pdf.id}/${file}`
      const got = await output(`fetch(${JSON.stringify(url)}, { headers: { Range: ${JSON.stringify(range)} } })
        .then(async (r) => r.status + ', ' + (await r.arrayBuffer()).byteLength + ' B, ' + r.headers.get('content-range'), (e) => 'refused (' + e.message + ')')`)
      console.log(`CHECK ${name} (file ${file === '001.png' ? small : size} B, ${range}): ${got}`)
    }
  }

  for (const [k, v] of Object.entries(results)) console.log(`RESULT ${label} ${k}: ${spread(v)}`)
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
process.exit(0)
