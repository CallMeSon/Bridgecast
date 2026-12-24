// Probe only (variant D): a slide file dated 30 days back is shown, replaced under the same name,
// and shown again, in the same window and after a restart. Which picture does the page have?
// node probe/cache.mjs   (BRIDGECAST_TAURI_BIN = the d build)
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp } from '../e2e/driver/index.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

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
/** Noise, so that the file has some size. The width tells the old picture from the new one. */
function noise(w, h) {
  const ih = Buffer.alloc(13)
  ih.writeUInt32BE(w, 0)
  ih.writeUInt32BE(h, 4)
  ih[8] = 8
  ih[9] = 2
  const rows = []
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0]), crypto.randomBytes(w * 3))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ih),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 1 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
const OLD = noise(1280, 720)
const NEW = noise(640, 360)

const data = tmp('bc-cache-')
const id = crypto.randomUUID()
const dir = path.join(data, 'decks', id)
fs.mkdirSync(dir, { recursive: true })
const files = ['001.png', '002.png', '003.png']
const monthAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000)
for (const file of files) {
  fs.writeFileSync(path.join(dir, file), OLD)
  fs.utimesSync(path.join(dir, file), monthAgo, monthAgo)
}
fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify({ id, name: 'Cache', source: 'folder', width: 1280, height: 720, slides: files.map((file) => ({ file, notes: '' })) }))
fs.writeFileSync(path.join(data, 'events.json'), JSON.stringify([{ id: crypto.randomUUID(), name: 'Cache', deckIds: [id] }]))

/** As the app replaces a deck's files (library.rs): the old one moved away, the new one moved in. */
function replace(file) {
  const to = path.join(dir, file)
  fs.writeFileSync(`${to}.new`, NEW)
  fs.renameSync(to, `${to}.old`)
  fs.renameSync(`${to}.new`, to)
  fs.rmSync(`${to}.old`)
}

const mapped = (file) => `https://bridgecast-slides.example/${id}/${file}`
const current = (file) => `http://slide.localhost/${id}/${file}`
const size = (url) => `new Promise((done) => {
  const i = new Image()
  i.onload = () => done(i.naturalWidth + ' wide')
  i.onerror = () => done('not loaded')
  i.src = ${JSON.stringify(url)}
})`
const ON_SCREEN = `(() => {
  const img = [...document.querySelectorAll('.output-layer:not([data-state=pending]) img')].at(-1)
  return img ? img.naturalWidth + ' wide, from ' + img.src.replace(/[0-9a-f-]{36}/, '<deck>') : 'no picture'
})()`

async function start() {
  const app = await launchApp({
    backend: 'tauri',
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: path.join(tmp('bc-cache-dump-'), 'dump.json'),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: 'missing',
      PPT_KEY_HOOK_FAKE: '',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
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
  await sleep(3000)
  const output = (js) => app.evalInWindow('Bridgecast HDMI', js)
  const take = async (file) => {
    await win.evaluate((a) => window.api.dispatch(a), { type: 'take', deckId: id, file })
    await sleep(3000)
    return output(ON_SCREEN)
  }
  return { app, output, take }
}
const say = (what, value) => console.log(`CACHE ${what}: ${value}`)

let run = await start()
say('1. first show, file dated 30 days back', await run.take('001.png'))
say('1. same file by slide.localhost', await run.output(size(current('003.png'))))
await run.take('002.png')
replace('001.png')
replace('003.png')
say('2. replaced, same window, taken again', await run.take('001.png'))
say('2. same window, plain mapped address', await run.output(size(mapped('001.png'))))
say('2. same window, mapped address with ?v=1', await run.output(size(mapped('001.png') + '?v=1')))
say('2. same window, slide.localhost', await run.output(size(current('003.png'))))
await run.take('002.png')
await sleep(10000)
say('the app closed by itself', JSON.stringify(await run.app.closeMainWindowAndWait(30000)))
await run.app.close().catch(() => undefined)
await sleep(5000)

run = await start()
say('3. after a restart, taken on the output', await run.take('001.png'))
say('3. after a restart, plain mapped address', await run.output(size(mapped('001.png'))))
say('3. after a restart, mapped address with ?v=2', await run.output(size(mapped('001.png') + '?v=2')))
say('3. after a restart, slide.localhost', await run.output(size(current('003.png'))))
await run.app.close().catch(() => undefined)
fs.rmSync(data, { recursive: true, force: true })
process.exit(0)
