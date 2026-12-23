// The Tauri app stays usable while it works: Black answers while a deck file is copied, a copy that
// fails leaves no deck folder, and the network sound does not wait for the application state.
// File copies are slowed by the e2e build to stand in for a large file on a slow disk.
// Windows, Tauri only. Run: npm run test:e2e:tauri -- tauri-busy
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-busy-'))
const COPY_MS = 4000
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const poster = fs.readFileSync(path.join(root, 'fixtures/video-deck/page-1.png')).toString('base64')
const video = path.join(userData, 'clip.mp4')
fs.copyFileSync(path.join(root, 'fixtures/video-deck/page-1.mp4'), video)
const pptx = path.join(userData, 'Late Deck.pptx')
fs.writeFileSync(pptx, 'fake-pptx')
const pdf = path.join(userData, 'handout.pdf')
fs.writeFileSync(pdf, 'fake-pdf')

const app = await launchApp({
  backend: 'tauri',
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    PPT_OMT_FAKE: '1',
    PPT_OUTPUT_DUMP: path.join(userData, 'dump'),
    BRIDGECAST_E2E_SLOW_COPY_MS: String(COPY_MS)
  }
})
await installConsoleGuard(app)
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const eventId = await page.evaluate(async () => {
    const id = (await window.api.createEvent('Busy')).id
    await window.api.selectEvent(id)
    return id
  })
  const deckNames = () =>
    page.evaluate(async (id) => (await window.api.listDecks(id)).map((d) => d.name), eventId)
  const deckFolders = () => {
    const dir = path.join(userData, 'decks')
    return fs.existsSync(dir) ? fs.readdirSync(dir).length : 0
  }

  /** Starts `work` in the console, then measures how long Black takes while the copy runs. */
  const blackDuring = async (what, name, work, arg) => {
    await page.evaluate(work, arg)
    await sleep(800)
    const t = Date.now()
    await page.evaluate(() => window.api.dispatch({ type: 'toggleBlack' }))
    const ms = Date.now() - t
    const early = await deckNames()
    check(
      ms < 1500 && !early.includes(name),
      `Black answers while ${what} is copied (${ms} ms, deck ${early.includes(name) ? 'already listed' : 'not listed yet'})`
    )
    let listed = false
    for (let i = 0; i < 300 && !listed; i++) {
      listed = (await deckNames()).includes(name)
      if (!listed) await sleep(100)
    }
    check(listed, `${what}: the deck is listed when the copy ends`)
    await page.evaluate(() => window.api.dispatch({ type: 'toggleBlack' }))
  }

  const media = ({ eventId, path, poster, name }) => {
    window.__add = window.api
      .addMedia(eventId, {
        path,
        name,
        duration: 2,
        width: 640,
        height: 360,
        poster: Uint8Array.from(atob(poster), (c) => c.charCodeAt(0))
      })
      .then(
        () => 'added',
        (e) => String(e)
      )
  }
  await blackDuring('a video', 'Late Video', media, {
    eventId,
    path: video,
    poster,
    name: 'Late Video'
  })

  await blackDuring(
    'a PDF',
    'Handout',
    ({ eventId, pdf, poster }) => {
      window.__add = window.api.addRendered(eventId, {
        source: 'pdf',
        name: 'Handout',
        width: 640,
        height: 360,
        pages: [Uint8Array.from(atob(poster), (c) => c.charCodeAt(0))],
        sourcePath: pdf
      })
    },
    { eventId, pdf, poster }
  )

  await app.setFakePptxImport({
    png: path.join(root, 'fixtures/video-deck/page-1.png'),
    msg: 'Fake import.'
  })
  await blackDuring(
    'a PowerPoint deck',
    'Late Deck',
    async ({ eventId, pptx }) => {
      await window.api.importDecks(eventId, [{ id: 'busy-1', path: pptx }])
    },
    { eventId, pptx }
  )

  // A copy that fails half way: the source disappears, as when a USB stick is pulled.
  const before = { names: await deckNames(), folders: deckFolders() }
  await page.evaluate(media, { eventId, path: video, poster, name: 'Lost Video' })
  await sleep(800)
  fs.rmSync(video)
  const result = await page.evaluate(() => window.__add)
  const names = await deckNames()
  check(
    result !== 'added' && names.length === before.names.length && deckFolders() === before.folders,
    `a failed copy adds no deck and leaves no folder (${names.length} decks, ${deckFolders()} folders)`
  )

  // Network sound while something else holds the application state.
  await page.evaluate(() => window.api.setOmt({ enabled: true, name: 'Busy', fps: 30 }))
  await page.evaluate(() =>
    window.api.setAudio({ deviceId: null, muted: false, masterVolume: 100, route: 'both' })
  )
  let blocks = 0
  for (let i = 0; i < 100 && blocks < 100; i++) {
    blocks = (await app.getOmtDebug())?.frames?.audioBlocks ?? 0
    if (blocks < 100) await sleep(100)
  }
  check(blocks >= 100, `the network sender takes sound blocks (${blocks})`)
  const held = await app.holdStateLock(3000)
  check(
    held > 150,
    `sound goes on while the state is busy (${held} blocks in 3 s, about 300 expected)`
  )
} finally {
  await app.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
process.exit(failed ? 1 : 0)
