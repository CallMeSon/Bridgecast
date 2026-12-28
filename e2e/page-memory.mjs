// THROWAWAY (branch measure/page-memory): what a web page that nobody sees costs, with the real app
// and the real web helper. `today` against `low` (CoreWebView2.MemoryUsageTargetLevel).
// node e2e/page-memory.mjs --backend=tauri [--rounds=5]
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp, waitForAnswer } from './driver/index.mjs'

const ROUNDS = Number(process.argv.find((a) => a.startsWith('--rounds='))?.slice(9) ?? 5)
const OUT = process.env.PAGE_MEMORY_OUT ?? 'page-memory-out'
fs.mkdirSync(OUT, { recursive: true })
const HDMI = 'Bridgecast HDMI'
const OUTPUT_ID = 515151
const MB = 1024 * 1024
/** The page left air this long before its memory is read, and before it is taken again. */
const READ_AT = 30_000
const HIDDEN = 40_000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- the two pages. Both play 440 Hz and carry a strip: which page, and when it drew this.
const CELL = 16
const STRIP = `<canvas id=strip style="position:fixed;left:0;top:0;z-index:9"></canvas><script>
const strip = document.getElementById('strip'), sg = strip.getContext('2d', { alpha: false })
strip.width = 36 * ${CELL}; strip.height = ${CELL}
strip.style.width = strip.width / devicePixelRatio + 'px'
function stamp(id) {
  const t = Date.now() % 2 ** 31
  const cells = [1, 0, 1, 1, id]
  for (let b = 30; b >= 0; b--) cells.push((t >> b) & 1)
  cells.forEach((on, i) => { sg.fillStyle = on ? '#fff' : '#000'; sg.fillRect(i * ${CELL}, 0, ${CELL}, ${CELL}) })
}
const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain()
o.frequency.value = 440; g.gain.value = 0.1; o.connect(g).connect(ac.destination); o.start(); ac.resume()
</script>`
const MOVING = `<!doctype html><title>Moving</title><style>body{margin:0;background:#123}</style>
<canvas id=c width=1920 height=1080></canvas>${STRIP}<script>
const x = document.getElementById('c').getContext('2d')
const dots = Array.from({ length: 300 }, (_, i) => ({ x: (i * 97) % 1920, y: (i * 53) % 1080, r: 8 + i % 20, dx: 1 + i % 7, dy: 1 + i % 5, c: 'hsl(' + i * 7 + ' 80% 60%)' }))
setInterval(() => {
  x.fillStyle = '#123'; x.fillRect(0, 0, 1920, 1080)
  for (const d of dots) {
    d.x = (d.x + d.dx) % 1920; d.y = (d.y + d.dy) % 1080
    x.fillStyle = d.c; x.beginPath(); x.arc(d.x, d.y, d.r, 0, 7); x.fill()
  }
  stamp(0)
}, 1000 / 30)
</script>`
const PICTURES = 24
const PICTURED = `<!doctype html><title>Pictures</title><style>body{margin:0;background:#321;display:flex;flex-wrap:wrap}img{width:16.66%;height:25vh}</style>
${Array.from({ length: PICTURES }, (_, i) => `<img src="/p/${i}.png">`).join('')}${STRIP}<script>
setInterval(() => stamp(1), 1000 / 30)
</script>`

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length)
  b.writeUInt32BE(data.length, 0)
  b.write(type, 4)
  data.copy(b, 8)
  let c = 0xffffffff
  for (let i = 4; i < 8 + data.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8)
  b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length)
  return b
}
/**
 * 1920x1080, 24 pixel tiles of many colours: 8.3 MB once decoded. No fine noise: a snapshot of such a
 * page takes the helper more than a second, and the app then restarts the helper as hung.
 */
function picture(seed) {
  const [w, h] = [1920, 1080]
  const raw = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0, i = 0; y < h; y++) {
    raw[i++] = 0
    for (let x = 0; x < w; x++) {
      const tile = Math.imul(((x / 24) | 0) * 80 + ((y / 24) | 0) + seed * 9973, 2654435761) >>> 0
      raw[i++] = tile >>> 24
      raw[i++] = (tile >>> 16) & 255
      raw[i++] = (tile >>> 8) & 255
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 2
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
const files = Array.from({ length: PICTURES }, (_, i) => picture(i))
console.log(`pictures: ${PICTURES}, ${(files.reduce((n, f) => n + f.length, 0) / MB).toFixed(0)} MB as files, ${((PICTURES * 1920 * 1080 * 4) / MB).toFixed(0)} MB decoded`)
const server = http.createServer((req, res) => {
  const p = /^\/p\/(\d+)\.png/.exec(req.url)
  res.writeHead(200, { 'content-type': p ? 'image/png' : 'text/html', connection: 'close' })
  res.end(p ? files[Number(p[1])] : req.url === '/pictures' ? PICTURED : MOVING)
})
await new Promise((r) => server.listen(0, r))
const port = server.address().port
const URLS = { moving: `http://127.0.0.1:${port}/moving`, pictures: `http://localhost:${port}/pictures` }

/** Runs in the output window: notes every page picture it draws, from the bytes it uploads. */
const HOOK = `(() => {
  if (window.__drawn) return
  const drawn = (window.__drawn = [])
  const note = (px, w) => {
    const at = Date.now()
    const bit = (i) => px[(8 * w + i * ${CELL} + 8) * 4 + 1] > 127 ? 1 : 0
    if (!(bit(0) && !bit(1) && bit(2) && bit(3))) return drawn.push({ at, id: -1 })
    let t = 0
    for (let i = 5; i < 36; i++) t = t * 2 + bit(i)
    drawn.push({ at, id: bit(4), t: at - (at % 2 ** 31) + t })
  }
  const P = WebGL2RenderingContext.prototype, up = P.texSubImage2D
  P.texSubImage2D = function (...a) { if (a[8] instanceof Uint8Array && a[4] >= 1000) note(a[8], a[4]); return up.apply(this, a) }
  const V = window.VideoFrame
  window.VideoFrame = function (px, o) { if (px instanceof Uint8Array) note(px, o.codedWidth); return new V(px, o) }
})()`

const median = (v) => {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN
}

async function run(mode, round) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-page-memory-'))
  const log = path.resolve(OUT, `${mode}-${round}.jsonl`)
  const app = await launchApp({
    env: {
      PAGE_MEMORY: mode,
      PAGE_MEMORY_LOG: log,
      PPT_WEB_REAL: '1',
      PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
      PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      PPT_OMT_FAKE: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Page memory')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
    const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
    const decks = {}
    for (const [name, url] of Object.entries(URLS)) {
      decks[name] = await win.evaluate(([e, u, n]) => window.api.addWebDeck(e, u, n), [eventId, url, name])
    }
    const ready = async (name) => {
      for (const end = Date.now() + 90_000; Date.now() < end; await sleep(100))
        if ((await app.getWebDebug())?.[decks[name].id]?.status === 'ready') return
      throw new Error(`${name} never became ready: ${JSON.stringify(await app.getWebDebug())}`)
    }
    await ready('moving')
    await ready('pictures')
    const { primaryDisplay: p } = await app.getDisplays()
    const b = p.bounds
    await app.setFakeDisplays([
      { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
      { id: OUTPUT_ID, label: 'E2E OUTPUT', width: 1920, height: 1080, primary: false,
        bounds: { x: b.x + b.width + 200, y: b.y, width: 960, height: 540 } }
    ])
    const take = (name) =>
      win.evaluate((id) => {
        const t = Date.now()
        window.api.dispatch({ type: 'selectDeck', deckId: id })
        return t
      }, decks[name].id)
    await take('pictures')
    await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
    for (let i = 0; i < 100 && !(await app.evalInWindow(HDMI, '1').catch(() => null)); i++) await sleep(100)
    await app.evalInWindow(HDMI, HOOK)
    await sleep(3000)

    const rows = []
    const samples = () =>
      fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const near = (list, t) => list.filter((s) => s.ev === 'sample').reduce((a, s) => (Math.abs(s.t - t) < Math.abs(a.t - t) ? s : a))
    /** `hidden` leaves air for `shown`; its memory after 30 s; then it is taken again. */
    async function hide(hidden, shown) {
      const left = await take(shown)
      await sleep(HIDDEN)
      const again = await take(hidden)
      await sleep(4000)
      const drawn = await app.evalInWindow(HDMI, 'window.__drawn')
      fs.writeFileSync(path.join(OUT, `${mode}-${round}-drawn.json`), JSON.stringify(drawn))
      const list = samples()
      // A helper that started again meanwhile spoils the row: other processes, and HOLD on air.
      const browsers = new Set(
        list
          .filter((s) => s.ev === 'sample' && s.t > left)
          .flatMap((s) => s.processes.filter((x) => x.kind === 'Browser').map((x) => x.pid))
      )
      if (browsers.size !== 1) throw new Error(`the helper started again (${browsers.size} browsers)`)
      const at = near(list, left + READ_AT)
      const before = near(list, left)
      const mine = (s) => s.processes.find((x) => x.decks.includes(decks[hidden].id))
      const m = mine(at)
      const id = hidden === 'pictures' ? 1 : 0
      const seen = drawn.filter((d) => d.id === id && d.at >= again)
      const during = drawn.filter((d) => d.id === 1 - id && d.at > left + 2000 && d.at < again)
      const fresh = new Set(during.map((d) => d.t)).size
      const gaps = during.slice(1).map((d, i) => d.at - during[i].at)
      const [a0, a1] = [near(list, left + 3000), near(list, again - 1000)]
      const total = (s, k) => s.processes.reduce((n, x) => n + (x[k] ?? 0), 0)
      const kind = (s, k, f) => s.processes.filter((x) => x.kind === k).reduce((n, x) => n + (x[f] ?? 0), 0)
      const normal = list.find((l) => l.ev === 'level' && l.deck === decks[hidden].id && l.level === 'Normal' && l.t >= again)
      rows.push({
        mode, round, page: hidden,
        privateBefore: mine(before).private / MB, wsBefore: mine(before).ws / MB,
        private: m.private / MB, ws: m.ws / MB, privateWs: m.privateWs / MB,
        gpuPrivate: kind(at, 'Gpu', 'private') / MB, gpuWs: kind(at, 'Gpu', 'ws') / MB,
        allPrivate: total(at, 'private') / MB, allWs: total(at, 'ws') / MB,
        takeFirst: seen.length ? seen[0].at - again : null,
        takeNew: (seen.find((d) => d.t >= again)?.at ?? NaN) - again,
        normalAfter: normal ? normal.t - again : null,
        onAirPerSecond: (fresh * 1000) / (again - left - 2000),
        onAirWorstGap: Math.max(0, ...gaps),
        soundBlocks: a1.blocks - a0.blocks, soundQuiet: a1.quiet - a0.quiet,
        pageWritten: (mine(a1).written - mine(a0).written) / MB,
        treeWritten: (total(a1, 'written') - total(a0, 'written')) / MB,
        pagedOut: ((a1.pagesOut - a0.pagesOut) * 4096) / MB,
        diskWritten: (a1.diskWritten - a0.diskWritten) / MB
      })
      console.log(JSON.stringify(rows.at(-1)))
    }
    await hide('moving', 'pictures')
    await hide('pictures', 'moving')
    // A page that loads anew while nobody sees it.
    await take('moving')
    await sleep(8000)
    await win.evaluate((id) => window.api.reloadWeb(id), decks.pictures.id)
    await sleep(500)
    await ready('pictures')
    await sleep(READ_AT)
    const last = samples().filter((s) => s.ev === 'sample').at(-1).processes.find((x) => x.decks.includes(decks.pictures.id))
    rows.push({ mode, round, page: 'pictures reloaded', private: last.private / MB, ws: last.ws / MB, privateWs: last.privateWs / MB })
    console.log(JSON.stringify(rows.at(-1)))
    return rows
  } finally {
    await app.close().catch(() => undefined)
  }
}

const all = []
let failed = 0
for (let round = 1; round <= ROUNDS; round++) {
  // Turn about, so that a slow drift of the PC hits both.
  for (const mode of round % 2 ? ['today', 'low'] : ['low', 'today']) {
    try {
      all.push(...(await run(mode, round)))
    } catch (e) {
      failed++
      console.log(`FAIL - ${mode} ${round}: ${e?.stack ?? e}`)
    }
  }
}
server.close()
fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify(all, null, 1))
for (const page of ['moving', 'pictures', 'pictures reloaded']) {
  console.log(`\n== ${page}: middle value (lowest to highest), today | low`)
  const of = (mode, key) => all.filter((r) => r.page === page && r.mode === mode).map((r) => r[key]).filter((v) => Number.isFinite(v))
  const keys = [...new Set(all.filter((r) => r.page === page).flatMap(Object.keys))].filter((k) => !['mode', 'round', 'page'].includes(k))
  for (const key of keys) {
    const text = (v) => v.length ? `${median(v).toFixed(1)} (${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)}, n ${v.length})` : '-'
    console.log(`${key.padEnd(16)} ${text(of('today', key)).padEnd(38)} | ${text(of('low', key))}`)
  }
}
process.exit(failed ? 1 : 0)
