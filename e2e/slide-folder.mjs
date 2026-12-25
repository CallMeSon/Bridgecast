// Every window of the app reads its slide from the decks folder itself, and a window without that
// folder mapping shows the same slide over slide://. Windows, Tauri only: Electron has no mapping.
// Run: npm run test:e2e:tauri -- slide-folder
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const png = fs.readFileSync(path.join(root, 'fixtures/video-deck/page-1.png')).toString('base64')
const OUTPUT_ID = 515151
let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const got = await what()
    if (got) return got
  }
  return null
}

/** The address of the slide picture a window shows, once it has loaded. */
const SHOWN = `[...document.images].find((i) => /\\/00\\d\\.png/.test(i.src) && i.naturalWidth > 0)?.src ?? null`

async function run(env, origin, more) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-folder-'))
  const app = await launchApp({
    backend: 'tauri',
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: path.join(userData, 'dump'),
      PPT_SKIP_TOUR: '1',
      PPT_SKIP_HOME: '1',
      PPT_OMT_FAKE: '1',
      ...env
    }
  })
  try {
    await installConsoleGuard(app)
    const page = await app.firstWindow()
    await page.waitForSelector('header')
    const deck = await page.evaluate(async (b64) => {
      const eventId = (await window.api.createEvent('Folder')).id
      await window.api.selectEvent(eventId)
      const bytes = () => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      await window.api.addRendered(eventId, {
        source: 'pdf',
        name: 'Two slides',
        width: 640,
        height: 360,
        pages: [bytes(), bytes()]
      })
      return (await window.api.listDecks(eventId))[0]
    }, png)
    await page.evaluate((d) => window.api.dispatch(d), {
      type: 'take',
      deckId: deck.id,
      file: deck.slides[0].file
    })

    // The outputs are opened with the show already running.
    const { bounds, id, label } = (await app.getDisplays()).primaryDisplay
    const { width, height } = bounds
    await app.setFakeDisplays([
      { id, label: label || 'Display 1', width, height, primary: true, bounds },
      {
        id: OUTPUT_ID,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: bounds.x + width, y: bounds.y, width: 1920, height: 1080 }
      }
    ])
    await page.evaluate((d) => window.api.setHdmi({ enabled: true, displayId: d }), OUTPUT_ID)
    await page.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))

    const reads = async (name, shown) => {
      const src = await until(shown)
      check(src?.startsWith(`${origin}${deck.id}/00`), `${name} shows its slide from ${src}`)
    }
    const window = (title) => () => app.evalInWindow(title, SHOWN).catch(() => null)
    await reads('the console', () => page.evaluate(SHOWN))
    await reads('HDMI', window('Bridgecast HDMI'))
    await reads('OMT', window('Bridgecast OMT'))
    await more?.(app, page, reads, window)
  } finally {
    await app.close()
  }
}

await run({}, 'https://bridgecast-slides.example/', async (app, page, reads, window) => {
  if (process.env.PROBE_BIG) {
    await app.setContentSizeOf(page.url(), 1440, 900)
    await sleep(600)
  }
  await page.getByRole('button', { name: 'Pop out Info', exact: true }).click()
  await sleep(8000)
  console.log('PROBE windows', JSON.stringify(app.windows().map((w) => w.url())))
  for (const w of app.windows().filter((w) => w.url().includes('popout')))
    console.log(
      'PROBE popout',
      JSON.stringify(
        await w.evaluate(() => ({
          imgs: [...document.querySelectorAll('img')].map((i) => [i.src, i.complete, i.naturalWidth]),
          text: document.body.innerText.slice(0, 300),
          size: [innerWidth, innerHeight]
        }))
      )
    )
  // By address, not by the next 'window' event: that one can be a page still on about:blank.
  const popout = () => app.windows().find((w) => w.url().includes('popout.html'))
  await reads('a pop-out', () => popout()?.evaluate(SHOWN))
  await app.crashWindowRenderer('Bridgecast HDMI')
  await reads('HDMI made again after a crash', window('Bridgecast HDMI'))
})
await run({ PPT_SLIDE_FOLDER_OFF: '1' }, 'http://slide.localhost/')

process.exit(failed ? 1 : 0)
