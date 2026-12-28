// The finished app before (0.1.6) and after the shared pictures, at 1080p and 4K: processor, memory,
// pictures per second and click to output. About 6 minutes on a PC with a graphics card.
//   node tauri/trials/page-path/measure-app.mjs
// Quiet: every window is off all displays, without focus and without sound. It uses only its own
// temporary folders; the installed apps and their data are not touched. Leave the PC alone
// meanwhile, and close Bridgecast, videos and games: they use the same graphics card.
// The programs are the ones GitHub built (needs `gh`); nothing is compiled here. They are release
// builds with the test control API, so that this script can drive them.
//   --dir <folder>  the downloaded programs   --seconds 15   --clicks 20   --rounds 2
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { launchApp } from '../../../e2e/driver/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: opt } = parseArgs({
  options: {
    dir: { type: 'string' },
    seconds: { type: 'string', default: '15' },
    clicks: { type: 'string', default: '20' },
    rounds: { type: 'string', default: '2' }
  }
})
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
let dir = opt.dir && path.resolve(opt.dir)
if (!dir) {
  const id = gh(
    ...['run', 'list', '--workflow', 'page-path.yml', '--branch', 'CallMeSon/web-engine-test'],
    ...['--status', 'success', '--limit', '1', '--json', 'databaseId', '--jq', '.[0].databaseId']
  )
  dir = path.join(os.tmpdir(), `bridgecast-measure-${id}`)
  if (!fs.existsSync(dir)) gh('run', 'download', id, '-D', dir)
}
const file = (...parts) => {
  const found = path.join(dir, ...parts)
  if (!fs.existsSync(found)) throw new Error(`missing: ${found}`)
  return found
}
const watcher = file('trial', 'page-path.exe')
// The page helper lies beside the app, where the installer puts it.
for (const version of ['before', 'after']) {
  const beside = path.join(path.dirname(file(version, 'bridgecast-tauri.exe')), 'web-bridge')
  fs.cpSync(file('trial', 'web-bridge'), beside, { recursive: true })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, ask, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const got = await ask()
    if (got) return got
  }
  throw new Error(`never came: ${what}`)
}

const server = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(fs.readFileSync(path.join(here, 'pages', 'anim.html')))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

async function measure(version, width, height) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-measure-data-'))
  const app = await launchApp({
    backend: 'tauri',
    quiet: true,
    env: {
      BRIDGECAST_TAURI_BIN: file(version, 'bridgecast-tauri.exe'),
      PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
      PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
      PPT_WEB_REAL: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      PPT_OMT_FAKE: '1'
    }
  })
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Measure')
    await win.press('[data-testid=new-event-name]', 'Enter')
    const event = await until('the event', () =>
      win.evaluate(() => window.api.getSession().then((s) => s.eventId))
    )
    await win.evaluate(([e, c]) => window.api.setEventCanvas(e, c), [event, { width, height }])
    const deck = await win.evaluate(
      ([e, u]) => window.api.addWebDeck(e, u, 'Moving page'),
      [event, `http://127.0.0.1:${server.address().port}/`]
    )
    await until('the page', async () => (await app.getWebDebug())?.[deck.id]?.status === 'ready')
    const { primaryDisplay: p } = await app.getDisplays()
    const scale = await win.evaluate(() => devicePixelRatio)
    const at = { x: p.bounds.x + p.bounds.width + 200, y: p.bounds.y }
    const box = { width: Math.round(width / scale), height: Math.round(height / scale) }
    await app.setFakeDisplays([
      { id: p.id, label: 'Display 1', ...p.bounds, primary: true, bounds: p.bounds },
      { id: 515151, label: 'Output', ...box, primary: false, bounds: { ...at, ...box } }
    ])
    await win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deck.id)
    await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
    // A page on air takes clicks only with Interact on.
    await win.evaluate((id) => window.api.setWebInteract(id, true), deck.id)
    // Start-up work is over before anything is counted.
    await sleep(6000)
    const click = () =>
      win.evaluate(async (id) => {
        const at = { kind: 'mouse', x: 1888 / 1920, y: 32 / 1080, button: 'left', clickCount: 1 }
        for (const type of ['mouseDown', 'mouseUp']) {
          if (!(await window.api.webInput(id, { ...at, type }))) throw new Error('click refused')
        }
      }, deck.id)
    const args = ['--app', app.raw.child.pid, '--seconds', opt.seconds, '--clicks', opt.clicks]
    const child = spawn(watcher, args.map(String), { stdio: ['ignore', 'pipe', 'inherit'] })
    let result = { failed: 'the watcher gave no result' }
    for await (const line of createInterface({ input: child.stdout })) {
      if (line === 'click') await click()
      else result = JSON.parse(line)
    }
    return result
  } finally {
    await app.close().catch(() => undefined)
    // The page's browser ends after the app and holds its folder until then.
    const removed = () => {
      try {
        fs.rmSync(tmp, { recursive: true, force: true })
        return true
      } catch {
        return false
      }
    }
    await until('the end of the browser', removed, 30_000).catch(() => console.log(`left: ${tmp}`))
  }
}

const out = path.join(here, 'results-app.jsonl')
fs.rmSync(out, { force: true })
const rows = []
for (const [width, height] of [
  [1920, 1080],
  [3840, 2160]
]) {
  for (let round = 0; round < Number(opt.rounds); round++) {
    // The order turns round, so that a PC that warms up does not favour one version.
    const order = round % 2 ? ['after', 'before'] : ['before', 'after']
    for (const version of order) {
      const size = `${width}x${height}`
      const r = await measure(version, width, height).catch((e) => ({ failed: String(e) }))
      fs.appendFileSync(out, JSON.stringify({ version, size, round, ...r }) + '\n')
      rows.push(
        r.failed
          ? { version, size, failed: r.failed }
          : {
              version,
              size,
              'processor %': r.cpu_percent,
              'with dwm %': r.cpu_with_dwm_percent,
              'memory MB': r.private_mb,
              'pictures/s': r.output.per_second,
              'longest gap ms': r.output.longest_gap_ms,
              'click ms': r.click_to_output_ms?.median,
              'page alone ms': r.click_to_page_ms?.median
            }
      )
      console.log(JSON.stringify(rows.at(-1)))
    }
  }
}
server.close()
console.table(rows)
console.log(`Raw results: ${out}`)
process.exit(rows.some((r) => r.failed) ? 1 : 0)
