// Pictures of the 2026-12-28 UI round from the real app. Not part of the product branch.
// SHOTS=<dir> PART=header|all BRIDGECAST_TAURI_BIN=<exe> node e2e/ui-round-shots.mjs --backend=tauri
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp, waitForAnswer } from './driver/index.mjs'
import { selectOption } from './select.mjs'

const shots = process.env.SHOTS
const all = process.env.PART !== 'header'
fs.mkdirSync(shots, { recursive: true })
const icon = path.join(import.meta.dirname, '../resources/icon.png')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const note = (ok, what) => console.log(`${ok ? 'ok' : 'FAIL'} - ${what}`)

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end('<!doctype html><title>Page</title><body style="background:#246;color:#fff">Web deck')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const names = [
  'Gala',
  'Town hall',
  'Annual sales kickoff and partner awards night 2027',
  'Board',
  'Product launch',
  'Workshop',
  'Graduation',
  'Press day'
]
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-shots-'))
const still = (name, extra = {}) => {
  const id = crypto.randomUUID()
  const dir = path.join(userData, 'decks', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(icon, path.join(dir, '001.png'))
  const meta = {
    id,
    name,
    source: 'folder',
    width: 1920,
    height: 1080,
    slides: [{ file: '001.png', notes: '', video: '001.png' }],
    ...extra
  }
  fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify(meta))
  return id
}
const events = names.map((name) => ({ id: crypto.randomUUID(), name, deckIds: [] }))
events[0].deckIds = ['Opening', 'Keynote', 'Closing video'].map((n) => still(n))
fs.writeFileSync(path.join(userData, 'events.json'), JSON.stringify(events))

const app = await launchApp({
  env: {
    PPT_WEB_REAL: all ? '1' : '',
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: path.join(userData, 'dump.json'),
    // The real web helper (pages that play by themselves) needs the real engine choice, as web-sound.
    ...(all ? { PPT_ENGINE_REAL: '1' } : { PPT_ENGINE_FAKE: '1' }),
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: '1',
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
const win = await app.firstWindow()
await win.waitForSelector('.app', { timeout: 30_000 })
const size = (width, height) =>
  app.setWindowSize({ label: 'main' }, width, height, { minWidth: 600, minHeight: 500 })

/** The same picture in the dark and the light theme. */
async function both(name, target = win) {
  for (const theme of ['dark', 'light']) {
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await sleep(350)
    await target.screenshot({ path: path.join(shots, `${name}-${theme}.png`) })
  }
}

const openEvent = async (name) => {
  await win.getByTestId('home-btn').click()
  await win.getByTestId('home-card').filter({ hasText: name }).first().click()
  await win.locator('[role=tab][aria-selected=true]', { hasText: name }).waitFor()
}

try {
  await size(1024, 800)
  await openEvent(names[0])
  await win.locator('.deck', { hasText: 'Opening' }).waitFor()
  await both('tabs-1', win.locator('header').first())
  await win.locator('.deck', { hasText: 'Opening' }).click()
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press('Space')
  await waitForAnswer(win, () => window.api.getSession().then((s) => s.state.shown !== null))
  for (const name of names.slice(1, 3)) await openEvent(name)
  await both('tabs-3', win.locator('header').first())
  await win.locator('.otab').nth(1).hover()
  await both('tabs-3-hover', win.locator('header').first())
  for (const name of names.slice(3)) await openEvent(name)
  await both('tabs-8', win.locator('header').first())

  if (all) {
    await openEvent(names[0])
    // Wide, so that all four strips and the Master fit the Audio panel.
    await size(2400, 1100)

    // The mixer: three decks at 100%, and a web deck at 150% whose page plays itself.
    const web = await win.evaluate(
      ([eventId, u]) => window.api.addWebDeck(eventId, u, 'Web page'),
      [events[0].id, url]
    )
    await win.getByRole('tab', { name: 'Audio' }).click()
    const mixer = win.getByTestId('audio-mixer')
    await mixer.waitFor()
    await win.locator('[data-testid=mixer-strip]').nth(3).waitFor()
    const rails = () =>
      win
        .locator('[data-testid=mixer-strip] [data-slot=slider-control]')
        .evaluateAll((els) => JSON.stringify(els.map((e) => e.getBoundingClientRect())))
    const before = await rails()
    note((await win.getByTestId('mixer-boost-warn').count()) === 0, 'no warning at 100%')
    await win.evaluate(
      ([eventId, deckId]) =>
        window.api.setDeckAudio(eventId, deckId, { volume: 150, muted: false }),
      [events[0].id, web.id]
    )
    const warn = win.getByTestId('mixer-boost-warn')
    await warn.waitFor({ timeout: 20_000 })
    note((await rails()) === before, 'the strips do not move when the warning comes')
    await both('mixer')
    await both('mixer-panel', mixer)
    await warn.scrollIntoViewIfNeeded()
    await both('mixer-right', mixer)
    await warn.focus()
    await win.keyboard.press('Shift+Tab')
    await win.keyboard.press('Tab')
    await sleep(900)
    await both('mixer-tooltip')

    await size(1280, 800)

    // The question on closing.
    await app.closeWindow('Bridgecast')
    const ask = win.getByTestId('close-on-air-confirm')
    await ask.waitFor()
    await both('close-question')
    await win.keyboard.press('Escape')
    await ask.waitFor({ state: 'detached' })

    // New event.
    const files = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-files-'))
    const many = [
      '01 Opening remarks from the chairperson of the organising committee.pptx',
      '02 Annual report.ppt',
      '03 Financial statements and auditor notes, full appendix.pdf',
      '04 Sponsor loop.mp4',
      '05 Group photo from last year in the main ballroom.png',
      '06 Awards.pptx',
      '07 Menu.jpg',
      '08 Safety briefing for all visitors and volunteers on the floor.mp4',
      '09 Break.png',
      '10 Raffle numbers.pdf',
      '11 Closing.pptx',
      '12 Thank you.png'
    ].map((n) => {
      const file = path.join(files, n)
      if (/\.(png|jpg)$/.test(n)) fs.copyFileSync(icon, file)
      else fs.writeFileSync(file, Buffer.alloc(1_500_000 + n.length * 100_000))
      return file
    })
    const dialog = win.getByTestId('new-event-dialog')
    const open = async () => {
      await win.click('.evtabs .newbtn')
      await dialog.waitFor()
      await sleep(400)
    }
    const shut = async () => {
      await win.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'detached' })
    }
    const inView = async () => {
      const box = await win.getByRole('button', { name: 'Create event' }).boundingBox()
      return box.y + box.height <= (await win.evaluate(() => innerHeight))
    }
    await size(1024, 700)
    await open()
    await both('new-empty')
    await win.setInputFiles('[data-testid=new-event-files]', [many[4]])
    await sleep(500)
    await both('new-one-image')
    await win.setInputFiles('[data-testid=new-event-files]', many)
    await sleep(800)
    note(await inView(), 'Create event stays in view with 12 files')
    await both('new-12-files')
    await selectOption(win.getByTestId('new-event-canvas'), 'custom')
    await win.fill('[data-testid=new-event-width]', '3000')
    await win.fill('[data-testid=new-event-height]', '1000')
    await sleep(300)
    await both('new-custom-canvas')
    await win.fill('[data-testid=new-event-width]', '10')
    await win.getByRole('button', { name: 'Create event' }).click()
    await win.fill('[data-testid=new-event-name]', 'Gala')
    await win.getByRole('button', { name: 'Create event' }).click()
    await sleep(300)
    await both('new-error')
    await shut()

    // Open first: 720 px is under the console's own minimum, where the header covers New.
    await size(1024, 800)
    await open()
    await size(720, 800)
    await win.setInputFiles('[data-testid=new-event-files]', many.slice(0, 4))
    await sleep(500)
    note(await inView(), 'Create event stays in view in one column')
    await both('new-one-column')
    const order = []
    await win.getByTestId('new-event-name').focus()
    for (let i = 0; i < 20; i++) {
      await win.keyboard.press('Tab')
      order.push(
        await win.evaluate(() => {
          const e = document.activeElement
          return (
            e.getAttribute('data-testid') ||
            e.getAttribute('aria-label') ||
            e.closest('[data-testid]')?.getAttribute('data-testid') + ':' + e.textContent.trim()
          )
        })
      )
    }
    console.log(`# tab order: ${order.join(' > ')}`)
  }
} finally {
  await app.close().catch(() => {})
  server.close()
}
