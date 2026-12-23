/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Takes the website pictures and clips from a built Bridgecast checkout. Every app pixel is the
// running app's own; nothing is drawn in afterwards. Made for the Windows CI runner (see README):
//   node site/media-kit/capture.mjs --app <built checkout> --content <demo files> --out <folder>
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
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
const entries = []
const failures = []
async function step(name, fn) {
  console.log(`# ${name}`)
  try {
    await fn()
  } catch (error) {
    failures.push(`${name}: ${error.message.split('\n')[0]}`)
    console.error(error)
    await win.screenshot({ path: path.join(out, `failed-${failures.length}.png`) }).catch(() => {})
    await win.keyboard.press('Escape').catch(() => {})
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

const pngSize = (buffer) => `${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`
function save(file, buffer, what, theme, section) {
  fs.writeFileSync(path.join(out, file), buffer)
  entries.push({ file, what, size: pngSize(buffer), theme, section })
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

/** The console, dark and light, at each size. Popovers close on resize, so give those one size. */
async function shot(name, what, section, { at = [BIG], keepFocus = false } = {}) {
  for (const size of at) {
    await viewport(win, size)
    if (!keepFocus) await rest()
    for (const theme of ['dark', 'light']) {
      await themed(theme)
      const file = `${name}-${theme}-${size[0]}x${size[1]}.png`
      save(file, await win.screenshot(), what, theme, section)
    }
  }
  await viewport(win, BIG)
}

const hdmiPage = async () => {
  const end = Date.now() + 15_000
  for (;;) {
    const page = app
      .windows()
      .find((p) => p.url().includes('#/output') && !p.url().includes('role=omt'))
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
  save(`${name}-audience.png`, await page.screenshot(), what, 'output', section)
}

/** One panel alone, its rounded corners transparent. */
async function cutout(name, locator, what, section) {
  await viewport(win, BIG)
  await rest()
  for (const theme of ['dark', 'light']) {
    await themed(theme)
    const shotBytes = await locator.screenshot()
    const radius = await locator.evaluate((e) =>
      parseFloat(getComputedStyle(e).borderTopLeftRadius)
    )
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
      [shotBytes.toString('base64'), radius || 0]
    )
    save(`panel-${name}-${theme}.png`, Buffer.from(rounded, 'base64'), what, theme, section)
  }
}
const group = (selector) => win.locator('.dv-groupview', { has: win.locator(selector) }).first()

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
const decksOf = (id) => win.evaluate((e) => window.api.listDecks(e), id)
async function waitDecks(id, count) {
  const end = Date.now() + 120_000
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
  for (const [id, call] of Object.entries(STATUS)) {
    const state = () => win.evaluate((c) => window.api[c]().then((s) => s.state), call)
    if ((await state()) === 'running') continue
    const popover = await openChip(id)
    await popover.getByTestId(`${id}-switch`).click()
    await sleep(3000)
    const now = await state()
    if (now !== 'running') failures.push(`${id} is "${now}", not running`)
    await closePopover()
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
await step('other events for Home', async () => {
  ids.salt = await newEvent('Saltmarsh Film Weekend')
  await importFiles(ids.salt, ['Screenings.pdf'], 1)
  await setKv('salt key visual.png')
  ids.quarry = await newEvent('Quarry Lane Town Hall')
  await importFiles(ids.quarry, ['Welcome.pdf'], 1)
  await setKv('quarry key visual.png')
  ids.copper = await newEvent('Copperleaf Awards Night')
  await win.evaluate(
    (id) => window.api.setEventCanvas(id, { width: 2520, height: 1080 }),
    ids.copper
  )
  decks.awards = (await importFiles(ids.copper, ['Awards.pdf'], 1))[0]
  await setKv('copper key visual.png')
})

await step('the main event, bring in files', async () => {
  ids.fern = await newEvent('Fernlight Summit 2027')
  await importFiles(ids.fern, ['Opening.pdf', 'Keynote.pdf'], 2)
  await toastsGone()

  // A file held over the Decks panel: the drag events the OS would send.
  await win.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['demo'], 'Panel.pdf', { type: 'application/pdf' }))
    const target = document.querySelector('[data-testid=decks]')
    for (const type of ['dragenter', 'dragover'])
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })
      )
  })
  await sleep(500)
  await shot('files-drop', 'A file held over the Decks panel', 'bring in files')
  await win.evaluate(() =>
    document
      .querySelector('[data-testid=decks]')
      .dispatchEvent(
        new DragEvent('dragleave', { bubbles: true, dataTransfer: new DataTransfer() })
      )
  )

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
  await sleep(1000)
})

await step('outputs on', async () => {
  await connectDisplay()
  await outputsOn()
  await toastsGone()
})

await step('line up the event', async () => {
  await deckRow(decks.keynote).waitFor()
  await shot(
    'lineup',
    'Event lined up in sections, nothing taken yet, key visual on screen',
    'line up the event',
    {
      at: [BIG, SMALL]
    }
  )
  await audience('lineup', 'Audience before the show: the key visual', 'line up the event')
  await cutout(
    'decks',
    group('[data-testid=decks]'),
    'Decks panel with sections',
    'line up the event'
  )
})

await step('live', async () => {
  await take(decks.keynote, 2)
  await shot('live', 'A slide is LIVE, next slide beside it, all main panels', 'take it live', {
    at: [BIG, SMALL]
  })
  await audience('live', 'Audience: the live slide', 'take it live')
  await cutout(
    'program',
    group('[data-testid=program]'),
    'Program with the LIVE tally',
    'take it live'
  )
  await cutout(
    'next',
    group('[data-testid=next-card]'),
    'Info panel: the next slide',
    'check the next slide'
  )
  await cutout('strip', group('[data-testid=strip]'), 'Slide strip', 'check the next slide')
  await cutout(
    'deck-settings',
    group('[data-testid=deck-settings-section]'),
    'Deck settings',
    'line up the event'
  )
  await cutout(
    'transport',
    win.getByTestId('transport'),
    'Transport: Prev, Next, Freeze, Key visual, Black',
    'hold the room'
  )
  await cutout(
    'output-chips',
    win.locator('[data-output-chips]'),
    'Output chips: HDMI, OMT, NDI, sound, canvas',
    'send it out'
  )
})

await step('preview while live', async () => {
  const radio = (name) =>
    win.getByTestId('preview-switch').getByRole('radio', { name, exact: true })
  await radio('Preview').click()
  await deckRow(decks.panel).click()
  await win.locator('.th[data-file="002.png"]').click()
  await sleep(1500)
  await shot(
    'preview',
    'Preview: browsing another deck while the keynote stays LIVE',
    'preview while live',
    {
      at: [BIG, SMALL]
    }
  )
  await audience(
    'preview',
    'Audience during Preview: still the live keynote slide',
    'preview while live'
  )
  await radio('Live').click()
  await sleep(800)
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
  await audience('freeze', 'Audience during Freeze: the held slide', 'hold the room')
  await key('f')
})

await step('key visual', async () => {
  await key('k')
  await shot('keyvisual', 'KV: the key visual is on screen', 'hold the room', { at: [BIG, SMALL] })
  await audience('keyvisual', 'Audience: the key visual', 'hold the room')
  await key('k')
})

await step('black', async () => {
  await key('b')
  await shot('black', 'BLACK: the screen is black, with Undo', 'hold the room', {
    at: [BIG, SMALL]
  })
  await audience('black', 'Audience: black', 'hold the room')
  await key('b')
  await win.getByTestId('black-toast').waitFor({ state: 'detached', timeout: 15_000 })
})

await step('send it out', async () => {
  await take(decks.opening, 1)
  await shot('outputs-on', 'HDMI, OMT and NDI on with a slide LIVE', 'send it out', {
    at: [BIG, SMALL]
  })
  await audience('outputs-on', 'Audience: the opening slide', 'send it out')
  for (const [id, label] of [
    ['hdmi', 'HDMI: the display the show goes to'],
    ['omt', 'OMT sender running'],
    ['ndi', 'NDI sender running'],
    ['canvas', 'Canvas size menu']
  ]) {
    const popover = await openChip(id)
    const section = id === 'canvas' ? 'canvas sizes' : 'send it out'
    await shot(`menu-${id}`, label, section, { keepFocus: true })
    await cutout(`menu-${id}`, popover, `${label} (menu alone)`, section)
    await closePopover()
  }
})

await step('sound', async () => {
  await take(decks.bumper)
  await win.getByTestId('view-chip').click()
  await win.locator('[data-testid=layout-select] button').click()
  await win.locator('[role=option][data-layout="audio"]').click()
  await win.getByTestId('layout-done').click()
  await sleep(4000)
  console.log(`mixer: ${await win.getByTestId('audio-mixer').innerText()}`)
  await shot('sound', 'Audio layout: the video is LIVE and the meter shows its level', 'sound', {
    at: [BIG, SMALL]
  })
  await audience('sound', 'Audience: the video loop', 'sound')
  await cutout(
    'mixer',
    group('[data-testid=audio-mixer]'),
    'Audio mixer with a live level',
    'sound'
  )
  await openChip('sound')
  await shot('menu-sound', 'Sound menu: device and routing', 'sound', { keepFocus: true })
  await closePopover()
  await win.getByTestId('view-chip').click()
  await win.locator('[data-testid=layout-select] button').click()
  await win.locator('[role=option][data-layout="default"]').click()
  await win.getByTestId('layout-done').click()
  await sleep(800)
})

await step('clicker', async () => {
  await take(decks.opening, 2)
  await win.getByTestId('clicker-chip').click()
  await win.getByTestId('clicker-confirm').waitFor()
  await sleep(600)
  await shot('clicker-ask', 'Turning the clicker on: what it will do', 'clicker', {
    keepFocus: true
  })
  await win.getByTestId('clicker-confirm-yes').click()
  await sleep(1200)
  await shot('clicker-on', 'Clicker on while a slide is LIVE', 'clicker', { keepFocus: true })
  await audience('clicker-on', 'Audience: the opening slide', 'clicker')
  await toastsGone()
  await win.getByTestId('clicker-chip').click()
})

await step('Home with events', async () => {
  await win.getByTestId('home-btn').click()
  await win.getByTestId('home').waitFor()
  await sleep(2000)
  await shot('home', 'Home: all events, the on-air one first', 'line up the event', {
    at: [BIG, SMALL]
  })
  await win.getByTestId('home-btn').click()
  await win.getByTestId('home').waitFor({ state: 'hidden' })
})

// ---- two clips: console and audience of the same moment ----
async function record(name, what, section, actions) {
  const pages = { console: win, output: await hdmiPage() }
  const frames = { console: [], output: [] }
  await themed('dark')
  for (const [who, page] of Object.entries(pages)) {
    await viewport(page, BIG, 1)
    const session = await cdp(page)
    session.removeAllListeners('Page.screencastFrame')
    session.on('Page.screencastFrame', (f) => {
      frames[who].push({ t: f.metadata.timestamp, data: f.data })
      void session.send('Page.screencastFrameAck', { sessionId: f.sessionId })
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
      ['webm', ['-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0']]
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
    }
  }
}

await step('clip: Next', async () => {
  await win.evaluate(() => window.api.dispatch({ type: 'setTransition', transition: 'fade' }))
  await take(decks.keynote, 1)
  await record('next', 'Next from the console to the big screen', 'take it live', async () => {
    await sleep(1500)
    await key('Space')
    await sleep(1800)
    await key('Space')
    await sleep(1800)
  })
})

await step('clip: key visual and back', async () => {
  await take(decks.opening, 1)
  await record('keyvisual', 'Key visual, then back to the slide', 'hold the room', async () => {
    await sleep(1500)
    await key('k')
    await sleep(2300)
    await key('k')
    await sleep(1800)
  })
  await win.evaluate(() => window.api.dispatch({ type: 'setTransition', transition: 'cut' }))
})

// ---- the LED wall, last: it takes another event on air ----
await step('wide LED wall', async () => {
  await win.locator('[role=tab]', { hasText: 'Copperleaf Awards Night' }).click()
  await deckRow(decks.awards).waitFor()
  await take(decks.awards, 3)
  await connectDisplay()
  await outputsOn()
  await toastsGone()
  await shot('led-wide', 'A 2520x1080 canvas for an LED wall, slide LIVE', 'canvas sizes', {
    at: [BIG, SMALL]
  })
  await audience('led-wide', 'Audience on the wide LED wall', 'canvas sizes')
  await openChip('canvas')
  await shot('menu-canvas-wide', 'Canvas menu with a custom 2520x1080', 'canvas sizes', {
    keepFocus: true
  })
  await closePopover()
})

await app.close()

// ---- WebP copies and the list ----
for (const { file } of entries.filter((e) => e.file.endsWith('.png')))
  execFileSync(
    'ffmpeg',
    [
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
    ],
    { stdio: 'inherit' }
  )
fs.writeFileSync(
  path.join(out, 'list.md'),
  [
    '# Bridgecast website media',
    '',
    'Every PNG also exists as WebP beside it.',
    '',
    '| File | Shows | Size | Theme | Website section |',
    '| --- | --- | --- | --- | --- |',
    ...entries.map((e) => `| ${e.file} | ${e.what} | ${e.size} | ${e.theme} | ${e.section} |`),
    '',
    ...(failures.length ? ['## Failed', '', ...failures.map((f) => `- ${f}`)] : [])
  ].join('\n')
)
console.log(failures.length ? `FAILED:\n${failures.join('\n')}` : 'all steps done')
process.exit(failures.length ? 1 : 0)
