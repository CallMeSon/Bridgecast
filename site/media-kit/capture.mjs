/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Takes the website pictures and clips from a built Bridgecast checkout. Every app pixel is the
// running app's own; nothing is drawn in afterwards. Made for the Windows CI runner (see README):
//   node site/media-kit/capture.mjs --app <built checkout> --content <demo files> --out <folder>
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: { app: { type: 'string' }, content: { type: 'string' }, out: { type: 'string' } }
})
const appDir = path.resolve(values.app)
const contentDir = path.resolve(values.content)
const out = path.resolve(values.out)
fs.mkdirSync(out, { recursive: true })

const fromApp = (file) => import(pathToFileURL(path.join(appDir, file)))
const { launchElectron } = await fromApp('e2e/launch.mjs')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const media = (name) => path.join(contentDir, name)
const BIG = [1920, 1080]
const SMALL = [1440, 900]
const DISPLAY2 = 515151

const app = await launchElectron({
  env: {
    PPT_SHARE_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-demo-')),
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-frames-')),
    // No PowerPoint on the runner and no demo deck needs it; without this the app warns.
    PPT_ENGINE_FAKE: '1',
    PPT_KEY_HOOK_FAKE: '1',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
const win = await app.firstWindow()
await win.waitForSelector('.app')

// ---- helpers ----
win.setDefaultTimeout(10_000)
const entries = []
const failures = []
const receivers = []

/** Kept current after every file, so a run that dies still has its list. */
function writeList() {
  fs.writeFileSync(
    path.join(out, 'list.md'),
    [
      '# Bridgecast website media',
      '',
      'Every PNG also exists as WebP beside it. `*-audience.png` is what the HDMI output showed',
      'at the moment of the console picture with the same name.',
      '',
      '| File | Shows | Size | Theme | Website section |',
      '| --- | --- | --- | --- | --- |',
      ...entries.map((e) => `| ${e.file} | ${e.what} | ${e.size} | ${e.theme} | ${e.section} |`),
      '',
      ...(failures.length ? ['## Failed', '', ...failures.map((f) => `- ${f}`)] : [])
    ].join('\n')
  )
}
function fail(what) {
  failures.push(what)
  console.error(`FAIL ${what}`)
  writeList()
}

/** Back to a plain live console, whatever a failed step left behind. */
async function reset() {
  for (let i = 0; i < 3; i++) {
    if (!(await win.locator('[role=dialog]:visible, [role=alertdialog]:visible').count())) break
    await win.keyboard.press('Escape')
    await sleep(400)
  }
  const back = win.getByTestId('home-back')
  if (await back.isVisible()) await back.click()
  const live = win.getByTestId('preview-switch').getByRole('radio', { name: 'Live', exact: true })
  if ((await live.count()) && (await live.getAttribute('aria-checked')) !== 'true')
    await live.click()
  const main = win.locator('[role=tab]', { hasText: 'Fernlight Summit' })
  if ((await main.count()) && (await main.getAttribute('aria-selected')) !== 'true')
    await main.click()
  await win.evaluate(async () => {
    const { state } = await window.api.getSession()
    if (state.frozen) await window.api.dispatch({ type: 'toggleFreeze' })
    if (state.black) await window.api.dispatch({ type: 'toggleBlack' })
    if (state.kv) await window.api.dispatch({ type: 'toggleKv' })
  })
  await viewport(win, BIG)
}

/** One shot or group of shots. A failure is logged and the run goes on. */
async function step(name, fn, limit = 90_000) {
  console.log(`# ${name}`)
  let timer
  try {
    await reset()
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`took over ${limit / 1000} s`)), limit)
      })
    ])
  } catch (error) {
    console.error(error)
    fail(`${name}: ${error.message.split('\n')[0]}`)
  } finally {
    clearTimeout(timer)
  }
}

const sessions = new WeakMap()
async function cdp(page) {
  if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page))
  return sessions.get(page)
}
const sizes = new WeakMap()
async function viewport(page, [width, height], scale = 2) {
  const key = `${width}x${height}@${scale}`
  if (sizes.get(page) === key) return
  await (
    await cdp(page)
  ).send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false
  })
  sizes.set(page, key)
  await sleep(900)
}
/** Through the session that holds the 2x override; page.screenshot() would give 1x. */
async function grab(page, clip) {
  const { data } = await (
    await cdp(page)
  ).send('Page.captureScreenshot', {
    format: 'png',
    ...(clip ? { clip: { ...clip, scale: 1 } } : {})
  })
  return Buffer.from(data, 'base64')
}

const pngSize = (buffer) => `${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`
function save(file, buffer, what, theme, section) {
  fs.writeFileSync(path.join(out, file), buffer)
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    path.join(out, file),
    '-c:v',
    'libwebp',
    '-quality',
    '92',
    path.join(out, file.replace(/png$/, 'webp'))
  ])
  entries.push({ file, what, size: pngSize(buffer), theme, section })
  writeList()
  console.log(`ok ${file} ${pngSize(buffer)}`)
}

/** No focus ring and no hover in a picture. */
async function rest() {
  await win.evaluate(() => document.activeElement?.blur())
  await win.mouse.move(2, (await win.evaluate(() => innerHeight)) - 2)
}
async function themed(theme) {
  await win.emulateMedia({ colorScheme: theme })
  await sleep(500)
}

const hdmiPage = async () => {
  const end = Date.now() + 10_000
  for (;;) {
    const page = app
      .windows()
      .find((p) => !p.isClosed() && p.url().includes('#/output') && !p.url().includes('role=omt'))
    if (page) return page
    if (Date.now() > end) throw new Error('the HDMI output window never opened')
    await sleep(200)
  }
}
const canvas = () => win.evaluate(async () => (await window.api.getSession()).state.canvas)

/** What the audience sees at this moment, from the real HDMI output window. */
async function audience(name, what, section) {
  const page = await hdmiPage()
  const { width, height } = await canvas()
  await viewport(page, [width, height])
  await sleep(900)
  save(`${name}-audience.png`, await grab(page), what, 'output', section)
}

/**
 * The console, dark and light, at each size, then the audience picture of that moment.
 * Popovers close on resize, so give those one size.
 */
async function shot(name, what, section, { at = [BIG], keepFocus = false, prepare } = {}) {
  for (const size of at) {
    await viewport(win, size)
    await prepare?.()
    if (!keepFocus) await rest()
    for (const theme of ['dark', 'light']) {
      await themed(theme)
      const file = `${name}-${theme}-${size[0]}x${size[1]}.png`
      const buffer = await grab(win)
      save(file, buffer, what, theme, section)
      if (pngSize(buffer) !== `${size[0] * 2}x${size[1] * 2}`)
        fail(`${file} is ${pngSize(buffer)}, not 2x`)
    }
  }
  await viewport(win, BIG)
  await audience(name, `Audience at that moment: ${what}`, section).catch((error) =>
    fail(`${name} audience: ${error.message.split('\n')[0]}`)
  )
}

/** One panel or control alone, corners outside its radius transparent. */
async function cutout(name, selector, what, section, { panel = false } = {}) {
  await viewport(win, BIG)
  for (const theme of ['dark', 'light']) {
    await themed(theme)
    const { radius, ...clip } = await win.evaluate(
      ([s, wholePanel]) => {
        const target = document.querySelector(s)
        const t = target.getBoundingClientRect()
        // Dockview draws panel content in an overlay, outside its group: find the group by place.
        const x = t.x + t.width / 2
        const y = t.y + t.height / 2
        const group =
          wholePanel &&
          [...document.querySelectorAll('.dv-groupview')].find((g) => {
            const b = g.getBoundingClientRect()
            return x > b.left && x < b.right && y > b.top && y < b.bottom
          })
        const box = group || target
        const r = box.getBoundingClientRect()
        const radius = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0
        return { x: r.x, y: r.y, width: r.width, height: r.height, radius }
      },
      [selector, panel]
    )
    const shotBytes = await grab(win, clip)
    const rounded = await win.evaluate(
      async ([b64, r]) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const cv = new OffscreenCanvas(bitmap.width, bitmap.height)
        const g = cv.getContext('2d')
        g.beginPath()
        g.roundRect(0, 0, cv.width, cv.height, r * 2)
        g.clip()
        g.drawImage(bitmap, 0, 0)
        const data = new Uint8Array(await (await cv.convertToBlob()).arrayBuffer())
        let text = ''
        for (let i = 0; i < data.length; i += 0x8000)
          text += String.fromCharCode(...data.subarray(i, i + 0x8000))
        return btoa(text)
      },
      [shotBytes.toString('base64'), radius]
    )
    save(`panel-${name}-${theme}.png`, Buffer.from(rounded, 'base64'), what, theme, section)
  }
}

const session = () => win.evaluate(() => window.api.getSession())
/** A show key, with focus out of any control first. */
async function key(k) {
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press(k)
  await sleep(700)
}

async function newEvent(name) {
  await win.locator('.newbtn, [data-testid=home-new]').first().click()
  await win.fill('[data-testid=new-event-name]', name)
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: name }).waitFor()
  return (await session()).eventId
}
const closeTabs = async (...names) => {
  for (const name of names)
    await win.getByRole('button', { name: `Close ${name}`, exact: true }).click()
}
const decksOf = (id) => win.evaluate((e) => window.api.listDecks(e), id)
async function waitDecks(id, count) {
  const end = Date.now() + 60_000
  for (;;) {
    const decks = await decksOf(id)
    if (decks.length === count && decks.every((d) => d.slides.length)) return decks
    if (Date.now() > end) throw new Error(`only ${decks.length} of ${count} decks imported`)
    await sleep(300)
  }
}
async function importFiles(id, names, total) {
  await win.setInputFiles('[data-testid=file-input]', names.map(media))
  return waitDecks(id, total)
}
async function setKv(name) {
  await win.setInputFiles('[data-testid=kv-input]', media(name))
  await win.locator('[data-testid=kv-thumb] img').waitFor({ timeout: 30_000 })
}

const deckRow = (deck) => win.locator(`.deck[data-deck-id="${deck.id}"]`)
/** Takes slide `n` (from 1) of a deck: the deck row first, then the Slide strip. */
async function take(deck, n = 1) {
  await deckRow(deck).click()
  await sleep(600)
  if (n > 1) await win.locator(`.th[data-file="${String(n).padStart(3, '0')}.png"]`).click()
  await sleep(1500)
}

async function openChip(id) {
  await win.getByTestId(`output-chip-${id}`).click()
  const popover = win.locator(`[data-testid=output-popover][data-popover=${id}]`)
  await popover.waitFor()
  await win.mouse.move(2, (await win.evaluate(() => innerHeight)) - 2)
  await sleep(500)
  return popover
}
async function closePopover() {
  await win.keyboard.press('Escape')
  await win.getByTestId('output-popover').waitFor({ state: 'detached' })
}

const primary = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds)
async function connectDisplay() {
  // The app's own test hook: the runner has one screen, a show PC has two.
  await app.evaluate(
    (_e, [b, id]) =>
      globalThis.__pptHdmiFakeDisplays([
        { id: 1, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
        { id, label: 'Display 2', width: 1920, height: 1080, primary: false, bounds: b }
      ]),
    [primary, DISPLAY2]
  )
}

const STATUS = { omt: 'getOmtStatus', ndi: 'getNdiStatus' }
const statusOf = (id) => win.evaluate((c) => window.api[c](), STATUS[id])
const receiveScript = fileURLToPath(new URL('receive.mjs', import.meta.url))
async function outputsOn() {
  const { selectOption, waitForOption } = await fromApp('e2e/select.mjs')
  if (!(await win.locator('[data-testid=hdmi-status][data-tone=ok]').count())) {
    const popover = await openChip('hdmi')
    const select = popover.getByLabel('Target display')
    await waitForOption(select, (o) => o.value === String(DISPLAY2))
    await selectOption(select, String(DISPLAY2))
    const toggle = popover.getByTestId('hdmi-switch')
    if (!(await win.locator('[data-testid=hdmi-status][data-tone=ok]').count()))
      await toggle.click()
    await win.locator('[data-testid=hdmi-status][data-tone=ok]').waitFor({ timeout: 15_000 })
    await closePopover()
  }
  for (const id of Object.keys(STATUS)) {
    if ((await statusOf(id)).state !== 'running') {
      const popover = await openChip(id)
      await popover.getByTestId(`${id}-switch`).click()
      await sleep(3000)
      await closePopover()
    }
    const status = await statusOf(id)
    if (status.state !== 'running') {
      fail(`${id} is "${status.state}", not running`)
      continue
    }
    if (!receivers.some((r) => r.id === id)) {
      const child = spawn(process.execPath, [receiveScript, appDir, id, status.address], {
        stdio: 'inherit'
      })
      receivers.push({ id, child })
    }
    const end = Date.now() + 20_000
    let now = await statusOf(id)
    while ((now.warning || !now.connections) && Date.now() < end) {
      await sleep(500)
      now = await statusOf(id)
    }
    console.log(`${id}: ${JSON.stringify(now)}`)
    if (now.warning) fail(`${id} shows the warning "${now.warning}"`)
  }
}

/** A toast that is not the point of a picture must be gone first. */
const toastsGone = () =>
  Promise.all(
    ['canvas-toast', 'clicker-toast'].map((id) =>
      win.getByTestId(id).waitFor({ state: 'detached', timeout: 15_000 })
    )
  )

// ---- the demo events ----
await viewport(win, BIG)
const ids = {}
const decks = {}
await step(
  'other events for Home',
  async () => {
    ids.salt = await newEvent('Saltmarsh Film Weekend')
    await importFiles(ids.salt, ['Screenings.pdf'], 1)
    await setKv('salt key visual.png')
    ids.quarry = await newEvent('Quarry Lane Town Hall')
    await importFiles(ids.quarry, ['Welcome.pdf'], 1)
    await setKv('quarry key visual.png')
    ids.copper = await newEvent('Copperleaf Awards')
    await win.evaluate(
      (id) => window.api.setEventCanvas(id, { width: 2520, height: 1080 }),
      ids.copper
    )
    decks.awards = (await importFiles(ids.copper, ['Awards.pdf'], 1))[0]
    await setKv('copper key visual.png')
  },
  180_000
)

await step(
  'the main event',
  async () => {
    ids.fern = await newEvent('Fernlight Summit')
    await importFiles(ids.fern, ['Opening.pdf', 'Keynote.pdf'], 2)
    const all = await importFiles(ids.fern, ['Panel.pdf', 'Programme.pdf', 'Bumper loop.mp4'], 5)
    await setKv('Fernlight key visual.png')
    for (const [name, title] of [
      ['opening', 'Opening'],
      ['keynote', 'Keynote'],
      ['panel', 'Panel'],
      ['programme', 'Programme'],
      ['bumper', 'Bumper loop']
    ])
      decks[name] = all.find((d) => d.name === title)

    const items = []
    for (const [title, members] of [
      ['Morning', [decks.opening, decks.keynote, decks.panel]],
      ['Afternoon', [decks.programme]],
      ['Between sessions', [decks.bumper]]
    ]) {
      const section = await win.evaluate(
        async ([e, t]) => {
          const { sectionId } = await window.api.addSection(e, 'end')
          await window.api.renameSection(e, sectionId, t)
          return sectionId
        },
        [ids.fern, title]
      )
      items.push({ section }, ...members.map((d) => ({ deck: d.id })))
    }
    await win.evaluate(([e, list]) => window.api.reorderDecks(e, list), [ids.fern, items])
    // Two tabs: four draw over each other at 1440 wide, and an on-air tab open alone is cut to
    // "Fernli..." (both are the app's own header at 0.6.1).
    await closeTabs('Saltmarsh Film Weekend', 'Copperleaf Awards')
    await sleep(1000)
  },
  180_000
)

await step('outputs on', async () => {
  // An event applies its own saved outputs at its first take, so take first; it then
  // remembers what is switched on while it is on air.
  await take(decks.opening, 1)
  await connectDisplay()
  await outputsOn()
  await toastsGone()
})

await step('live', async () => {
  await take(decks.opening, 1)
  await shot(
    'live',
    'A slide is LIVE with HDMI, OMT and NDI on, the next slide beside it, all main panels',
    'take it live',
    { at: [BIG, SMALL] }
  )
})

await step('preview while live', async () => {
  await take(decks.opening, 1)
  await win
    .getByTestId('preview-switch')
    .getByRole('radio', { name: 'Preview', exact: true })
    .click()
  await deckRow(decks.keynote).click()
  await sleep(1500)
  await shot(
    'preview',
    'Preview: looking at another deck while the opening slide stays LIVE',
    'preview while live',
    { at: [BIG, SMALL] }
  )
})

await step('key visual', async () => {
  await take(decks.opening, 1)
  await key('k')
  await shot('keyvisual', 'KV: the key visual is on screen', 'hold the room', { at: [BIG, SMALL] })
})

await step('canvas menu', async () => {
  await take(decks.opening, 1)
  await openChip('canvas')
  await shot('menu-canvas', 'Canvas size menu', 'canvas sizes', { keepFocus: true })
  await cutout(
    'menu-canvas',
    '[data-testid=output-popover]',
    'Canvas size menu (alone)',
    'canvas sizes'
  )
})

async function layout(id) {
  await win.getByTestId('view-chip').click()
  await win.locator('[data-testid=layout-select] button').click()
  await win.locator(`[role=option][data-layout="${id}"]`).click()
  await sleep(600)
  // A resized panel counts as a change, so the app asks before it leaves the layout.
  const discard = win.getByRole('button', { name: 'Discard', exact: true })
  if (await discard.isVisible()) await discard.click()
  await win.getByTestId('layout-done').click()
  await sleep(800)
}

/** Drags the mixer's left edge until every strip is in view, so none is cut in half. */
async function widenMixer() {
  const { over, x, y } = await win.getByTestId('audio-mixer').evaluate((mixer) => {
    const hidden = [mixer, ...mixer.querySelectorAll('*')]
      .filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX))
      .map((e) => e.scrollWidth - e.clientWidth)
    const left = mixer.getBoundingClientRect().left
    const sash = [...document.querySelectorAll('.dv-sash')]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width < r.height)
      .sort((a, b) => Math.abs(a.x - left) - Math.abs(b.x - left))[0]
    return { over: Math.max(0, ...hidden), x: sash.x + sash.width / 2, y: sash.y + sash.height / 2 }
  })
  if (!over) return
  await win.mouse.move(x, y)
  await win.mouse.down()
  await win.mouse.move(x - over - 8, y, { steps: 8 })
  await win.mouse.up()
  await sleep(1000)
}

await step('sound', async () => {
  try {
    await take(decks.bumper)
    await layout('audio')
    await sleep(3000)
    await shot('sound', 'Audio layout: the video is LIVE and the meter shows its level', 'sound', {
      at: [BIG, SMALL],
      prepare: widenMixer
    })
    await widenMixer()
    await cutout('mixer', '[data-testid=audio-mixer]', 'Audio mixer with a live level', 'sound', {
      panel: true
    })
    await openChip('sound')
    await shot('menu-sound', 'Sound menu: device and routing', 'sound', { keepFocus: true })
    await cutout('menu-sound', '[data-testid=output-popover]', 'Sound menu (alone)', 'sound')
    await closePopover()
  } finally {
    await layout('default')
  }
})

await step(
  'output menus',
  async () => {
    await take(decks.opening, 1)
    for (const [id, label] of [
      ['hdmi', 'HDMI menu: the display the show goes to'],
      ['omt', 'OMT menu: sender running, one receiver'],
      ['ndi', 'NDI menu: sender running, one receiver']
    ]) {
      await openChip(id)
      await shot(`menu-${id}`, label, 'send it out', { keepFocus: true })
      await cutout(`menu-${id}`, '[data-testid=output-popover]', `${label} (alone)`, 'send it out')
      await closePopover()
    }
  },
  180000
)

await step('clicker', async () => {
  await take(decks.opening, 2)
  const chip = win.getByTestId('clicker-chip')
  const dialog = win.getByTestId('clicker-confirm')
  await chip.click()
  await sleep(1000)
  // It was already on: that click turned it off, the next one asks.
  if (!(await dialog.isVisible())) await chip.click()
  await dialog.waitFor()
  await sleep(600)
  await shot('clicker-ask', 'Turning the clicker on: what it will do', 'clicker', {
    keepFocus: true
  })
  await win.getByTestId('clicker-confirm-yes').click()
  await sleep(1200)
  await shot('clicker-on', 'Clicker on while a slide is LIVE', 'clicker', { keepFocus: true })
  await toastsGone()
})

// ---- two clips: console and audience of the same moment ----
async function record(name, what, section, actions) {
  const pages = { console: win, output: await hdmiPage() }
  const frames = { console: [], output: [] }
  await themed('dark')
  for (const [who, page] of Object.entries(pages)) {
    await viewport(page, BIG, 1)
    const tools = await cdp(page)
    tools.removeAllListeners('Page.screencastFrame')
    tools.on('Page.screencastFrame', (f) => {
      frames[who].push({ t: f.metadata.timestamp, data: f.data })
      void tools.send('Page.screencastFrameAck', { sessionId: f.sessionId })
    })
  }
  await rest()
  for (const page of Object.values(pages))
    await (
      await cdp(page)
    ).send('Page.startScreencast', {
      format: 'jpeg',
      quality: 95,
      maxWidth: 1920,
      maxHeight: 1080
    })
  await sleep(500)
  const start = Date.now() / 1000
  await actions()
  const seconds = Date.now() / 1000 - start
  for (const page of Object.values(pages)) await (await cdp(page)).send('Page.stopScreencast')

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-clip-'))
  for (const [who, list] of Object.entries(frames)) {
    console.log(`${name} ${who}: ${list.length} frames in ${seconds.toFixed(1)} s`)
    if (!list.length) throw new Error(`no screencast frames from the ${who}`)
    const dir = path.join(work, who)
    fs.mkdirSync(dir)
    let last = 0
    for (let i = 0; i < Math.floor(seconds * 30); i++) {
      while (last + 1 < list.length && list[last + 1].t <= start + i / 30) last++
      fs.writeFileSync(
        path.join(dir, `${String(i).padStart(4, '0')}.jpg`),
        Buffer.from(list[last].data, 'base64')
      )
    }
  }
  const input = (who) => ['-framerate', '30', '-i', path.join(work, who, '%04d.jpg')]
  const both =
    '[0:v]scale=1280:720,pad=1296:720:0:0:color=0x0a0a0a[a];[1:v]scale=1280:720[b];[a][b]hstack'
  for (const [suffix, args] of [
    ['console', input('console')],
    ['audience', input('output')],
    ['both', [...input('console'), ...input('output'), '-filter_complex', both]]
  ]) {
    for (const [ext, codec] of [
      ['mp4', ['-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart']],
      ['webm', ['-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-cpu-used', '4', '-row-mt', '1']]
    ]) {
      const file = `clip-${name}-${suffix}.${ext}`
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          ...args,
          ...codec,
          '-pix_fmt',
          'yuv420p',
          path.join(out, file)
        ],
        { stdio: 'inherit' }
      )
      entries.push({
        file,
        what: `${what} (${seconds.toFixed(1)} s)`,
        size: suffix === 'both' ? '2576x720' : '1920x1080',
        theme: suffix === 'audience' ? 'output' : 'dark',
        section
      })
      writeList()
    }
  }
}

await step(
  'clip: Next',
  async () => {
    await win.evaluate(() => window.api.dispatch({ type: 'setTransition', transition: 'fade' }))
    await take(decks.keynote, 1)
    await record('next', 'Next from the console to the big screen', 'take it live', async () => {
      await sleep(1500)
      await key('Space')
      await sleep(1800)
      await key('Space')
      await sleep(1800)
    })
    await win.evaluate(() => window.api.dispatch({ type: 'setTransition', transition: 'cut' }))
  },
  300000
)

await step('panels alone', async () => {
  await take(decks.keynote, 2)
  await rest()
  const panel = { panel: true }
  await cutout(
    'program',
    '[data-testid=program]',
    'Program with the LIVE tally',
    'take it live',
    panel
  )
  await cutout(
    'next',
    '[data-testid=next-card]',
    'Info panel: the next slide',
    'check the next slide',
    panel
  )
  await cutout('strip', '[data-testid=strip]', 'Slide strip', 'check the next slide', panel)
  await cutout(
    'decks',
    '[data-testid=decks]',
    'Decks panel with sections',
    'line up the event',
    panel
  )
  await cutout(
    'deck-settings',
    '[data-testid=deck-settings-section]',
    'Deck settings',
    'line up the event',
    panel
  )
  await cutout(
    'transport',
    '[data-testid=transport]',
    'Transport: Prev, Next, Freeze, KV, Black',
    'hold the room'
  )
  await cutout(
    'output-chips',
    '[data-output-chips]',
    'Output chips: HDMI, OMT, NDI, sound, canvas',
    'send it out'
  )
})

await step('freeze', async () => {
  await take(decks.keynote, 3)
  await key('f')
  await key('Space')
  await shot(
    'freeze',
    'FROZEN: the room holds one slide while the operator moves on',
    'hold the room',
    {
      at: [BIG, SMALL]
    }
  )
})

await step('black', async () => {
  await take(decks.keynote, 2)
  await key('b')
  await shot('black', 'BLACK: the screen is black, with Undo', 'hold the room', {
    at: [BIG, SMALL]
  })
})

await step('line up the event', async () => {
  await win.getByTestId('black-toast').waitFor({ state: 'detached', timeout: 15_000 })
  await deckRow(decks.opening).click()
  await win.evaluate(() => window.api.dispatch({ type: 'offAir' }))
  await sleep(1500)
  await shot(
    'lineup',
    'Event lined up in sections, nothing taken yet, key visual on screen',
    'line up the event',
    { at: [BIG, SMALL] }
  )
})

await step('Home with events', async () => {
  await take(decks.opening, 1)
  await win.getByTestId('home-btn').click()
  await win.getByTestId('home').waitFor()
  const guide = win.getByTestId('guide-hide')
  if (await guide.isVisible()) await guide.click()
  await sleep(2000)
  await shot('home', 'Home: all events, the on-air one first', 'line up the event', {
    at: [BIG, SMALL]
  })
})

await step('bring in files', async () => {
  const id = await newEvent('Fernlight Evening Session')
  await importFiles(id, ['Opening.pdf', 'Keynote.pdf'], 2)
  await setKv('Fernlight key visual.png')
  await toastsGone()
  await sleep(3000)
  // A file held over the Decks panel: the drag events the OS would send.
  await win.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['demo'], 'Panel.pdf', { type: 'application/pdf' }))
    window.__demoDrag = data
    const target = document.querySelector('[data-testid=decks]')
    for (const type of ['dragenter', 'dragover'])
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })
      )
  })
  await sleep(500)
  await shot('files-drop', 'A file held over the Decks panel', 'bring in files')
  await win.evaluate(() => {
    const target = document.querySelector('[data-testid=decks]')
    for (const type of ['dragleave', 'dragend'])
      target.dispatchEvent(new DragEvent(type, { bubbles: true, dataTransfer: window.__demoDrag }))
  })
  await win.locator('[role=tab]', { hasText: 'Fernlight Summit' }).click()
  await closeTabs('Fernlight Evening Session')
})

await step(
  'clip: key visual and back',
  async () => {
    await take(decks.opening, 1)
    await record('keyvisual', 'Key visual, then back to the slide', 'hold the room', async () => {
      await sleep(1500)
      await key('k')
      await sleep(2300)
      await key('k')
      await sleep(1800)
    })
  },
  300000
)

// ---- the LED wall, last: it takes another event on air ----
await step(
  'wide LED wall',
  async () => {
    await win.getByTestId('home-btn').click()
    await win.getByTestId('home-card').filter({ hasText: 'Copperleaf Awards' }).click()
    await deckRow(decks.awards).waitFor()
    await take(decks.awards, 3)
    await closeTabs('Fernlight Summit')
    await connectDisplay()
    await outputsOn()
    await toastsGone()
    await shot('led-wide', 'A 2520x1080 canvas for an LED wall, slide LIVE', 'canvas sizes', {
      at: [BIG, SMALL]
    })
    await openChip('canvas')
    await shot('menu-canvas-wide', 'Canvas menu with a custom 2520x1080', 'canvas sizes', {
      keepFocus: true
    })
  },
  180_000
)

for (const { child } of receivers) child.kill()
await app.close()
console.log(failures.length ? `FAILED:\n${failures.join('\n')}` : 'all steps done')
process.exit(failures.length ? 1 : 0)
