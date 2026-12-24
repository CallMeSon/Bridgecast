// Throwaway (#196): replays the measured show until a command gets no answer.
// PLAN: comma list of sections; SURF: hdmi,omt; CANVAS: 1080|2160
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp } from '../e2e/driver/index.mjs'

const plan = (process.env.PLAN ?? 'pdf,stills,takes').split(',')
const surf = (process.env.SURF ?? 'hdmi,omt').split(',')
const kinds = (process.env.TAKES ?? 'pdf,video,stills,web,kv').split(',')
const minutes = Number(process.env.MINUTES ?? 8)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
const chunk = (t, d) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(d.length)
  const body = Buffer.concat([Buffer.from(t), d])
  let c = -1; for (const b of body) c = crcT[(c ^ b) & 0xff] ^ (c >>> 8)
  const crc = Buffer.alloc(4); crc.writeUInt32BE((c ^ -1) >>> 0)
  return Buffer.concat([len, body, crc])
}
function noise(w, h) {
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2
  const rows = []
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0]), crypto.randomBytes(w * 3))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 0 })), chunk('IEND', Buffer.alloc(0))])
}
/** About 140 MB: every page is one raw noise picture. */
function bigPdf(pages) {
  const w = 1600, h = 970
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages} >>`]
  for (let i = 0; i < pages; i++) {
    const n = 3 + i * 3
    const draw = 'q 1920 0 0 1080 0 0 cm /I Do Q'
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1920 1080] /Contents ${n + 1} 0 R /Resources << /XObject << /I ${n + 2} 0 R >> >> >>`)
    objects.push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
    objects.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${w * h * 3} >>\nstream\n`), crypto.randomBytes(w * h * 3), Buffer.from('\nendstream')]))
  }
  const parts = [Buffer.from('%PDF-1.7\n')]
  let at = parts[0].length
  const xref = objects.map((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from('\nendobj\n')])
    parts.push(b)
    const line = `${String(at).padStart(10, '0')} 00000 n \n`
    at += b.length
    return line
  })
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`))
  return Buffer.concat(parts)
}

const data = tmp('bc-hang-')
const ids = []
const seed = (name, source, pngs, extra = {}, files = {}) => {
  const id = crypto.randomUUID()
  const dir = path.join(data, 'decks', id)
  fs.mkdirSync(dir, { recursive: true })
  const slides = pngs.map((b, i) => {
    const file = String(i + 1).padStart(3, '0') + '.png'
    fs.writeFileSync(path.join(dir, file), b)
    return { file, notes: '', ...(extra.slide ?? {}) }
  })
  for (const [f, b] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), b)
  const { slide: _s, ...rest } = extra
  fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify({ id, name, source, width: 1920, height: 1080, slides, ...rest }))
  ids.push(id)
  return { id, slides }
}
const mp4 = path.join(data, 'v.mp4')
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=180', '-f', 'lavfi', '-i', 'sine=440:d=180', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-b:v', '2100k', '-minrate', '2100k', '-maxrate', '2100k', '-bufsize', '2100k', '-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '128k', ...(process.env.FASTSTART ? ['-movflags', '+faststart'] : []), mp4])
const small = () => noise(640, 540)
const pdf = seed('PDF', 'pdf', Array.from({ length: 30 }, small), { playback: 'vector' }, { 'source.pdf': bigPdf(30) })
const video = seed('Video', 'folder', [small()], { slide: { video: '001.mp4' } }, { '001.mp4': fs.readFileSync(mp4) })
const stills = seed('Stills', 'folder', Array.from({ length: 12 }, () => noise(3840, 2160)))
const web = seed('Web', 'web', [noise(192, 108)], { web: { url: 'about:blank' } })
fs.writeFileSync(path.join(data, 'events.json'), JSON.stringify([{ id: crypto.randomUUID(), name: 'Hang', deckIds: ids }]))
const kv = path.join(data, 'kv.png')
fs.writeFileSync(kv, noise(800, 600))
console.log('media', fs.statSync(mp4).size, 'mp4 bytes')

const app = await launchApp({
  env: { PPT_SHARE_USER_DATA: data, PPT_OUTPUT_DUMP: path.join(tmp('bc-hang-d-'), 'd.json'), PPT_ENGINE_FAKE: '1', PPT_OMT_FAKE: '1', PPT_NDI_FAKE: 'missing', PPT_KEY_HOOK_FAKE: '', PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1', ELECTRON_RENDERER_URL: '' }
})
const t0 = Date.now()
console.log(await app.raw.browser.version())
const say = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, Date.now(), ...a)
let step = 'start'
let takes = 0
let done = false
const finish = async (code) => {
  if (done) return
  done = true
  setTimeout(() => process.exit(code), 4000)
  await app.close().catch(() => {})
  process.exit(code)
}
const win = await app.firstWindow()
await win.waitForSelector('.app')
const ASK = `(async () => { const t = performance.now(); const r = await Promise.race([window.api.getSession().then(() => true), new Promise((r) => setTimeout(() => r(false), 25000))]); return r ? performance.now() - t : -1 })()`
const FILE = (u) => `Promise.race([fetch(${JSON.stringify(u)}).then((r) => r.arrayBuffer()).then((b) => b.byteLength, String), new Promise((r) => setTimeout(() => r('no answer'), 15000))])`
let slowest = 0
void (async () => {
  while (!done) {
    const ms = await win.evaluate(ASK).catch((e) => String(e))
    if (ms === -1) {
      say(`HANG at "${step}", after ${takes} takes`)
      const u = `http://slide.localhost/${pdf.id}/001.png`
      for (const k of ['main', 'hdmi', 'omt', 'memory back', 'main', 'hdmi', 'omt']) {
        if (k === 'memory back') {
          if (!process.env.HOG) break
          spawnSync('taskkill', ['/F', '/IM', 'hog.exe'])
          await sleep(15000)
          say('the memory is free again since 15 s')
          continue
        }
        const js = `(async () => [${FILE(u)}, ${ASK}])().then((a) => Promise.all(a))`
        const r = k === 'main' ? await win.evaluate(js) : await app.evalInWindow(k === 'hdmi' ? 'Bridgecast HDMI' : 'Bridgecast OMT', js).catch(String)
        say(`page ${k}: file ${r?.[0]}, command ${r?.[1]}`)
      }
      return finish(42)
    }
    if (typeof ms === 'number') slowest = Math.max(slowest, ms)
    else if (!done) {
      say(`DIED at "${step}", after ${takes} takes, exit code ${app.raw.child.exitCode}: ${ms.slice(0, 120)}`)
      return finish(43)
    }
    await sleep(1000)
  }
})()

// The hog's last line says how much it held, and the PDF reader says when a part fails.
let hogSaid = 'no hog'
if (process.env.HOG)
  spawn(process.env.HOG_EXE, [process.env.HOG], { stdio: ['ignore', 'pipe', 'ignore'] }).stdout.on('data', (d) => (hogSaid = String(d).trim().split('\n').at(-1)))
let pdfErrors = 0
let pagesDrawn = 'not looked'
const watch = (page) =>
  page.on('console', async (m) => {
    if (!/\[pdf\]|out of memory/i.test(m.text())) return
    if (pdfErrors++ < 4) say(`console in ${await page.title().catch(() => '?')}: ${m.text().slice(0, 200)}`)
  })
for (const context of app.raw.browser.contexts()) {
  context.pages().forEach(watch)
  context.on('page', watch)
}

const prim = (await app.getDisplays()).primaryDisplay
const b = prim.bounds
await app.setFakeDisplays([
  { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
  { id: 515151, label: 'E2E OUTPUT', width: 1920, height: 1080, primary: false, bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 } }
])
const eventId = await win.evaluate(async () => (await window.api.getSession()).eventId)
if (surf.includes('hdmi')) await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
if (surf.includes('omt')) await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))
await win.evaluate(([e, p]) => window.api.setKv(e, p), [eventId, kv])
const dispatch = (a) => { takes++; return win.evaluate((x) => window.api.dispatch(x), a) }
const take = (d) => dispatch({ type: 'take', deckId: d.id, file: d.slides[0].file })
const next = async (n, gap) => { for (let i = 0; i < n; i++) { await win.keyboard.press('ArrowRight'); takes++; await sleep(gap) } }
const end = Date.now() + minutes * 60_000
const sections = {
  async pdf() {
    step = 'pdf'; await take(pdf); await sleep(5000); await next(20, 900)
    for (const i of [3, 25, 8, 17, 1, 22, 12, 26, 5, 19]) { await dispatch({ type: 'goto', index: i }); await sleep(1500) }
    await take(pdf); await sleep(2500); await next(10, 70); await sleep(6000)
  },
  async stills() {
    step = 'stills'; await take(stills); await sleep(3000); await next(9, 900)
    for (const i of [0, 11, 4]) { await dispatch({ type: 'goto', index: i }); await sleep(2000) }
    await take(stills); await sleep(2500); await next(10, 70); await sleep(6000)
  },
  // Random fast operation: any deck, any slide, Key visual and Black, 60 ms to 1.5 s apart.
  async chaos() {
    step = 'chaos'
    const pick = (a) => a[Math.floor(Math.random() * a.length)]
    for (let i = 0; i < 60 && Date.now() < end; i++) {
      const k = pick(['pdf', 'pdf', 'video', 'video', 'stills', 'stills', 'next', 'next', 'kv', 'black'])
      step = `chaos ${takes} ${k}`
      if (k === 'next') await next(4, 80)
      else if (k === 'kv') await dispatch({ type: 'toggleKv' })
      else if (k === 'black') await dispatch({ type: 'toggleBlack' })
      else { const d = { pdf, video, stills }[k]; await dispatch({ type: 'take', deckId: d.id, file: pick(d.slides).file }) }
      await sleep(60 + Math.random() ** 2 * 1450)
    }
  },
  async takes() {
    const n = Number(process.env.LOOPS ?? 3)
    const gap = Number(process.env.GAP ?? 2500)
    for (let i = 0; i < n; i++) {
      for (const k of kinds) {
        step = `takes ${i} ${k}`
        say(step)
        if (k === 'kv') { await dispatch({ type: 'toggleKv' }); await sleep(2000); await dispatch({ type: 'toggleKv' }); await sleep(2000) }
        else if (k === 'web') { await dispatch({ type: 'selectDeck', deckId: web.id }); await sleep(5000) }
        else { await take({ pdf, video, stills }[k]); await sleep(gap) }
      }
    }
  }
}
for (let round = 0; Date.now() < end && !done; round++) {
  const canvas = (process.env.CANVAS ?? (round % 2 ? '2160' : '1080')) === '2160' ? { width: 3840, height: 2160 } : { width: 1920, height: 1080 }
  say(`round ${round} ${canvas.height}p, slowest answer ${Math.round(slowest)} ms`)
  await win.evaluate(([e, v]) => window.api.setEventCanvas(e, v), [eventId, canvas])
  for (const s of plan) if (Date.now() < end) await sections[s]()
}
await take(pdf)
await sleep(8000)
pagesDrawn = await app.evalInWindow('Bridgecast HDMI', `[...document.querySelectorAll('.pdf-box')].map((b) => b.dataset.slide?.slice(-7) + ' ' + b.querySelectorAll('canvas').length + ' canvas').join(', ')`).catch(String)
say(`CLEAN after ${takes} takes, slowest answer ${Math.round(slowest)} ms`)
say(`CLEAN detail: ${hogSaid}; pdf errors ${pdfErrors}; on HDMI ${pagesDrawn}`)
// Which window cannot read the mapped folder, and what brings it back: free memory, or a reload.
const readable = `fetch('https://bridgecast-slides.example/${pdf.id}/001.png', { cache: 'reload' }).then((r) => r.arrayBuffer()).then((b) => 'reads ' + b.byteLength + ' B', (e) => 'refused (' + e.message + ')')`
const windows = [['main', (js) => win.evaluate(js)], ['HDMI', (js) => app.evalInWindow('Bridgecast HDMI', js)], ['OMT', (js) => app.evalInWindow('Bridgecast OMT', js)]]
const look = async (when) => {
  const out = []
  for (const [name, run] of windows) out.push([name, run, await run(readable).catch(String)])
  say(`CLEAN windows ${when}: ${out.map(([name, , got]) => `${name} ${got}`).join('; ')}`)
  return out.filter(([, , got]) => !String(got).startsWith('reads'))
}
await look('at the end')
if (process.env.HOG) {
  spawnSync('taskkill', ['/F', '/IM', 'hog.exe'])
  await sleep(10000)
}
for (const [name, run] of await look(process.env.HOG ? 'with the memory free again' : 'again')) {
  await run('setTimeout(() => location.reload(), 0), true')
  await sleep(10000)
  say(`CLEAN window ${name} after a reload: ${await run(readable).catch(String)}`)
}
await finish(0)
