// Files picked in a dialog or dropped on the console are imported from where they are on disk:
// the app must learn each path itself, the test never hands one over. The files are real ones,
// given to the page the way Chromium does it (DOM.setFileInputFiles and a CDP drag).
// Run: npm run test:e2e:file-paths   or   node e2e/driver/run-tauri.mjs file-paths
// On Tauri the PowerPoint export is simulated. On Electron the PowerPoint steps are not run.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp, waitForAnswer } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TAURI = getBackend() === 'tauri'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

let failed = 0
function check(cond, name, detail = '') {
  if (!cond) failed++
  console.log(`${cond ? 'ok' : 'FAIL'} - ${name}${!cond && detail ? ` (${detail})` : ''}`)
}

// Every route gets its own file name, so the deck it made can be told apart.
const media = tmp('bc-files-')
const clip = (name) => {
  const to = path.join(media, name)
  fs.copyFileSync(path.join(root, 'fixtures/journey/clip.mp4'), to)
  return to
}
const picture = (name) => {
  const to = path.join(media, name)
  fs.copyFileSync(path.join(root, 'fixtures/journey/kv.jpg'), to)
  return to
}
const slides = (name) => {
  const to = path.join(media, name)
  fs.cpSync(path.join(root, 'fixtures/video-deck'), to, { recursive: true })
  return to
}
const pptx = (name) => {
  const to = path.join(media, name)
  fs.copyFileSync(path.join(root, 'fixtures/sample-12.pptx'), to)
  return to
}

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: tmp('bc-files-user-'),
    PPT_OUTPUT_DUMP: tmp('bc-files-dump-'),
    PPT_ENGINE_FAKE: '1',
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: '1',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)

try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  // The drags below are CDP's and go straight into the page. A drag from Explorer, or a panel or
  // deck dragged by hand, comes through Windows.
  const takesDrops = async (where) => {
    const windows = await app.getExternalDrop()
    check(
      Object.keys(windows).some((l) => l.startsWith(where)) && Object.values(windows).every(Boolean),
      `Windows drags reach the ${where} window`,
      JSON.stringify(windows)
    )
  }
  if (TAURI) {
    await takesDrops('main')
    await app.setFakePptxImport({
      png: path.join(root, 'fixtures/journey/kv.jpg'),
      msg: 'file-paths: simulated PowerPoint export'
    })
  }
  const newEvent = async (name) => {
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', name)
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: name }).waitFor()
    // The app may still name the last event: wait until the session names this one.
    await waitForAnswer(
      win,
      async (n) => {
        const { eventId } = await window.api.getSession()
        return (await window.api.listEvents()).find((e) => e.id === eventId)?.name === n
      },
      name
    )
    return (await win.evaluate(() => window.api.getSession())).eventId
  }
  const eventId = await newEvent('File paths')
  const names = async (id = eventId) =>
    (await win.evaluate((e) => window.api.listDecks(e), id)).map((d) => d.name)
  const errors = () => win.locator('[data-testid=import-error]').allTextContents()
  /** Waits for a deck of each name; fails with the import errors the operator would see. */
  const imported = async (route, wanted, id = eventId) => {
    const end = Date.now() + 30_000
    let have = []
    while (Date.now() < end) {
      have = await names(id)
      if (wanted.every((n) => have.includes(n))) break
      await sleep(200)
    }
    check(
      wanted.every((n) => have.includes(n)),
      `${route}: ${wanted.join(', ')} imported`,
      `decks: ${have.join(', ')}; errors: ${(await errors()).join(' | ')}`
    )
  }
  const kvUrl = () => win.evaluate(() => window.api.getSession().then((s) => s.state.kvUrl))
  const kvChanged = async (route, before) => {
    const end = Date.now() + 10_000
    let now = before
    while (now === before && Date.now() < end) {
      await sleep(200)
      now = await kvUrl()
    }
    check(!!now && now !== before, `${route}: the Key visual is set`, `kvUrl ${now}`)
    return now
  }
  /** Drags files from the file manager onto the middle of `target` in `page`. */
  const drop = async (page, target, files) => {
    const box = await page.locator(target).first().boundingBox()
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const cdp = await page.context().newCDPSession(page)
    const data = { items: [], files, dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, ...at, data })
    }
    await cdp.detach()
  }

  await win.setInputFiles('[data-testid=file-input]', [clip('by-dialog.mp4')])
  await imported('Add files dialog, video', ['by-dialog'])
  if (TAURI) {
    await win.setInputFiles('[data-testid=file-input]', [pptx('talk-by-dialog.pptx')])
    await imported('Add files dialog, PowerPoint', ['talk-by-dialog'])
  }
  await win.setInputFiles('[data-testid=kv-input]', picture('kv-by-dialog.jpg'))
  let kv = await kvChanged('Key visual dialog', null)

  await drop(win, '.deck', [clip('by-drop.mp4')])
  await imported('drag and drop, video', ['by-drop'])
  await drop(win, '.deck', [slides('folder-by-drop')])
  await imported('drag and drop, folder', ['folder-by-drop'])
  if (TAURI) {
    await drop(win, '.deck', [pptx('talk-by-drop.pptx')])
    await imported('drag and drop, PowerPoint', ['talk-by-drop'])
  }
  await drop(win, '.kv-block', [picture('kv-by-drop.jpg')])
  await kvChanged('Key visual drag and drop', kv)

  // New event dialog: a chosen folder is read with its subfolders, file by file.
  const tree = path.join(media, 'show')
  fs.mkdirSync(path.join(tree, 'inner'), { recursive: true })
  fs.copyFileSync(clip('in-dialog-folder.mp4'), path.join(tree, 'inner', 'in-dialog-folder.mp4'))
  for (const [route, deck, give] of [
    [
      'New event, Choose folder',
      'in-dialog-folder',
      () => win.setInputFiles('[data-testid=new-event-folder]', tree)
    ],
    [
      'New event, dropped folder',
      'in-dropped-folder',
      async () => {
        const dir = path.join(media, 'dropped', 'inner')
        fs.mkdirSync(dir, { recursive: true })
        fs.renameSync(clip('in-dropped-folder.mp4'), path.join(dir, 'in-dropped-folder.mp4'))
        await drop(win, '[data-testid=new-event-name]', [path.dirname(dir)])
      }
    ]
  ]) {
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', route)
    await give()
    await win.locator('[data-testid=new-event-list]').waitFor({ timeout: 10_000 })
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: route }).waitFor()
    // The app may still name the last event: wait until the session names this one.
    await waitForAnswer(
      win,
      async (n) => {
        const { eventId } = await window.api.getSession()
        return (await window.api.listEvents()).find((e) => e.id === eventId)?.name === n
      },
      route
    )
    const id = (await win.evaluate(() => window.api.getSession())).eventId
    await imported(route, [deck], id)
  }

  // No window offers the browser's own menu: a right-click that reaches the page is cancelled.
  const noBrowserMenu = (page) =>
    page.evaluate(
      () =>
        !document.body.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        )
    )
  if (TAURI) {
    check(await noBrowserMenu(win), 'console: no browser right-click menu')
    const home = win.url()
    const opened = await win.evaluate(() => {
      const other = window.open('https://bridgecast.invalid/', '_blank')
      location.assign('https://bridgecast.invalid/')
      return !!other
    })
    await sleep(800)
    check(!opened && win.url() === home, 'console: no new window and no leaving the app', win.url())
  }

  // A popped-out Decks panel takes files too.
  await win.locator('[role=tab]', { hasText: 'File paths' }).click()
  await win.locator('.deck', { hasText: 'by-dialog' }).first().waitFor()
  await win.evaluate(() => window.__dock.api().getPanel('decks').api.setActive())
  const [pop] = await Promise.all([
    app.waitForEvent('window', { timeout: 10_000 }),
    win.getByRole('button', { name: 'Pop out Decks', exact: true }).click()
  ])
  await pop.locator('.deck').first().waitFor()
  await sleep(600) // the console notices a new pop-out within 150 ms
  if (TAURI) await takesDrops('popout')
  await drop(pop, '.deck', [clip('by-popout-drop.mp4')])
  await imported('pop-out drag and drop, video', ['by-popout-drop'])
  if (TAURI) check(await noBrowserMenu(pop), 'pop-out: no browser right-click menu')
} catch (e) {
  failed++
  console.log(`FAIL - crashed: ${String(e).split('\n').slice(0, 4).join(' | ')}`)
} finally {
  await app.close().catch(() => {})
  fs.rmSync(media, { recursive: true, force: true })
}
console.log(`FILE PATHS: ${failed} FAIL`)
process.exit(failed ? 1 : 0)
