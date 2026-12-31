// Pictures of the header tabs from the real app, with invented event names. Not product code.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchApp } from './driver/index.mjs'

const out = 'pictures'
fs.mkdirSync(out, { recursive: true })
const root = path.join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-header-'))
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_ENGINE_FAKE: '1',
    PPT_NDI_FAKE: '1',
    // No libomt there: OMT switched on ends in an error, for the picture of one.
    PPT_LIBOMT_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'bc-noomt-')),
    ELECTRON_RENDERER_URL: ''
  }
})
const win = await app.firstWindow()
await win.waitForSelector('.app', { timeout: 60_000 })

async function size(w, h) {
  await app.setWindowSize('operator', w, h, { minWidth: 800, minHeight: 500 })
  await sleep(500)
  const real = await win.evaluate(() => [innerWidth, innerHeight])
  if (real[0] !== w) await app.setWindowSize('operator', 2 * w - real[0], 2 * h - real[1])
  await sleep(500)
}
/** The header, and with `whole` the window too. */
async function shot(name, { theme = 'dark', whole = false } = {}) {
  await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
  await win.mouse.move(400, 400)
  await win.evaluate(() => document.activeElement?.blur())
  await sleep(600)
  const width = await win.evaluate(() => innerWidth)
  const file = `${out}/${name}-${theme}-${width}.png`
  await win.screenshot({ path: file, clip: { x: 0, y: 0, width, height: 52 } })
  if (whole) await win.screenshot({ path: `${out}/window-${name}-${theme}-${width}.png` })
  const state = await win.evaluate(() => ({
    room: document.querySelector('header').dataset.room ?? '-',
    tabs: [...document.querySelectorAll('.otab')].map((t) => Math.round(t.offsetWidth)).join(',')
  }))
  console.log(file, JSON.stringify(state))
}
const api = (fn, ...a) => win.evaluate(([f, args]) => window.api[f](...args), [fn, a])
const dispatch = async (type) => {
  await api('dispatch', { type })
  await sleep(500)
}
const create = async (name, from = '.newbtn') => {
  await win.locator(from).click()
  await win.fill('[data-testid=new-event-name]', name)
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.waitForSelector('[data-testid=transport]')
  await sleep(400)
}
const open = async (name) => {
  await win.locator('[role=tab]', { hasText: name }).click()
  await sleep(400)
}

await size(1440, 900)
await shot('no-events-home')
await create('Annual Meeting', '[data-testid=home-new]')
await shot('one-event-nothing-on-air')
await win.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample.pdf'))
await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })
await win.keyboard.press('Space')
await win.locator('.otab[data-live]').waitFor()
await sleep(1500)
await shot('on-air', { whole: true })
await shot('on-air', { theme: 'light' })
await create('Product Launch')
await create('Team Workshop')
await open('Product Launch')
await shot('other-event-open', { whole: true })
await shot('other-event-open', { theme: 'light' })
await win.locator('[role=tab]', { hasText: 'Team Workshop' }).hover()
await sleep(200)
await win.screenshot({ path: `${out}/hover-dark-1440.png`, clip: { x: 0, y: 0, width: 800, height: 100 } })
await size(1280, 720)
await shot('other-event-open')
await size(1440, 900)
await dispatch('toggleFreeze')
await shot('frozen')
await dispatch('toggleFreeze')
await dispatch('toggleBlack')
await shot('black')
await dispatch('toggleBlack')
await win.locator('[role=tab]', { hasText: 'Annual Meeting' }).click()
await win.setInputFiles('[data-testid=kv-input]', path.join(root, 'resources/icon.png'))
await sleep(900)
await dispatch('toggleKv')
await shot('key-visual')
await dispatch('toggleKv')
await win.click('[data-testid=home-btn]')
await shot('home-on-air')
for (const name of [
  'Partner Day',
  'Award Ceremony and Gala Dinner',
  'Press Briefing',
  'Training Day',
  'Town Hall'
]) {
  await create(name)
}
await open('Partner Day')
await shot('eight-events', { whole: true })
await size(1280, 720)
await shot('eight-events')
await size(1024, 640)
await shot('eight-events')
await size(1440, 900)
await api('setOmt', { enabled: true })
await win.locator('[data-testid=omt-status][data-tone=error]').waitFor({ state: 'attached' })
await shot('omt-error-little-room')
await size(1280, 720)
await shot('omt-error-little-room')
await size(800, 640)
await shot('narrow-other-event', { whole: true })
await win.getByTestId('tab-air').click()
await sleep(400)
await shot('narrow-on-air-shown')
await win.click('[data-testid=home-btn]')
await shot('narrow-home')
await app.close()
