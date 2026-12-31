// Settings dialog check in real Electron: open, change accent and theme, Escape, reload, Tab trap.
// Run: npx electron-vite build && node e2e/settings.mjs
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp, waitForAnswer } from './driver/index.mjs'
import { encodeSolidPng } from './driver/png.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { optionList, selectOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-'))
const check = (c, m) => {
  if (!c) throw new Error(`ASSERT: ${m}`)
  console.log(`ok - ${m}`)
}
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_SKIP_TOUR: '1',
    PPT_SKIP_HOME: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
try {
  const page = await app.firstWindow()
  await page.waitForSelector('header')
  const attr = (n) => page.evaluate((k) => document.documentElement.dataset[k], n)
  const LABEL = { local: 'Local device', omt: 'Network', both: 'Both' }
  const routeNow = () => page.evaluate(async () => (await window.api.getSettings()).audio.route)
  const checked = (tid) =>
    page.evaluate(
      (t) => document.querySelector(`[data-testid=${t}] [aria-selected=true]`)?.textContent ?? null,
      tid
    )
  const savedAudio = () =>
    JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).audio
  await page.click('button.gear')
  await page.waitForSelector('[data-testid=settings-dialog]')
  check(
    await page.evaluate(() => document.activeElement?.dataset.testid === 'settings-close'),
    'focus on close'
  )
  check(/\d/.test(await page.textContent('.about-line')), 'version shown')
  // This build has no update engine: About says nothing about updates.
  const aboutText = await page.locator('section[aria-labelledby=set-about]').innerText()
  check(
    (await page.locator('.about-update-status').count()) === 0,
    `no update text while updates are off (${JSON.stringify(aboutText)})`
  )
  await page.click('[data-testid=accent-violet]')
  check((await attr('accent')) === 'violet', 'accent violet applied')
  await page.click('[data-testid=settings-theme] >> text=Light')
  check((await attr('theme')) === 'light', 'theme light applied')
  await page.click('[data-testid=accent-custom]')
  await page.fill('[data-testid=custom-accent-input]', '#ffee00')
  check(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent') !== ''),
    'custom accent sets variables'
  )
  await page.click('[data-testid=settings-reduce-motion]')
  check((await attr('reduceMotion')) !== undefined, 'reduce motion attr set')
  // Clicker: on by default, the switch saves at once.
  check(
    (await page.getAttribute('[data-testid=settings-global-clicker]', 'data-selected')) === 'true',
    'global clicker is on by default'
  )
  // Switch thumb stays inside its track: left when Off, right when On.
  const thumbInside = async (on) => {
    // Measure after the thumb's slide has finished (slow CI machines catch it mid-way).
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid=settings-global-clicker] > div > div').getAnimations()
          .length === 0
    )
    const b = await page.evaluate(() => {
      const t = document.querySelector('[data-testid=settings-global-clicker] > div')
      const r = t.getBoundingClientRect()
      const k = t.firstElementChild.getBoundingClientRect()
      return {
        tl: r.left,
        tr: r.right,
        tt: r.top,
        tb: r.bottom,
        kl: k.left,
        kr: k.right,
        kt: k.top,
        kb: k.bottom
      }
    })
    const inside = b.kl >= b.tl && b.kr <= b.tr && b.kt >= b.tt && b.kb <= b.tb
    const mid = (b.tl + b.tr) / 2
    const side = on ? (b.kl + b.kr) / 2 > mid : (b.kl + b.kr) / 2 < mid
    check(
      inside && side,
      `switch thumb inside track, ${on ? 'right' : 'left'} when ${on ? 'On' : 'Off'} ${JSON.stringify(b)}`
    )
  }
  await thumbInside(true)
  await page.click('[data-testid=settings-global-clicker]')
  await waitForAnswer(page, async () => !(await window.api.getSettings()).globalClicker)
  await page.waitForFunction(
    () =>
      !document
        .querySelector('[data-testid=settings-global-clicker]')
        ?.hasAttribute('data-selected')
  )
  await thumbInside(false)
  check(
    JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).globalClicker ===
      false,
    'global clicker off is saved'
  )
  await page.click('[data-testid=settings-global-clicker]')
  await waitForAnswer(page, async () => (await window.api.getSettings()).globalClicker)
  await page.click('[data-testid=clicker-key-b]')
  await waitForAnswer(page, async () => (await window.api.getSettings()).clickerKeys.includes('b'))
  check(
    JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).clickerKeys.includes(
      'b'
    ),
    'picked clicker key is saved'
  )
  await page.click('[data-testid=clicker-key-b]')
  await waitForAnswer(page, async () => !(await window.api.getSettings()).clickerKeys.includes('b'))
  // Sound section: route and device mirror the Sound chip popover.
  await page.waitForSelector('[data-testid=settings-audio-device]')
  check(
    (await checked('settings-audio-route')) === LABEL[await routeNow()],
    'Settings route matches the saved route'
  )
  await page.click('[data-testid=settings-audio-route] >> text=Both')
  await waitForAnswer(page, async () => (await window.api.getSettings()).audio.route === 'both')
  check(savedAudio().route === 'both', 'route saved from Settings')
  await page.evaluate(() => window.api.patchAudio({ route: 'omt' }))
  await page.reload()
  await page.waitForSelector('header')
  check((await routeNow()) === 'omt', 'route from the API persists after reload')
  await page.click('button.gear')
  await page.waitForSelector('[data-testid=settings-audio-device]')
  check((await checked('settings-audio-route')) === 'Network', 'Settings shows the saved route')
  // A saved device that is not connected shows in both pickers.
  await page.evaluate(() => window.api.patchAudio({ deviceId: 'gone-device' }))
  await page.getByTestId('settings-audio-missing').waitFor()
  check(true, 'missing saved device warns in Settings')
  await page.evaluate(() => window.api.patchAudio({ deviceId: null, route: 'local' }))
  await page.getByTestId('settings-audio-missing').waitFor({ state: 'detached' })
  // Monitor device: its own picker, "Same as output device" first (saved as null).
  const monitor = page.getByTestId('settings-monitor-device')
  check(
    (await optionList(monitor))[0]?.text === 'Same as output device',
    'Monitor picker starts with Same as output device'
  )
  await page.evaluate(() => window.api.patchAudio({ monitorDeviceId: 'gone-monitor' }))
  await page.getByTestId('settings-monitor-missing').waitFor()
  check(true, 'missing Monitor device warns in Settings')
  await selectOption(monitor, '')
  await waitForAnswer(
    page,
    async () => (await window.api.getSettings()).audio.monitorDeviceId === null
  )
  check(savedAudio().monitorDeviceId === null, 'Same as output device saves null')
  // Escape with a list open inside the dialog closes only the list (Base UI, no guard of ours).
  await monitor.click()
  const openList = page.locator('[role=listbox]')
  await openList.waitFor()
  await page.keyboard.press('Escape')
  await openList.waitFor({ state: 'detached' })
  check(
    (await page.locator('[data-testid=settings-dialog]').count()) === 1,
    'Escape with a select open closes only the list'
  )
  // Tab reaches the select.
  await page.focus('[data-testid=settings-reduce-motion]')
  let hitSelect = false
  for (let i = 0; i < 40 && !hitSelect; i++) {
    await page.keyboard.press('Tab')
    hitSelect = await page.evaluate(
      () => !!document.activeElement?.closest('[data-testid=settings-audio-device]')
    )
  }
  check(hitSelect, 'Tab reaches the Output device select')
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab')
    // Base UI parks the focus on a guard for a frame when Tab leaves the last control, then wraps it.
    const inside = await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            resolve(
              document
                .querySelector('[data-testid=settings-dialog]')
                .contains(document.activeElement)
            )
          )
        )
    )
    if (!inside)
      throw new Error(
        'ASSERT: focus left dialog ' +
          i +
          ' ' +
          (await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)))
      )
  }
  console.log('ok - Tab stays inside')
  // A short window: the dialog stays inside it and its body scrolls (it used to run off the bottom).
  const size = await app.getWindowSize(page, { outer: true })
  await app.setWindowSize(page, 1180, 640, { outer: true })
  await page.waitForFunction(() => window.innerHeight <= 640)
  // The dialog's height follows a value React Aria writes after the resize, a render later.
  await page.waitForFunction(() => {
    const dialog = document.querySelector('[data-testid=settings-dialog]')
    const h = getComputedStyle(dialog).getPropertyValue('--visual-viewport-height')
    return parseFloat(h) <= 640
  })
  const fit = await page.evaluate(() => {
    const d = document.querySelector('[data-testid=settings-dialog]').getBoundingClientRect()
    const body = document.querySelector('[data-testid=settings-dialog] .set-body')
    body.scrollTop = body.scrollHeight
    return {
      top: d.top,
      bottom: d.bottom,
      vh: window.innerHeight,
      scrolls: body.scrollHeight > body.clientHeight,
      moved: body.scrollTop > 0
    }
  })
  check(fit.top >= 0 && fit.bottom <= fit.vh, `dialog fits a short window (${JSON.stringify(fit)})`)
  check(fit.scrolls && fit.moved, 'settings body scrolls in a short window')
  await app.setWindowSize(page, size[0], size[1], { outer: true })
  await page.keyboard.press('Escape')
  // Keep the following assertion as the failure signal if Escape did not close the dialog.
  await page
    .locator('[data-testid=settings-dialog]')
    .waitFor({ state: 'detached', timeout: 2000 })
    .catch(() => {})
  check((await page.locator('[data-testid=settings-dialog]').count()) === 0, 'Escape closes')
  check(
    await page.evaluate(() => document.activeElement?.classList.contains('gear')),
    'focus returns to gear'
  )
  await page.reload()
  await page.waitForSelector('header')
  check(
    (await attr('accent')) === 'custom' && (await attr('theme')) === 'light',
    'persists after reload'
  )
  check((await attr('reduceMotion')) !== undefined, 'reduce motion persists')
  await page.screenshot({ path: path.join(os.tmpdir(), 'settings-closed.png') })
  // New event opens a dialog: Escape cancels, a name + Enter creates and selects the event.
  const tabs = page.locator('[role=tab]')
  const before = await tabs.count()
  await page.click('.evtabs .newbtn')
  await page.waitForSelector('[data-testid=new-event-dialog]')
  check((await page.locator('.evtabs input').count()) === 0, 'no input in the tab bar')
  check(
    await page.evaluate(() => document.activeElement?.dataset.testid === 'new-event-name'),
    'name field focused'
  )
  await page.keyboard.press('Enter')
  check((await page.locator('[data-testid=new-event-error]').count()) === 1, 'empty name refused')
  await page.keyboard.press('Escape')
  // Keep the following assertion as the failure signal if Escape did not close the dialog.
  await page
    .locator('[data-testid=new-event-dialog]')
    .waitFor({ state: 'detached', timeout: 2000 })
    .catch(() => {})
  check((await page.locator('[data-testid=new-event-dialog]').count()) === 0, 'Escape closes')
  check((await tabs.count()) === before, 'Escape creates nothing')
  // Focus returns in a timer after the dialog unmounts: poll, do not read it once.
  await page
    .waitForFunction(() => document.activeElement?.classList.contains('newbtn'), null, {
      timeout: 3000
    })
    .catch(() => {})
  check(
    await page.evaluate(() => document.activeElement?.classList.contains('newbtn')),
    'focus back on New'
  )
  await page.click('.evtabs .newbtn')
  await page.fill('[data-testid=new-event-name]', 'Annual gala')
  await page.screenshot({ path: path.join(os.tmpdir(), 'new-event-light.png') })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.screenshot({ path: path.join(os.tmpdir(), 'new-event-dark.png') })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  await page.keyboard.press('Escape')
  await page.click('.evtabs .newbtn')
  await page.fill('[data-testid=new-event-name]', '  Dialog Event  ')
  await page.press('[data-testid=new-event-name]', 'Enter')
  await page.locator('[data-testid=new-event-dialog]').waitFor({ state: 'detached' })
  check((await tabs.count()) === before + 1, 'event created as a tab')
  check(
    (await page.locator('[role=tab][aria-selected=true]').first().textContent()) === 'Dialog Event',
    'new event selected, name trimmed'
  )
  // Deck volume goes to 400% (boost); master stays at 100.
  await page.setInputFiles('[data-testid=file-input]', [path.join(root, 'fixtures/sample.pdf')])
  await page.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60000 })
  // The deck's own level is set in "Sound..." of the deck menu (Deck settings has none).
  await page.locator('.deck').first().click({ button: 'right' })
  await page.getByTestId('deck-menu').getByRole('menuitem', { name: 'Sound…' }).click()
  const deckVol = page.getByTestId('deck-sound').getByTestId('deck-volume')
  await deckVol.waitFor()
  check((await deckVol.getAttribute('max')) === '400', 'deck volume slider max is 400')
  await deckVol.fill('400')
  await page.waitForTimeout(400)
  const savedDeckVolume = await page.evaluate(async () => {
    const { eventId } = await window.api.getSession()
    const r = await window.api.listDecks(eventId)
    return (r.decks ?? r)[0]?.audio?.volume
  })
  check(savedDeckVolume === 400, `deck volume 400 saved (${savedDeckVolume})`)
  await page.keyboard.press('Escape')
  await page.getByTestId('deck-sound').waitFor({ state: 'detached' })
  // Master volume lives in the Sound chip popover and keeps max 100.
  await page.click('[data-testid=output-chip-sound]')
  await page.getByTestId('audio-master').waitFor()
  check(
    (await page.getAttribute('[data-testid=audio-master]', 'max')) === '100',
    'master volume slider stays at max 100'
  )
  await page.keyboard.press('Escape')
  await page.click('button.gear')
  await page.screenshot({ path: path.join(os.tmpdir(), 'settings-open.png') })
} finally {
  await app.close()
}
if (getBackend() === 'tauri') await playerChoice()
console.log('PASS')

/** Choose the Bridgecast player, start again, read what each deck says will look different. */
async function playerChoice() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-player-'))
  const shots = process.env.DOCK_SHOTS || os.tmpdir()
  fs.mkdirSync(shots, { recursive: true })
  // Still images: no slide show opens, so no helper and no PowerPoint are needed.
  const deck = (name, extra) => {
    const id = randomUUID()
    const dir = path.join(data, 'decks', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '001.png'), encodeSolidPng(64, 36, [40, 90, 160]))
    fs.writeFileSync(
      path.join(dir, 'deck.json'),
      JSON.stringify({
        id,
        name,
        source: 'pptx',
        playback: 'images',
        width: 1920,
        height: 1080,
        slides: [{ file: '001.png', notes: '' }],
        ...extra
      })
    )
    return id
  }
  const report = [
    { slide: 8, text: 'The morph transition plays as a fade.' },
    { slide: 0, text: 'The font "Aptos" is missing: another font stands in.' },
    ...Array.from({ length: 14 }, (_, i) => ({
      slide: 22 - i,
      text: 'A 3D model shows as a still picture.'
    }))
  ]
  const decks = {
    list: deck('Differs', { playerReport: report }),
    empty: deck('Same', { playerReport: [] }),
    missing: deck('Unchecked', {})
  }
  fs.writeFileSync(
    path.join(data, 'events.json'),
    JSON.stringify([{ id: randomUUID(), name: 'Player', deckIds: Object.values(decks) }])
  )
  const start = async () => {
    const app = await launchApp({
      env: { PPT_SHARE_USER_DATA: data, PPT_SKIP_TOUR: '1', PPT_SKIP_HOME: '1' }
    })
    await installConsoleGuard(app)
    const page = await app.firstWindow()
    await page.waitForSelector('header')
    return { app, page }
  }
  const engine = (page) => page.evaluate(async () => (await window.api.slideshowStatus()).engine)
  const restart = (page) =>
    page.getByTestId('settings-ppt').getByText('Restart Bridgecast to use this.')
  const choose = (page, name) =>
    page.getByTestId('ppt-player-seg').getByRole('tab', { name }).click()
  const openSettings = async (page) => {
    await page.click('button.gear')
    await page.waitForSelector('[data-testid=settings-ppt]')
  }
  const closeSettings = async (page) => {
    await page.click('[data-testid=settings-close]')
    await page.locator('[data-testid=settings-dialog]').waitFor({ state: 'detached' })
  }
  const theme = async (page, name) => {
    await openSettings(page)
    await page.click(`[data-testid=settings-theme] >> text=${name}`)
    await closeSettings(page)
  }
  /** One picture per theme, at the start size and at the smallest window. */
  const pictures = async ({ app, page }, name, show) => {
    const size = await app.getWindowSize(page, { outer: true })
    for (const look of ['Dark', 'Light']) {
      await theme(page, look)
      for (const [label, width, height] of [
        ['', ...size],
        ['-smallest', 800, 640]
      ]) {
        await app.setWindowSize(page, width, height, { outer: true })
        await page.waitForTimeout(400)
        const done = await show(page)
        await page.screenshot({
          path: path.join(shots, `player-${name}-${look.toLowerCase()}${label}.png`)
        })
        await done?.()
      }
      await app.setWindowSize(page, ...size, { outer: true })
    }
  }
  const settingsPart = async (page) => {
    await openSettings(page)
    await page.getByTestId('settings-ppt').scrollIntoViewIfNeeded()
    return () => closeSettings(page)
  }
  const deckPart = async (page, id) => {
    await page.evaluate((deckId) => window.api.dispatch({ type: 'selectDeck', deckId }), id)
    const tab = page.locator('.dv-tab', { hasText: 'Deck settings' })
    if (await tab.count()) await tab.first().click()
    const part = page.getByTestId('player-report')
    await part.waitFor()
    await part.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    return part
  }

  let run = await start()
  try {
    const { page } = run
    check((await engine(page)) === 'powerpoint', 'PowerPoint runs by default')
    check((await page.getByTestId('player-report').count()) === 0, 'no report while PowerPoint runs')
    await openSettings(page)
    check((await restart(page).count()) === 0, 'no restart line for the running choice')
    await choose(page, 'PowerPoint')
    await closeSettings(page)
    await pictures(run, 'settings-powerpoint', settingsPart)
    await openSettings(page)
    await choose(page, 'Bridgecast player (beta)')
    await restart(page).waitFor()
    check(true, 'another choice asks for a restart')
    await choose(page, 'PowerPoint')
    await restart(page).waitFor({ state: 'detached' })
    check(true, 'the restart line goes when the choice is set back')
    await choose(page, 'Bridgecast player (beta)')
    await waitForAnswer(
      page,
      async () => (await window.api.getSettings()).pptPlayer === 'bridgecast'
    )
    await closeSettings(page)
    await pictures(run, 'settings-restart', settingsPart)
  } finally {
    await run.app.close()
  }

  run = await start()
  try {
    const { page } = run
    check((await engine(page)) === 'player', 'after a new start the player runs')
    await openSettings(page)
    check((await restart(page).count()) === 0, 'no restart line once the player runs')
    await closeSettings(page)
    await pictures(run, 'settings-player', settingsPart)

    const rows = (await deckPart(page, decks.list)).locator('li')
    check((await rows.count()) === report.length, 'the saved report lists every line')
    check(
      (await rows.first().innerText()).startsWith('All slides'),
      'the whole deck is listed first'
    )
    check((await rows.nth(1).innerText()).startsWith('Slide 8'), 'then by slide')
    check((await rows.last().innerText()).startsWith('Slide 22'), 'up to the last slide')
    // The panel scrolls, so the last line of a long list can be read.
    await rows.last().scrollIntoViewIfNeeded()
    const seen = await rows.last().evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left + 2, r.top + 2))
    })
    check(seen, 'the last line of a long list is reachable')
    await pictures(run, 'deck-list', async (p) => void (await deckPart(p, decks.list)))
    await pictures(run, 'deck-list-end', async (p) => {
      await (await deckPart(p, decks.list)).locator('li').last().scrollIntoViewIfNeeded()
    })
    check(
      (await (await deckPart(page, decks.empty)).innerText()).includes(
        'Nothing found that looks different.'
      ),
      'a checked deck with nothing says so'
    )
    await pictures(run, 'deck-empty', async (p) => void (await deckPart(p, decks.empty)))
    check(
      (await (await deckPart(page, decks.missing)).innerText()).includes(
        'Checked when the deck is opened for the show.'
      ),
      'a deck never checked says when it will be'
    )
    await pictures(run, 'deck-unchecked', async (p) => void (await deckPart(p, decks.missing)))
  } finally {
    await run.app.close()
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
