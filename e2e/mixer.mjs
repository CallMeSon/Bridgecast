// E2E of the audio mixer tab: strips, faders, Master, zone meter, CLIP and the limiter path.
// Needs ffmpeg on PATH for the sound part (a generated tone clip); else it skips, exit 0.
// MIXER_SHOTS=<dir> also saves screenshots of the Audio tab (dark, light, narrow panel).
// Run: npm run test:e2e:mixer
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'
import { selectOption, waitForOption } from './select.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

const ffmpeg = (args) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' })
if (ffmpeg(['-version']).status !== 0) {
  console.log('skip - ffmpeg not found on PATH, mixer e2e not run')
  process.exit(0)
}

// A loud-enough tone: 100% peaks about -6 dBFS, 400% is over 0 dBFS before the limiter.
const media = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-mixer-media-'))
const tone = path.join(media, 'tone.mp4')
const src = ['-f', 'lavfi', '-i', 'testsrc=duration=90:size=320x180:rate=10']
const snd = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=90,volume=4']
let r = ffmpeg([...src, ...snd, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tone])
if (r.status !== 0) r = ffmpeg([...src, ...snd, '-c:v', 'mpeg4', '-c:a', 'aac', tone])
check(r.status === 0, `ffmpeg made tone.mp4 ${r.stderr ?? ''}`)

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-mixer-'))
const shots = process.env.MIXER_SHOTS
const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-mixer-dump-')),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_ENGINE_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
try {
  // Console warnings and errors of every window, to prove the limiter path logs nothing.
  const mixerLog = []
  const watch = (page) =>
    page.on('console', (m) => {
      if (m.type() === 'warning' || m.type() === 'error') mixerLog.push(m.text())
    })
  app.windows().forEach(watch)
  app.on('window', watch)
  const win = await app.firstWindow()
  await win.waitForSelector('.app')

  // --- Output on a simulated second display ---
  const p = (await app.getDisplays()).primaryDisplay
  const b = p.bounds
  await app.setFakeDisplays([
    {
      id: p.id,
      label: p.label || 'Display 1',
      width: b.width,
      height: b.height,
      primary: true,
      bounds: b
    },
    {
      id: 515151,
      label: 'E2E OUTPUT',
      width: 1920,
      height: 1080,
      primary: false,
      bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 }
    }
  ])
  const pop = win.locator('[data-testid=output-popover][data-popover=hdmi]')
  if (!(await pop.isVisible().catch(() => false))) await win.getByTestId('output-chip-hdmi').click()
  await pop.waitFor()
  const select = pop.getByLabel('Target display')
  await waitForOption(select, (o) => o.value === '515151')
  await selectOption(select, '515151')
  await pop.getByTestId('hdmi-switch').click()
  await win.locator('[data-testid=hdmi-status][data-tone=ok]').waitFor({ timeout: 15_000 })
  check(true, 'HDMI output on a simulated second display')

  // --- Event and decks: the tone clip, the video-folder deck, a PDF ---
  await win.click('.newbtn')
  await win.fill('[data-testid=new-event-name]', 'Mixer Event')
  await win.press('[data-testid=new-event-name]', 'Enter')
  await win.locator('[role=tab][aria-selected=true]', { hasText: 'Mixer Event' }).waitFor()
  // The tab is selected before the app has answered: wait until the session names the event.
  await win.waitForFunction(async () => (await window.api.getSession()).eventId)
  const importOne = async (file, name) => {
    await win.evaluate(
      async ([f, id]) => {
        const { eventId } = await window.api.getSession()
        await window.api.importDecks(eventId, [{ id, path: f }])
      },
      [file, `e2e-mixer-${name}-${Date.now()}`]
    )
    await win
      .locator('.deck:not(.busy):not(.err)', {
        has: win.locator('.name', { hasText: new RegExp(`^${name}$`) })
      })
      .waitFor({ timeout: 60_000 })
  }
  await importOne(tone, 'tone')
  await importOne(path.join(root, 'fixtures/video-deck'), 'video-deck')
  await win.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample-4x3.pdf'))
  await win.locator('.deck .meta', { hasText: '2 slides' }).waitFor({ timeout: 60_000 })
  const deckBtn = (name) =>
    win.locator('.deck:not(.busy):not(.err)', {
      has: win.locator('.name', { hasText: new RegExp(`^${name}$`) })
    })
  const listDecks = () =>
    win.evaluate(async () => {
      const { eventId } = await window.api.getSession()
      return window.api.listDecks(eventId)
    })
  const decks = await listDecks()
  const state = () => win.evaluate(async () => (await window.api.getSession()).state)
  const settings = () => win.evaluate(() => window.api.getSettings())
  const until = async (fn, what, timeout = 10_000) => {
    const end = Date.now() + timeout
    let v
    while (Date.now() < end) {
      v = await fn()
      if (v) return v
      await sleep(100)
    }
    throw new Error(`ASSERT: ${what}`)
  }

  // --- Tab, strips, shortcuts ---
  await win.getByRole('tab', { name: 'Audio' }).click()
  const mixer = win.getByTestId('audio-mixer')
  await mixer.waitFor()
  const strips = mixer.getByTestId('mixer-strip')
  check((await strips.count()) === decks.length, `one strip per deck (${decks.length})`)
  const ids = await strips.evaluateAll((els) => els.map((e) => e.dataset.stripDeck))
  check(
    JSON.stringify(ids) === JSON.stringify(decks.map((d) => d.id)),
    'strips follow the library order'
  )
  check((await mixer.getByTestId('mixer-master').count()) === 1, 'the Master strip is there')
  check((await mixer.getAttribute('data-no-shortcuts')) !== null, 'the mixer has data-no-shortcuts')
  const toneId = decks[0].id
  const toneStrip = strips.nth(0)
  const toneFader = toneStrip.getByTestId('mixer-deck-fader')
  const savedVolume = async (id) => (await listDecks()).find((d) => d.id === id)?.audio?.volume

  // No mixer interaction may change what is on the output.
  const program = async () => {
    const s = await state()
    return JSON.stringify({ deckId: s.shown?.deckId, index: s.shown?.index, take: s.take })
  }
  let onAir = await program()
  const kept = async (what) => {
    const now = await program()
    check(now === onAir, `${what} leaves the Program unchanged (${onAir} -> ${now})`)
  }

  // --- The thumb and its 4px focus ring stay clear of the number field at both ends ---
  const clearance = () =>
    win.evaluate(() =>
      [...document.querySelectorAll('.mfader')].map((row) => {
        const input = row.querySelector('input[type=range]')
        // React Aria: the input sits in a hidden box inside the thumb.
        const t = input.parentElement.parentElement.getBoundingClientRect()
        const n = row.querySelector('.level-num').getBoundingClientRect()
        const gap = Math.max(n.left - t.right, t.left - n.right, n.top - t.bottom, t.top - n.bottom)
        return Math.floor(gap) - 4
      })
    )
  for (const v of ['0', '400']) {
    await toneFader.fill(v)
    await sleep(300)
    const gaps = await clearance()
    check(Math.min(...gaps) >= 0, `fader thumb and ring stay clear of the field at ${v} (${gaps})`)
  }

  // --- A deck fader to 250 saves after the debounce; the field; the gear popover follows ---
  await toneFader.fill('250')
  await sleep(400)
  check((await savedVolume(toneId)) === 250, 'a fader at 250 saves audio.volume 250')
  const toneNum = toneStrip.getByTestId('mixer-deck-fader-num')
  // The field selects its text again one frame after a click: type only after that frame.
  const clickNum = async () => {
    await toneNum.click()
    await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))
  }
  check((await toneNum.inputValue()) === '250', 'field says 250')
  check((await toneStrip.locator('.mfader-db').innerText()).includes('+8 dB'), 'readout says +8 dB')
  await clickNum()
  check(
    await toneNum.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length),
    'clicking the fader number selects its text'
  )
  await win.keyboard.type('180')
  await win.keyboard.press('Enter')
  await sleep(400)
  check(
    (await savedVolume(toneId)) === 180 && (await toneNum.inputValue()) === '180',
    'Enter on the fader field applies 180'
  )
  check(
    await win.evaluate(() => document.activeElement?.dataset.testid !== 'mixer-deck-fader-num'),
    'focus leaves the fader field after Enter'
  )
  await clickNum()
  await win.keyboard.type('90')
  await win.keyboard.press('Escape')
  await sleep(400)
  check(
    (await savedVolume(toneId)) === 180 && (await toneNum.inputValue()) === '180',
    'Escape restores the fader level'
  )
  await clickNum()
  await win.keyboard.type('250')
  await win.keyboard.press('Enter')
  await sleep(400)
  check((await savedVolume(toneId)) === 250, 'typing 250 restores 250 for the gear check')
  await kept('a deck fader')
  // The gear on a strip that is not on air, then on the on-air strip: popover only.
  const gearCheck = async (i, volume, what) => {
    await strips.nth(i).getByTestId('mixer-deck-gear').click()
    const popover = win.getByTestId('deck-sound')
    await popover.waitFor()
    check((await popover.locator('input[type=range]').inputValue()) === volume, `${what}: popover`)
    await sleep(400)
    await kept(what)
    await win.keyboard.press('Escape')
    await popover.waitFor({ state: 'detached' })
  }
  const offAir = ids.findIndex((id) => id !== JSON.parse(onAir).deckId)
  await gearCheck(offAir, offAir === 0 ? '250' : '100', 'the gear of a non-air strip')
  await deckBtn('tone').click()
  await until(async () => (await state()).shown?.deckId === toneId, 'tone on air')
  onAir = await program()
  await gearCheck(0, '250', 'the gear of the ON AIR strip')
  check(
    (await win.getByRole('tab', { name: 'Audio' }).getAttribute('aria-selected')) === 'true',
    'the gear stays on the Audio tab'
  )

  // --- Double-click resets; PageUp stays in the fader ---
  await toneFader.locator('xpath=ancestor::*[@data-slot="slider-control"]').dblclick()
  await sleep(400)
  check((await savedVolume(toneId)) === 100, 'double-click resets the deck to 100')
  await kept('double-click')
  const before = await state()
  await toneFader.focus()
  await win.keyboard.press('PageUp')
  await sleep(400)
  const after = await state()
  check(
    before.index === after.index && before.deckId === after.deckId,
    'PageUp in a fader does not step the Program'
  )
  check((await savedVolume(toneId)) === 110, 'PageUp raises the deck by 10')
  for (const key of ['ArrowUp', 'ArrowDown', 'PageDown', 'Home', 'End']) {
    await win.keyboard.press(key)
  }
  await sleep(400)
  await kept('keys in a fader')
  await toneFader.locator('xpath=ancestor::*[@data-slot="slider-control"]').dblclick()
  await sleep(400)

  // --- Master ---
  const master = mixer.getByTestId('mixer-master-fader')
  check((await master.getAttribute('max')) === '100', 'the Master fader tops at 100')
  await master.fill('60')
  await sleep(500)
  check((await settings()).audio.masterVolume === 60, 'Master at 60 saves masterVolume 60')
  await kept('the Master fader')
  await master.fill('100')
  await sleep(500)

  // --- Mute: strip, and transport vs Master share state ---
  await toneStrip.getByTestId('mixer-deck-mute').click()
  await sleep(400)
  check((await listDecks())[0].audio.muted === true, 'the strip mute saves muted true')
  await toneStrip.getByTestId('mixer-deck-mute').click()
  await sleep(400)
  // The bar shows the Mute button inline only when it is wide enough (else it sits in a popover).
  await app.setWindowSize('operator', 1920, 1000)
  await sleep(800)
  const transportMute = win.getByTestId('transport-mute')
  await mixer.getByTestId('mixer-mute').click()
  await until(
    async () => (await transportMute.getAttribute('aria-pressed')) === 'true',
    'transport Mute follows the mixer'
  )
  await transportMute.click()
  await until(
    async () => (await mixer.getByTestId('mixer-mute').getAttribute('aria-pressed')) === 'false',
    'the mixer Mute follows the transport'
  )
  check(true, 'transport Mute and Master Mute share state')
  await kept('strip and Master mute')

  // --- ON AIR moves; the Master meter hears the tone at 100% without a clip ---
  const tag = (i) => strips.nth(i).getByTestId('mixer-onair')
  await deckBtn('video-deck').click()
  await until(async () => (await tag(1).innerText()) === 'ON AIR', 'video-deck strip ON AIR')
  check((await tag(0).innerText()) !== 'ON AIR', 'only the on-air strip says ON AIR')
  await deckBtn('tone').click()
  await until(async () => (await tag(0).innerText()) === 'ON AIR', 'tone strip ON AIR')
  check((await tag(1).innerText()) !== 'ON AIR', 'taking another deck moves ON AIR')
  const meter = mixer.getByTestId('mixer-master').getByTestId('zone-meter')
  await until(
    async () => (await meter.getAttribute('data-zone')) !== 'noise',
    'meter hears the tone',
    15_000
  )
  await sleep(1500)
  check((await meter.getAttribute('data-clip')) === 'false', 'no CLIP at 100%')
  check((await meter.getAttribute('data-zone')) !== 'noise', 'the meter left the noise zone')

  if (shots) {
    fs.mkdirSync(shots, { recursive: true })
    const panel = mixer
    await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await sleep(300)
    await panel.screenshot({ path: path.join(shots, 'audio-dark.png') })
    await win.screenshot({ path: path.join(shots, 'window-dark.png') })
    await win.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await sleep(300)
    await panel.screenshot({ path: path.join(shots, 'audio-light.png') })
    // Target (yellow) and low (green) zones, light theme still on.
    for (const [v, name] of [
      [25, 'target'],
      [5, 'low']
    ]) {
      await toneFader.fill(String(v))
      await sleep(1200)
      await mixer.screenshot({ path: path.join(shots, `audio-light-${name}.png`) })
      console.log(name, await meter.getAttribute('data-zone'))
    }
    await toneFader.fill('100')
    await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  }

  const buttonTops = await strips
    .getByTestId('mixer-deck-gear')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
  check(new Set(buttonTops).size === 1, `strip buttons share one height (${buttonTops})`)

  // --- 400% clips, latches until clicked; a deck change clears it ---
  await toneFader.fill('400')
  await until(
    async () => (await meter.getAttribute('data-clip')) === 'true',
    'CLIP lights at 400%',
    15_000
  )
  if (shots) {
    await sleep(300)
    await mixer.screenshot({ path: path.join(shots, 'audio-clip-dark.png') })
    await win.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await sleep(300)
    await mixer.screenshot({ path: path.join(shots, 'audio-clip-light.png') })
    await win.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  }
  await toneFader.fill('100')
  await sleep(1800)
  check((await meter.getAttribute('data-clip')) === 'true', 'CLIP stays lit until clicked')
  onAir = await program()
  await mixer.getByTestId('mixer-clip').click()
  await sleep(600)
  check((await meter.getAttribute('data-clip')) === 'false', 'clicking CLIP clears it')
  await kept('the CLIP click')
  await toneFader.fill('400')
  await until(
    async () => (await meter.getAttribute('data-clip')) === 'true',
    'CLIP lights again',
    15_000
  )
  await deckBtn('sample-4x3').click()
  await until(
    async () => (await meter.getAttribute('data-clip')) === 'false',
    'a deck change clears CLIP'
  )
  check(true, 'changing the on-air deck clears CLIP')
  await toneFader.locator('xpath=ancestor::*[@data-slot="slider-control"]').dblclick()
  await sleep(400)

  // --- Narrow panel: nothing clipped sideways ---
  if (shots) {
    // Narrow the Audio panel to 280px with the sash on its left edge.
    const at = await win.evaluate(() => {
      const group = document
        .querySelector('[data-tab-panel-id=audio]')
        .closest('.dv-groupview')
        .getBoundingClientRect()
      const s = [...document.querySelectorAll('.dv-sash')]
        .map((e) => e.getBoundingClientRect())
        .find((r) => r.height > r.width && Math.abs(r.x + r.width / 2 - group.left) <= 6)
      return { x: s.x + s.width / 2, y: group.top + 100, width: group.width }
    })
    await win.mouse.move(at.x, at.y)
    await win.mouse.down()
    await win.mouse.move(at.x + at.width - 280, at.y, { steps: 5 })
    await win.mouse.up()
    await sleep(300)
    await mixer.screenshot({ path: path.join(shots, 'audio-narrow.png') })
  }

  const bad = mixerLog.filter((m) => /audio|limiter|worklet/i.test(m))
  check(bad.length === 0, `no audio warnings or errors logged (${bad.join(' | ')})`)
  console.log('PASS')
} finally {
  await app.close().catch(() => {})
  fs.rmSync(media, { recursive: true, force: true })
  fs.rmSync(userData, { recursive: true, force: true })
}
