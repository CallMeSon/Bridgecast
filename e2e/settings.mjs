// Settings page (F-039): every part and its controls, what is saved, search, Escape, the narrow
// window and the clicker keys while a show is on air. Pictures go to DOCK_SHOTS.
// Run: npx electron-vite build && node e2e/settings.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { getBackend, launchApp, waitForAnswer } from './driver/index.mjs'
import { encodeSolidPng } from './driver/png.mjs'
import { resolveTauriBinary } from './driver/tauri.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { optionList, selectOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-'))
const check = (c, m) => {
  if (!c) throw new Error(`ASSERT: ${m}`)
  console.log(`ok - ${m}`)
}
const shots = process.env.DOCK_SHOTS || os.tmpdir()
fs.mkdirSync(shots, { recursive: true })
/** Opens a part from the side menu, or from the select that stands for it in a narrow window. */
const goTo = async (page, part, title) => {
  const nav = page.getByTestId(`settings-nav-${part}`)
  if (await nav.count()) await nav.click()
  else await selectOption(page.getByTestId('settings-part'), part)
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
}
const TITLES = {
  appearance: 'Appearance',
  header: 'Header buttons',
  shortcuts: 'Shortcuts and clicker',
  sound: 'Sound',
  powerpoint: 'PowerPoint files',
  accounts: 'Website accounts',
  about: 'Updates and version'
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
  const savedSettings = () =>
    JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'))
  const settings = page.getByTestId('settings-page')
  const open = async (part) => {
    await page.click('button.gear')
    await settings.waitFor()
    if (part) await goTo(page, part, TITLES[part])
  }
  const closed = () => settings.waitFor({ state: 'detached', timeout: 5000 })
  const back = async () => {
    await page.getByTestId('settings-back').click()
    await closed()
  }
  const current = () =>
    page.evaluate(
      () => document.querySelector('[data-testid^=settings-nav-][aria-current=page]')?.dataset.testid
    )
  await page.setViewportSize({ width: 1280, height: 800 })
  await open()
  check((await current()) === 'settings-nav-appearance', 'Appearance is open the first time')

  // Every setting of the old window is in a part of the page.
  const tauriWin = getBackend() === 'tauri' && process.platform === 'win32'
  const controls = {
    appearance: ['settings-theme', 'settings-panel-style', 'accent-orange', 'settings-reduce-motion'],
    header: ['clicker', 'hdmi', 'omt', 'ndi', 'sound', 'canvas'].map((id) => `header-button-${id}`),
    shortcuts: ['settings-single-keys', 'settings-global-clicker', 'clicker-key-b'],
    sound: ['settings-audio-route', 'settings-audio-device', 'settings-monitor-device'],
    ...((tauriWin || process.platform === 'linux') && {
      powerpoint: [tauriWin ? 'ppt-player-seg' : 'import-format-seg']
    }),
    ...(tauriWin && { accounts: ['web-account-login'] }),
    about: ['show-tour']
  }
  const listed = await page
    .locator('[data-testid^=settings-nav-]')
    .evaluateAll((els) => els.map((e) => e.dataset.testid.replace('settings-nav-', '')))
  check(
    listed.filter((id) => id !== 'web-pages').join() === Object.keys(controls).join(),
    `the side menu lists the parts this computer has (${listed})`
  )
  for (const [part, ids] of Object.entries(controls)) {
    await goTo(page, part, TITLES[part])
    for (const id of ids) await page.getByTestId(id).first().waitFor({ timeout: 10_000 })
    check(true, `${TITLES[part]} has ${ids.join(', ')}`)
  }
  check(/\d/.test(await page.textContent('.about-line')), 'version shown')
  // This build has no update engine: About says nothing about updates.
  check(
    (await page.locator('.about-update-status').count()) === 0,
    'no update text while updates are off'
  )

  await goTo(page, 'appearance', TITLES.appearance)
  await page.click('[data-testid=accent-violet]')
  check((await attr('accent')) === 'violet', 'accent violet applied')
  await page.click('[data-testid=settings-theme] >> text=Light')
  check((await attr('theme')) === 'light', 'theme light applied')
  await page.click('[data-testid=settings-panel-style] >> text=Square')
  check((await checked('settings-panel-style')) === 'Square', 'panel style Square chosen')
  await page.click('[data-testid=accent-custom]')
  await page.fill('[data-testid=custom-accent-input]', '#ffee00')
  check(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent') !== ''),
    'custom accent sets variables'
  )
  await page.click('[data-testid=settings-reduce-motion]')
  check((await attr('reduceMotion')) !== undefined, 'reduce motion attr set')

  await goTo(page, 'shortcuts', TITLES.shortcuts)
  const singleKeys = page.getByTestId('settings-single-keys').getByRole('switch')
  const singleBefore = await singleKeys.isChecked()
  await page.click('[data-testid=settings-single-keys]')
  check((await singleKeys.isChecked()) !== singleBefore, 'single-key shortcuts switch changes')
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
  // Sound part: route and device mirror the Sound chip popover.
  await goTo(page, 'sound', TITLES.sound)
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
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('sound')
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
  // Escape with a list open closes only the list.
  await monitor.click()
  const openList = page.locator('[role=listbox]')
  await openList.waitFor()
  await page.keyboard.press('Escape')
  await openList.waitFor({ state: 'detached' })
  check((await settings.count()) === 1, 'Escape with a select open closes only the list')

  // Header buttons: one switch per button, the same saved list as before.
  await goTo(page, 'header', TITLES.header)
  await page.click('[data-testid=header-button-sound]')
  await waitForAnswer(page, async () =>
    (await window.api.getSettings()).headerHidden.includes('sound')
  )
  await page.getByTestId('output-chip-sound').waitFor({ state: 'detached' })
  check(savedSettings().headerHidden.includes('sound'), 'a hidden header button is saved')
  await page.click('[data-testid=header-button-sound]')
  await page.getByTestId('output-chip-sound').waitFor()
  check(!savedSettings().headerHidden.includes('sound'), 'and shows again')

  // The gear opens the part open last; Back to app, the gear again and Escape go back.
  await back()
  await open()
  check((await current()) === 'settings-nav-header', 'the gear opens the last part again')
  check((await page.getAttribute('button.gear', 'aria-pressed')) === 'true', 'the gear is pressed')
  // The icon's real colour: the button gives it one of its own.
  const gearIcon = () =>
    page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--color-fg-brand-primary)'
      document.body.append(probe)
      const orange = getComputedStyle(probe).color
      probe.remove()
      const icon = document.querySelector('button.gear [data-icon]')
      return { icon: getComputedStyle(icon).color, orange }
    })
  await page.waitForTimeout(300)
  const colour = await gearIcon()
  check(colour.icon === colour.orange, `the gear icon is orange (${JSON.stringify(colour)})`)
  await page.click('button.gear')
  await closed()
  check(true, 'the gear again goes back')

  // Search: the matching rows of all parts, usable there.
  await open('sound')
  const search = page.getByTestId('settings-search')
  await search.fill('motion')
  const found = page.getByTestId('settings-body').locator('section')
  await found.first().waitFor()
  check(
    (await found.count()) === 1 && (await found.getAttribute('aria-label')) === 'Appearance',
    'search finds a setting of another part'
  )
  check((await current()) === undefined, 'no part is marked during a search')
  await page.click('[data-testid=settings-reduce-motion]')
  check((await attr('reduceMotion')) === undefined, 'a found setting works in the results')
  await page.click('[data-testid=settings-reduce-motion]')
  await found.getByRole('button', { name: 'Appearance', exact: true }).click()
  check(
    (await current()) === 'settings-nav-appearance' && (await search.inputValue()) === '',
    'the part name opens the part and ends the search'
  )
  await search.fill('zzzz')
  await page.getByText('No settings match', { exact: true }).waitFor()
  check((await found.count()) === 0, 'a search with no match says so')
  await page.getByRole('button', { name: 'Clear search' }).last().click()
  check((await search.inputValue()) === '', 'Clear search empties the field')

  // Escape: first the search, then the page.
  await search.fill('motion')
  await page.keyboard.press('Escape')
  check(
    (await search.inputValue()) === '' && (await settings.count()) === 1,
    'Escape clears the search first'
  )
  await page.keyboard.press('Escape')
  await closed()
  check(true, 'Escape closes Settings')
  await page
    .waitForFunction(() => document.activeElement?.classList.contains('gear'), null, {
      timeout: 3000
    })
    .catch(() => {})
  check(
    await page.evaluate(() => document.activeElement?.classList.contains('gear')),
    'focus returns to gear'
  )

  // A narrow window: a select and the search stand for the side menu.
  await page.setViewportSize({ width: 800, height: 640 })
  await open()
  await page.getByTestId('settings-part').waitFor()
  check(
    (await page.locator('[data-testid^=settings-nav-]').count()) === 0,
    'no side menu below 1024 px'
  )
  await goTo(page, 'sound', TITLES.sound)
  const fit = await page.evaluate(() => {
    const r = document.querySelector('[data-testid=settings-body]').getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, vh: innerHeight, vw: innerWidth, right: r.right }
  })
  check(
    fit.bottom <= fit.vh && fit.right <= fit.vw,
    `the page fits a small window (${JSON.stringify(fit)})`
  )
  await back()
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.reload()
  await page.waitForSelector('header')
  await page.setViewportSize({ width: 1280, height: 800 })
  check(
    (await attr('accent')) === 'custom' && (await attr('theme')) === 'light',
    'persists after reload'
  )
  check((await attr('reduceMotion')) !== undefined, 'reduce motion persists')
  await open('appearance')
  check((await checked('settings-panel-style')) === 'Square', 'panel style persists')
  await page.click('[data-testid=settings-panel-style] >> text=Rounded')
  await page.click('[data-testid=accent-orange]')
  await goTo(page, 'shortcuts', TITLES.shortcuts)
  check((await singleKeys.isChecked()) !== singleBefore, 'the single-key choice persists')
  await page.click('[data-testid=settings-single-keys]')
  await back()

  // Pictures: every part, search and nothing found, and a narrow window, dark and light.
  await page.setViewportSize({ width: 1440, height: 900 })
  const shot = async (name) => {
    await page.mouse.move(0, 899)
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(shots, `settings-${name}.png`) })
  }
  const pick = async (look) => {
    await goTo(page, 'appearance', TITLES.appearance)
    await page.click(`[data-testid=settings-theme] >> text=${look}`)
  }
  await open()
  for (const look of ['Dark', 'Light']) {
    const tag = look.toLowerCase()
    await pick(look)
    for (const part of Object.keys(controls)) {
      await goTo(page, part, TITLES[part])
      await shot(`${part}-${tag}`)
    }
    await search.fill('sound')
    await shot(`search-${tag}`)
    await search.fill('zzzz')
    await shot(`nothing-${tag}`)
    await search.fill('')
    // The page redraws a moment after the resize: wait, then use what stands there.
    await page.setViewportSize({ width: 800, height: 640 })
    await page.getByTestId('settings-part').waitFor()
    await goTo(page, 'appearance', TITLES.appearance)
    await page.screenshot({ path: path.join(shots, `settings-800-${tag}.png`) })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByTestId('settings-nav-appearance').waitFor()
  }
  await back()
  await page.setViewportSize({ width: 1280, height: 800 })

  // New event opens a dialog: Escape cancels, a name + Enter creates and selects the event.
  const tabs = page.locator('[role=tab]')
  const before = await tabs.count()
  await open()
  await page.click('.evtabs .newbtn')
  await closed()
  await page.waitForSelector('[data-testid=new-event-dialog]')
  check(true, 'New in the header leaves Settings')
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
  await page.getByTestId('audio-master').waitFor({ state: 'detached' })

  // The clicker keeps stepping the show while Settings is open.
  await page.locator('[data-testid=decks] .deck').first().click()
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Space')
  await page.waitForFunction(
    () => document.querySelector('[data-testid=tally]')?.textContent === 'LIVE'
  )
  const program = () => page.evaluate(async () => (await window.api.getSession()).state)
  const at = async (index) => {
    await waitForAnswer(
      page,
      async (i) => (await window.api.getSession()).state.shown?.index === i,
      index,
      { timeout: 5000 }
    ).catch(() => {})
    return (await program()).shown?.index === index
  }
  const stays = async (key, what) => {
    const was = JSON.stringify(await program())
    await page.keyboard.press(key)
    await page.waitForTimeout(400)
    check(JSON.stringify(await program()) === was, what)
  }
  // Space is Next: start the checks from the first slide, with room for two steps.
  await page.evaluate(() => window.api.dispatch({ type: 'goto', index: 0 }))
  check(await at(0), 'the show is on air at slide 1')
  const onAir = JSON.stringify(await program())
  await open()
  for (const part of Object.keys(controls)) await goTo(page, part, TITLES[part])
  await back()
  await open('appearance')
  check(JSON.stringify(await program()) === onAir, 'opening and closing Settings leaves the air')
  check(
    (await page.locator('.evtabs [aria-selected=true]').count()) === 0,
    'no event tab is marked while Settings is open'
  )
  await page.keyboard.press('PageDown')
  check(await at(1), 'PageDown in Settings steps the show on air')
  // A mouse press on the menu does not keep the focus: an arrow steps.
  await goTo(page, 'sound', TITLES.sound)
  await page.keyboard.press('ArrowRight')
  check(await at(2), 'an arrow steps after a mouse press on the menu')
  // With the keyboard focus in the menu the arrows move there; the page keys still step.
  await page.getByTestId('settings-nav-sound').focus()
  await stays('ArrowDown', 'an arrow does not step while the menu has the keyboard focus')
  check(
    await page.evaluate(
      () => document.activeElement?.dataset.testid !== 'settings-nav-sound'
    ),
    'it moves through the menu'
  )
  await page.keyboard.press('PageUp')
  check(await at(1), 'PageUp steps back from the menu')
  await search.click()
  await stays('PageDown', 'PageDown in the search field does not step')
  await goTo(page, 'appearance', TITLES.appearance)
  await page.click('[data-testid=settings-theme] >> text=Dark')
  await page.keyboard.press('ArrowLeft')
  check(await at(0), 'an arrow steps after a mouse press on a choice')
  check((await checked('settings-theme')) === 'Dark', 'and does not change the choice')
  await goTo(page, 'sound', TITLES.sound)
  await selectOption(monitor, '')
  // The list hands the focus back to its button after it closes, then the page takes it away.
  await page.waitForTimeout(300)
  await page.waitForFunction(
    () => !document.activeElement?.closest('[data-slot=select-trigger]')
  )
  await page.keyboard.press('ArrowRight')
  check(await at(1), 'an arrow steps after a mouse choice in a list')
  await goTo(page, 'appearance', TITLES.appearance)
  await page.getByTestId('settings-reduce-motion').getByRole('switch').focus()
  const motionBefore = await attr('reduceMotion')
  await page.keyboard.press('Space')
  await page.waitForTimeout(400)
  check(
    (await program()).shown?.index === 1 && (await attr('reduceMotion')) !== motionBefore,
    'Space belongs to a focused switch'
  )
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('b')
  await waitForAnswer(page, async () => (await window.api.getSession()).state.black)
  check(true, 'Black works from Settings')
  await page.keyboard.press('b')
  await waitForAnswer(page, async () => !(await window.api.getSession()).state.black)
  for (const key of ['f', 'k', 'n', 'd']) await stays(key, `${key} does nothing in Settings`)
  check((await page.locator('[role=dialog]').count()) === 0, 'and opens nothing')
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const look of ['Dark', 'Light']) {
    await goTo(page, 'appearance', TITLES.appearance)
    await page.click(`[data-testid=settings-theme] >> text=${look}`)
    await shot(`on-air-${look.toLowerCase()}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // Home leaves Settings, and Back to app from there returns to Home.
  await page.getByTestId('home-btn').click()
  await closed()
  check((await page.getAttribute('[data-testid=home-btn]', 'aria-pressed')) === 'true', 'Home')
  await open()
  await back()
  check(
    (await page.getAttribute('[data-testid=home-btn]', 'aria-pressed')) === 'true',
    'Back to app returns to Home'
  )
} finally {
  await app.close()
}
if (getBackend() === 'tauri') await playerChoice()
console.log('PASS')

/** Choose the Bridgecast player, restart from the pop-up, read what each deck says will differ. */
async function playerChoice() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-player-'))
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
  // A copy under its own name: the restarted app is told apart from anyone else's Bridgecast.
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-restart-'))
  const exe = `bridgecast-restart-${process.pid}`
  const bin = path.join(binDir, `${exe}.exe`)
  fs.copyFileSync(resolveTauriBinary(), bin)
  const copies = () =>
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `@(Get-Process -Name ${exe} -ErrorAction SilentlyContinue).Id -join ','`
      ],
      { encoding: 'utf8' }
    )
      .trim()
      .split(',')
      .filter(Boolean)
      .map(Number)
  const until = async (what, find, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const found = await find()
      if (found) return found
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error(`ASSERT: timed out waiting for ${what}`)
  }
  const start = async (env) => {
    const app = await launchApp({
      env: { PPT_SHARE_USER_DATA: data, PPT_SKIP_TOUR: '1', PPT_SKIP_HOME: '1', ...env }
    })
    await installConsoleGuard(app)
    const page = await app.firstWindow()
    await page.waitForSelector('header')
    await page.setViewportSize({ width: 1280, height: 800 })
    return { app, page }
  }
  const engine = (page) => page.evaluate(async () => (await window.api.slideshowStatus()).engine)
  const restart = (page) =>
    page.getByTestId('settings-ppt').getByText('Restart Bridgecast to use this.')
  const choose = (page, name) =>
    page.getByTestId('ppt-player-seg').getByRole('tab', { name }).click()
  const openSettings = async (page) => {
    await page.click('button.gear')
    await page.getByTestId('settings-page').waitFor()
    await goTo(page, 'powerpoint', TITLES.powerpoint)
    await page.waitForSelector('[data-testid=settings-ppt]')
  }
  const closeSettings = async (page) => {
    await page.click('[data-testid=settings-back]')
    await page.locator('[data-testid=settings-page]').waitFor({ state: 'detached' })
  }
  const popup = (page) => page.getByTestId('ppt-restart-confirm')
  const restartNow = (page) => page.getByTestId('ppt-restart-yes')
  const later = (page) => popup(page).getByRole('button', { name: 'Later' })
  const saved = (page, player) =>
    waitForAnswer(page, async (p) => (await window.api.getSettings()).pptPlayer === p, player)
  /** From Settings: the other program and then the player again, which asks. */
  const ask = async (page) => {
    await choose(page, 'PowerPoint')
    await restart(page).waitFor({ state: 'detached' })
    await choose(page, 'Bridgecast player (beta)')
    await popup(page).waitFor()
  }
  const says = async (page, text) => popup(page).getByText(text, { exact: true }).waitFor()
  const OFF_AIR_TEXT =
    'Your choice is saved. Until Bridgecast restarts, PowerPoint files still play with PowerPoint.'
  const ON_AIR_TEXT =
    'Your choice is saved. Player is still on air. Restarting stops the output, and you must go on air again after it.'
  const popupPart = async (page) => {
    await openSettings(page)
    await ask(page)
    return async () => {
      await later(page).click()
      await popup(page).waitFor({ state: 'detached' })
      await closeSettings(page)
    }
  }
  const takeAir = (page) =>
    page.evaluate(
      (deckId) => window.api.dispatch({ type: 'take', deckId, file: '001.png' }),
      decks.missing
    )
  const offAir = (page) => page.evaluate(() => window.api.dispatch({ type: 'offAir' }))

  /** The pop-up with the page's own `restartApp` swapped for one that the test can refuse. */
  const refused = async (page) => {
    await page.evaluate(() => {
      window.realRestart = window.api.restartApp
      window.restarts = 0
      window.api.restartApp = () => {
        window.restarts++
        return new Promise((_, reject) => (window.refuseRestart = reject))
      }
    })
    await ask(page)
    await restartNow(page).click()
    check(await restartNow(page).isDisabled(), 'Restart now is disabled once pressed')
    await restartNow(page).click({ force: true })
    check((await page.evaluate(() => window.restarts)) === 1, 'a second press does nothing')
    await page.evaluate(() => window.refuseRestart(new Error('refused')))
    await popup(page).waitFor({ state: 'detached' })
    await page
      .getByText('Could not restart. Close Bridgecast, then open it again.')
      .first()
      .waitFor({ state: 'attached' })
    check(true, 'a refused restart closes the pop-up and says what to do')
    await page.evaluate(() => (window.api.restartApp = window.realRestart))
  }

  /** Presses Restart now on air and checks the app that comes back. */
  const restartForReal = async ({ app, page }) => {
    const before = copies()
    check(before.length === 1, 'one Bridgecast runs before the restart')
    app.expectExit()
    // The app can be gone before Playwright hears that the click landed: the processes tell.
    await restartNow(page)
      .click()
      .catch((e) => console.log(`click: ${e.message.split('\n')[0]}`))
    const after = await until('one new process', () => {
      const now = copies()
      return now.length === 1 && now[0] !== before[0] && now[0]
    })
    check(true, 'Restart now on air ends Bridgecast and starts it again')
    const next = await until('the console of the new app', async () => {
      const browser = await chromium
        .connectOverCDP(`http://127.0.0.1:${app.raw.cdpPort}`)
        .catch(() => null)
      if (!browser) return null
      const win = browser
        .contexts()[0]
        ?.pages()
        .find((p) => p.url().includes('index.html') && !/#\/(output|prepare)/.test(p.url()))
      if (win) return { browser, win }
      await browser.close().catch(() => {})
      return null
    })
    await next.win.waitForSelector('header')
    check((await engine(next.win)) === 'player', 'after Restart now the player runs')
    const state = await next.win.evaluate(async () => (await window.api.getSession()).state)
    check(state.shown === null && !state.kv, 'the restarted app is not on air')
    await new Promise((r) => setTimeout(r, 5000))
    check(copies().join() === String(after), 'only one Bridgecast is left, and it stays one')
    await next.browser.close().catch(() => {})
  }

  const theme = async (page, name) => {
    await openSettings(page)
    await goTo(page, 'appearance', TITLES.appearance)
    await page.click(`[data-testid=settings-theme] >> text=${name}`)
    await closeSettings(page)
  }
  /** One picture per theme, at the start size and at the smallest window. */
  const pictures = async ({ page }, name, show) => {
    for (const look of ['Dark', 'Light']) {
      await theme(page, look)
      for (const [label, width, height] of [
        ['', 1280, 800],
        ['-smallest', 800, 640]
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(400)
        const done = await show(page)
        await page.screenshot({
          path: path.join(shots, `player-${name}-${look.toLowerCase()}${label}.png`)
        })
        await done?.()
      }
      await page.setViewportSize({ width: 1280, height: 800 })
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

  let run = await start({ BRIDGECAST_TAURI_BIN: bin })
  try {
    const { page } = run
    check((await engine(page)) === 'powerpoint', 'PowerPoint runs by default')
    check((await page.getByTestId('player-report').count()) === 0, 'no report while PowerPoint runs')
    await openSettings(page)
    check((await restart(page).count()) === 0, 'no restart line for the running choice')
    await choose(page, 'PowerPoint')
    check((await popup(page).count()) === 0, 'the running choice asks nothing')
    await closeSettings(page)
    await pictures(run, 'settings-powerpoint', settingsPart)
    await openSettings(page)
    await choose(page, 'Bridgecast player (beta)')
    await popup(page).waitFor()
    await popup(page).getByText('Restart to use the Bridgecast player?').waitFor()
    await says(page, OFF_AIR_TEXT)
    await page.waitForFunction(() => document.activeElement?.textContent === 'Later')
    check(true, 'a new choice opens the question, and Later has the focus')
    await later(page).click()
    await popup(page).waitFor({ state: 'detached' })
    await saved(page, 'bridgecast')
    await restart(page).waitFor()
    check(true, 'another choice asks for a restart')
    await choose(page, 'PowerPoint')
    await restart(page).waitFor({ state: 'detached' })
    await saved(page, 'powerpoint')
    check((await popup(page).count()) === 0, 'the restart line goes when the choice is set back')
    await choose(page, 'Bridgecast player (beta)')
    await popup(page).waitFor()
    await page.waitForFunction(() => document.activeElement?.textContent === 'Later')
    await page.keyboard.press('Escape')
    await popup(page).waitFor({ state: 'detached' })
    await restart(page).waitFor()
    check(true, 'Escape closes the question, Settings stays and the choice stays')
    await closeSettings(page)
    await pictures(run, 'settings-restart', settingsPart)
    await pictures(run, 'popup-off-air', popupPart)
    await takeAir(page)
    await pictures(run, 'popup-on-air', popupPart)
    await openSettings(page)
    await ask(page)
    await says(page, ON_AIR_TEXT)
    check(await restartNow(page).isEnabled(), 'on air the question warns and Restart now works')
    await offAir(page)
    await says(page, OFF_AIR_TEXT)
    await takeAir(page)
    await says(page, ON_AIR_TEXT)
    check(true, 'the question follows the show off and on air')
    await later(page).click()
    await popup(page).waitFor({ state: 'detached' })
    await refused(page)
    await ask(page)
    await restartForReal(run)
  } finally {
    await run.app.close()
    for (const pid of copies()) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'])
    await until('the restarted app to end', () => copies().length === 0)
    fs.rmSync(binDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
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
