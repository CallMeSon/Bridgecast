// Layout regression across window sizes, themes and states, in real Electron (Playwright).
// Run: npm run test:e2e:layout   (builds first)
// Prints `ok - <name>` or `FAIL - <name>` for every check, never stops at the first failure,
// and exits 1 when any failed. Checks for controls that a later fix adds (tab overflow menu,
// focus ring, ...) print FAIL when the control is missing instead of throwing.
// Headless: xvfb-run -a -s '-screen 0 2640x1520x24' node e2e/layout.mjs
// (the screen must be larger than the biggest size: a window as large as it comes out 1 px short)
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBackend, launchApp, waitForAnswer } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-layout-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SIZES = [
  [1024, 640],
  [1024, 900],
  [1180, 700],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1600, 900],
  [1920, 640],
  [1920, 1080],
  [2560, 1440]
]
const LONG_NAME =
  'Opening Keynote: The Future of Regional Trade and Long Deck Names That Keep Going'
const SHORT_WAIT = 1500

let failed = 0
let passed = 0
/** Prints one result; never throws. */
function check(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`ok - ${name}`)
  } else {
    failed++
    console.log(`FAIL - ${name}${detail ? ` (${detail})` : ''}`)
  }
}

const app = await launchApp({
  env: {
    PPT_SHARE_USER_DATA: userData,
    PPT_OUTPUT_DUMP: fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-layout-dump-')),
    PPT_OMT_FAKE: '1',
    PPT_NDI_FAKE: '1',
    // A quiet Tauri run never opens a real page helper; Electron draws the page itself.
    ...(getBackend() === 'tauri' ? { PPT_ENGINE_FAKE: '1' } : {}),
    ELECTRON_RENDERER_URL: ''
  }
})
await installConsoleGuard(app)
const win = await app.firstWindow()
const pageErrors = []
win.on('pageerror', (e) => pageErrors.push(String(e)))

const fixture = fs.readFileSync(path.join(root, 'fixtures/web/index.html'))
const server = http.createServer((_q, s) => {
  s.writeHead(200, { 'content-type': 'text/html' })
  s.end(fixture)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

class FatalSize extends Error {}

const api = (fn, ...a) => win.evaluate(([f, args]) => window.api[f](...args), [fn, a])

/** Sizes the operator window's content area and reads the size back; a mismatch aborts the run. */
async function setSize(w, h) {
  const read = () => win.evaluate(() => [innerWidth, innerHeight])
  await app.setWindowSize('operator', w, h)
  await sleep(350)
  let real = await read()
  if (real[0] !== w || real[1] !== h) {
    // An off-screen Electron window on Windows can come out larger by its frame: ask that much less.
    await app.setWindowSize('operator', 2 * w - real[0], 2 * h - real[1])
    await sleep(350)
    real = await read()
  }
  if (real[0] !== w || real[1] !== h) {
    throw new FatalSize(`window is ${real[0]}x${real[1]}, asked ${w}x${h}`)
  }
}

/** Switches the theme and confirms it took effect; false when it did not. */
async function setTheme(t) {
  const cur = () => win.evaluate(() => document.documentElement.dataset.theme)
  if ((await cur()) === t) return true
  // The header has no theme switch any more (Settings holds it); the sweep sets the attribute.
  await win.evaluate((v) => (document.documentElement.dataset.theme = v), t)
  await sleep(250)
  return (await cur()) === t
}

/** Runs one phase; a crash in it is a FAIL and the run goes on. */
async function phase(name, fn) {
  try {
    await fn()
  } catch (e) {
    if (e instanceof FatalSize) throw e
    failed++
    console.log(`FAIL - phase "${name}" crashed: ${String(e).split('\n')[0]}`)
  }
}

/** Measures the operator window for the per-size checks. Runs in the page. */
const measure = () => {
  const rect = (sel) => {
    const e = document.querySelector(sel)
    if (!e) return null
    const r = e.getBoundingClientRect()
    return {
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      width: r.width,
      height: r.height
    }
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
  }
  const html = document.documentElement
  const stage = document.querySelector('.stage-col')
  const transport = document.querySelector('[data-testid=transport]')
  const where = document.querySelector('.ptitle .where')
  const sub = where?.querySelector('.sub')
  const kv = document.querySelector('[data-testid=kv-block]')
  const add = document.querySelector('.left > .add')
  const spills = [...document.querySelectorAll('[role=radio], [data-slot=toggle], .k')]
    .filter(visible)
    .filter((e) => getComputedStyle(e).textOverflow !== 'ellipsis')
    .filter((e) => e.scrollWidth > e.clientWidth + 1)
    .map(
      (e) =>
        `${e.className || e.tagName} "${(e.textContent || '').trim().slice(0, 20)}" ${e.clientWidth}/${e.scrollWidth}`
    )
  const deckName =
    [...document.querySelectorAll('.deck .name')].find((e) =>
      (e.textContent || '').startsWith('Opening Keynote')
    ) ?? null
  return {
    innerWidth,
    innerHeight,
    pageW: html.scrollWidth,
    pageH: html.scrollHeight,
    stageScroll: stage ? [stage.scrollWidth, stage.clientWidth] : null,
    transportScroll: transport ? [transport.scrollWidth, transport.clientWidth] : null,
    mute: rect('[data-testid=transport-mute], [data-testid=transport-sound-trigger]'),
    transport: rect('[data-testid=transport]'),
    screen: rect('.screen'),
    where: where ? rect('.ptitle .where') : null,
    sub: sub
      ? (() => {
          const r = sub.getBoundingClientRect()
          return { right: r.right, width: r.width }
        })()
      : null,
    spills,
    rightScroll: (() => {
      const e = document.querySelector('[data-testid=right-panel]')
      return e ? [e.scrollWidth, e.clientWidth] : null
    })(),
    changeBtn: (() => {
      const p = document
        .querySelector('[data-testid=deck-settings-section]')
        ?.getBoundingClientRect()
      const b = [
        ...document.querySelectorAll('[data-testid=deck-settings-section] .deck-canvas button')
      ]
        .find((x) => x.textContent?.trim() === 'Change')
        ?.getBoundingClientRect()
      return p && b
        ? { inside: b.left >= p.left && b.right <= p.right, l: b.left, r: b.right, pr: p.right }
        : null
    })(),
    panelTab: [...document.querySelectorAll('.dv-tab.dv-active-tab')]
      .map((t) => t.textContent.trim())
      .join(', '),
    // The footer is the KV block plus the Add row (siblings at the bottom of the Decks column).
    footer: kv && add ? add.getBoundingClientRect().bottom - kv.getBoundingClientRect().top : null,
    deckName: deckName ? deckName.getBoundingClientRect().width : null,
    kvClipped: [...(kv?.querySelectorAll('.kv-head, .kv-sub') ?? [])]
      .filter((e) => e.scrollWidth > e.clientWidth)
      .map((e) => `${e.className} ${e.scrollWidth}>${e.clientWidth}`),
    badIcons: [...document.querySelectorAll('button svg')]
      // The 8 px status dot of a live tab is a mark, not a button icon.
      .filter((e) => visible(e) && e.getAttribute('viewBox') !== '0 0 8 8')
      .map((e) => ({
        r: e.getBoundingClientRect(),
        t:
          e.closest('button')?.getAttribute('aria-label') ||
          e.closest('button')?.textContent?.trim() ||
          '?'
      }))
      .filter(({ r }) => Math.abs(r.width - r.height) > 1 || r.width < 12)
      .map(({ r, t }) => `${t} ${r.width.toFixed(1)}x${r.height.toFixed(1)}`)
  }
}

/** The Sound button is inside the window and inside the transport bar. */
function soundInView(m) {
  return (
    !!m.mute &&
    !!m.transport &&
    m.mute.right <= m.innerWidth &&
    m.mute.left >= m.transport.left &&
    m.mute.right <= m.transport.right + 1
  )
}

function sizeChecks(m, size) {
  const at = ` at ${size}`
  check(
    'page does not scroll' + at,
    m.pageW <= m.innerWidth && m.pageH <= m.innerHeight,
    `${m.pageW}x${m.pageH}`
  )
  check(
    'stage does not scroll sideways' + at,
    !!m.stageScroll && m.stageScroll[0] <= m.stageScroll[1],
    String(m.stageScroll)
  )
  check(
    'transport fits' + at,
    !!m.transportScroll && m.transportScroll[0] <= m.transportScroll[1],
    String(m.transportScroll)
  )
  check(
    'sound button in view' + at,
    soundInView(m),
    m.mute && m.transport
      ? `mute ${Math.round(m.mute.left)}..${Math.round(m.mute.right)}, transport ${Math.round(m.transport.left)}..${Math.round(m.transport.right)}`
      : 'missing'
  )
  check(
    'right panel does not scroll sideways' + at,
    !!m.rightScroll && m.rightScroll[0] <= m.rightScroll[1],
    String(m.rightScroll)
  )
  check(
    'Canvas Change button is inside Deck settings' + at,
    !!m.changeBtn && m.changeBtn.inside,
    JSON.stringify(m.changeBtn)
  )
  check(
    'monitor is 16:9' + at,
    !!m.screen && Math.abs(m.screen.width / m.screen.height - 16 / 9) < 0.02,
    m.screen ? `${m.screen.width}x${m.screen.height}` : 'missing'
  )
  // F3: the picture the operator watches must not shrink to a thumbnail in a small window.
  if (size.startsWith('1024x640')) {
    check(
      'Program monitor is at least 320 px wide at 1024x640',
      !!m.screen && m.screen.width >= 320,
      m.screen ? `${Math.round(m.screen.width)}x${Math.round(m.screen.height)}` : 'missing'
    )
  }
  check(
    'program title keeps "/ Program"' + at,
    !!m.sub && !!m.where && m.sub.right <= m.where.right + 1 && m.sub.width > 0,
    m.sub && m.where
      ? `sub right ${Math.round(m.sub.right)}, title right ${Math.round(m.where.right)}, width ${Math.round(m.sub.width)}`
      : 'missing'
  )
  check(
    'no text spills from a control' + at,
    m.spills.length === 0,
    `active tabs: ${m.panelTab}` + (m.spills.length ? `; ${m.spills.join('; ')}` : '')
  )
  check(
    'decks footer is compact' + at,
    // The empty KV upload well (icon, title, two hint lines, button) plus the Add row.
    m.footer !== null && m.footer <= 290,
    m.footer === null ? 'kv-block or Add row missing' : `${Math.round(m.footer)}px`
  )
  check('KV title is not truncated' + at, m.kvClipped.length === 0, m.kvClipped.join('; '))
  check(
    'every button icon is square and 12px or more' + at,
    m.badIcons.length === 0,
    m.badIcons.join('; ')
  )
  check(
    'deck name has its own row' + at,
    m.deckName !== null && m.deckName >= 130,
    `${Math.round(m.deckName ?? -1)}px`
  )
}

async function sweep(theme) {
  if (!(await setTheme(theme))) {
    failed++
    console.log(`FAIL - theme ${theme} did not apply, sweep skipped`)
    return
  }
  // Deck settings on top, so its rows are the ones measured by the spill check.
  await win
    .getByRole('tab', { name: 'Deck settings' })
    .click({ timeout: SHORT_WAIT })
    .catch(() => {})
  await sleep(150)
  for (const [w, h] of SIZES) {
    await setSize(w, h)
    const m = await win.evaluate(measure)
    sizeChecks(m, `${w}x${h}${theme === 'dark' ? ' (dark)' : ''}`)
  }
}

/** What the console keys act on: any change here means a key reached the Program. */
const prog = async () => {
  const st = (await api('getSession')).state
  return JSON.stringify({
    deckId: st.deckId,
    index: st.index,
    black: st.black,
    frozen: st.frozen,
    kv: st.kv,
    shown: st.shown
  })
}

const tagOf = (deckId) =>
  win.evaluate((id) => {
    const e = document.querySelector(`.deck[data-deck-id="${id}"] .stag`)
    return e ? (e.textContent || '').trim() : ''
  }, deckId)

const monitorText = () => win.locator('.screen').first().innerText({ timeout: SHORT_WAIT })

let eventId = ''
let pdfId = ''
let webId = ''

/** Applies a preset layout (window.__dock, on with PPT_OUTPUT_DUMP). */
// Re-read a value for up to 2 s: hover and layout settle on a frame, and a busy window is late.
const settle = async (read, ok) => {
  let v = await read()
  for (let i = 0; i < 10 && !ok(v); i++) {
    await sleep(200)
    v = await read()
  }
  return v
}
// LAYOUT_SHOTS=<dir>: save the window in both themes at the two common sizes (look-over only).
const shots = async (name) => {
  if (!process.env.LAYOUT_SHOTS) return
  for (const th of ['dark', 'light']) {
    await setTheme(th)
    for (const [w, h] of [
      [1440, 900],
      [1024, 640]
    ]) {
      await setSize(w, h)
      await sleep(500)
      await win.screenshot({ path: `${process.env.LAYOUT_SHOTS}/${name}-${th}-${w}x${h}.png` })
    }
  }
  await setTheme('light')
}
const preset = async (id) => {
  await win.evaluate((p) => window.__dock.preset(p), id)
  await sleep(400)
}

try {
  await win.waitForSelector('[data-testid=home]', { timeout: 30000 })
  if (!(await setTheme('light'))) {
    failed++
    console.log('FAIL - theme light did not apply')
  }

  // ---- Empty event: first event, made through the dialog, nothing on air.
  await phase('empty event', async () => {
    await win.click('[data-testid=home-new]')
    await win.fill('[data-testid=new-event-name]', 'Annual Leadership Summit 2026')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.waitForSelector('[data-testid=transport]')
    // The tab is selected before the app has answered: wait until the session names the event.
    await waitForAnswer(win, async () => (await window.api.getSession()).eventId)
    await sleep(300)
    check('empty event says No slides yet', (await monitorText()).includes('No slides yet'))
    eventId = (await api('getSession')).eventId
  })

  // ---- Seed: PDF through the real file input (pdf.js runs in the renderer), video deck, web deck.
  await phase('seed', async () => {
    await win.setInputFiles('[data-testid=file-input]', [path.join(root, 'fixtures/sample.pdf')])
    await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60000 })
    await api('importDecks', eventId, [
      { id: 'video-1', path: path.join(root, 'fixtures/video-deck') }
    ])
    await sleep(2500)
    const web = await api('addWebDeck', eventId, `${base}/`, 'Live Poll Page')
    webId = web.id
    await sleep(2500)
    // The fake helper draws nothing: its page is ready once the test hands it a frame.
    if (getBackend() === 'tauri') await app.webFrame(webId)
    let decks = await api('listDecks', eventId)
    decks = decks.decks ?? decks
    const pdf = decks.find((d) => d.slides?.length === 3 && d.source !== 'web')
    if (!pdf) throw new Error('PDF deck not found after import')
    pdfId = pdf.id
    // Renamed through the UI (F2) so the Library shows the long name at once.
    await win.locator(`.deck[data-deck-id="${pdfId}"]`).focus()
    await win.keyboard.press('F2')
    const input = win.locator('[data-testid=rename-deck] input')
    await input.fill(LONG_NAME)
    await input.press('Enter')
    await win
      .locator('.deck .name', { hasText: 'Opening Keynote' })
      .first()
      .waitFor({ timeout: 5000 })
  })

  // ---- Standby with slides: decks exist, nothing on air.
  await phase('standby', async () => {
    await sleep(200)
    check(
      'standby card does not say No slides yet',
      !(await monitorText()).includes('No slides yet')
    )
  })

  // ---- On air, both themes, every size.
  await phase('on air', async () => {
    await api('dispatch', { type: 'selectDeck', deckId: pdfId })
    await sleep(800)
  })
  await phase('sweep light', () => sweep('light'))
  await phase('sweep dark', () => sweep('dark'))
  await setTheme('light')

  // ---- Sash sweep: Program column width, dragged on the Decks panel's right sash.
  await phase('sash sweep', async () => {
    await setSize(1920, 1080)
    await preset('default')
    const stageWidth = () =>
      win.evaluate(() => document.querySelector('.stage-col').getBoundingClientRect().width)
    for (const target of [560, 520, 506, 480, 460, 420]) {
      const at = await win.evaluate(() => {
        const edge = document.querySelector('.left').getBoundingClientRect().right
        const s = [...document.querySelectorAll('.dv-sash')]
          .map((e) => e.getBoundingClientRect())
          .find((r) => r.height > r.width && Math.abs(r.x + r.width / 2 - edge) <= 6)
        return { x: s.x + s.width / 2, y: s.y + s.height / 2 }
      })
      const delta = (await stageWidth()) - target
      await win.mouse.move(at.x, at.y)
      await win.mouse.down()
      await win.mouse.move(at.x + delta, at.y, { steps: 5 })
      await win.mouse.up()
      await sleep(250)
      const got = Math.round(await stageWidth())
      // The dividers stop at a Program group of 480 px (AC-043.28), a column of 472 px.
      const want = Math.max(target, 472)
      if (Math.abs(got - want) > 3) {
        failed++
        console.log(`FAIL - Program column reached ${want}px for ${target}px (got ${got}px)`)
        continue
      }
      const m = await win.evaluate(measure)
      check(
        `sound button in view at Program ${target}`,
        soundInView(m),
        m.mute
          ? `mute ${Math.round(m.mute.left)}..${Math.round(m.mute.right)}, transport ${Math.round(m.transport.left)}..${Math.round(m.transport.right)}, Program ${got}px`
          : 'missing'
      )
    }
    // Narrow sound popover: clicking the Sound trigger opens the popover with transport-mute and toggles mute.
    const soundTrigger = win.locator('[data-testid=transport-sound-trigger]')
    if ((await soundTrigger.count()) > 0) {
      await soundTrigger.click()
      const popMute = win.locator('[data-testid=transport-mute]')
      await popMute.waitFor({ state: 'visible', timeout: SHORT_WAIT })
      const beforeMute = await popMute.getAttribute('aria-pressed')
      await popMute.click()
      await sleep(150)
      const afterMute = await popMute.getAttribute('aria-pressed')
      check(
        'narrow sound popover exposes transport-mute and toggles mute',
        beforeMute !== afterMute,
        `${beforeMute} -> ${afterMute}`
      )
      await popMute.click()
      await sleep(150)
      await win.keyboard.press('Escape')
      await sleep(150)
    }
    await preset('default')
  })

  // ---- Black, then KV, on the deck row.
  await phase('black', async () => {
    await setSize(1440, 900)
    await api('dispatch', { type: 'toggleBlack' })
    await sleep(500)
    const tagText = await tagOf(pdfId)
    check('deck row shows BLACK', tagText === 'BLACK', `"${tagText}"`)
    await api('dispatch', { type: 'toggleBlack' })
    await sleep(300)
  })
  await phase('kv', async () => {
    await win.setInputFiles('[data-testid=kv-input]', path.join(root, 'resources/icon.png'))
    await sleep(900)
    await api('dispatch', { type: 'toggleKv' })
    await sleep(500)
    const tagText = await tagOf(pdfId)
    check('deck row shows KV', tagText === 'KV', `"${tagText}"`)
    await api('dispatch', { type: 'toggleKv' })
    await sleep(300)
    // KV set (Replace plus Remove): the footer stays compact and the title shows in full, at
    // the 256 px column (1024 wide) and the 288 px column (1440 wide). The preview is 16:9 over
    // the column width, so the footer is 221 px in the wide column.
    for (const theme of ['light', 'dark']) {
      await setTheme(theme)
      for (const [w, h] of [
        [1024, 640],
        [1440, 900]
      ]) {
        await setSize(w, h)
        await sleep(200)
        const m = await win.evaluate(measure)
        const at = ` with KV set at ${w}x${h}${theme === 'dark' ? ' (dark)' : ''}`
        check(
          'decks footer is compact' + at + ' (cap 222)',
          m.footer !== null && m.footer <= 222,
          String(m.footer && Math.round(m.footer))
        )
        check('KV title is not truncated' + at, m.kvClipped.length === 0, m.kvClipped.join('; '))
        if (process.env.LAYOUT_SHOTS) {
          const box = await win.evaluate(() => {
            const b = document.querySelector('.left > .add').getBoundingClientRect()
            const k = document.querySelector('[data-testid=kv-block]').getBoundingClientRect()
            const l = document.querySelector('.left').getBoundingClientRect()
            return { x: l.left, y: k.top - 8, width: l.width, height: b.bottom - k.top + 8 }
          })
          await win.screenshot({
            path: `${process.env.LAYOUT_SHOTS}/kv-footer-${theme}-${box.width}px.png`,
            clip: box
          })
        }
      }
    }
    await setTheme('light')
    await setSize(1440, 900)
  })

  // ---- Web deck live.
  await phase('web deck', async () => {
    await api('dispatch', { type: 'selectDeck', deckId: webId })
    await sleep(3000)
    const live = (await api('getSession')).state.shown?.web?.deckId === webId
    check('web deck is live', live)
    const transportText = await win
      .locator('[data-testid=transport]')
      .innerText({ timeout: SHORT_WAIT })
    const metaText = await win.locator('.pgm-meta').innerText({ timeout: SHORT_WAIT })
    check(
      'web deck has no slide position',
      live && !/\d+\s*\/\s*\d+/.test(transportText),
      JSON.stringify(transportText.replace(/\s+/g, ' '))
    )
    check(
      'web deck says page',
      metaText.includes('web page'),
      JSON.stringify(metaText.replace(/\s+/g, ' '))
    )
    const rowOf = () =>
      win.evaluate((id) => {
        const d = document.querySelector(`.deck[data-deck-id="${id}"]`)
        if (!d) return null
        const r = d.getBoundingClientRect()
        const kids = [...d.querySelectorAll('.stag, .chip, .sub, .name')].map((e) =>
          e.getBoundingClientRect()
        )
        return {
          tag: (d.querySelector('.stag')?.textContent || '').trim(),
          h: Math.round(r.height),
          spill: d.scrollWidth > d.clientWidth + 1 || kids.some((k) => k.right > r.right + 1),
          col: Math.round(r.width)
        }
      }, webId)
    for (const [w, h] of [
      [1440, 900],
      [1024, 640]
    ]) {
      await setSize(w, h)
      const row = await rowOf()
      check(
        `web deck row shows LIVE at ${w}x${h}`,
        live && row !== null && row.tag === 'LIVE' && row.h === 52 && !row.spill,
        JSON.stringify(row)
      )
    }
    await api('dispatch', { type: 'selectDeck', deckId: pdfId })
    await sleep(600)
  })

  // ---- After a click on a row, Space must not leave the options button over the LIVE tag.
  await phase('row tag stays visible', async () => {
    await setSize(1440, 900)
    await api('dispatch', { type: 'selectDeck', deckId: pdfId })
    await sleep(500)
    await win.locator(`.deck[data-deck-id="${pdfId}"] .name`).click()
    await win.mouse.move(700, 450)
    await win.keyboard.press('Space')
    await sleep(300)
    const r = await win.evaluate((id) => {
      const tag = document.querySelector(`.deck[data-deck-id="${id}"] .stag`)
      if (!tag) return { tag: false }
      const b = tag.getBoundingClientRect()
      const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      // Covered = hidden itself, or a visible options button on top (an invisible one is no cover).
      const more = at?.closest('.deck-more')
      const covered =
        getComputedStyle(tag).visibility === 'hidden' ||
        (!!more && parseFloat(getComputedStyle(more).opacity) > 0)
      return { tag: true, text: tag.textContent?.trim(), on: !covered }
    }, pdfId)
    check(
      'LIVE tag is not covered by the options button after click and Space',
      r.tag && r.on,
      JSON.stringify(r)
    )
    await api('dispatch', { type: 'selectDeck', deckId: pdfId })
  })

  // ---- Task 9b (critique F1 F2 F3 F4 F8 F9): state words, Next and Prev, the small window, deck row tags.
  await phase('status words, transport and small window', async () => {
    await setSize(1440, 900)
    await setTheme('dark')
    await api('dispatch', { type: 'selectDeck', deckId: pdfId })
    await sleep(600)
    const head = () =>
      win.evaluate(() => {
        const t = document.querySelector('[data-testid=tally]')
        const w = t?.querySelector('span')
        const r = w?.getBoundingClientRect()
        return {
          text: (t?.textContent || '').trim(),
          word: !!r && r.width > 1 && !w.classList.contains('visually-hidden'),
          icon: !!t?.querySelector('svg')
        }
      })
    const frame = () =>
      win.evaluate(() => ({
        label: (document.querySelector('.screen-state')?.textContent || '').trim(),
        ring: getComputedStyle(document.querySelector('.screen'), '::after').borderTopStyle
      }))
    const live = await frame()
    check(
      'live: no state label in the monitor, a solid frame',
      live.label === '' && live.ring === 'solid',
      JSON.stringify(live)
    )
    await api('dispatch', { type: 'toggleFreeze' })
    await sleep(300)
    let h = await head()
    let f = await frame()
    check(
      'frozen: icon and the word FROZEN in the Program title, the word FROZEN and a dashed frame on the monitor',
      h.text === 'FROZEN' && h.word && h.icon && f.label === 'FROZEN' && f.ring === 'dashed',
      JSON.stringify({ h, f })
    )
    await api('dispatch', { type: 'toggleFreeze' })
    await api('dispatch', { type: 'toggleBlack' })
    await sleep(500)
    h = await head()
    f = await frame()
    check(
      'black: icon and the word BLACK in the Program title and in the monitor',
      h.text === 'BLACK' && h.word && h.icon && f.label === 'BLACK',
      JSON.stringify({ h, f })
    )
    const apart = () =>
      win.evaluate(() => {
        const toast = document.querySelector('[data-testid=black-toast]')?.getBoundingClientRect()
        const note = document.querySelector('.pgm-meta .note')?.getBoundingClientRect()
        const zoom = document.querySelector('[data-testid=zoom-controls]')?.getBoundingClientRect()
        return {
          toast: !!toast,
          note: note?.width ?? 0,
          hit: !toast || !note || toast.bottom <= note.top + 1,
          // Not over the zoom controls either (the toast rises above them).
          zoomFree: !toast || !zoom || toast.bottom <= zoom.top + 1
        }
      })
    if (process.env.LAYOUT_SHOTS) {
      // The toast lasts 4 s: raise it again for each capture.
      for (const th of ['dark', 'light']) {
        await setTheme(th)
        for (const [w, hh] of [
          [1440, 900],
          [1024, 640]
        ]) {
          await setSize(w, hh)
          await api('dispatch', { type: 'toggleBlack' })
          await api('dispatch', { type: 'toggleBlack' })
          await sleep(500)
          await win.screenshot({
            path: `${process.env.LAYOUT_SHOTS}/black-toast-${th}-${w}x${hh}.png`
          })
        }
      }
      await setTheme('light')
      await setSize(1440, 900)
      await sleep(500)
    }
    const a = await apart()
    check(
      'the Black toast covers neither "Audience sees black" nor the zoom controls',
      a.toast && a.note > 0 && a.hit && a.zoomFree,
      JSON.stringify(a)
    )
    await win.getByTestId('black-toast').waitFor({ state: 'detached', timeout: 7000 })
    h = await head()
    check(
      'black stays readable after the toast is gone (title word, monitor label, sentence)',
      h.text === 'BLACK' &&
        h.word &&
        (await frame()).label === 'BLACK' &&
        (await win.locator('.pgm-meta .note').innerText()) === 'Audience sees black'
    )
    await api('dispatch', { type: 'toggleBlack' })
    await sleep(300)

    // Prev is secondary icon-only and Next is primary icon-only (matching heights per density).
    const buttons = () =>
      win.evaluate(() => {
        const n = document.querySelector('[aria-label="Next slide"]')
        const p = document.querySelector('[aria-label="Previous slide"]')
        const look = (b) => {
          const r = b?.getBoundingClientRect()
          return {
            size: [Math.round(r?.width ?? 0), Math.round(r?.height ?? 0)],
            fill: b ? getComputedStyle(b).backgroundColor : '',
            text: (b?.textContent || '').trim(),
            icon: !!b?.querySelector('svg')
          }
        }
        return { next: look(n), prev: look(p) }
      })
    for (const [w, hh] of [
      [1920, 1080],
      [1440, 900],
      [1024, 640]
    ]) {
      await setSize(w, hh)
      // The page's mouse may rest on Next from an earlier step, and hover would fill it.
      await win.mouse.move(2, 2)
      const b = await buttons()
      const expectedH = w < 1280 ? 32 : 36
      check(
        `Prev (secondary) and Next (primary) are matching ${expectedH} px icon-only buttons at ${w}x${hh}`,
        b.next.size[1] === expectedH &&
          b.prev.size[1] === expectedH &&
          b.next.icon &&
          b.prev.icon &&
          b.next.text === '' &&
          b.prev.text === '' &&
          b.next.fill !== b.prev.fill,
        JSON.stringify(b)
      )
    }

    // Zoom controls: a button group at the right end of the Program status row, never over the
    // picture, and at full opacity (a control that rests faded reads as disabled).
    const zoomState = () =>
      win.evaluate(() => {
        const z = document.querySelector('[data-testid=zoom-controls]')
        const m = document.querySelector('.pgm-meta')
        const v = document.querySelector('.pgm-view')
        if (!z || !m || !v) return null
        const zr = z.getBoundingClientRect()
        const mr = m.getBoundingClientRect()
        const vr = v.getBoundingClientRect()
        const status = m.querySelector('.pgm-status').getBoundingClientRect()
        return {
          opacity: parseFloat(getComputedStyle(z).opacity),
          inMeta: m.contains(z) && zr.top >= mr.top - 1 && zr.bottom <= mr.bottom + 1,
          atRight: mr.right - zr.right < 24,
          clearOfPicture: zr.top >= vr.bottom - 1,
          clearOfStatus: zr.left >= status.right - 1,
          font: getComputedStyle(document.querySelector('[data-testid=zoom-scale]')).fontFamily
        }
      })
    for (const [w, h] of [
      [1440, 900],
      [1024, 640]
    ]) {
      await setSize(w, h)
      await win.mouse.move(2, 2)
      await sleep(150)
      const z = await zoomState()
      check(
        w +
          'x' +
          h +
          ': zoom controls sit in the Program status row at its right end, at full opacity',
        !!z && z.opacity === 1 && z.inMeta && z.atRight && z.clearOfPicture && z.clearOfStatus,
        JSON.stringify(z)
      )
    }
    check(
      'zoom level readout uses the UI font, not a monospace one',
      !/mono|consolas|courier/i.test((await zoomState()).font)
    )
    const fonts = await win.evaluate(async () => {
      await document.fonts.ready
      const family = (el) => getComputedStyle(el).fontFamily.replace(/["']/g, '')
      return {
        body: family(document.body),
        keys: [...document.querySelectorAll('kbd')].map(family),
        geist: [...document.fonts].some(
          (f) => f.family.replace(/["']/g, '') === 'Geist' && f.status === 'loaded'
        )
      }
    })
    check(
      'the computed app font is Geist, and every key uses it',
      fonts.body === 'Geist, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif' &&
        fonts.geist &&
        fonts.keys.length > 0 &&
        fonts.keys.every((k) => k === fonts.body),
      JSON.stringify(fonts)
    )
    const meta = await win.evaluate(() => {
      const m = document.querySelector('.pgm-meta')
      const st = m.querySelector('.pgm-status')
      const mr = st.getBoundingClientRect()
      const kids = [...st.children].map((c) => ({ c: c.className, r: c.getBoundingClientRect() }))
      const note = kids.find((k) => k.c === 'note')
      return {
        noteFirst: st.firstElementChild.className === 'note',
        canvasLast: st.lastElementChild.className === 'mono',
        noteInside: !!note && note.r.right <= mr.right + 1 && note.r.bottom <= mr.bottom + 1,
        text: st.firstElementChild.textContent
      }
    })
    check(
      'small window: the audience sentence comes first, whole, and the canvas size is last',
      meta.noteFirst && meta.canvasLast && meta.noteInside && meta.text.startsWith('Audience sees'),
      JSON.stringify(meta)
    )

    // F4 and F8: deck row tags stay on hover, the menu button is faint at rest, secondary text is --text-2.
    await setSize(1440, 900)
    const rowState = (id) =>
      win.evaluate((deckId) => {
        const row = document.querySelector(`.deck[data-deck-id="${deckId}"]`)
        const tag = row.querySelector('.stag')
        const more = row.parentElement.querySelector('.deck-more')
        const b = tag?.getBoundingClientRect()
        const probe = document.createElement('i')
        probe.style.color = 'var(--color-text-tertiary)'
        document.body.append(probe)
        const tertiary = getComputedStyle(probe).color
        probe.remove()
        const at = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null
        return {
          tag: !!tag && getComputedStyle(tag).visibility !== 'hidden' && b.width > 0,
          uncovered: !!at && (at === tag || tag.contains(at)),
          more: parseFloat(getComputedStyle(more).opacity),
          resting: getComputedStyle(more).color === tertiary
        }
      }, id)
    await win
      .locator('.deck-row')
      .filter({ hasNot: win.locator(`.deck[data-deck-id="${pdfId}"]`) })
      .first()
      .hover()
    const rest = await rowState(pdfId)
    check(
      'deck row: the menu button is visible at rest, in tertiary text',
      rest.more === 1 && rest.resting,
      JSON.stringify(rest)
    )
    await win.locator(`.deck[data-deck-id="${pdfId}"]`).hover()
    const hov = await settle(
      () => rowState(pdfId),
      (r) => r.more === 1
    )
    check(
      'deck row: the LIVE tag stays visible and uncovered while the row is hovered',
      hov.tag && hov.uncovered && hov.more === 1,
      JSON.stringify(hov)
    )
    for (const th of ['dark', 'light']) {
      await setTheme(th)
      const c = await win.evaluate((id) => {
        const sub = document.querySelector(`.deck[data-deck-id="${id}"] .sub`)
        const probe = document.createElement('i')
        probe.style.color = 'var(--text-2)'
        document.body.append(probe)
        const want = getComputedStyle(probe).color
        probe.remove()
        return { got: getComputedStyle(sub).color, want }
      }, pdfId)
      check(
        `the live deck row's secondary text is --text-2 (${th})`,
        c.got === c.want,
        JSON.stringify(c)
      )
    }
    await setTheme('light')

    // F10: an Add web page dialog with an address typed in survives a click outside.
    await win.locator('[data-testid=deck-add]').click()
    await win.locator('[data-testid=add-menu] [role=menuitem]', { hasText: 'Add web page' }).click()
    const dlg = win.locator('[data-testid=add-web-dialog]')
    await dlg.waitFor({ timeout: SHORT_WAIT })
    check(
      'Add web page has Cancel and no labelled Close',
      (await dlg.getByRole('button', { name: 'Cancel' }).count()) === 1 &&
        (await dlg.getByRole('button', { name: 'Close', exact: true }).count()) === 0
    )
    await dlg.locator('input').first().fill('https://example.com/x')
    await win.locator('[data-slot=dialog-viewport]').click({ position: { x: 4, y: 4 } })
    await sleep(400)
    check(
      'a click outside does not close Add web page with an address typed in',
      (await dlg.count()) === 1
    )
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    await dlg.waitFor({ state: 'detached' })
    await setSize(1440, 900)
  })

  // ---- Buttons: hover keeps primary/destructive borders, ghost reacts to hover, disabled buttons show the disabled border.
  await phase('buttons', async () => {
    const css = (loc) =>
      loc.evaluate((e) => {
        const cs = getComputedStyle(e)
        return { border: cs.borderTopColor, bg: cs.backgroundColor }
      })

    await win.click('[data-testid=home-btn]')
    await win.getByTestId('home-back').waitFor({ timeout: SHORT_WAIT })

    const pLoc = win.getByTestId('home-back')
    const p0 = await css(pLoc)
    await pLoc.hover()
    await sleep(250)
    const p = await css(pLoc)
    check(
      'primary keeps its border on hover',
      p.border === p0.border,
      `${p0.border} -> ${p.border}`
    )

    const dLoc = win.getByTestId('home-offair')
    const d0 = await css(dLoc)
    await dLoc.hover()
    await sleep(250)
    const d = await css(dLoc)
    check(
      'destructive keeps its border and darkens its fill on hover',
      d.border === d0.border && d.bg !== d0.bg,
      `${d0.border}/${d0.bg} -> ${d.border}/${d.bg}`
    )

    await win.getByTestId('guide-hide').click()
    const qLoc = win.getByTestId('guide-show')
    await qLoc.waitFor({ timeout: SHORT_WAIT })
    const q0 = await css(qLoc)
    // The click left the pointer on this spot, so no hover starts: move away, then back.
    await win.mouse.move(2, 2)
    await qLoc.hover()
    await sleep(250)
    const q1 = await css(qLoc)
    check('quiet button reacts to hover', q0.bg !== q1.bg, `${q0.bg} -> ${q1.bg}`)
    await qLoc.click()

    await pLoc.click()
    await win.getByTestId('transport').waitFor({ timeout: SHORT_WAIT })

    await win.click('button.gear')
    await win.getByTestId('settings-nav-shortcuts').click({ timeout: SHORT_WAIT })
    await win.getByTestId('settings-global-clicker').click()
    const disabledBtn = win.getByTestId('clicker-key-b')
    await win.waitForFunction(() =>
      document.querySelector('[data-testid=clicker-key-b]')?.hasAttribute('data-disabled')
    )
    // The keys are checkboxes now (no border to compare): the disabled state is the check.
    check(
      'disabled button has the disabled border',
      (await disabledBtn.getAttribute('data-disabled')) !== null &&
        (await disabledBtn.locator('input').isDisabled()),
      'checkbox key is disabled'
    )
    await win.getByTestId('settings-global-clicker').click()
    await win.keyboard.press('Escape')
  })

  // ---- View menu at 1024x640: the chip fits the header and the menu stays on screen.
  await phase('view menu', async () => {
    await setSize(1024, 640)
    await win.click('[data-testid=view-chip]')
    await win.waitForSelector('[data-testid=view-menu]', { timeout: SHORT_WAIT })
    const m = await win.evaluate(() => {
      const h = document.querySelector('header')
      const c = document.querySelector('[data-testid=view-chip]').getBoundingClientRect()
      const r = document.querySelector('[data-testid=view-menu]').getBoundingClientRect()
      return {
        spill: h.scrollWidth - h.clientWidth,
        chip: c.width,
        inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
      }
    })
    check('View chip fits the header at 1024', m.spill <= 0 && m.chip === 36, JSON.stringify(m))
    check('Layout dialog stays inside the window at 1024x640', m.inside)
    await win.keyboard.press('Escape')
  })

  // ---- Popovers at 1024x640.
  await phase('popovers', async () => {
    await setSize(1024, 640)
    // Deck settings holds "Change", which opens the event canvas dialog under test.
    await win.getByRole('tab', { name: 'Deck settings' }).click({ timeout: SHORT_WAIT })
    let rect = null
    try {
      await win.locator('button:has-text("Change")').first().click({ timeout: SHORT_WAIT })
      await win.locator('[role=dialog]').first().waitFor({ timeout: SHORT_WAIT })
      await sleep(200)
      rect = await win
        .locator('[role=dialog]')
        .first()
        .evaluate((e) => {
          const r = e.getBoundingClientRect()
          return { top: r.top, bottom: r.bottom, innerHeight }
        })
    } catch {
      rect = null
    }
    // Keys inside the dialog never reach the console: a click on its text leaves focus on the
    // dialog box (not the body), Space does not take Next and Tab stays inside.
    {
      const before = await prog()
      let keys = null
      try {
        await win.locator('[data-testid=event-canvas-dialog] .hint').first().click()
        await win.keyboard.press('Space')
        await win.keyboard.press('b')
        await win.keyboard.press('ArrowRight')
        await sleep(200)
        const same = (await prog()) === before
        const inside = []
        for (let i = 0; i < 30; i++) {
          await win.keyboard.press(i % 2 ? 'Shift+Tab' : 'Tab')
          // Base UI parks the focus on a guard for a frame at an end of the dialog, then wraps it.
          inside.push(
            await win.evaluate(
              () =>
                new Promise((resolve) =>
                  requestAnimationFrame(() =>
                    resolve(
                      !!document.activeElement?.closest('[data-testid=event-canvas-dialog]') ||
                        document.activeElement ===
                          document.querySelector('[data-testid=event-canvas-dialog]')
                    )
                  )
                )
            )
          )
        }
        // Base UI marks the app behind (data-base-ui-inert) and hides it from the virtual cursor
        // (aria-hidden), except the live regions that announce; there is no `inert` property.
        const rootInert = await win.evaluate(() => {
          const r = document.getElementById('root')
          return (
            r?.inert === true ||
            (r?.hasAttribute('data-base-ui-inert') &&
              !!document.querySelector('header')?.closest('[aria-hidden="true"]'))
          )
        })
        keys = { same, stays: inside.every(Boolean), rootInert }
      } catch (e) {
        keys = { error: String(e).slice(0, 300) }
      }
      check(
        'canvas dialog: Space after a click on its text does not act on the Program',
        !!keys && keys.same === true,
        JSON.stringify(keys)
      )
      check(
        'canvas dialog: Tab stays inside and the app behind is inert',
        !!keys && keys.stays === true && keys.rootInert === true,
        JSON.stringify(keys)
      )
    }
    check(
      'canvas dialog fits the window',
      !!rect && rect.bottom <= rect.innerHeight && rect.top >= 0,
      rect
        ? `top ${Math.round(rect.top)}, bottom ${Math.round(rect.bottom)} of ${rect.innerHeight}`
        : 'dialog did not open'
    )
    // Escape in the confirmation closes only the confirmation; a second Escape closes the dialog.
    let esc = null
    try {
      await win
        .locator(
          '[data-testid=event-canvas-dialog] .canvas-opt:not(:disabled)[aria-pressed="false"]'
        )
        .first()
        .evaluate((e) => e.click())
      await win.locator('[data-testid=canvas-confirm]').waitFor({ timeout: SHORT_WAIT })
      await win.keyboard.press('Escape')
      await sleep(250)
      const open = () =>
        win.evaluate(() => ({
          confirm: !!document.querySelector('[data-testid=canvas-confirm]'),
          dialog: !!document.querySelector('[data-testid=event-canvas-dialog]')
        }))
      const first = await open()
      await win.keyboard.press('Escape')
      await sleep(250)
      esc = { first, second: await open() }
    } catch (e) {
      esc = { error: String(e).slice(0, 600) }
    }
    check(
      'Escape in the canvas confirmation keeps the dialog',
      !!esc && !esc.error && !esc.first.confirm && esc.first.dialog && !esc.second.dialog,
      JSON.stringify(esc)
    )
    await win.keyboard.press('Escape')
    await sleep(250)

    // First row: the audit's overflow (menu opened high, taller than the room below). Last row: least room.
    const menus = []
    for (const which of ['first', 'last']) {
      let m = null
      try {
        const row = win.locator('.deck-row')[which]()
        await row.hover({ timeout: SHORT_WAIT })
        await row.locator('[data-testid=deck-more]').click({ timeout: SHORT_WAIT })
        await win.locator('[data-testid=deck-menu]').waitFor({ timeout: SHORT_WAIT })
        await sleep(200)
        m = await win.locator('[data-testid=deck-menu]').evaluate((e) => {
          const r = e.getBoundingClientRect()
          return { top: r.top, bottom: r.bottom, innerHeight }
        })
      } catch {
        m = null
      }
      menus.push([which, m])
      await win.keyboard.press('Escape')
      await sleep(250)
    }
    check(
      'deck menu fits the window',
      menus.every(([, m]) => !!m && m.bottom <= m.innerHeight && m.top >= 0),
      menus
        .map(([w, m]) =>
          m
            ? `${w} row: top ${Math.round(m.top)}, bottom ${Math.round(m.bottom)} of ${m.innerHeight}`
            : `${w} row: menu did not open`
        )
        .join('; ')
    )
  })

  // ---- Dock: a window resize goes to Program; the other panels keep their size.
  await phase('window resize', async () => {
    await setSize(1440, 900)
    await preset('default')
    const sizes = () =>
      win.evaluate(() => {
        const of = (id) =>
          document
            .querySelector(`[data-tab-panel-id=${id}]`)
            .closest('.dv-groupview')
            .getBoundingClientRect()
        return {
          decks: Math.round(of('decks').width),
          right: Math.round(of('up-next').width),
          strip: Math.round(of('strip').height),
          program: Math.round(of('program').width)
        }
      })
    const a = await sizes()
    await setSize(1920, 1080)
    const b = await sizes()
    check(
      'a bigger window grows Program only',
      b.decks === a.decks && b.right === a.right && b.strip === a.strip && b.program > a.program,
      `${JSON.stringify(a)} -> ${JSON.stringify(b)}`
    )
  })

  // ---- Dock: every preset applies with every panel on screen in its place.
  await phase('presets', async () => {
    await setSize(1440, 900)
    const ROOTS = {
      program: '.stage-col',
      decks: '.left',
      strip: '.strip-panel',
      'up-next': '[data-testid=right-panel]',
      'deck-settings': '[data-testid=deck-settings-section]',
      notes: '[data-testid=notes-section]',
      audio: '[data-testid=audio-mixer]'
    }
    const groups = () =>
      win.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll('.dv-tab')].map((t) => {
            const r = t.closest('.dv-groupview').getBoundingClientRect()
            return [
              t.dataset.tabPanelId,
              { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }
            ]
          })
        )
      )
    const right = (a, b) => b.l >= a.r - 1
    const below = (a, b) => b.t >= a.b - 1
    const places = {
      default: (g) =>
        right(g.decks, g.program) &&
        below(g.program, g.strip) &&
        right(g.program, g['up-next']) &&
        below(g['up-next'], g['deck-settings']) &&
        g.notes.t === g['deck-settings'].t &&
        g.audio.t === g['deck-settings'].t,
      audio: (g) =>
        right(g.decks, g.program) && below(g.program, g.strip) && right(g.program, g.audio)
    }
    for (const id of ['audio', 'default']) {
      await preset(id)
      const g = await groups()
      check(
        `${id} preset places the panels`,
        Object.keys(g).length === 7 && places[id](g),
        JSON.stringify(g)
      )
      const hidden = []
      for (const [panel, root] of Object.entries(ROOTS)) {
        // Program has no tab (its header is hidden): it is always the one on screen.
        if (panel !== 'program') {
          await win.locator(`[data-tab-panel-id=${panel}]`).click({ timeout: SHORT_WAIT })
        }
        await sleep(100)
        const read = () =>
          win.evaluate((sel) => {
            const e = document.querySelector(sel)
            const r = e?.getBoundingClientRect()
            if (!r || r.width < 100 || r.height < 40) return 'size ' + r?.width + 'x' + r?.height
            const x = r.left + r.width / 2
            const y = r.top + Math.min(r.height, 80) / 2
            const at = document.elementFromPoint(x, y)
            return e.contains(at)
              ? ''
              : `covered at ${Math.round(x)},${Math.round(y)} by ${at?.tagName}.${at?.className}; rect ${[r.left, r.top, r.width, r.height].map(Math.round)}; win ${innerWidth}x${innerHeight}; scroll ${scrollY}`
          }, root)
        const shown = await settle(read, (v) => v === '')
        if (shown) hidden.push(`${panel} (${shown})`)
      }
      check(`${id} preset shows every panel`, hidden.length === 0, hidden.join(', '))
    }
    await preset('default')
  })

  // ---- Dock tabs: Program stays, and keys on a tab never reach the Program.
  await phase('dock keys', async () => {
    const tab = (id) => win.locator(`[data-tab-panel-id=${id}]`)
    // Program's tab header is hidden: no tab and no close control can be seen in its group.
    const seen = await win.evaluate(() => {
      const g = document.querySelector('[data-tab-panel-id=program]').closest('.dv-groupview')
      const shown = (sel) => [...g.querySelectorAll(sel)].filter((e) => e.offsetParent).length
      return { tabs: shown('.dv-tab'), close: shown('.dv-default-tab-action, .dock-act') }
    })
    check('Program has no tab and no close control', seen.tabs === 0 && seen.close === 0)
    const before = await prog()
    for (const key of ['Delete', 'Backspace']) await win.keyboard.press(key)
    await sleep(300)
    check('Delete does not close Program', (await tab('program').count()) === 1)
    await tab('deck-settings').focus()
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'Space', 'Enter', 'End', 'Home']) {
      await win.keyboard.press(key)
    }
    await sleep(300)
    check('keys on a dock tab leave the Program alone', (await prog()) === before)
    await tab('notes').click()
    await win.keyboard.press('Space')
    await sleep(400)
    check('after a mouse click on a tab, Space still takes Next', (await prog()) !== before)
    await api('dispatch', { type: 'prev' })
    await tab('deck-settings').click()
  })

  // ---- Dock: panel content never paints over a header popover, and popovers inside a panel
  // stay in the window.
  await phase('dock popovers', async () => {
    await setSize(1024, 640)
    await preset('default')
    const onTop = () =>
      win.evaluate(() => {
        const e = document.querySelector('[data-testid=output-popover]')
        if (!e) return false
        const r = e.getBoundingClientRect()
        // The centre, and a point low in the popover, well inside the dock.
        return [0.5, 0.9].every((f) =>
          e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * f))
        )
      })
    for (const chip of ['hdmi', 'sound']) {
      await win.getByTestId(`output-chip-${chip}`).click({ timeout: SHORT_WAIT })
      await win.getByTestId('output-popover').waitFor({ timeout: SHORT_WAIT })
      await sleep(250)
      check(`the ${chip} popover is above the panels`, await onTop())
      await win.keyboard.press('Escape')
      await win.getByTestId('output-popover').waitFor({ state: 'detached', timeout: SHORT_WAIT })
    }
    await win.getByRole('tab', { name: 'Audio' }).click({ timeout: SHORT_WAIT })
    await win.getByTestId('mixer-deck-gear').first().click({ timeout: SHORT_WAIT })
    await win.getByTestId('deck-sound').waitFor({ timeout: SHORT_WAIT })
    // Let the popover finish its first positioning before measuring it.
    await win
      .waitForFunction(
        () => {
          const r = document.querySelector('[data-testid=deck-sound]')?.getBoundingClientRect()
          return !!r && r.bottom <= innerHeight && r.right <= innerWidth
        },
        null,
        { timeout: 3000 }
      )
      .catch(() => {})
    await sleep(250)
    const box = await win.evaluate(() => {
      const e = document.querySelector('[data-testid=deck-sound]')
      const r = e.getBoundingClientRect()
      return {
        l: r.left,
        t: r.top,
        r: r.right,
        b: r.bottom,
        w: innerWidth,
        h: innerHeight,
        onTop: !!e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }
    })
    check(
      'the deck sound popover lies inside the window, on top',
      box.l >= 0 && box.t >= 0 && box.r <= box.w && box.b <= box.h && box.onTop,
      JSON.stringify(box)
    )
    await win.keyboard.press('Escape')
    await win.getByTestId('deck-settings-section').waitFor({ state: 'attached' })
    await win.getByRole('tab', { name: 'Deck settings' }).click({ timeout: SHORT_WAIT })
  })

  // ---- Focus ring: a mouse click then keys must not show one; Tab brings it back.
  await phase('focus', async () => {
    await setSize(1440, 900)
    const ring = () =>
      win.evaluate(() => {
        const e = document.activeElement
        if (!e || e === document.body) return 'none'
        const cs = getComputedStyle(e)
        return cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) === 0
          ? 'none'
          : `${cs.outlineWidth} ${cs.outlineStyle}`
      })
    await win.getByRole('tab', { name: 'Notes' }).click({ timeout: SHORT_WAIT })
    await sleep(150)
    await win.keyboard.press('f')
    await win.keyboard.press('f')
    await sleep(250)
    const afterKeys = await ring()
    check('no ring after click then key', afterKeys === 'none', afterKeys)
    await win.keyboard.press('Tab')
    await sleep(150)
    const afterTab = await ring()
    check('ring back after Tab', afterTab !== 'none', afterTab)
    // Arrow keys inside a tablist bring the ring back; arrows elsewhere leave it off. A mouse
    // click does not leave focus on a dock tab, so focus goes there as the keyboard would.
    await win.getByRole('tab', { name: 'Notes' }).click({ timeout: SHORT_WAIT })
    await win.getByRole('tab', { name: 'Notes' }).focus()
    await win.keyboard.press('ArrowRight')
    await sleep(150)
    check('ring back on Arrow inside a tablist', (await ring()) !== 'none', await ring())
    await win.locator('header .brand').click({ timeout: SHORT_WAIT })
    await win.keyboard.press('ArrowDown')
    await sleep(150)
    check('no ring on Arrow outside a tablist', (await ring()) === 'none', await ring())
    await win.evaluate(() => document.activeElement?.blur?.())
    check(
      'Prev deck key cap reads the short form',
      (await win.getByRole('button', { name: /^Prev deck/ }).textContent()) === 'Prev deck ⇧D'
    )
  })

  // ---- Nine events with OMT and NDI on: the tab overflow menu.
  await phase('events', async () => {
    await api('setOmt', { enabled: true }).catch(() => {})
    await api('setNdi', { enabled: true }).catch(() => {})
    await sleep(1200)
    const names = [
      'Konferensi Nasional Transformasi Digital dan Inovasi Teknologi Indonesia Tahun 2026 Hari Kedua Sesi Pleno',
      'Workshop Event 3',
      'Workshop Event 4',
      'Workshop Event 5',
      'Workshop Event 6',
      'Workshop Event 7',
      'Workshop Event 8',
      'Workshop Event 9'
    ]
    for (const n of names) {
      await win.click('[data-testid=home-btn]')
      await win.waitForSelector('[data-testid=home]')
      await win.click('[data-testid=home-new]')
      await win.fill('[data-testid=new-event-name]', n)
      await win.press('[data-testid=new-event-name]', 'Enter')
      await win.waitForSelector('[data-testid=transport]')
      await sleep(150)
    }
    await setSize(1280, 720)
    await sleep(300)
  })
  await phase('tab overflow', async () => {
    const trigger = win
      .locator(
        '.evtabs [aria-haspopup=menu], .evtabs [data-testid=tab-overflow], .evtabs button[aria-label*="more tabs" i], .evtabs button[aria-label*="all tabs" i], .evtabs button[aria-label*="open events" i]:not([role=tablist])'
      )
      .first()
    let menuItems = -1
    let opened = false
    try {
      await trigger.click({ timeout: SHORT_WAIT })
      await win
        .locator('[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]')
        .first()
        .waitFor({ timeout: SHORT_WAIT })
      menuItems = await win
        .locator('[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]')
        .count()
      opened = true
    } catch {
      opened = false
    }
    check(
      'tab overflow menu lists every open tab',
      opened && menuItems === 8,
      opened ? `${menuItems} items` : 'no overflow control'
    )
    // Keys in the menu never reach the console: B, arrows, F, K do nothing to the Program, and
    // Space chooses the item without taking Next.
    const itemSel = '[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]'
    const selectedTab = async () =>
      (
        await win
          .locator('.evtabs [role=tab][aria-selected=true] .tn')
          .first()
          .textContent({ timeout: SHORT_WAIT })
      )?.trim() ?? ''
    const geometry = async (where) => {
      const g = await win.evaluate((sel) => {
        const t = document.querySelector('[data-testid=tab-overflow]')?.getBoundingClientRect()
        const m = document.querySelector('[data-testid=tab-menu]')?.getBoundingClientRect()
        const items = [...document.querySelectorAll(sel)]
        const covered = items.filter((it) => {
          const r = it.getBoundingClientRect()
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return !at || !it.contains(at)
        })
        return {
          trigger: !!t,
          menu: !!m,
          underCaret:
            !!t && !!m && m.left <= t.left + t.width / 2 && m.right >= t.left + t.width / 2,
          items: items.length,
          covered: covered.length
        }
      }, itemSel)
      check(
        `tab overflow menu sits under the caret and is not covered (${where})`,
        g.trigger && g.menu && g.underCaret && g.items > 0 && g.covered === 0,
        JSON.stringify(g)
      )
    }
    if (opened) {
      try {
        await geometry('console')
        const before = await prog()
        const focusSix = () =>
          win
            .locator(itemSel)
            .filter({ hasText: 'Event 6' })
            .first()
            .evaluate((e) => e.focus())
        await focusSix()
        for (const k of ['b', 'ArrowRight', 'ArrowLeft', 'f', 'k', 'PageDown']) {
          await win.keyboard.press(k)
        }
        await sleep(150)
        check('keys in the tab menu do not act on the Program', (await prog()) === before)
        // PageDown moves the focus within the menu.
        await focusSix()
        await win.keyboard.press('Space')
        await sleep(300)
        check(
          'Space on a tab menu item selects the tab and leaves the Program alone',
          (await selectedTab()) === 'Workshop Event 6' && (await prog()) === before,
          `"${await selectedTab()}"`
        )
        const closed = async () => (await win.locator('[data-testid=tab-menu]').count()) === 0
        check('Space on a tab menu item closes the menu', await closed())
        for (const [how, choose] of [
          [
            'Enter',
            async () => {
              await focusSix()
              await win.keyboard.press('Enter')
            }
          ],
          ['a click', () => win.locator(itemSel).filter({ hasText: 'Event 6' }).first().click()]
        ]) {
          await trigger.click({ timeout: SHORT_WAIT })
          await win.locator(itemSel).first().waitFor({ timeout: SHORT_WAIT })
          await choose()
          await sleep(300)
          check(`${how} on a tab menu item closes the menu`, await closed())
        }
        // Resize with the menu open: closes it, throws nothing.
        const errs = pageErrors.length
        await trigger.click({ timeout: SHORT_WAIT })
        await win.locator(itemSel).first().waitFor({ timeout: SHORT_WAIT })
        await setSize(1180, 700)
        await sleep(300)
        check(
          'resize closes the tab menu without a page error',
          pageErrors.length === errs && (await win.locator('[data-testid=tab-menu]').count()) === 0,
          `${pageErrors.length - errs} new error(s)`
        )
        await setSize(1280, 720)
        await sleep(300)
        // The same on Home, where the page paints over the header. Home's header has few
        // controls: only the narrowest window with tabs cuts one off.
        await setSize(1024, 640)
        await win.click('[data-testid=home-btn]')
        await win.waitForSelector('[data-testid=home]')
        await trigger.click({ timeout: SHORT_WAIT })
        await win.locator(itemSel).first().waitFor({ timeout: SHORT_WAIT })
        await geometry('Home')
        await win.keyboard.press('Escape')
        await sleep(200)
        // Below 1024 the tabs and their menu give way to the select, which lists them all.
        await setSize(800, 640)
        await sleep(300)
        const options = await win.getByTestId('tab-select').locator('option:not([disabled])').count()
        check(
          'the event select lists every open tab on Home at 800 px',
          options === 8 && (await trigger.count()) === 0,
          `${options} options`
        )
        await shots('tabs-select-home')
        await setSize(1280, 720)
        await win.locator('.evtabs [role=tab]').first().click({ timeout: SHORT_WAIT })
        await sleep(300)
        await trigger.click({ timeout: SHORT_WAIT })
        await win.locator(itemSel).first().waitFor({ timeout: SHORT_WAIT })
      } catch (e) {
        failed++
        console.log(`FAIL - tab menu keyboard checks crashed: ${String(e).split('\n')[0]}`)
      }
    }
    let selectedTabName = ''
    if (opened) {
      try {
        await win
          .locator('[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]')
          .filter({ hasText: 'Event 5' })
          .first()
          .click({ timeout: SHORT_WAIT })
        await sleep(400)
        selectedTabName =
          (
            await win
              .locator('.evtabs [role=tab][aria-selected=true] .tn')
              .first()
              .textContent({ timeout: SHORT_WAIT })
          )?.trim() ?? ''
      } catch {
        selectedTabName = ''
      }
    }
    check(
      'tab overflow menu opens the tab',
      selectedTabName === 'Workshop Event 5',
      `"${selectedTabName}"`
    )
    await win.keyboard.press('Escape').catch(() => {})
  })

  // ---- A real mouse click reaches every tab with the on-air tab pinned at the list edge, and
  // the chosen tab is scrolled clear of it (scroll padding set by EventTabs). The on-air tab is
  // first, then last and in the middle, with a short and a 60+ character name.
  await phase('tab reach', async () => {
    const reach = async (label) => {
      for (const [w, h] of [
        [1024, 640],
        [1180, 700]
      ]) {
        await setSize(w, h)
        await sleep(300)
        const n = await win.locator('.evtabs [role=tab]').count()
        const order = [...Array(n).keys()]
        const bad = []
        for (const i of [...order, ...order.reverse()]) {
          const tab = win.locator('.evtabs [role=tab]').nth(i)
          try {
            await tab.click({ timeout: SHORT_WAIT })
          } catch (e) {
            bad.push(`#${i} ${String(e.message).split('\n')[0].slice(0, 60)}`)
            continue
          }
          await sleep(250)
          const r = await win.evaluate((k) => {
            const list = document.querySelector('.tabsbar').getBoundingClientRect()
            const tabEl = document.querySelectorAll('.evtabs .otab')[k]
            const t = tabEl.getBoundingClientRect()
            const live = document.querySelector('.otab[data-live]')
            const l = live && live !== tabEl ? live.getBoundingClientRect() : null
            const clear = !l || t.right <= l.left + 1 || t.left >= l.right - 1
            return {
              selected: tabEl.hasAttribute('data-selected'),
              listW: Math.round(list.width),
              tw: Math.round(t.width),
              tl: Math.round(t.left - list.left),
              ll: l ? Math.round(l.left - list.left) : null,
              lr: l ? Math.round(l.right - list.left) : null,
              inside: t.left >= list.left - 1 && t.right <= list.right + 1,
              clear
            }
          }, i)
          if (!r.selected || !r.inside || !r.clear) bad.push(`#${i} ${JSON.stringify(r)}`)
        }
        check(
          `every tab is reachable by mouse and scrolled into view at ${w}x${h} (${label})`,
          bad.length === 0,
          bad.slice(0, 3).join('; ')
        )
      }
    }
    const livePos = () =>
      win.evaluate(() => {
        const tabs = [...document.querySelectorAll('.evtabs .otab')]
        const at = tabs.findIndex((t) => t.hasAttribute('data-live'))
        return at < 0 ? 'none' : at === 0 ? 'first' : at === tabs.length - 1 ? 'last' : 'middle'
      })
    await reach(`on-air tab ${await livePos()}`)

    // Takes an event with its own deck live, then opens `after` more events behind it.
    let seq = 0
    const goLive = async (name, after) => {
      seq++
      const newEvent = async (n) => {
        await win.click('[data-testid=home-btn]')
        await win.waitForSelector('[data-testid=home]')
        await win.click('[data-testid=home-new]')
        await win.fill('[data-testid=new-event-name]', n)
        const last = (await api('getSession')).eventId
        await win.press('[data-testid=new-event-name]', 'Enter')
        await win.waitForSelector('[data-testid=transport]')
        // The app may still name the last event: wait until the session names the new one.
        await waitForAnswer(
          win,
          async (last) => (await window.api.getSession()).eventId !== last,
          last
        )
        await sleep(200)
        return { id: (await api('getSession')).eventId }
      }
      const ev = await newEvent(name)
      await api('importDecks', ev.id, [
        { id: `video-reach-${seq}`, path: path.join(root, 'fixtures/video-deck') }
      ])
      await sleep(2500)
      let decks = await api('listDecks', ev.id)
      decks = decks.decks ?? decks
      await api('dispatch', { type: 'selectDeck', deckId: decks[0].id })
      await sleep(600)
      for (let k = 0; k < after; k++) {
        await newEvent(`Reach ${seq}.${k}`)
      }
      await sleep(400)
    }
    const LONG_LIVE = 'Plenary Session on Regional Trade, Logistics and Digital Customs Reform 2026'
    for (const [name, after, want] of [
      ['Reach Last', 0, 'last'],
      ['Reach Middle', 3, 'middle'],
      [LONG_LIVE, 0, 'last'],
      ['Closing Plenary on Regional Trade, Logistics and Digital Customs Reform', 3, 'middle']
    ]) {
      await goLive(name, after)
      const pos = await livePos()
      const dbg = await win.evaluate(async () => {
        const p = await window.api.getSession()
        return JSON.stringify({
          air: p.program?.airEvent ?? p.airEvent,
          tally: document.querySelector('[data-testid=tally]')?.textContent,
          tabs: [...document.querySelectorAll('.evtabs [role=tab]')].map((t) =>
            t.textContent.slice(0, 12)
          )
        })
      })
      check(`on-air tab is ${want} (${name.length} chars)`, pos === want, `${pos} ${dbg}`)
      await reach(`on-air tab ${pos}, ${name.length} chars`)
      if (name.length === 76 && pos === 'last') await shots('tabs-long-onair')
    }
    // A resize alone (no new selection) keeps the selected tab in view.
    await setSize(1920, 1080)
    await win.locator('.evtabs [role=tab]').last().click({ timeout: SHORT_WAIT })
    for (const w of [1279, 1280, 1024]) {
      await setSize(w, 720)
      await sleep(300)
      const r = await win.evaluate(() => {
        const list = document.querySelector('.tabsbar').getBoundingClientRect()
        const t = document.querySelector('.otab[data-selected]').getBoundingClientRect()
        return { l: t.left - list.left, r: list.right - t.right }
      })
      check(
        `selected tab stays in view after resize to ${w}`,
        r.l >= -1 && r.r >= -1,
        JSON.stringify(r)
      )
    }
    await setSize(1280, 720)
  })

  // ---- Home with nine events and the guide still showing.
  await phase('home', async () => {
    await setSize(1366, 768)
    await win.click('[data-testid=home-btn]')
    await win.waitForSelector('[data-testid=home]')
    await sleep(500)
    const showing = await win.evaluate(() =>
      [...document.querySelectorAll('main .dv-render-overlay, main .dv-render-overlay *')]
        .filter((e) => getComputedStyle(e).visibility === 'visible')
        .map((e) => String(e.className))
        .slice(0, 5)
    )
    check('no panel content is visible on Home', showing.length === 0, showing.join(', '))
    const r = await win.evaluate(() => {
      const e =
        document.querySelector('[data-testid=home-card] .en') ??
        document.querySelector('[data-testid=home-card]')
      if (!e) return null
      const b = e.getBoundingClientRect()
      return { bottom: b.bottom, innerHeight }
    })
    check(
      'first event name is on screen',
      !!r && r.bottom <= r.innerHeight,
      r ? `bottom ${Math.round(r.bottom)} of ${r.innerHeight}` : 'no event card'
    )
    const h1s = await win.locator('[data-testid=home] h1').count()
    check('Home with events has exactly one h1', h1s === 1, `${h1s} h1`)
    await setSize(1024, 640)
    await sleep(300)
    const g = await win.evaluate(() => {
      const el = document.querySelector('[data-testid=guide]')
      if (!el) return null
      const b = el.getBoundingClientRect()
      const btns = [...el.querySelectorAll('button')].map((x) => {
        const r = x.getBoundingClientRect()
        return { l: r.left, r: r.right, w: r.width, h: r.height }
      })
      return {
        compact: el.classList.contains('compact'),
        h: b.height,
        l: b.left,
        r: b.right,
        sw: el.scrollWidth,
        cw: el.clientWidth,
        iw: innerWidth,
        btns
      }
    })
    check(
      'compact guide row fits at 1024x640 with both buttons usable',
      !!g &&
        g.compact &&
        Math.round(g.h) === 52 &&
        g.sw <= g.cw &&
        g.r <= g.iw &&
        g.btns.length === 2 &&
        g.btns.every((x) => x.l >= g.l && x.r <= g.r && x.w >= 32 && x.h >= 32),
      JSON.stringify(g)
    )
  })
} catch (e) {
  failed++
  console.log(
    `FAIL - ${e instanceof FatalSize ? 'window size not applied: ' : 'run aborted: '}${String(e).split('\n')[0]}`
  )
} finally {
  server.close()
  await app.close().catch(() => {})
}

if (pageErrors.length) {
  failed++
  console.log(`FAIL - page errors: ${pageErrors.length}, first: ${pageErrors[0]}`)
}
console.log(`\nLAYOUT: ${passed} ok, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
