// Pictures of every screen, dialog and dock panel of Electron and Tauri, dark and light, at three
// window sizes, docked and popped out, with the same seeded event. Writes a difference picture for
// each pair and a list sorted by how much differs. Quiet: windows off-screen.
//
// Run: node e2e/compare-screens.mjs           everything, both apps
//      node e2e/compare-screens.mjs --short   dark, normal size only (a few minutes)
//      --backend=electron|tauri  take one app's pictures only   --out=<dir>  where they go
// With --out pointing at a folder that already has the other app's pictures, both are compared.
// Tauri needs `npm run build:tauri:e2e` first.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { launchApp } from './driver/index.mjs'
import { decodePng, encodePng } from './driver/png.mjs'
import {
  backends,
  diffImages,
  fakeEnv,
  guardMemory,
  outDir,
  strayApps,
  table
} from './compare-lib.mjs'

guardMemory()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const short = process.argv.includes('--short')
const out = outDir('compare-screens-')
const THEMES = short ? ['dark'] : ['dark', 'light']
const SIZES = [
  ['small', [800, 640], [360, 300]],
  ['normal', [1440, 900], [640, 480]],
  ['large', [1920, 1080], [1200, 800]]
].filter(([name]) => !short || name === 'normal')
const PANELS = {
  program: 'Program',
  decks: 'Decks',
  strip: 'Slide strip',
  'up-next': 'Info',
  'deck-settings': 'Deck settings',
  notes: 'Notes',
  audio: 'Audio'
}
const EVENT = '11111111-1111-4111-8111-111111111111'
const DECKS = [
  ['22222222-2222-4222-8222-222222222221', 'Opening ceremony', 960, 540, [40, 80, 160]],
  ['22222222-2222-4222-8222-222222222222', 'Sponsor four by three', 720, 540, [150, 60, 60]],
  [
    '22222222-2222-4222-8222-222222222223',
    'A very long deck name that has to be cut off somewhere',
    960,
    540,
    [50, 120, 70]
  ]
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A slide: flat colour with a white bar whose width tells the slide number. */
function slide(w, h, [r, g, b], n) {
  const px = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bar = y > h * 0.4 && y < h * 0.6 && x > w * 0.1 && x < w * (0.1 + 0.2 * n)
      px.set(bar ? [255, 255, 255] : [r, g, b], (y * w + x) * 3)
    }
  }
  return encodePng(w, h, px, 3)
}

function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-screens-data-'))
  for (const [id, name, width, height, colour] of DECKS) {
    const deck = path.join(dir, 'decks', id)
    fs.mkdirSync(deck, { recursive: true })
    const slides = [1, 2, 3].map((n) => {
      fs.writeFileSync(path.join(deck, `00${n}.png`), slide(width, height, colour, n))
      return { file: `00${n}.png`, notes: `Speaker notes for slide ${n} of ${name}.` }
    })
    fs.writeFileSync(
      path.join(deck, 'deck.json'),
      JSON.stringify({ id, name, width, height, source: 'pdf', playback: 'images', slides })
    )
  }
  fs.writeFileSync(
    path.join(dir, 'events.json'),
    JSON.stringify([{ id: EVENT, name: 'Compare event', deckIds: DECKS.map((d) => d[0]) }])
  )
  return dir
}

/**
 * Takes one app's pictures into `<out>/<backend>/`; returns what could not be taken. Pop-outs get
 * their own launch: on Tauri, opening one leaves Chromium's "Debugger paused in another tab" box
 * (from the test's debugger, not the app) on the main window's later pictures.
 */
async function capture(backend, popouts) {
  const dir = path.join(out, backend)
  fs.mkdirSync(dir, { recursive: true })
  const origin = backend === 'tauri' ? 'http://tauri.localhost' : 'app://bridgecast'
  const mainUrl = `${origin}/index.html`
  const popUrl = `${origin}/popout.html`
  const app = await launchApp({
    backend,
    env: fakeEnv(seed())
  })
  const failed = []
  try {
    const win = await app.firstWindow()
    win.setDefaultTimeout(5000)
    const ready = () =>
      win.waitForFunction(() => window.__dock?.api()?.panels.length > 0, null, { timeout: 30_000 })
    await ready()
    await win.evaluate((id) => window.api.selectEvent(id), EVENT)
    await win.evaluate(
      ([id, p]) => window.api.setKv(id, p),
      [EVENT, path.join(root, 'fixtures/journey/kv.jpg')]
    )
    // The same two displays on both, so the display lists read the same.
    const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
    await app.setFakeDisplays([
      { id: 1, label: 'Display 1', width: 1920, height: 1080, primary: true, bounds },
      {
        id: 2,
        label: 'Display 2',
        width: 1920,
        height: 1080,
        primary: false,
        bounds: { ...bounds, x: 1920 }
      }
    ])

    // Ask for the size of the page, not of the window: Electron adds the frame on Windows.
    const fit = async (page, url, [w, h]) => {
      await app.setContentSizeOf(url, w, h)
      await sleep(400)
      const [iw, ih] = await page.evaluate(() => [innerWidth, innerHeight])
      if (iw !== w || ih !== h) await app.setContentSizeOf(url, 2 * w - iw, 2 * h - ih)
    }
    const id = (t) => win.getByTestId(t)
    const esc = () => win.keyboard.press('Escape')
    const key = async (k) => {
      await win.evaluate(() => document.activeElement?.blur())
      await win.keyboard.press(k)
    }

    for (const theme of THEMES) {
      await win.evaluate((t) => localStorage.setItem('theme', t), theme)
      await win.reload()
      await ready()
      await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      for (const [size, main, popped] of SIZES) {
        await fit(win, mainUrl, main)
        await win.evaluate(
          (d) => window.api.dispatch({ type: 'selectDeck', deckId: d }),
          DECKS[0][0]
        )
        await sleep(800)

        /** One picture: `open` gets there, `target` is what is captured, `close` goes back. */
        const scene = async (name, open, target = () => win, close = esc) => {
          if (name.startsWith('popout-') !== popouts) return
          const file = `${theme}-${size}-${name}`
          // A hung run is cancelled by its job: the last line says which picture it was on.
          console.log(`${new Date().toISOString()} ${backend} ${file}`)
          try {
            await open()
            await sleep(500)
            await (
              await target()
            ).screenshot({
              path: path.join(dir, `${file}.png`),
              animations: 'disabled',
              caret: 'hide'
            })
          } catch (e) {
            // The first line of a Playwright error, and what was in the way if it says so.
            const [first, ...rest] = stripVTControlCharacters(String(e.message ?? e)).split('\n')
            const inTheWay = rest.findLast((l) => l.includes('intercepts pointer events'))
            failed.push([backend, file, `${first} ${inTheWay?.trim() ?? ''}`])
          }
          try {
            await close()
            await sleep(300)
          } catch {
            await esc()
          }
        }
        const nothing = async () => {}

        await scene('console', nothing, undefined, nothing)
        for (const [k, name] of [
          ['b', 'console-black'],
          ['k', 'console-kv'],
          ['f', 'console-frozen']
        ]) {
          await scene(
            name,
            () => key(k),
            undefined,
            () => key(k)
          )
        }
        for (const chip of ['hdmi', 'omt', 'ndi', 'sound', 'canvas']) {
          await scene(`popover-${chip}`, async () => {
            await id(`output-chip-${chip}`).click()
            await id('output-popover').first().waitFor()
          })
        }
        await scene('view-menu', async () => {
          await id('view-chip').click()
          await id('view-menu').waitFor()
        })
        // The name dialog sits on top of the View dialog: one Escape closes only the top one.
        await scene(
          'layout-dialog',
          async () => {
            await id('view-chip').click()
            await id('layout-save-as').click()
            await id('layout-dialog').waitFor()
          },
          undefined,
          async () => {
            await esc()
            await id('layout-dialog').waitFor({ state: 'hidden' })
            await esc()
            await id('view-menu').waitFor({ state: 'hidden' })
          }
        )
        await scene('deck-menu', async () => {
          // Sent to the row itself: Playwright's own hover and right click time out on it.
          const row = win.locator('.deck').first()
          const b = await row.boundingBox()
          await row.dispatchEvent('contextmenu', {
            button: 2,
            clientX: b.x + b.width / 2,
            clientY: b.y + b.height / 2
          })
          await id('deck-menu').waitFor()
        })
        const settings = async () => {
          await win.getByRole('button', { name: 'Settings', exact: true }).click()
          await id('settings-dialog').waitFor()
        }
        await scene('settings', settings)
        await scene('settings-end', async () => {
          await settings()
          await id('show-tour').scrollIntoViewIfNeeded()
        })
        await scene(
          'tour',
          async () => {
            await settings()
            await id('show-tour').click()
            await id('app-tour').waitFor()
          },
          undefined,
          () => id('app-tour-skip').click()
        )
        await scene(
          'home',
          async () => {
            await id('home-btn').click()
            await id('home').waitFor()
          },
          undefined,
          nothing
        )
        await scene('new-event-dialog', async () => {
          await id('home-new').first().click()
          await id('new-event-dialog').waitFor()
        })
        // Home has no one way back that both states share: a reload returns to the console.
        await win.reload()
        await ready()
        await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
        await fit(win, mainUrl, main)
        await sleep(500)

        const activate = (p) =>
          win.evaluate((x) => window.__dock.api().getPanel(x).api.setActive(), p)
        for (const [panel, title] of Object.entries(PANELS)) {
          await scene(
            `docked-${panel}`,
            () => activate(panel),
            () => win.evaluateHandle((x) => window.__dock.api().getPanel(x).group.element, panel),
            nothing
          )
          if (panel === 'program') continue
          let pop = null
          await scene(
            `popout-${panel}`,
            async () => {
              await activate(panel)
              ;[pop] = await Promise.all([
                app.waitForEvent('window', { timeout: 8000 }),
                win.getByRole('button', { name: `Pop out ${title}`, exact: true }).click()
              ])
              await pop.waitForFunction(() => document.querySelector('.dv-groupview'), null, {
                timeout: 8000
              })
              await fit(pop, popUrl, popped)
              await pop.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
            },
            () => pop,
            async () => {
              await pop?.getByRole('button', { name: `Dock back ${title}`, exact: true }).click()
            }
          )
        }
      }
    }
  } finally {
    await app.close().catch(() => undefined)
    await sleep(3000)
    if (strayApps().length) failed.push([backend, '-', 'the app had restarted itself'])
  }
  return failed
}

const failed = []
for (const backend of backends()) {
  for (const popouts of [false, true]) failed.push(...(await capture(backend, popouts)))
}

const pictures = (b) =>
  new Set(
    fs.existsSync(path.join(out, b))
      ? fs.readdirSync(path.join(out, b)).filter((f) => f.endsWith('.png'))
      : []
  )
const e = pictures('electron')
const t = pictures('tauri')
const results = []
if (e.size && t.size) {
  fs.mkdirSync(path.join(out, 'diff'), { recursive: true })
  for (const name of new Set([...e, ...t])) {
    if (!e.has(name) || !t.has(name)) {
      results.push([name, 2, e.has(name) ? 'no Tauri picture' : 'no Electron picture'])
      continue
    }
    const [a, b] = ['electron', 'tauri'].map((x) =>
      decodePng(fs.readFileSync(path.join(out, x, name)))
    )
    const d = diffImages(a, b)
    if (!d) {
      results.push([name, 1, `size ${a.width}x${a.height} against ${b.width}x${b.height}`])
      continue
    }
    if (d.share > 0.001) {
      fs.writeFileSync(path.join(out, 'diff', name), encodePng(a.width, a.height, d.picture, 3))
    }
    results.push([name, d.share, `${(d.share * 100).toFixed(2)}% of pixels`])
  }
  results.sort((a, b) => b[1] - a[1])
}
const report = [
  '# Electron against Tauri, screen by screen',
  results.length
    ? table(
        ['picture', 'difference'],
        results.map(([name, , text]) => [name, text])
      )
    : 'Only one app has pictures: nothing compared.',
  failed.length
    ? `## Could not be taken\n\n${table(['app', 'picture', 'reason'], failed)}`
    : 'Every picture was taken.'
].join('\n\n')
fs.writeFileSync(path.join(out, 'screens.md'), `${report}\n`)
console.log(`${e.size} Electron and ${t.size} Tauri pictures, ${failed.length} not taken`)
console.log(`report: ${path.join(out, 'screens.md')}`)
// A picture neither app gave is a fault of this tool; one app alone may be that app.
const missing = (b) => new Set(failed.filter(([app]) => app === b).map(([, file]) => file))
const inTauri = missing('tauri')
const both = [...missing('electron')].filter((file) => inTauri.has(file))
const empty = backends().some((b) => !pictures(b).size)
process.exit(both.length || empty ? 1 : 0)
