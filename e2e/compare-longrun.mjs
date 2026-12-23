// A long show on each app: a video deck and two still decks on air, a take every few seconds, HDMI,
// OMT and NDI on (simulated display, fake senders). Samples the whole process tree: memory, handles,
// processor time, and video frames dropped on the HDMI output. Windows only. Quiet.
//
// Run: node e2e/compare-longrun.mjs               about one minute per app
//      node e2e/compare-longrun.mjs --minutes=240
//      --backend=electron|tauri   --out=<dir>   --video=<mp4>
// The video is BRIDGECAST_TEST_MEDIA/Video Test.mp4 (default C:/bridgecast-test-media), else the
// small clip in fixtures/. Tauri needs `npm run build:tauri:e2e` first; its numbers come from a
// debug build, so compare growth per hour rather than absolute memory until a release build runs.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { arg, backends, outDir, processTree, slopePerHour, table } from './compare-lib.mjs'

if (process.platform !== 'win32') throw new Error('compare-longrun reads Windows process counters')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const minutes = Number(arg('minutes', 1))
const out = outDir('compare-longrun-')
const realVideo = path.join(
  process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media',
  'Video Test.mp4'
)
const video =
  arg('video') ??
  (fs.existsSync(realVideo) ? realVideo : path.join(root, 'fixtures/journey/clip.mp4'))
// About 30 samples in a short run, one a minute in a long one.
const SAMPLE_S = Math.min(60, Math.max(2, Math.round(minutes * 2)))
const TAKE_S = 10
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Every process on the PC with its counters (read only). */
function processes() {
  const query =
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; parent=$_.ParentProcessId; ' +
    'created=$(if($_.CreationDate){$_.CreationDate.ToFileTime()}else{0}); working=$_.WorkingSetSize; private=$_.PrivatePageCount; ' +
    'handles=$_.HandleCount; cpu=$_.KernelModeTime+$_.UserModeTime } } | ConvertTo-Json -Compress'
  const r = spawnSync('powershell', ['-NoProfile', '-Command', query], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  if (r.status !== 0) throw new Error(`process list: ${r.stderr}`)
  return JSON.parse(r.stdout)
}

async function run(backend) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-longrun-data-'))
  const app = await launchApp({
    backend,
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'compare-longrun-dump-')),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: '1',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  const samples = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    const event = await win.evaluate(() => window.api.createEvent('Long run'))
    await win.evaluate((id) => window.api.selectEvent(id), event.id)
    // Files are picked like in the file dialog, so both apps import them their own way.
    const files = [video, path.join(root, 'fixtures/journey/kv.jpg')]
    await win.locator('input[type=file][multiple]').first().setInputFiles(files)
    await win.waitForFunction((n) => document.querySelectorAll('.deck').length >= n, files.length, {
      timeout: 300_000
    })
    const prim = (await app.getDisplays()).primaryDisplay
    const b = prim.bounds
    await app.setFakeDisplays([
      {
        id: prim.id,
        label: 'Display 1',
        width: b.width,
        height: b.height,
        primary: true,
        bounds: b
      },
      {
        id: 515151,
        label: 'E2E OUTPUT',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { x: b.x + b.width, y: b.y, width: 1920, height: 1080 }
      }
    ])
    await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
    await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Long run', fps: 30 }))
    await win.evaluate(() => window.api.setNdi({ enabled: true, name: 'Long run', fps: 30 }))

    const pid = backend === 'tauri' ? app.raw.child.pid : app.raw.process().pid
    const press = async (k) => {
      await win.evaluate(() => document.activeElement?.blur())
      await win.keyboard.press(k)
    }
    await press('Space')
    const started = Date.now()
    let nextTake = started + TAKE_S * 1000
    let nextSample = started
    let takes = 0
    let dropped = 0
    let lastDropped = 0
    while (Date.now() - started < minutes * 60_000) {
      if (Date.now() >= nextTake) {
        // Next slide; every third take jumps to the next deck.
        await press(++takes % 3 === 0 ? 'd' : 'ArrowRight')
        await press('Space')
        nextTake += TAKE_S * 1000
      }
      if (Date.now() >= nextSample) {
        // A video element counts from zero again after each take: add up the increases.
        const now = await app.evalInWindow(
          'Bridgecast HDMI',
          `[...document.querySelectorAll('video')].reduce((n, v) => n + v.getVideoPlaybackQuality().droppedVideoFrames, 0)`
        )
        dropped += now >= lastDropped ? now - lastDropped : now
        lastDropped = now
        const tree = processTree(processes(), pid)
        const sum = (k) => tree.reduce((s, p) => s + p[k], 0)
        samples.push({
          seconds: Math.round((Date.now() - started) / 1000),
          processes: tree.length,
          workingMB: Math.round(sum('working') / 1048576),
          privateMB: Math.round(sum('private') / 1048576),
          handles: sum('handles'),
          cpuSeconds: sum('cpu') / 1e7,
          dropped,
          takes
        })
        console.log(`[${backend}] ${JSON.stringify(samples.at(-1))}`)
        fs.writeFileSync(path.join(out, `longrun-${backend}.json`), JSON.stringify(samples))
        nextSample += SAMPLE_S * 1000
      }
      await sleep(250)
    }
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  }
  return samples
}

const rows = []
for (const backend of backends()) {
  let samples = []
  let error = null
  try {
    samples = await run(backend)
  } catch (e) {
    error = String(e.message ?? e).split('\n')[0]
  }
  if (error || samples.length < 2) {
    rows.push([backend, error ?? 'too few samples', '', '', ''])
    continue
  }
  // The first fifth is warm-up.
  const steady = samples.slice(Math.floor(samples.length / 5))
  const [first, last] = [steady[0], samples.at(-1)]
  for (const k of ['processes', 'workingMB', 'privateMB', 'handles']) {
    rows.push([
      backend,
      k,
      first[k],
      `${last[k]} (peak ${Math.max(...samples.map((s) => s[k]))})`,
      Math.round(slopePerHour(steady.map((s) => ({ seconds: s.seconds, value: s[k] }))))
    ])
  }
  const cpu = (last.cpuSeconds - first.cpuSeconds) / Math.max(1, last.seconds - first.seconds)
  rows.push([backend, 'processor, share of one core', '', cpu.toFixed(2), ''])
  rows.push([backend, 'dropped video frames', '', last.dropped, ''])
  rows.push([backend, 'takes', '', last.takes, ''])
}
const report = [
  `# Long run, ${minutes} min per app, video ${path.basename(video)}`,
  table(['app', 'measure', 'after warm-up', 'end', 'growth per hour'], rows),
  'Growth per hour from a short run is noise: read it only from a long run.'
].join('\n\n')
fs.writeFileSync(path.join(out, 'longrun.md'), `${report}\n`)
console.log(`\n${report}\n\nwritten to ${path.join(out, 'longrun.md')}`)
process.exit(0)
