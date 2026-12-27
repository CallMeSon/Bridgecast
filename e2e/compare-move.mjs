// Moving old data: a real old Electron release fills a data folder, then the Rust app copies it.
// Checks that everything arrives, that the old folder does not change, that the old app still
// opens it, and that a copy that is interrupted or refused leaves nothing half done.
//
// Run: node e2e/compare-move.mjs --old=<built checkout of the old tag> [--out=<dir>]
//        [--small=<folder on a disk too small for the copy>] [--video-mb=1500]
// Tauri needs `npm run build:tauri:e2e` first (or BRIDGECAST_TAURI_BIN). Windows.
// Run it on a CI runner: v0.5.1 has no quiet mode, so its windows show on the screen.
// Self-check: node e2e/compare-move.mjs --self-check
import * as assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  arg,
  fakeEnv,
  guardMemory,
  newEvent,
  outDir,
  processes,
  showOnOutput,
  table
} from './compare-lib.mjs'
import { launchApp } from './driver/index.mjs'
import { guardScreen } from './driver/screen-guard.mjs'
import { resolveTauriBinary } from './driver/tauri.mjs'
import { frameTools, grid, notBlack, sleep } from './frames.mjs'

/** The localStorage keys the copy carries (tauri/src-tauri/src/legacy_storage.rs). */
const RENDERER_KEYS = [
  'dock-layouts',
  'dock-working',
  'dock-layouts.bak',
  'theme',
  'accent',
  'accent-custom',
  'reduce-motion',
  'app-tour',
  'home-view',
  'home-guide',
  'prepare-view',
  'panel-layout',
  'panel-tab',
  'single-key-shortcuts',
  'panel-style',
  'decks-view'
]
const LAYOUT_NAME = 'Show day'

/**
 * Where `b` does not hold what `a` holds, as lines of text. Keys only `b` has go to `added`: a
 * newer app may store more.
 */
export function differences(a, b, at = '', added = []) {
  const object = (v) => v !== null && typeof v === 'object'
  if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b)) {
    return Object.is(a, b) ? [] : [`${at}: ${JSON.stringify(a)} became ${JSON.stringify(b)}`]
  }
  if (Array.isArray(a) && a.length !== b.length) {
    return [`${at}: ${a.length} entries became ${b.length}`]
  }
  for (const k of Object.keys(b)) if (!(k in a)) added.push(`${at}.${k}`)
  return Object.keys(a).flatMap((k) => differences(a[k], b[k], `${at}.${k}`, added))
}

/** Every file under `dir` (relative path with `/`) with its size and hash. */
export function hashes(dir, rel = '', out = new Map()) {
  if (!fs.existsSync(path.join(dir, rel))) return out
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const name = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) hashes(dir, name, out)
    else out.set(name, hashFile(path.join(dir, name)))
  }
  return out
}

function hashFile(file) {
  const hash = createHash('sha256')
  const buffer = Buffer.alloc(1 << 20)
  let size = 0
  try {
    const fd = fs.openSync(file, 'r')
    try {
      for (let n; (n = fs.readSync(fd, buffer)) > 0; size += n) hash.update(buffer.subarray(0, n))
    } finally {
      fs.closeSync(fd)
    }
  } catch (e) {
    return `not readable (${e.code})`
  }
  return `${size} ${hash.digest('hex')}`
}

/** Names that differ between two `hashes()` results, among those `only` accepts. */
export function changedFiles(before, after, only = () => true) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((name) => only(name) && before.get(name) !== after.get(name))
    .map((name) =>
      !before.has(name)
        ? `new: ${name}`
        : !after.has(name)
          ? `missing: ${name}`
          : `changed: ${name}`
    )
}

/** The files the copy promises to carry byte for byte (the check file is the Rust app's own). */
export const carried = (name) =>
  name !== 'decks/folder-check.txt' &&
  (/^(decks|kv)\//.test(name) || /^(events|settings)\.json$/.test(name))

function selfCheck() {
  const added = []
  assert.deepEqual(differences({ a: [1, { b: 2 }] }, { a: [1, { b: 2, c: 3 }] }, '', added), [])
  assert.deepEqual(added, ['.a.1.c'])
  assert.deepEqual(differences({ a: 1, b: 2 }, { a: 2 }), [
    '.a: 1 became 2',
    '.b: 2 became undefined'
  ])
  assert.deepEqual(differences([1], [1, 2]), [': 1 entries became 2'])
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-move-check-'))
  try {
    fs.mkdirSync(path.join(dir, 'decks'))
    fs.writeFileSync(path.join(dir, 'decks', 'a'), 'one')
    const before = hashes(dir)
    fs.writeFileSync(path.join(dir, 'decks', 'a'), 'two')
    fs.writeFileSync(path.join(dir, 'web.log'), 'x')
    assert.deepEqual(changedFiles(before, hashes(dir), carried), ['changed: decks/a'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  console.log('ok - compare-move self-check')
}

/**
 * Deletes a test's folder once the WebView2 processes of its profile have ended: they outlive the
 * app and hold its files. A folder left behind is a warning (false), never a failed test.
 */
export async function removeWhenFree(dir) {
  const name = path.basename(dir)
  const held = () =>
    process.platform === 'win32' &&
    processes().some((p) => /msedgewebview2/i.test(p.name ?? '') && p.command?.includes(name))
  for (const end = Date.now() + 30_000; held() && Date.now() < end;) await sleep(1000)
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    return true
  } catch (e) {
    console.warn(`::warning::clean-up: ${dir} was left behind (${e.code ?? e.message})`)
    return false
  }
}

async function main() {
  guardMemory()
  const old = path.resolve(arg('old'))
  const version = JSON.parse(fs.readFileSync(path.join(old, 'package.json'), 'utf8')).version
  const out = outDir('compare-move-')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-move-'))
  const videoMb = Number(arg('video-mb', '1500'))
  const bin = resolveTauriBinary()
  const source = path.join(work, 'old')
  const target = path.join(work, 'rust')
  const media = path.join(work, 'media')
  fs.mkdirSync(source)
  fs.mkdirSync(media)

  const rows = []
  const notes = []
  const note = (text) => {
    notes.push(text)
    console.log(`note - ${text}`)
  }
  /** One row of the table: what `run` returns is the detail, what it throws is a failure. */
  async function step(name, run) {
    try {
      const detail = (await run()) ?? ''
      rows.push([name, 'pass', detail])
    } catch (e) {
      const text = String(e?.message ?? e)
        .split('\n')
        .slice(0, 12)
        .join(' / ')
        .slice(0, 1800)
      rows.push([name, e?.notChecked ? 'not checked' : 'FAIL', text])
    }
    console.log(`${new Date().toISOString()} ${rows.at(-1).join(' | ')}`)
    write()
  }
  const notChecked = (why) => Object.assign(new Error(why), { notChecked: true })
  const none = (list, what) => {
    if (list.length) throw new Error(`${list.length} ${what}: ${list.slice(0, 10).join('; ')}`)
  }
  function write() {
    const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    const report = [
      `# Moving old data from ${version}`,
      table(
        ['check', 'result', 'detail'],
        rows.map((r) => r.map(cell))
      ),
      notes.map((n) => `- ${n}`).join('\n')
    ].join('\n\n')
    fs.writeFileSync(path.join(out, `move-${version}.md`), `${report}\n`)
  }

  // ---- The apps. ----
  async function launchOld() {
    const env = { ...fakeEnv(source), PPT_WEB_BACKEND: 'electron' }
    const shared = path.join(old, 'e2e', 'launch.mjs')
    let app
    if (fs.existsSync(shared)) {
      app = await (await import(pathToFileURL(shared).href)).launchElectron({ env })
    } else {
      // Before the shared launcher every suite of that tag started the app like this.
      const args = await import(pathToFileURL(path.join(old, 'e2e', 'launch-args.mjs')).href)
      const { _electron } = createRequire(path.join(old, 'package.json'))('playwright')
      app = await _electron.launch({
        args: [...args.linuxArgs, old],
        cwd: old,
        env: { ...process.env, ...env }
      })
    }
    const child = app.process()
    let said = ''
    child.stderr?.on('data', (d) => (said = (said + d).slice(-600)))
    child.on('exit', (code) => {
      if (code) note(`the old app's process ended with exit code ${code}: ${said}`)
    })
    try {
      const win = await app.firstWindow()
      await win.waitForSelector('.app')
      await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
        timeout: 30_000
      })
      return { app, win }
    } catch (e) {
      await sleep(2000)
      throw new Error(
        `${version} did not start (exit ${child.exitCode}): ${String(e.message).split('\n')[0]} ${said}`
      )
    }
  }

  async function launchRust(dir) {
    // No fake web engine: it has no picture, so a web deck would never go on air.
    const env = { ...fakeEnv(dir), PPT_ENGINE_FAKE: '', PPT_WEB_REAL: '1' }
    const app = await launchApp({ backend: 'tauri', env })
    try {
      const win = await app.firstWindow()
      await win.waitForSelector('.app')
      await win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, {
        timeout: 30_000
      })
      return { app, win }
    } catch (e) {
      await app.close()
      throw e
    }
  }

  const popouts = async (app, expected) => {
    const count = () => app.windows().filter((p) => p.url().includes('/popout.html')).length
    for (let i = 0; i < 100 && count() !== expected; i++) await sleep(150)
    return count()
  }

  /** What the app holds, asked the way its own console asks. */
  const read = (win) =>
    win.evaluate(async (keys) => {
      const events = await window.api.listEvents()
      const decks = {}
      for (const e of events) decks[e.id] = await window.api.listDecks(e.id)
      const settings = await window.api.getSettings()
      const storage = {}
      for (const k of keys) {
        const v = localStorage.getItem(k)
        if (v !== null) storage[k] = v
      }
      // Opening an event stamps it: not a change of the library.
      for (const e of events) delete e.lastOpened
      return { events, decks, settings, storage }
    }, RENDERER_KEYS)

  /** A restarted app has a tab only for the event it opened: the others are on Home. */
  const openEvent = async (win, name) => {
    const tab = win.locator('[role=tab]', { hasText: name })
    if (!(await tab.count())) {
      await win.getByTestId('home-btn').click()
      await win.locator(`[data-testid=home-card][aria-label="Open ${name}"]`).click()
    }
    await tab.click()
    await win.locator('[role=tab][aria-selected=true]', { hasText: name }).waitFor()
  }

  /** What the console draws: each event's sections and decks in order. */
  async function shown(win, names) {
    const view = {}
    for (const name of names) {
      await openEvent(win, name)
      // Until the rail shows this event's decks, not the ones of the event before.
      const own = await win.evaluate(async (n) => {
        const event = (await window.api.listEvents()).find((e) => e.name === n)
        return (await window.api.listDecks(event.id)).map((d) => d.id)
      }, name)
      for (let i = 0; i < 100; i++) {
        await sleep(200)
        view[name] = await win.$$eval('.decks [data-deck-id], .decks [data-section-id]', (els) =>
          els.map((e) => e.dataset.deckId ?? `section ${e.dataset.sectionId}`)
        )
        const decks = view[name].filter((row) => !row.startsWith('section '))
        if (decks.length === own.length && decks.every((id) => own.includes(id))) break
      }
    }
    return view
  }

  // ---- Fill: with the old app, through its own console and channels. ----
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' })
    res.end(fs.readFileSync(path.join(old, 'fixtures/web/index.html')))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const webUrl = `http://127.0.0.1:${server.address().port}/index.html`

  const pictures = path.join(media, 'pictures')
  fs.mkdirSync(pictures)
  fs.copyFileSync(
    path.join(old, 'fixtures/video-deck/page-2.png'),
    path.join(pictures, 'page-01.png')
  )
  fs.copyFileSync(
    path.join(old, 'fixtures/video-deck/page-5.png'),
    path.join(pictures, 'page-02.png')
  )
  // A video big enough that its copy takes seconds: the small clip with an empty `free` box after
  // it, which players skip.
  const video = path.join(media, 'big.mp4')
  fs.copyFileSync(path.join(old, 'fixtures/journey/clip.mp4'), video)
  const clip = fs.statSync(video).size
  const header = Buffer.alloc(8)
  header.writeUInt32BE(videoMb * 2 ** 20)
  header.write('free', 4)
  fs.appendFileSync(video, header)
  fs.truncateSync(video, clip + videoMb * 2 ** 20)

  let before = null
  let view = null
  let popoutCount = 0
  const ids = {}
  let running = null

  try {
    running = await launchOld()
    const { app, win } = running
    const has = await win.evaluate(() => Object.keys(window.api))
    /** A call the old version may not have: said in the report, not a failure. */
    const call = async (name, ...args) => {
      if (!has.includes(name)) return note(`${version} has no \`${name}\``)
      return win.evaluate(([n, a]) => window.api[n](...a), [name, args])
    }
    const eventId = async () => win.evaluate(async () => (await window.api.getSession()).eventId)

    /** Imports one file with the Add files input, or one folder the way a drop does. */
    async function add(event, file) {
      const count = async () =>
        (await call('listDecks', event)).filter((d) => d.slides.length).length
      const had = await count()
      if (fs.statSync(file).isDirectory()) {
        await call('importDecks', event, [{ id: randomUUID(), path: file }])
      } else {
        await win.setInputFiles('[data-testid=file-input]', file)
      }
      const end = Date.now() + 600_000
      while ((await count()) === had) {
        const errors = await win.locator('[data-testid=import-error]').allInnerTexts()
        if (errors.length) throw new Error(`import of ${path.basename(file)}: ${errors.join(' ')}`)
        if (Date.now() > end) throw new Error(`import of ${path.basename(file)} never finished`)
        await sleep(500)
      }
      const decks = await call('listDecks', event)
      return decks.at(-1)
    }

    await newEvent(win, 'Move A')
    ids.a = await eventId()
    ids.pdf = (await add(ids.a, path.join(old, 'fixtures/sample.pdf'))).id
    ids.pictures = (await add(ids.a, pictures)).id
    ids.video = (await add(ids.a, video)).id
    fs.rmSync(video)
    ids.web = (await call('addWebDeck', ids.a, webUrl, 'Web page')).id
    await newEvent(win, 'Move B')
    ids.b = await eventId()
    ids.other = (await add(ids.b, path.join(old, 'fixtures/sample-4x3.pdf'))).id
    await openEvent(win, 'Move A')

    // An order that is not the import order, then two sections over it.
    await call(
      'reorderDecks',
      ids.a,
      [ids.web, ids.pdf, ids.pictures, ids.video].map((deck) => ({ deck }))
    )
    await call('addSection', ids.a, 0)
    await call('addSection', ids.a, 2)
    const sections = (await call('listEvents')).find((e) => e.id === ids.a).sections ?? []
    for (const [i, name] of ['Opening', 'After the break'].entries()) {
      if (sections[i]) await call('renameSection', ids.a, sections[i].id, name)
    }
    await call('renameDeck', ids.a, ids.pdf, 'Agenda')
    await call('renameDeck', ids.a, ids.pictures, 'Sponsor pictures')
    await call('renameDeck', ids.a, ids.video, 'Opening film')
    await call('renameDeck', ids.a, ids.web, 'Live scores')
    await call('setDeckAudio', ids.a, ids.video, { volume: 60, muted: false })
    await call('setDeckAudio', ids.a, ids.pdf, { volume: 150, muted: true })
    await call('setKv', ids.a, path.join(old, 'fixtures/journey/kv.jpg'))
    await call('setDefaultCanvas', { width: 1280, height: 720 })
    await call('setEventCanvas', ids.a, { width: 1440, height: 1080 })
    await call('setOmt', { enabled: false, name: 'Stage OMT', fps: 30 })
    await call('setNdi', { enabled: false, name: 'Stage NDI' })
    await call('setNetworkFps', 60)
    await call('setNetworkContentOnly', false)
    await call('setClickerKeys', ['pagedown', 'pageup', 'b'])
    await call('setClicker', true)
    await call('patchAudio', { masterVolume: 70, muted: true, route: 'both', monitor: true })
    await call('setHeaderHidden', ['ndi', 'canvas'])

    // A saved layout with the notes in their own window.
    await win.evaluate(() => window.__dock.api().getPanel('notes').api.setActive())
    await Promise.all([
      app.waitForEvent('window', { timeout: 10_000 }),
      win.getByRole('button', { name: 'Pop out Notes', exact: true }).click()
    ])
    await sleep(1000)
    await win.locator('[data-testid=view-chip]').click()
    await win.getByTestId('layout-save-as').click()
    await win.fill('[data-testid=layout-name] input', LAYOUT_NAME)
    await win
      .locator('[data-testid=layout-dialog]')
      .getByRole('button', { name: 'Save', exact: true })
      .click()
    await sleep(1000)
    if (await win.getByTestId('layout-done').count()) await win.getByTestId('layout-done').click()
    await sleep(1500)
  } catch (e) {
    await step('fill', () => {
      throw e
    })
    await running?.app.close()
    return finish()
  }
  await running.app.close()

  // Read the old app after a restart: what it saved, drawn again from its folder.
  try {
    running = await launchOld()
    const { app, win } = running
    popoutCount = await popouts(app, 1)
    view = await shown(win, ['Move A', 'Move B'])
    await openEvent(win, 'Move A')
    before = await read(win)

    await step('filled by the old app', () => {
      const decks = before.decks[ids.a]
      assert.equal(before.events.length, 2, 'two events')
      assert.equal(decks.length, 4, 'four decks in Move A')
      assert.ok(before.storage['dock-layouts']?.includes(LAYOUT_NAME), 'the saved layout')
      assert.equal(popoutCount, 1, 'one pop-out window')
      // What the old app was told is what it saved: an equal copy of defaults would prove nothing.
      const s = before.settings
      const a = before.events.find((e) => e.id === ids.a)
      const audio = (id) => decks.find((d) => d.id === id).audio
      assert.deepEqual(
        {
          names: decks.map((d) => d.name),
          levels: [audio(ids.video), audio(ids.pdf)],
          canvas: [s.canvas, a.canvas],
          network: [s.omt.name, s.ndi.name, s.omt.fps, s.sendContentOnly],
          clicker: [s.clickerKeys, s.globalClicker],
          sound: [s.audio.masterVolume, s.audio.muted, s.audio.route, s.audio.monitor],
          hidden: s.headerHidden,
          kv: !!a.kv
        },
        {
          names: ['Live scores', 'Agenda', 'Sponsor pictures', 'Opening film'],
          levels: [
            { volume: 60, muted: false },
            { volume: 150, muted: true }
          ],
          canvas: [
            { width: 1280, height: 720 },
            { width: 1440, height: 1080 }
          ],
          network: ['Stage OMT', 'Stage NDI', 60, false],
          clicker: [['pagedown', 'pageup', 'b'], true],
          sound: [70, true, 'both', true],
          hidden: ['ndi', 'canvas'],
          kv: true
        }
      )
      return `${decks.map((d) => `${d.name} (${d.source}, ${d.playback ?? 'images'})`).join(', ')}; sections ${(before.events.find((e) => e.id === ids.a).sections ?? []).map((s) => s.name).join(', ')}; storage keys ${Object.keys(before.storage).join(', ')}`
    })

    await step('refused: the old app is still running', () => {
      const dst = path.join(work, 'while-running')
      const r = copy(source, dst)
      assert.equal(r.code, 1, `exit ${r.code}: ${r.said}`)
      assert.match(r.said, /running/i)
      none([...hashes(dst).keys()].filter(carried), 'files of the library in the target')
      return r.said
    })
  } catch (e) {
    await step('the old app starts again on the folder it filled', () => {
      throw e
    })
  } finally {
    await running?.app.close()
    running = null
  }

  function copyArgs(src, dst) {
    return ['--copy-from-electron', '--electron-dir', src, '--data-dir', dst]
  }
  function copyEnv(log) {
    return { ...process.env, BRIDGECAST_TAURI_QUIET: '1', BRIDGECAST_E2E_NOTICE_LOG: log }
  }
  function copy(src, dst) {
    const log = path.join(work, `notice-${randomUUID()}.log`)
    const started = Date.now()
    const r = spawnSync(bin, copyArgs(src, dst), {
      env: copyEnv(log),
      encoding: 'utf8',
      timeout: 600_000
    })
    const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
    return {
      code: r.status,
      said: (lines.at(-1) ?? r.stderr ?? '').trim(),
      seconds: (Date.now() - started) / 1000
    }
  }

  if (!before) return finish()
  await sleep(3000)
  const oldFiles = hashes(source)
  const unreadable = [...oldFiles].filter(([, v]) => v.startsWith('not readable'))
  note(
    `old folder: ${oldFiles.size} files; files the closed app still locks: ${unreadable.map(([n]) => n).join(', ') || 'none'}`
  )

  await step('complete: every library file arrives byte for byte', () => {
    const r = copy(source, target)
    assert.equal(r.code, 0, `exit ${r.code}: ${r.said}`)
    const arrived = hashes(target)
    none(
      changedFiles(oldFiles, arrived, carried),
      'library files differ between old folder and copy'
    )
    const left = new Set(
      [...oldFiles.keys()].filter((n) => !carried(n)).map((n) => n.split('/')[0])
    )
    note(`not copied by design or left behind: ${[...left].sort().join(', ')}`)
    return `${[...oldFiles.keys()].filter(carried).length} files, ${r.seconds.toFixed(1)} s. ${r.said}`
  })

  await step('complete: the carried layouts and preferences are the old ones', () => {
    const imported = JSON.parse(
      fs.readFileSync(path.join(target, 'tauri-imported-storage.json'), 'utf8')
    )
    none(differences(before.storage, imported), 'differences')
    return Object.keys(imported).join(', ')
  })

  /** Compares a started Rust app with what the old app showed. */
  async function compareShown(dir, label) {
    const rust = await launchRust(dir)
    running = rust
    const { app, win } = rust
    const after = await read(win)
    const added = []

    for (const [what, pick] of [
      ['events, order, sections, key visual and canvas', (s) => s.events],
      ['decks, names, levels and Mute', (s) => s.decks],
      ['settings', (s) => s.settings]
    ]) {
      await step(`${label}: ${what}`, () =>
        none(differences(pick(before), pick(after), '', added), 'differences')
      )
    }
    if (added.length) note(`${label}: fields the old version did not have: ${added.join(', ')}`)

    await step(`${label}: the console draws the same events, sections and decks`, async () => {
      const now = await shown(win, ['Move A', 'Move B'])
      none(differences(view, now), 'differences')
      return `Move A: ${now['Move A'].length} rows`
    })

    await step(`${label}: saved layout and pop-out`, async () => {
      const saved = (s) => JSON.parse(s.storage['dock-layouts'] ?? '{"layouts":[]}')
      none(differences(saved(before), saved(after)), 'differences in the saved layouts')
      const atStart = await popouts(app, popoutCount)
      if (atStart === popoutCount) {
        return `layout "${LAYOUT_NAME}" stored; ${atStart} pop-out window at start`
      }
      // Say which stored values differ, and whether the saved layout brings the window back.
      const keys = Object.keys(before.storage).filter((k) => before.storage[k] !== after.storage[k])
      const { id } = saved(after).layouts.find((l) => l.name === LAYOUT_NAME)
      await win.locator('[data-testid=view-chip]').click()
      await win.locator('[data-testid=layout-select] button').click()
      await win.locator(`[role=option][data-layout="${id}"]`).click()
      const chosen = await popouts(app, popoutCount)
      if (await win.getByTestId('layout-done').count()) await win.getByTestId('layout-done').click()
      throw new Error(
        `pop-out windows at start: ${atStart}, in the old app ${popoutCount}; stored values that differ: ${keys.join(', ')}; after choosing "${LAYOUT_NAME}" in the View menu: ${chosen}`
      )
    })
    return rust
  }

  try {
    const { app, win } = await compareShown(target, 'complete')

    await openEvent(win, 'Move A')
    await showOnOutput(app, win)
    const output = frameTools({ app, title: 'Bridgecast HDMI' })
    const probe = `(() => {
      const top = [...document.querySelectorAll('.output-layer')]
        .filter((l) => Number(getComputedStyle(l).opacity) === 1).pop()
      const m = top?.querySelector('video, img, canvas')
      const v = [...document.querySelectorAll('.stream-layer video, .stream-layer canvas')].pop()
      return {
        tag: m?.tagName.toLowerCase() ?? null,
        src: m?.getAttribute('src') ?? '',
        width: m ? m.videoWidth || m.naturalWidth || m.width : 0,
        stream: v ? v.videoWidth || v.width : 0
      }
    })()`
    const kinds = [
      ['PDF', ids.pdf, (s) => s.tag === 'canvas' || s.src.includes(ids.pdf), true],
      ['picture folder', ids.pictures, (s) => s.src.includes(ids.pictures) && s.width > 0, true],
      ['video', ids.video, (s) => s.tag === 'video' && s.src.includes(ids.video) && s.width > 0],
      ['web', ids.web, (s) => s.stream > 0, true]
    ]
    for (const [kind, deckId, right, lit] of kinds) {
      await step(`on air: ${kind} deck`, async () => {
        const select = () =>
          win.evaluate((id) => window.api.dispatch({ type: 'selectDeck', deckId: id }), deckId)
        await select()
        const end = Date.now() + 60_000
        let state
        let seen
        let bright = 0
        for (;;) {
          state = await win.evaluate(async () => (await window.api.getSession()).state)
          seen = await app.evalInWindow('Bridgecast HDMI', probe).catch((e) => ({ error: `${e}` }))
          if (seen && state.shown?.deckId === deckId && !state.webHold && !seen.error) {
            const frame = await output.dumpFrame(grid(16, 9))
            bright = frame ? notBlack(frame.px) : 0
            if (right(seen) && (!lit || bright > 0.02)) break
          }
          if (Date.now() > end) {
            const on = state.shown?.deckId === deckId
            const web = await win.evaluate(() => window.api.webStatuses())
            const what = { on, hold: state.webHold, seen, bright, web }
            throw new Error(`never on the output: ${JSON.stringify(what)}`)
          }
          await sleep(500)
          if (state.shown?.deckId !== deckId) await select()
        }
        return `${seen.tag ?? 'stream'}, ${Math.round(bright * 100)}% of sampled points not black`
      })
    }
  } catch (e) {
    await step('complete: the Rust app opens the copy', () => {
      throw e
    })
  } finally {
    await running?.app.close()
    running = null
  }

  await step('refused: the target already holds events', () => {
    const had = hashes(target)
    const r = copy(source, target)
    assert.equal(r.code, 1, `exit ${r.code}: ${r.said}`)
    assert.match(r.said, /already contains/i)
    none(changedFiles(had, hashes(target)), 'files changed in the target')
    return r.said
  })

  await step('refused: events.json is damaged', async () => {
    const damaged = path.join(work, 'damaged')
    // The video is left out to save time; the point is the event list.
    fs.cpSync(source, damaged, {
      recursive: true,
      filter: (from) => !from.includes(ids.video)
    })
    const file = path.join(damaged, 'events.json')
    fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2))
    const had = hashes(damaged)
    const dst = path.join(work, 'from-damaged')
    const r = copy(damaged, dst)
    none(changedFiles(had, hashes(damaged)), 'files changed in the source')
    let start = ''
    if (r.code === 0) {
      try {
        const rust = await launchRust(dst)
        start = `the app then starts and lists ${(await read(rust.win)).events.length} events`
        await rust.app.close()
      } catch (e) {
        start = `the app then does not start: ${String(e.message).split('\n')[0]}`
      }
      const retry = copy(source, dst)
      start += `; a copy of the good folder into the same place then: exit ${retry.code}, ${retry.said}`
    }
    assert.equal(r.code, 1, `copied instead of refused (exit ${r.code}): ${r.said} ${start}`)
    assert.match(r.said, /damaged/i)
    none([...hashes(dst).keys()].filter(carried), 'files of the library in the target')
    return r.said
  })

  await step('interrupted: the app is ended during the copy', async () => {
    const dst = path.join(work, 'interrupted')
    const deck = path.join(dst, 'decks', ids.video)
    const big = [...oldFiles].find(
      ([n, v]) => n.startsWith(`decks/${ids.video}/`) && parseInt(v) > videoMb * 2 ** 20
    )[0]
    const child = spawn(bin, copyArgs(source, dst), {
      env: copyEnv(path.join(work, 'notice-interrupted.log')),
      stdio: 'ignore'
    })
    const ended = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })))
    const end = Date.now() + 60_000
    while (!fs.existsSync(path.join(dst, big)) && child.exitCode === null && Date.now() < end) {
      await sleep(5)
    }
    child.kill()
    const how = await ended
    if (how.code === 0) throw notChecked(`the copy ended before it could be stopped`)
    assert.ok(fs.existsSync(deck), 'ended while the video was being copied')
    const partial = hashes(dst)
    assert.ok(!partial.has('events.json'), 'no events.json after the interrupted copy')
    const arrived = [...partial].filter(([n, v]) => carried(n) && oldFiles.get(n) === v).length

    const rust = await launchRust(dst)
    const half = await read(rust.win)
    const orphans = await rust.win.evaluate(() => window.api.orphanDecks())
    await rust.app.close()
    assert.equal(half.events.length, 0, `events listed after the next start`)

    const r = copy(source, dst)
    assert.equal(r.code, 0, `second copy refused (exit ${r.code}): ${r.said}`)
    none(changedFiles(oldFiles, hashes(dst), carried), 'library files differ after the second copy')
    return `stopped with ${arrived} files whole and no events.json; at the next start 0 events, ${orphans.length} decks offered as lost; the second copy completes`
  })

  if (rows.at(-1)[1] === 'pass') {
    try {
      // The operator opened the app once between the two copies: what arrives after that?
      await compareShown(path.join(work, 'interrupted'), 'after an interrupted copy and one start')
    } catch (e) {
      await step('after an interrupted copy and one start: the app opens', () => {
        throw e
      })
    } finally {
      await running?.app.close()
      running = null
    }
  }

  const opened = path.join(work, 'opened-first')
  try {
    await step('copy after the app was opened once', async () => {
      const rust = await launchRust(opened)
      await sleep(3000)
      await rust.app.close()
      const r = copy(source, opened)
      assert.equal(r.code, 0, `exit ${r.code}: ${r.said}`)
      return r.said
    })
    if (rows.at(-1)[1] === 'pass') await compareShown(opened, 'after one start before the copy')
  } catch (e) {
    await step('after one start before the copy: the app opens', () => {
      throw e
    })
  } finally {
    await running?.app.close()
    running = null
  }

  const small = arg('small')
  await step('not enough space', () => {
    if (!small) throw notChecked('no small disk on this run')
    const dst = path.join(small, 'data')
    const free = fs.statfsSync(small)
    const r = copy(source, dst)
    assert.equal(r.code, 1, `exit ${r.code}: ${r.said}`)
    assert.match(r.said, /space|os error 112/i)
    assert.ok(!fs.existsSync(path.join(dst, 'events.json')), 'no events.json on the full disk')
    return `${Math.round((free.bavail * free.bsize) / 2 ** 20)} MB free. ${r.said}`
  })

  await step('untouched: names, sizes and hashes in the old folder', () => {
    const changed = changedFiles(oldFiles, hashes(source))
    none(changed, 'files changed')
    return `${oldFiles.size} files the same after all copies and runs`
  })

  // The driver's screen guard kills any window on a display, and v0.5.1 cannot hide its own.
  // Every Rust run is over by now.
  ;(await guardScreen()).stop()

  try {
    running = await launchOld()
    const { app, win } = running
    await step('going back: the old app still holds everything', async () => {
      const again = await read(win)
      none(differences(before, again), 'differences')
      return `${again.events.length} events, ${Object.values(again.decks).flat().length} decks`
    })
    await step('going back: the old console draws the same, with its pop-out', async () => {
      assert.equal(await popouts(app, popoutCount), popoutCount, 'pop-out windows')
      none(differences(view, await shown(win, ['Move A', 'Move B'])), 'differences')
    })
  } catch (e) {
    await step('going back: the old app starts', () => {
      throw e
    })
  } finally {
    await running?.app.close()
  }
  return finish()

  async function finish() {
    server.close()
    write()
    console.log(fs.readFileSync(path.join(out, `move-${version}.md`), 'utf8'))
    await removeWhenFree(work)
    process.exit(rows.every((r) => r[1] !== 'FAIL') ? 0 : 1)
  }
}

// Imported (the short test takes its helpers), it runs nothing.
const direct = import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? '')).href
if (direct && process.argv.includes('--self-check')) selfCheck()
else if (direct) await main()
