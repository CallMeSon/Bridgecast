// The keyboard focus line in the built app: for one control of each kind, reached with Tab, the line
// is 1.5px, lies inside the control's box (link buttons and slider thumbs: outside), moves nothing,
// and has 3:1 against what is beside it in dark and light with every accent. Checked on the pixels.
// Run: npm run test:e2e:tauri -- focus   (or test:e2e:focus on Electron; FOCUS_SHOTS=<dir> writes PNGs)
//
// The app surfaces are checked in the built app, the single controls in the dev-only gallery.
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { decodePng, encodePng, encodeSolidPng } from './driver/png.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = process.env.FOCUS_SHOTS
const ACCENTS = ['orange', 'violet', 'blue', 'rose', 'sand']
const THEMES = ['light', 'dark']
const failures = []
const shots = { light: [], dark: [] }

function check(cond, msg, detail = '') {
  if (!cond) throw new Error(`ASSERT: ${msg} ${detail}`)
  console.log(`ok - ${msg}`)
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-focus-'))
const deck = crypto.randomUUID()
const deckDir = path.join(userData, 'decks', deck)
fs.mkdirSync(deckDir, { recursive: true })
const slides = ['001.png', '002.png', '003.png'].map((file) => ({ file, notes: '' }))
for (const { file } of slides)
  fs.writeFileSync(path.join(deckDir, file), encodeSolidPng(192, 108, [40, 80, 160]))
fs.writeFileSync(
  path.join(deckDir, 'deck.json'),
  JSON.stringify({ id: deck, name: 'Alpha', width: 1920, height: 1080, slides, source: 'pdf' })
)
fs.writeFileSync(
  path.join(userData, 'events.json'),
  JSON.stringify([{ id: crypto.randomUUID(), name: 'Spring town hall', deckIds: [deck] }])
)

// Two device pixels per CSS pixel, so 1.5px is exactly three pixels of the picture.
const launch = (env) =>
  launchApp({
    args: ['--force-device-scale-factor=2'],
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: 'missing',
      PPT_KEY_HOOK_FAKE: '',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ...env
    }
  })

/** A window this wide does not fit a CI screen at scale 2, so the page is told its size. */
const view = async (page, width, height) => {
  const cdp = await page.context().newCDPSession(page)
  const metrics = { width, height, deviceScaleFactor: 2, mobile: false }
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics)
}

const luminance = (rgb) =>
  rgb
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** The outlines in the ring colours on `scope` or inside it (also on an `::after` overlay). */
const lines = (scope) =>
  scope.evaluate((root) => {
    const probe = root.appendChild(document.createElement('i'))
    // An invalid field keeps its error colour.
    const names = ['--color-focus-ring', '--color-focus-ring-error', '--color-border-error']
    const rings = names.map((name) => {
      probe.style.color = `var(${name})`
      return getComputedStyle(probe).color
    })
    probe.remove()
    const found = []
    for (const el of [root, ...root.querySelectorAll('*')])
      // react-aria's hidden native input is clipped away, outline and all.
      for (const pseudo of [null, '::after']) {
        const s = getComputedStyle(el, pseudo)
        if (s.outlineStyle === 'none' || !rings.includes(s.outlineColor)) continue
        if (pseudo && s.content === 'none') continue
        if (el.closest('[style*="clip-path"]')) continue
        const r = el.getBoundingClientRect()
        found.push({
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          width: parseFloat(s.outlineWidth),
          offset: parseFloat(s.outlineOffset),
          rgb: s.outlineColor.match(/\d+/g).slice(0, 3).map(Number)
        })
      }
    return found
  })

const box = (target) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return [r.width, r.height].join(' x ')
  })

/** Really arrives with Tab: one step back and one step forward again. */
async function tabTo(page, target) {
  await target.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  if (!(await target.evaluate((el) => el === el.ownerDocument.activeElement)))
    throw new Error(`Tab does not come back to ${target}`)
}

const paint = (page, theme, accent) =>
  page.evaluate(
    ([t, a]) => {
      const columns = document.querySelectorAll('[data-gallery-column]')
      for (const el of [document.documentElement, ...columns])
        Object.assign(el.dataset, { theme: t, accent: a })
    },
    [theme, accent]
  )

/** One measurement of the focused control, on the screen's pixels. */
async function measure(page, name, { scope, outside, tint, top }, theme, accent) {
  const where = `${name}, ${theme}, ${accent}`
  const found = await lines(scope)
  if (found.length !== 1) return failures.push(`${where}: ${found.length} focus lines`)
  const l = found[0]
  if (l.width !== 1.5) failures.push(`${where}: the line is ${l.width}px`)
  if (outside ? l.offset < 0 : l.offset !== -l.width)
    failures.push(`${where}: outline-offset is ${l.offset}px`)
  // Across the left edge at half height, in device pixels (half CSS pixels). `top` goes down
  // through the top edge instead, that far along the control: past a slider's filled track, and
  // past the white knob of a switch that is off, which lies right inside the line.
  const edge = (top ? l.y : l.x) - l.offset - l.width
  const start0 = Math.max(0, Math.floor(edge) - 6)
  const clip = top
    ? { x: l.x + l.w * top - 1, y: start0, width: 2, height: 18 }
    : { x: start0, y: l.y + l.h / 2 - 1, width: 18, height: 2 }
  const png = decodePng(await page.screenshot({ clip }))
  const had = failures.length
  const row = Array.from({ length: top ? png.height : png.width }, (_, i) => {
    const at = (top ? png.width * i + 1 : png.width * 2 + i) * 4
    return Array.from(png.data.subarray(at, at + 3))
  })
  const isRing = (px) => px.every((v, i) => Math.abs(v - l.rgb[i]) < 24)
  const from = Math.max(0, Math.round((edge - start0) * 2) - 2)
  const start = row.findIndex((px, x) => x >= from && isRing(px))
  if (start < 0) return failures.push(`${where}: the line is not on the screen`)
  let end = start
  while (end + 1 < row.length && isRing(row[end + 1])) end++
  if (end - start + 1 < 2) failures.push(`${where}: the line is covered`)
  const line = row[start + 1] ?? row[start]
  // `tint`: the inner side is the control's own pale fill, a little under 3:1 for orange and sand.
  for (const [side, px, min] of [
    ['outside', row[start - 2], 3],
    ['inside', row[end + 2], tint ? 2.8 : 3]
  ]) {
    if (!px) {
      failures.push(
        `${where}: missing ${side} pixel (${png.width}x${png.height}, start ${start}, end ${end})`
      )
      continue
    }
    const ratio = contrast(line, px)
    if (ratio < min) failures.push(`${where}: ${ratio.toFixed(2)}:1 ${side} (${px} by ${line})`)
  }
  if (failures.length > had && accent === 'orange') {
    const hex = row.map((px) => px.map((v) => v.toString(16).padStart(2, '0')).join(''))
    failures.push(`${where}: x ${l.x}, width ${l.w}, from ${start0}, row ${hex.join(' ')}`)
  }
}

async function verify(page, name, target, options = {}) {
  const scope = options.scope ?? target
  const had = failures.length
  await scope.scrollIntoViewIfNeeded().catch(() => {})
  await page.evaluate(() => document.activeElement?.blur())
  const before = options.reach ? null : await box(scope)
  await (options.reach ?? (() => tabTo(page, target)))()
  if (before && (await box(scope)) !== before)
    failures.push(`${name}: the box changed, ${before} to ${await box(scope)}`)
  for (const theme of THEMES)
    for (const accent of ACCENTS) {
      await paint(page, theme, accent)
      await measure(page, name, { ...options, scope }, theme, accent)
    }
  for (const theme of shotsDir ? THEMES : []) {
    await paint(page, theme, 'orange')
    const b = await scope.boundingBox()
    const clip = { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12) }
    Object.assign(clip, { width: b.width + 24, height: b.height + 24 })
    shots[theme].push(decodePng(await page.screenshot({ clip })))
  }
  // Said at once: a later step that cannot find its control would otherwise swallow them.
  console.log([`checked - ${name}`, ...failures.slice(had)].join('\n  '))
}

const still = (page) =>
  page.addStyleTag({
    content: '*,*::before,*::after{transition:none!important;animation:none!important}'
  })

// ---- The app's own surfaces.
let app = await launch({ ELECTRON_RENDERER_URL: '' })
await installConsoleGuard(app)
try {
  const page = await app.firstWindow()
  await view(page, 1440, 900)
  await page.waitForSelector('.th')
  await still(page)
  const tab = page.locator('.evtabs .otab-main').first()
  await verify(page, 'event tab', tab, { scope: page.locator('.evtabs .otab').first() })
  await verify(page, 'deck row', page.locator('button.deck').first())
  await verify(page, 'slide thumbnail', page.locator('.th').first())
  await verify(page, 'dock tab', page.locator('.dv-tab').first())
  const menu = page.getByTestId('deck-menu')
  const more = page.getByTestId('deck-more').first()
  await verify(page, 'menu item', more, {
    scope: menu,
    reach: async () => {
      await tabTo(page, more)
      await page.keyboard.press('Enter')
      await menu.waitFor()
      await page.keyboard.press('ArrowDown')
    }
  })
  await page.keyboard.press('Escape')
  await page.locator('button.gear').focus()
  await page.keyboard.press('Enter')
  await page.getByTestId('settings-page').waitFor()
  const dot = page.getByTestId('accent-orange')
  await verify(page, 'colour dot', dot)
  const motion = page.getByTestId('settings-reduce-motion')
  const knobbed = { scope: motion, tint: true, top: 0.68 }
  await verify(page, 'settings switch', motion.getByRole('switch'), knobbed)
} finally {
  await app.close()
}

// ---- One control of each kind, in the gallery.
// Tauri's main window allows http://localhost:1420 (its dev origin) in on_navigation.
const tauri = getBackend() === 'tauri'
const server = await createServer({
  configFile: false,
  root: path.join(root, 'src/renderer'),
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@renderer': path.join(root, 'src/renderer/src') } },
  server: { host: tauri ? 'localhost' : '127.0.0.1', port: tauri ? 1420 : 0, strictPort: tauri },
  logLevel: 'error'
})
await server.listen()
const host = tauri ? 'localhost' : '127.0.0.1'
const url = `http://${host}:${server.httpServer.address().port}/?gallery=1#gallery`
app = await launch({})
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url, { waitUntil: 'networkidle' })
  await view(page, 1440, 1200)
  await page.locator('button:text-is("Light")').first().click()
  await still(page)
  const section = (id) => page.locator(`[data-gallery-section="${id}"]`)
  const role = (id, r, name, nth = 0) =>
    section(id).getByRole(r, { name, exact: typeof name === 'string' }).nth(nth)
  const label = (t) => t.locator('xpath=ancestor::label[1]')
  // A field draws its line on the input's parent.
  const field = (t) => t.locator('xpath=..')

  for (const [name, text] of [
    ['primary button', 'Open console'],
    ['secondary button', 'Open another'],
    ['tertiary button', 'Cancel'],
    ['destructive button (Off air)', 'Off air'],
    ['destructive secondary button', 'Remove deck']
  ])
    await verify(page, name, role('button', 'button', text))
  await verify(page, 'link button', role('button', 'button', 'Learn more'), { outside: true })
  const pick = [
    ['switch off', role('toggle', 'switch', 'Show slide numbers', 0), true, 0.68],
    ['switch on', role('toggle', 'switch', 'Show slide numbers', 1)],
    ['checkbox', role('checkbox', 'checkbox', /^Hide cursor/, 0)],
    ['checkbox ticked', role('checkbox', 'checkbox', /^Hide cursor/, 1)],
    ['checkbox mixed', role('checkbox', 'checkbox', /^Some decks/)],
    ['radio selected', role('radio-group', 'radio', /^Selected/)]
  ]
  for (const [name, target, tint, top] of pick)
    await verify(page, name, target, { scope: label(target), tint, top })
  for (const [name, target] of [
    ['text field', role('input', 'textbox', /^Event name/)],
    ['invalid field', role('input', 'textbox', /^Page address/)],
    ['number field', role('input', 'textbox', /^Slide delay/)],
    ['search bar', role('input', 'searchbox', 'Search events')]
  ])
    await verify(page, name, target, { scope: field(target) })
  await verify(page, 'select', role('select', 'button', /Output display/))
  // The selected tab's own fill is pale brand, as with the switch's track.
  await verify(page, 'tab', role('tabs', 'tab', /^Recent/), { tint: true })
  const thumb = section('slider').getByRole('slider').first()
  await verify(page, 'slider thumb', thumb, {
    scope: thumb.locator('xpath=ancestor::*[@role="group"][1]'),
    outside: true,
    top: 0.5
  })
  if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
} finally {
  await app.close()
  await server.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** All the crops of one theme on one sheet. */
function sheet(crops, [r, g, b]) {
  const width = 1600
  let x = 16
  let y = 16
  let tall = 0
  const placed = crops.map((c) => {
    if (x + c.width + 16 > width) [x, y, tall] = [16, y + tall + 16, 0]
    const at = { c, x, y }
    x += c.width + 16
    tall = Math.max(tall, c.height)
    return at
  })
  const height = y + tall + 16
  const out = Buffer.alloc(width * height * 4)
  for (let i = 0; i < out.length; i += 4) out.set([r, g, b, 255], i)
  for (const { c, x, y } of placed)
    for (let line = 0; line < c.height; line++) {
      const from = line * c.width * 4
      const part = c.data.subarray(from, from + Math.min(c.width, width - x) * 4)
      out.set(part, ((y + line) * width + x) * 4)
    }
  return encodePng(width, height, out)
}
if (shotsDir) {
  fs.mkdirSync(shotsDir, { recursive: true })
  for (const [theme, bg] of [
    ['light', [228, 228, 231]],
    ['dark', [40, 40, 40]]
  ])
    fs.writeFileSync(path.join(shotsDir, `focus-${theme}.png`), sheet(shots[theme], bg))
}

check(
  failures.length === 0,
  'every kind of control shows the focus line on its own edge',
  `\n${failures.join('\n')}`
)
