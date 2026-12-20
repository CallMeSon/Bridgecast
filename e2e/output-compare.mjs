// Runs output-pixels.mjs on Electron and on Tauri (quiet, off-screen) and compares the pictures
// the HDMI output shows for the same slides: same size, no black bar where Electron has none,
// and a small pixel difference.
// Run: node e2e/output-compare.mjs      (Tauri needs `npm run build:tauri:e2e` first)
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from './driver/png.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixels-cmp-'))
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}

for (const backend of ['electron', 'tauri']) {
  const r = spawnSync(
    process.execPath,
    [path.join(here, 'output-pixels.mjs'), `--backend=${backend}`],
    { env: { ...process.env, OUTPUT_PIXELS_DIR: outDir }, stdio: 'inherit' }
  )
  check(r.status === 0, `${backend} output-pixels ran`)
}

/** Mean absolute channel difference and share of pixels differing by more than 40 on a channel. */
function diff(a, b) {
  let sum = 0
  let bad = 0
  const n = a.width * a.height
  for (let i = 0; i < n; i++) {
    let worst = 0
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i * 4 + c] - b.data[i * 4 + c])
      sum += d
      worst = Math.max(worst, d)
    }
    if (worst > 40) bad++
  }
  return { mean: sum / (n * 3), badShare: bad / n }
}

/** Width of the black bar on the left and right edges (columns where every sampled pixel is dark). */
function darkBars(img) {
  const dark = (x) => {
    for (let y = 0; y < img.height; y += 8) {
      const i = (y * img.width + x) * 4
      if (img.data[i] > 24 || img.data[i + 1] > 24 || img.data[i + 2] > 24) return false
    }
    return true
  }
  let left = 0
  while (left < img.width && dark(left)) left++
  let right = 0
  while (right < img.width && dark(img.width - 1 - right)) right++
  return { left, right }
}

for (const name of ['wide', 'four3']) {
  const files = ['electron', 'tauri'].map((b) => path.join(outDir, `${b}-${name}.png`))
  if (!files.every((f) => fs.existsSync(f))) {
    check(false, `${name}: both pictures were captured`)
    continue
  }
  const [e, t] = files.map((f) => decodePng(fs.readFileSync(f)))
  check(
    e.width === t.width && e.height === t.height,
    `${name}: same size (electron ${e.width}x${e.height}, tauri ${t.width}x${t.height})`
  )
  if (e.width !== t.width || e.height !== t.height) continue
  const d = diff(e, t)
  console.log(
    `     ${name}: mean diff ${d.mean.toFixed(2)}, pixels off by >40: ${(d.badShare * 100).toFixed(3)}%`
  )
  check(
    d.mean <= 3 && d.badShare <= 0.005,
    `${name}: the Tauri picture matches the Electron picture`
  )
  const eb = darkBars(e)
  const tb = darkBars(t)
  check(
    Math.abs(eb.left - tb.left) <= 1 && Math.abs(eb.right - tb.right) <= 1,
    `${name}: black bars match (electron ${eb.left}/${eb.right} px, tauri ${tb.left}/${tb.right} px)`
  )
}
console.log(`pictures kept in ${outDir}`)
process.exit(failed ? 1 : 0)
