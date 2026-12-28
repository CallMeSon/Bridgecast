// Windows must not turn the displays off while an output is on, whatever it shows (AC-013.17,
// AC-013.18): the system's own list of power requests names the app then, and only then.
// Run in an elevated shell: npm run test:e2e:keep-awake (builds first)
import { spawnSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'
import { resolveTauriBinary } from './driver/tauri.mjs'
import { installConsoleGuard } from './console-guard.mjs'

function check(cond, msg, detail = '') {
  if (!cond) throw new Error(`ASSERT: ${msg} ${detail}`)
  console.log(`ok - ${msg}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const requests = () => spawnSync('powercfg', ['/requests'], { encoding: 'utf8' })

if (process.platform !== 'win32') {
  console.log('skip - keep-awake: powercfg is Windows only')
  process.exit(0)
}
// `powercfg /requests` answers an administrator only; the GitHub runner is one.
if (requests().status !== 0 && !process.env.CI) {
  console.log('skip - keep-awake: powercfg /requests needs an elevated shell')
  process.exit(0)
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-awake-'))
const eventId = crypto.randomUUID()
const deckId = crypto.randomUUID()
const deckDir = path.join(userData, 'decks', deckId)
fs.mkdirSync(deckDir, { recursive: true })
// Any valid picture does: a 1x1 PNG.
const picture = path.join(deckDir, '001.png')
fs.writeFileSync(
  picture,
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  )
)
fs.writeFileSync(
  path.join(deckDir, 'deck.json'),
  JSON.stringify({
    id: deckId,
    name: 'Still',
    source: 'folder',
    width: 1920,
    height: 1080,
    slides: [{ file: '001.png', notes: '' }]
  })
)
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: eventId, name: 'Awake', deckIds: [deckId] }])
)

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: path.join(userData, 'dump.json'),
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
// Asked of the app: the process Playwright starts can be a shell around it.
const exe = path.basename(
  app.backend === 'tauri'
    ? resolveTauriBinary(process.env)
    : await app.raw.evaluate(() => process.execPath)
)

/** How many requests under DISPLAY are the app's. */
function holds() {
  const { stdout } = requests()
  const display = stdout.split(/^(?=[A-Z]+:\r?$)/m).find((s) => s.startsWith('DISPLAY:'))
  if (display === undefined) throw new Error(`no DISPLAY list in powercfg /requests: ${stdout}`)
  const lines = display.toLowerCase().split(/\r?\n/)
  return lines.filter((l) => l.trimEnd().endsWith(`\\${exe.toLowerCase()}`)).length
}
/** Waits up to 10 s for that number of holds and prints the list it ended with. */
async function settlesAt(count) {
  for (let i = 0; i < 50 && holds() !== count; i++) await sleep(200)
  console.log(`# powercfg /requests\n${requests().stdout.trim()}`)
  return holds() === count
}
const hdmi = (enabled) =>
  win.evaluate((on) => window.api.setHdmi({ enabled: on, displayId: 515151 }), enabled)
const omt = (enabled) =>
  win.evaluate((on) => window.api.setOmt({ enabled: on, name: 'Bridgecast', fps: 30 }), enabled)
async function until(read, msg) {
  for (let i = 0; i < 100 && !(await read()); i++) await sleep(100)
  check(await read(), msg)
}

try {
  await win.waitForSelector('.app')
  const row = win.locator('.deck', { hasText: 'Still' })
  await row.waitFor()
  const prim = (await app.getDisplays()).primaryDisplay
  const b = prim.bounds
  const second = {
    id: 515151,
    label: 'E2E OUTPUT',
    width: 1920,
    height: 1080,
    primary: false,
    bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
  }
  const main = {
    id: prim.id,
    label: 'Display 1',
    width: b.width,
    height: b.height,
    primary: true,
    bounds: b
  }
  await app.setFakeDisplays([main, second])
  const hdmiIs = async (state) => (await app.getHdmiDebug()).status.state === state
  const omtIs = async (state) =>
    (await win.evaluate(() => window.api.getOmtStatus())).state === state
  const onOutput = (part) =>
    app.evalInWindow(
      'Bridgecast HDMI',
      `([...document.querySelectorAll('.output-layer:not([data-state=pending]) img')].at(-1)?.src ?? '').includes('${part}')`
    )

  check(await settlesAt(0), 'no output on: the displays are not held on')
  await hdmi(true)
  await until(() => hdmiIs('showing'), 'HDMI is showing')
  check(await settlesAt(1), 'HDMI on STANDBY holds the displays on')
  await win.evaluate(([id, file]) => window.api.setKv(id, file), [eventId, picture])
  await until(() => onOutput('/kv/'), 'the KV shows by itself on STANDBY')
  check(await settlesAt(1), 'and the displays are still held on')

  await row.click()
  await until(() => onOutput(deckId), 'a slide is on the output')
  check(await settlesAt(1), 'a live slide adds no second hold')
  await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  await until(() => onOutput('/kv/'), 'Off air: the KV is back')
  check(await settlesAt(1), 'Off air with HDMI on keeps the displays on')

  await omt(true)
  await until(() => omtIs('running'), 'OMT is running')
  check(await settlesAt(1), 'a second output adds no second hold')
  await hdmi(false)
  await until(() => hdmiIs('off'), 'HDMI is off')
  check(await settlesAt(1), 'OMT alone keeps the displays on')
  await omt(false)
  await until(() => omtIs('off'), 'OMT is off')
  check(await settlesAt(0), 'the last output off lets the displays go')

  await hdmi(true)
  await until(() => hdmiIs('showing'), 'HDMI is showing again')
  check(await settlesAt(1), 'and holds the displays on again')
  await app.setFakeDisplays([main])
  await until(() => hdmiIs('hidden'), 'the output display is unplugged')
  check(await settlesAt(0), 'an unplugged display lets the displays go')
  await app.setFakeDisplays([main, second])
  await until(() => hdmiIs('showing'), 'it is plugged in again')
  check(await settlesAt(1), 'and the displays are held on for the quit')

  const quit = await app.quitAndWait()
  check(quit.exited, 'the app quits', JSON.stringify(quit))
  check(await settlesAt(0), 'nothing is left behind after the app quits')
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(userData, { recursive: true, force: true })
}
