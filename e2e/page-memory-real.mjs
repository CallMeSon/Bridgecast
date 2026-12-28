// THROWAWAY (branch measure/page-memory): YouTube and Canva on the owner's PC, about 4 minutes.
// Every page is open twice, once as today and once with the Low level, side by side in one app, so
// both see the same PC. The moving page is on air; every 40 s each page is taken for 2.5 s.
// Quiet: every window outside all displays (screen-guard ends the run otherwise), Mute on, the
// clicker off (no key of the PC is taken), an empty profile in a temp folder. No PowerPoint.
// node e2e/page-memory-real.mjs --backend=tauri [--rounds=5] [--canva=<public link>]
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp, waitForAnswer } from './driver/index.mjs'

const arg = (name, other) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other
const ROUNDS = Number(arg('rounds', 5))
const CANVA = arg('canva', 'https://www.canva.com/templates/')
const YOUTUBE = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'
const OUT = process.env.PAGE_MEMORY_OUT ?? 'page-memory-real'
fs.mkdirSync(OUT, { recursive: true })
const LIMIT = 290_000
const begin = Date.now()
const HDMI = 'Bridgecast HDMI'
const OUTPUT_ID = 515151
const MB = 1024 * 1024
const SHOWN = 2500
const ALONE = 30_000
const READ_AT = 30_000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (v) => {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN
}

const MOVING = `<!doctype html><title>Moving</title><style>body{margin:0;background:#123}</style>
<canvas id=c width=1920 height=1080></canvas><script>
const x = document.getElementById('c').getContext('2d')
const dots = Array.from({ length: 300 }, (_, i) => ({ x: (i * 97) % 1920, y: (i * 53) % 1080, r: 8 + i % 20, dx: 1 + i % 7, dy: 1 + i % 5, c: 'hsl(' + i * 7 + ' 80% 60%)' }))
setInterval(() => {
  x.fillStyle = '#123'; x.fillRect(0, 0, 1920, 1080)
  for (const d of dots) {
    d.x = (d.x + d.dx) % 1920; d.y = (d.y + d.dy) % 1080
    x.fillStyle = d.c; x.beginPath(); x.arc(d.x, d.y, d.r, 0, 7); x.fill()
  }
}, 1000 / 30)
</script>`
const server = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(MOVING)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const tagged = (url, mode) => `${url}${url.includes('?') ? '&' : '?'}bc=${mode}`
const PAGES = [
  ['youtube', 'today', tagged(YOUTUBE, 'today')],
  ['youtube', 'low', tagged(YOUTUBE, 'low')],
  ['canva', 'today', tagged(CANVA, 'today')],
  ['canva', 'low', tagged(CANVA, 'low')]
].map(([page, mode, url]) => ({ page, mode, url }))

/** Runs in the output window: each picture it draws, by the layer that draws it, and a rough hash. */
const HOOK = `(() => {
  if (window.__drawn) return
  const drawn = (window.__drawn = []), layers = new Map()
  const note = (layer, px) => {
    if (!layers.has(layer)) layers.set(layer, layers.size)
    let h = 0
    for (let i = 0; i < 4096; i++) h = (Math.imul(h, 31) + px[(((i * 1997) % (px.length >> 2)) << 2) + 1]) | 0
    drawn.push({ at: Date.now(), layer: layers.get(layer), h })
  }
  const P = WebGL2RenderingContext.prototype, up = P.texSubImage2D
  P.texSubImage2D = function (...a) { if (a[8] instanceof Uint8Array && a[4] >= 1000) note(this, a[8]); return up.apply(this, a) }
})()`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-page-memory-'))
const log = path.resolve(OUT, 'log.jsonl')
fs.rmSync(log, { force: true })
const app = await launchApp({
  quiet: true,
  env: {
    PAGE_MEMORY: 'pairs',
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
const stop = setTimeout(() => {
  console.log('stopped at the time limit')
  void app.close().finally(() => process.exit(2))
}, LIMIT)
const rows = []
const onAir = []
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  // Before anything is on air.
  await win.evaluate(() => window.api.setClicker(false))
  await win.evaluate(() => window.api.patchAudio({ muted: true }))
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Page memory')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  const add = (url, name) =>
    win.evaluate(([e, u, n]) => window.api.addWebDeck(e, u, n), [eventId, url, name]).then((d) => d.id)
  const moving = await add(`http://127.0.0.1:${server.address().port}/`, 'Moving')
  for (const p of PAGES) p.id = await add(p.url, `${p.page} ${p.mode}`)
  for (const id of [moving, ...PAGES.map((p) => p.id)]) {
    const end = Date.now() + 45_000
    while ((await app.getWebDebug())?.[id]?.status !== 'ready') {
      if (Date.now() > end) throw new Error(`a page never became ready: ${JSON.stringify(await app.getWebDebug())}`)
      await sleep(100)
    }
  }
  const { primaryDisplay: p } = await app.getDisplays()
  const b = p.bounds
  await app.setFakeDisplays([
    { id: p.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
    { id: OUTPUT_ID, label: 'E2E OUTPUT', width: 1920, height: 1080, primary: false,
      bounds: { x: b.x + b.width + 200, y: b.y, width: 1920, height: 1080 } }
  ])
  const take = (id) =>
    win.evaluate((d) => {
      const t = Date.now()
      window.api.dispatch({ type: 'selectDeck', deckId: d })
      return t
    }, id)
  await take(moving)
  await win.evaluate((id) => window.api.setHdmi({ enabled: true, displayId: id }), OUTPUT_ID)
  for (let i = 0; i < 100 && !(await app.evalInWindow(HDMI, '1').catch(() => null)); i++) await sleep(100)
  await app.evalInWindow(HDMI, HOOK)
  console.log(`ready after ${((Date.now() - begin) / 1000).toFixed(0)} s`)
  for (const page of PAGES) {
    await take(page.id)
    await sleep(SHOWN)
    page.left = Date.now()
  }
  for (let round = 1; round <= ROUNDS; round++) {
    const alone = await take(moving)
    await sleep(ALONE)
    onAir.push([alone + 1000, Date.now()])
    // Another first page each round.
    const order = PAGES.map((_, i) => PAGES[(i + round) % PAGES.length])
    for (const page of order) {
      const at = await take(page.id)
      await sleep(SHOWN)
      // What was measured: a sign-in wall or a playing video.
      if (round === ROUNDS)
        fs.writeFileSync(path.join(OUT, `${page.page}-${page.mode}.png`), await app.captureWindowPng(HDMI))
      rows.push({ round, page: page.page, mode: page.mode, id: page.id, left: page.left, at })
      page.left = Date.now()
    }
  }
  const drawn = await app.evalInWindow(HDMI, 'window.__drawn')
  fs.writeFileSync(path.join(OUT, 'drawn.json'), JSON.stringify(drawn))
  const samples = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const near = (t) => samples.filter((s) => s.ev === 'sample').reduce((a, s) => (Math.abs(s.t - t) < Math.abs(a.t - t) ? s : a))
  for (const r of rows) {
    const s = near(Math.min(r.left + READ_AT, r.at - 500))
    const m = s.processes.find((x) => x.decks.includes(r.id))
    r.alone = m?.decks.length === 1
    r.private = m?.private / MB
    r.ws = m?.ws / MB
    r.privateWs = m?.privateWs / MB
    r.written = (m?.written - near(r.left).processes.find((x) => x.pid === m?.pid)?.written) / MB
    // The layer of this take draws for the first time after it.
    const old = new Set(drawn.filter((d) => d.at < r.at).map((d) => d.layer))
    const mine = drawn.filter((d) => d.at >= r.at && d.at < r.at + SHOWN && !old.has(d.layer))
    r.takeFirst = mine[0]?.at - r.at
    r.takeNew = mine.find((d) => d.h !== mine[0].h)?.at - r.at
  }
  const gaps = (from, to) => {
    const d = drawn.filter((x) => x.at > from && x.at < to)
    return { perSecond: (d.length * 1000) / (to - from), worst: Math.max(0, ...d.slice(1).map((x, i) => x.at - d[i].at)) }
  }
  fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify(rows, null, 1))
  for (const page of ['youtube', 'canva']) {
    console.log(`\n== ${page}: middle value (lowest to highest), today | low`)
    for (const key of ['private', 'ws', 'privateWs', 'written', 'takeFirst', 'takeNew']) {
      const text = (mode) => {
        const v = rows.filter((r) => r.page === page && r.mode === mode).map((r) => r[key]).filter(Number.isFinite)
        return v.length ? `${median(v).toFixed(1)} (${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)}, n ${v.length})` : '-'
      }
      console.log(`${key.padEnd(10)} ${text('today').padEnd(38)} | ${text('low')}`)
    }
  }
  console.log(`\npages with a process of their own: ${rows.filter((r) => r.alone).length} of ${rows.length}`)
  for (const [from, to] of onAir) {
    const g = gaps(from, to)
    // Low is set 5 s after a page left, so within the first 6 s here.
    const change = gaps(from, from + 6000)
    console.log(`moving page on air: ${g.perSecond.toFixed(1)} pictures/s, worst gap ${g.worst} ms (while Low is set ${change.worst} ms)`)
  }
  const [first, last] = [near(onAir[0][0]), near(onAir.at(-1)[1])]
  console.log(`paged out ${(((last.pagesOut - first.pagesOut) * 4096) / MB).toFixed(0)} MB, disk written ${((last.diskWritten - first.diskWritten) / MB).toFixed(0)} MB (whole PC)`)
} finally {
  clearTimeout(stop)
  await app.close().catch(() => undefined)
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  console.log(`took ${((Date.now() - begin) / 1000).toFixed(0)} s`)
}
process.exit(0)
