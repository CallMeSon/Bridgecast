// The same show on Electron and on Tauri, then a table of what differed: program state, output
// size, picture, time from key to picture, dropped frames and sound level. The show is the journey
// (e2e/journey-show.mjs), which records the facts of every step.
//
// Run: node e2e/compare-show.mjs              the real media in BRIDGECAST_TEST_MEDIA
//                                             (default C:/bridgecast-test-media)
//      node e2e/compare-show.mjs --fixtures   short: the small files in fixtures/
//      --backend=electron|tauri  one app only   --out=<dir>  where the results go
//      --real-ppt  export the PPTX with real PowerPoint (default: simulated on both)
// Tauri needs `npm run build:tauri:e2e` first. Quiet: windows off-screen, sound muted.
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { backends, guardMemory, outDir, strayApps, table } from './compare-lib.mjs'

guardMemory()
const here = path.dirname(fileURLToPath(import.meta.url))
const out = outDir('compare-show-')
const fixtures = process.argv.includes('--fixtures')
const media = process.env.BRIDGECAST_TEST_MEDIA ?? 'C:/bridgecast-test-media'

/** Allowed difference before a number is reported; other facts must be equal. */
const ALLOWED = { keyToPictureMs: 100, droppedFrames: 5, soundLevel: 10, picture: 3 }

const runs = {}
for (const backend of backends()) {
  const file = path.join(out, `show-${backend}.json`)
  fs.rmSync(file, { force: true })
  const env = { ...process.env, JOURNEY_FACTS: file }
  if (!fixtures) env.BRIDGECAST_TEST_MEDIA = media
  else delete env.BRIDGECAST_TEST_MEDIA
  if (!process.argv.includes('--real-ppt')) env.JOURNEY_FAKE_PPT = '1'
  // Not spawnSync: the memory guard has to keep running.
  const status = await new Promise((done) =>
    spawn(process.execPath, [path.join(here, 'journey-show.mjs'), `--backend=${backend}`], {
      env,
      stdio: 'inherit'
    }).on('exit', done)
  )
  await new Promise((done) => setTimeout(done, 3000))
  if (strayApps().length) console.log(`${new Date().toISOString()} ${backend} restarted itself`)
  runs[backend] = {
    finished: status === 0,
    steps: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []
  }
}

/** Mean channel difference of the sampled points of two frames. */
const pictureDiff = (a, b) =>
  a.reduce((s, p, i) => s + p.reduce((t, c, j) => t + Math.abs(c - b[i][j]), 0), 0) / (a.length * 3)

const names = Object.keys(runs)
const rows = []
if (names.length === 2) {
  const [e, t] = names.map((n) => runs[n].steps)
  // Step names repeat (Next, then Next again): pair them by name and order.
  const keyed = (steps) => {
    const seen = new Map()
    return new Map(
      steps.map((s) => {
        const n = (seen.get(s.step) ?? 0) + 1
        seen.set(s.step, n)
        return [n === 1 ? s.step : `${s.step} (${n})`, s]
      })
    )
  }
  const [ek, tk] = [keyed(e), keyed(t)]
  for (const step of new Set([...ek.keys(), ...tk.keys()])) {
    const [a, b] = [ek.get(step), tk.get(step)]
    if (!a || !b) {
      rows.push([step, 'step', a ? 'recorded' : 'not reached', b ? 'recorded' : 'not reached'])
      continue
    }
    for (const fact of Object.keys(a)) {
      if (['step', 'pixels', 'frameHash'].includes(fact)) continue
      const limit = ALLOWED[fact]
      const differs =
        limit !== undefined && a[fact] !== null && b[fact] !== null
          ? Math.abs(a[fact] - b[fact]) > limit
          : a[fact] !== b[fact]
      if (differs) rows.push([step, fact, String(a[fact]), String(b[fact])])
    }
    if (a.pixels && b.pixels) {
      const d = pictureDiff(a.pixels, b.pixels)
      if (d > ALLOWED.picture) {
        rows.push([
          step,
          'picture (mean difference)',
          a.frameHash,
          `${b.frameHash} (${d.toFixed(1)})`
        ])
      }
    }
  }
}

const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? '-'
const summary = names.map((n) => [
  n,
  runs[n].finished ? 'finished' : 'stopped early',
  runs[n].steps.length,
  median(runs[n].steps.map((s) => s.keyToPictureMs).filter((v) => v !== null)),
  Math.max(0, ...runs[n].steps.map((s) => s.droppedFrames)),
  Math.max(0, ...runs[n].steps.map((s) => s.soundLevel))
])
const report = [
  `# The same show on both apps (${fixtures ? 'fixtures' : media})`,
  table(
    ['app', 'journey', 'steps', 'key to first new frame, median ms', 'dropped', 'sound peak'],
    summary
  ),
  names.length === 2
    ? rows.length
      ? table(['step', 'fact', 'Electron', 'Tauri'], rows)
      : 'No differences above the limits.'
    : 'One app only: no comparison.',
  `Video steps differ in picture when the two runs stop on different video frames. Limits: ${JSON.stringify(ALLOWED)}.`
].join('\n\n')
fs.writeFileSync(path.join(out, 'show.md'), `${report}\n`)
console.log(`\n${report}\n\nwritten to ${path.join(out, 'show.md')}`)
process.exit(names.every((n) => runs[n].finished) ? 0 : 1)
