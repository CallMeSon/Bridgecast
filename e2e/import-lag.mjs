// A large import must not stall the main process (heartbeats, takes and sound run there).
// Imports a folder deck with big video files and a PDF-sized pile of slides while a probe in
// main records the longest gap of a 10 ms timer. Run: npm run test:e2e:import-lag
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIMIT_MS = 200
const VIDEOS = 3
const VIDEO_MB = 400
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

const folder = path.join(tmp('lag-media-'), 'Big deck')
fs.mkdirSync(folder)
const chunk = randomBytes(1 << 20)
for (let i = 1; i <= VIDEOS; i++) {
  const name = `page-0${i}`
  fs.copyFileSync(
    path.join(root, 'fixtures/video-deck/page-2.png'),
    path.join(folder, `${name}.png`)
  )
  const fd = fs.openSync(path.join(folder, `${name}.mp4`), 'w')
  for (let mb = 0; mb < VIDEO_MB; mb++) fs.writeSync(fd, chunk)
  fs.closeSync(fd)
}

const userData = tmp('lag-user-')
const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: tmp('lag-dump-'),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)

try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Lag')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Lag' }).waitFor()
  await sleep(1000)

  await app.evaluate(() => {
    let last = performance.now()
    globalThis.__lag = 0
    setInterval(() => {
      const now = performance.now()
      globalThis.__lag = Math.max(globalThis.__lag, now - last)
      last = now
    }, 10)
  })
  await sleep(500)
  await app.evaluate(() => (globalThis.__lag = 0))
  const t0 = Date.now()
  await win.evaluate(async (dir) => {
    const { eventId } = await window.api.getSession()
    await window.api.importDecks(eventId, [{ id: 'lag', path: dir }])
  }, folder)
  await win.locator('.deck:not(.busy):not(.err)').first().waitFor({ timeout: 120_000 })
  const took = Date.now() - t0
  await sleep(1000)
  const lag = Math.round(await app.evaluate(() => globalThis.__lag))
  console.log(
    `import of ${VIDEOS} x ${VIDEO_MB} MB took ${took} ms, longest main-loop gap ${lag} ms`
  )
  check(lag <= LIMIT_MS, `the main loop never stalls longer than ${LIMIT_MS} ms (${lag} ms)`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
  fs.rmSync(path.dirname(folder), { recursive: true, force: true })
  fs.rmSync(userData, { recursive: true, force: true })
}
