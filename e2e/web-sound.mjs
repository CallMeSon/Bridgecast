// Web deck sound, measured with the real web helper (Windows, an audio device, audible): the page
// on air is heard once, at the set level, and Mute, Black, KV and the route rule it. The tone page
// plays 440 Hz at 0.1. `page` and `copy` are the peaks of the Windows audio sessions of the web
// helper's browser and of Bridgecast; `network` is the peak of the samples given to the sender.
// CI runs it with a virtual audio device; there the helper gives no captured frame, so the test
// reports the first frame itself.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installConsoleGuard } from './console-guard.mjs'
import { launchElectron, skipIfQuiet } from './launch.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helper = path.join(root, 'native/web-bridge/bin/Release/net48/web-bridge.exe')
if (process.platform !== 'win32' || !fs.existsSync(helper)) {
  console.log('skip - web-sound needs Windows and the built web helper')
  process.exit(0)
}
skipIfQuiet('web-sound measures what this PC plays')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-web-sound-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []

const tone = `<!doctype html><title>Tone</title><body style="background:#204080"><script>
const c = new AudioContext(), o = c.createOscillator(), g = c.createGain()
o.frequency.value = 440
g.gain.value = 0.1
o.connect(g).connect(c.destination)
o.start()
c.resume()
</script>`
const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(tone)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const app = await launchElectron({
  env: {
    PPT_SHARE_USER_DATA: path.join(tmp, 'data'),
    PPT_OUTPUT_DUMP: path.join(tmp, 'dump'),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_OMT_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)

try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Web sound')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web sound' }).waitFor()
  const eventId = await win.evaluate(() => window.api.getSession().then((s) => s.eventId))
  await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Web sound', fps: 30 }))

  const deck = await win.evaluate(([e, u]) => window.api.addWebDeck(e, u, 'Tone'), [eventId, url])
  const status = () => app.evaluate((_e, id) => globalThis.__pptWeb?.[id]?.status, deck.id)
  for (let i = 0; i < 100 && (await status()) !== 'ready'; i++) {
    await app.evaluate((_e, id) => globalThis.__pptWebFrame(id), deck.id)
    // A quick page can be left on Loading (#207, fixed in its own change): ask it again.
    if (i % 25 === 24) await win.evaluate((id) => window.api.reloadWeb(id), deck.id)
    await sleep(200)
  }
  if ((await status()) !== 'ready') throw new Error('the tone page never became ready')

  const sessions = () =>
    JSON.parse(
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(root, 'e2e/audio-sessions.ps1'),
          '-Root',
          String(app.process().pid)
        ],
        { encoding: 'utf8' }
      )
    )
  const sent = () => app.evaluate(() => globalThis.__pptOmt?.frames)
  async function read() {
    await sleep(2000)
    const before = (await sent())?.audioBlocks ?? 0
    const rows = sessions()
    const after = await sent()
    const level = (name) =>
      Math.max(0, ...rows.filter((r) => r.name === name && !r.muted).map((r) => r.peak * r.volume))
    return {
      page: level('msedgewebview2'),
      copy: level('electron'),
      network: (after?.audioBlocks ?? 0) > before ? after.audioPeak : 0
    }
  }
  const is = (got, want) => (want === 0 ? got < 0.001 : Math.abs(got - want) <= want * 0.1)
  /** `page` and `network` as wanted, and never a second copy on this PC. */
  async function check(name, page, network) {
    const r = await read()
    const ok = is(r.page, page) && is(r.copy, 0) && is(r.network, network)
    const seen = `page ${r.page.toFixed(4)}, copy ${r.copy.toFixed(4)}, network ${r.network.toFixed(4)}`
    console.log(`${ok ? 'ok' : 'FAIL'} - ${name} (${seen})`)
    if (!ok) failures.push(name)
  }

  const master = (patch) => win.evaluate((p) => window.api.patchAudio(p), patch)
  const own = (audio) =>
    win.evaluate(([e, d, a]) => window.api.setDeckAudio(e, d, a), [eventId, deck.id, audio])
  const dispatch = (a) => win.evaluate((x) => window.api.dispatch(x), a)
  await win.evaluate(
    ([e, f]) => window.api.setKv(e, f),
    [eventId, path.join(root, 'resources/icon.png')]
  )

  await master({ route: 'local' })
  await check('a web page off air is silent', 0, 0)
  await dispatch({ type: 'selectDeck', deckId: deck.id })
  await check('route Local: the page on air is heard once', 0.1, 0)
  await master({ route: 'both' })
  await check('route Both: heard once and sent to the network', 0.1, 0.1)
  await master({ route: 'omt' })
  await check('route Network: sent to the network, still heard on this PC', 0.1, 0.1)
  await master({ route: 'both' })

  await master({ muted: true })
  await check('master Mute silences a web page', 0, 0)
  await master({ muted: false })
  await own({ volume: 100, muted: true })
  await check('deck Mute silences a web page', 0, 0)
  await own({ volume: 0, muted: false })
  await check('deck volume 0 silences a web page', 0, 0)
  await own({ volume: 100, muted: false })
  await dispatch({ type: 'toggleBlack' })
  await check('Black silences a web page', 0, 0)
  await dispatch({ type: 'toggleBlack' })
  await dispatch({ type: 'toggleKv' })
  await check('the KV silences a web page', 0, 0)
  await dispatch({ type: 'toggleKv' })
  await dispatch({ type: 'toggleFreeze' })
  await check('Freeze keeps the page sounding, once', 0.1, 0.1)
  await dispatch({ type: 'toggleFreeze' })
} finally {
  await app.close().catch(() => undefined)
  server.close()
}
if (failures.length) console.log(`${failures.length} failed`)
process.exit(failures.length ? 1 : 0)
