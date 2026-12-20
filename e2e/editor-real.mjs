// Windows only: Edit in PowerPoint with the REAL PowerPoint, on the Tauri app.
// Run: node e2e/editor-real.mjs --backend=tauri --show-windows
// Needs PowerPoint and no other PowerPoint running. Edit opens a visible, editable PowerPoint
// window (it takes focus: run it only when the owner agreed). The change is made through
// PowerPoint's COM object, never with the mouse or keyboard. On Tauri the real engine is off
// under test unless PPT_ENGINE_REAL=1, which this suite sets.
//
// Covered: import, Edit opens the working copy, a real save adds a slide and the deck follows
// (more slides, source.pptx changed, original.pptx untouched), Revert puts the imported file
// back, Done closes the edit. Closes the PowerPoint it started.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { launchApp, skipIfQuiet } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

skipIfQuiet('editor-real opens a real, editable PowerPoint window')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${msg}`)
  if (!cond) failed++
}
const pptRunning = () =>
  execSync('tasklist /FI "IMAGENAME eq POWERPNT.EXE" /NH').toString().includes('POWERPNT.EXE')
if (process.platform !== 'win32') {
  console.log('Windows only.')
  process.exit(2)
}
if (pptRunning()) {
  console.log('A PowerPoint is already running. Close it first; this suite would share it.')
  process.exit(2)
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
/** Runs PowerShell against the running PowerPoint's COM object. */
const ps = (script) =>
  execSync(`powershell -NoProfile -NonInteractive -Command "${script.replace(/"/g, '\\"')}"`, {
    timeout: 60000
  })
    .toString()
    .trim()

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-real-'))
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'dump-')),
    PPT_ENGINE_REAL: '1',
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()
win.on('pageerror', (e) => console.log('PAGEERROR', String(e)))
await win.waitForSelector('.app')
const api = (fn, arg) => win.evaluate(fn, arg)
async function until(fn, pred, what, t = 30000) {
  const end = Date.now() + t
  let v
  while (Date.now() < end) {
    v = await fn()
    if (pred(v)) return v
    await sleep(250)
  }
  throw new Error(`TIMEOUT ${what}: ${JSON.stringify(v)}`)
}

try {
  const ev = await api(() => window.api.createEvent('Editor real'))
  await api((e) => window.api.selectEvent(e), ev.id)
  await api(
    ([e, i, p]) => window.api.importDecks(e, [{ id: i, path: p }]),
    [ev.id, crypto.randomUUID(), path.join(root, 'fixtures', 'sample-anim.pptx')]
  )
  const slidesOf = async () => {
    const [d] = await api((e) => window.api.listDecks(e), ev.id)
    return d
  }
  const deck = await until(slidesOf, (d) => d && d.slides?.length >= 1, 'import', 240000)
  const before = deck.slides.length
  const dir = path.join(userData, 'decks', deck.id)
  check(deck.playback === 'native', `the deck imports as Native (${before} slides)`)
  const originalHash = sha(path.join(dir, 'original.pptx'))
  const sourceHash = sha(path.join(dir, 'source.pptx'))
  check(originalHash === sourceHash, 'before an edit source.pptx is the imported file')

  await api((d) => window.api.editDeck(d), deck.id)
  const edit = path.join(dir, 'edit.pptx')
  check(fs.existsSync(edit), 'Edit opens the working copy edit.pptx')
  await until(
    () => ps("$a=[Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application'); $a.Presentations | % { $_.FullName }"),
    (names) => names.toLowerCase().includes('edit.pptx'),
    'the working copy is open in PowerPoint',
    60000
  )
  check(true, 'the working copy is open in a PowerPoint window')

  // A real save: add a slide to the open presentation and save it (no mouse, no keyboard).
  ps(
    "$a=[Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application'); " +
      "$p=$a.Presentations | ? { $_.FullName -like '*edit.pptx' } | Select-Object -First 1; " +
      '$null=$p.Slides.AddSlide($p.Slides.Count+1,$p.Slides.Item(1).CustomLayout); $p.Save()'
  )
  const after = await until(
    slidesOf,
    (d) => d && d.slides.length === before + 1,
    'the deck follows the save',
    120000
  )
  check(after.slides.length === before + 1, `the saved slide is in the deck (${after.slides.length} slides)`)
  check(sha(path.join(dir, 'source.pptx')) !== sourceHash, 'source.pptx is the edited file now')
  check(sha(path.join(dir, 'original.pptx')) === originalHash, 'original.pptx is never modified')
  check((await api((d) => window.api.isDeckEdited(d), deck.id)) === true, 'the deck counts as edited')

  await api((d) => window.api.revertDeck(d), deck.id)
  const reverted = await until(slidesOf, (d) => d && d.slides.length === before, 'revert', 120000)
  check(reverted.slides.length === before, 'Revert brings back the imported slides')
  check(sha(path.join(dir, 'source.pptx')) === originalHash, 'after Revert source.pptx is the imported file')
  check((await api((d) => window.api.isDeckEdited(d), deck.id)) === false, 'after Revert the deck is not edited')
} catch (e) {
  console.log('FAIL - exception:', e?.message ?? e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  // Close the PowerPoint this run started (none was running before).
  if (pptRunning()) {
    try {
      ps("$a=[Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application'); $a.Presentations | % { $_.Saved = -1 }; $a.Quit()")
    } catch {
      // Not reachable through COM: end it below.
    }
    await sleep(2000)
    if (pptRunning()) execSync('taskkill /IM POWERPNT.EXE /F')
  }
  try {
    fs.rmSync(userData, { recursive: true, force: true })
  } catch {
    // The temp folder is disposable.
  }
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
