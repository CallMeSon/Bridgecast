// End-to-end checks of the WebView2 web bridge path, with FakeWebEngine (no WebView2 needed).
// Run: npm run test:e2e:web-bridge   (builds first, then launches out/main/index.js)
//
// The app is forced onto the helper backend while the helper itself is fake:
// PPT_ENGINE_FAKE=1. There is no real page window, so the ready gate is opened by
// main's test hook __pptWebFrame(deckId); the fake engine's own events drive the rest.
// It checks: take a deck, navigate, kill the fake helper, HOLD, automatic restart,
// the page reopened at its last address, and Resume web.
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const tmpDirs = []
const mkTmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const fixture = `<!doctype html><html><head><title>Bridge Page</title></head>
<body style="margin:0;background:#204080"><a id="next" href="/next">next</a></body></html>`
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', connection: 'close' })
  res.end(fixture)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

async function main() {
  const userData = mkTmp('ppt-share-web-bridge-')
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: userData,
      PPT_OUTPUT_DUMP: mkTmp('ppt-share-web-bridge-dump-'),
      PPT_SKIP_HOME: '1',
      PPT_ENGINE_FAKE: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  await installConsoleGuard(app)
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    // The tabs need 1024 px; the CI screen gives a narrower window.
    await app.setWindowSize('operator', 1280, 720)
    const session = () => win.evaluate(() => window.api.getSession())
    const dispatch = async (a) => {
      await win.evaluate((x) => window.api.dispatch(x), a)
      return (await session()).state
    }
    const web = () => app.getWebDebug()
    const engine = () => app.getWebEngine()
    async function waitFor(pred, what, timeout = 20_000) {
      const end = Date.now() + timeout
      let last = null
      while (Date.now() < end) {
        last = await pred()
        if (last) return last
        await sleep(150)
      }
      throw new Error(`ASSERT: ${what} (last: ${JSON.stringify(last)})`)
    }

    // A backend made of the fake helper: the app only uses it on Windows with the exe built.
    const eng = await engine()
    check(!!eng, 'the app uses the helper backend (PPT_ENGINE_FAKE)')

    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Web Bridge Event')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Web Bridge Event' }).waitFor()
    // The tab is selected before the app has answered, so the session may still name no event.
    const eventId = await waitFor(async () => (await session()).eventId, 'the event is selected')
    const deck = await win.evaluate(
      ([e, u]) => window.api.addWebDeck(e, u),
      [eventId, `${base}/deck`]
    )
    check(deck.source === 'web', 'web deck added')
    check(
      await win
        .evaluate(() => window.api.addWebDeck('x', 'javascript:alert(1)'))
        .then(() => false)
        .catch((e) => String(e).includes('Enter a web address that starts with https://.')),
      'javascript: is refused with the exact message'
    )

    await waitFor(async () => (await web())[deck.id]?.status === 'loading', 'page loading')
    let st = await dispatch({ type: 'selectDeck', deckId: deck.id })
    check(st.shown === null, `take refused while the page is loading (${JSON.stringify(st)})`)
    await app.webFrame(deck.id)
    await waitFor(async () => (await web())[deck.id]?.status === 'ready', 'page ready')
    await waitFor(
      async () =>
        (await win.evaluate((e) => window.api.listDecks(e), eventId)).some(
          (d) => d.id === deck.id && d.name === 'Bridge Page'
        ),
      'deck named after the page'
    )
    check(true, 'a web deck added without a name takes the page title')

    st = await dispatch({ type: 'selectDeck', deckId: deck.id })
    check(st.shown?.web?.deckId === deck.id, 'the deck goes on air')

    // Interact: the operator's clicks reach a page on air only while Interact is on.
    const click = {
      kind: 'mouse',
      type: 'mouseDown',
      x: 0.5,
      y: 0.5,
      button: 'left',
      clickCount: 1
    }
    const send = () => win.evaluate(([d, i]) => window.api.webInput(d, i), [deck.id, click])
    check((await send()) === false, 'Interact off: input is refused while the page is on air')
    await win.evaluate((d) => window.api.setWebInteract(d, true), deck.id)
    check((await send()) === true, 'Interact on: input reaches the page on air')
    await win.evaluate((d) => window.api.setWebInteract(d, false), deck.id)
    check((await send()) === false, 'Interact off again: input is refused')

    // Next/Prev on a live page: one arrow key down and up per press; the position and take stay.
    // Only the Tauri fake helper reports its inputs; Electron's keys are covered by web.mjs.
    if (eng.inputs) {
      const keysSent = async () =>
        ((await engine()).inputs ?? [])
          .filter((i) => i.deckId === deck.id && i.ev?.kind === 'key')
          .map((i) => `${i.ev.type}:${i.ev.keyCode}`)
      const before = await keysSent()
      st = await dispatch({ type: 'next' })
      st = await dispatch({ type: 'next' })
      st = await dispatch({ type: 'prev' })
      const sentNow = (await keysSent()).slice(before.length)
      check(
        sentNow.join() ===
          'keyDown:ArrowRight,keyUp:ArrowRight,keyDown:ArrowRight,keyUp:ArrowRight,keyDown:ArrowLeft,keyUp:ArrowLeft',
        `Next, Next, Prev send exactly one key down and up each (${sentNow.join()})`
      )
      check(
        st.shown?.web?.deckId === deck.id && st.deckId === deck.id && st.index === 0,
        'Next/Prev on a live web page never move the deck position or the take'
      )
      // Interact on: the operator works in the page, so Next/Prev send no arrow key.
      await win.evaluate((d) => window.api.setWebInteract(d, true), deck.id)
      await dispatch({ type: 'next' })
      check(
        (await keysSent()).length === before.length + sentNow.length,
        'Interact on: Next sends no arrow key to the page'
      )
      await win.evaluate((d) => window.api.setWebInteract(d, false), deck.id)
    } else {
      console.log('skip - Next/Prev key forwarding (this fake helper does not report inputs)')
    }

    // Outputs and capture warnings IPC.
    const outs = await win.evaluate(() => window.api.webOutputs())
    check(outs.hdmi === false && outs.omt === false, 'webOutputs reports no active outputs')
    const warns = await win.evaluate(() => window.api.webCaptureWarnings())
    check(Array.isArray(warns) && warns.length === 0, 'webCaptureWarnings starts empty')

    // Prepare window: opens once, drives only its own deck, never opens the ready gate,
    // and drops Interact when closed.
    const deck2 = await win.evaluate(
      ([e, u]) => window.api.addWebDeck(e, u),
      [eventId, `${base}/second`]
    )
    await waitFor(async () => (await web())[deck2.id]?.status === 'loading', 'second page loading')
    check(
      await win
        .evaluate((d) => window.api.setWebInteract(d, true), deck2.id)
        .then(() => false)
        .catch((e) => String(e).includes('Interact works only while the web page is on air.')),
      'Interact is refused for a page that is not on air, with the exact message'
    )

    // Frozen: Prepare input and page zoom are allowed; live (not frozen): page zoom is refused.
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('f')
    await waitFor(async () => (await session()).state.frozen, 'frozen')
    check((await send()) === true, 'Prepare input accepted while frozen')
    const zoomed = await win.evaluate(([d, z]) => window.api.setWebZoom(d, z), [deck.id, 1.5])
    check(zoomed.web?.zoom === 1.5, 'page zoom is saved on the deck while frozen')
    const otherZoom = (await win.evaluate((e) => window.api.listDecks(e), eventId)).find(
      (d) => d.id === deck2.id
    )?.web?.zoom
    check(otherZoom === undefined, 'another web deck keeps its own zoom')
    await win.evaluate(([d, z]) => window.api.setWebZoom(d, z), [deck.id, 1])
    await win.keyboard.press('f')
    await waitFor(async () => !(await session()).state.frozen, 'unfrozen')
    check(
      await win
        .evaluate(([d, z]) => window.api.setWebZoom(d, z), [deck.id, 2])
        .then(() => false)
        .catch((e) =>
          String(e).includes('Freeze first or take another deck, then change the page zoom.')
        ),
      'page zoom refused with the exact message while live and not frozen'
    )

    await win.evaluate((d) => window.api.openPrepare(d), deck.id)
    const prep = await waitFor(
      async () =>
        app
          .windows()
          .find((p) => p.url().includes(`#/prepare?deck=${encodeURIComponent(deck.id)}`)),
      'Prepare window opened'
    )
    await prep.waitForSelector('.prepare')
    check(true, 'Prepare window opened for the web deck')
    await win.evaluate((d) => window.api.openPrepare(d), deck.id)
    await sleep(200)
    const prepCount = app
      .windows()
      .filter((p) => p.url().includes(`#/prepare?deck=${encodeURIComponent(deck.id)}`)).length
    check(prepCount === 1, 'opening Prepare again reuses the existing window')
    await prep.evaluate((d) => window.api.webFrame(d), deck2.id)
    await sleep(200)
    check(
      (await web())[deck2.id]?.status === 'loading',
      'Prepare window never opens the ready gate'
    )
    check(
      (await prep.evaluate(([d, i]) => window.api.webInput(d, i), [deck.id, click])) === false,
      'Prepare input refused on air while Interact is off'
    )

    // The address field, on air: nothing before Enter, then HOLD, the new page, Resume web.
    const field = prep.locator('#prepare-url')
    const deckUrl = async (d) =>
      (await win.evaluate((e) => window.api.listDecks(e), eventId)).find((x) => x.id === d.id).web
        .url
    const pageUrl = async (d) =>
      (await win.evaluate(() => window.api.webNavStates())).find((s) => s.deckId === d.id)?.url
    check(await field.isEnabled(), 'on air: the address field is open')
    check(
      (await field.getAttribute('title')) === 'Web address (on air: the output goes to HOLD first)',
      'on air: the address field says that the output goes to HOLD first'
    )
    await field.fill(`${base}/typed`)
    await field.press('Escape')
    check((await field.inputValue()) === `${base}/deck`, 'Escape cancels a typed address')
    await field.fill(`${base}/typed`)
    st = (await session()).state
    check(
      !st.webHold && (await deckUrl(deck)) === `${base}/deck`,
      'on air: a typed address does nothing before Enter'
    )
    await field.press('Enter')
    await waitFor(async () => (await session()).state.webHold, 'HOLD after a typed address')
    await waitFor(async () => (await pageUrl(deck)) === `${base}/typed`, 'the typed page loads')
    check(true, 'on air: a typed address goes to HOLD and loads')
    check((await deckUrl(deck)) === `${base}/typed`, 'the deck has the typed address')
    await win.getByRole('button', { name: /Resume web/ }).waitFor({ timeout: 5000 })
    check(true, 'the HOLD warning offers Resume web')
    await app.webFrame(deck.id)
    await waitFor(async () => (await web())[deck.id]?.status === 'ready', 'the typed page is ready')
    st = await dispatch({ type: 'resumeWeb' })
    check(!st.webHold && st.shown?.web?.deckId === deck.id, 'Resume web puts the typed page on air')

    // Off air, with a page that moves while the operator types.
    await win.evaluate((d) => window.api.openPrepare(d), deck2.id)
    const prep2 = await waitFor(
      async () => app.windows().find((p) => p.url().includes(encodeURIComponent(deck2.id))),
      'Prepare window of the deck off air'
    )
    await prep2.waitForSelector('.prepare')

    // Prepare toolbar, Interact toggle, preview zoom and keyboard release (shared PrepareView).
    const iconW = await prep2.$$eval('.prepare-bar .prepare-icon svg', (l) =>
      l.map((e) => e.getBoundingClientRect().width)
    )
    check(
      iconW.length >= 4 && iconW.every((w) => w === 16),
      `toolbar icons are 16 px wide (${iconW})`
    )
    const backBtn = prep2.getByRole('button', { name: 'Back', exact: true })
    check(await backBtn.isDisabled(), 'Back is disabled on the fresh page')
    const backDisabledBorder = await prep2.evaluate(() => {
      const btn = [...document.querySelectorAll('.prepare-bar .prepare-icon')].find(
        (b) => b.getAttribute('aria-label') === 'Back'
      )
      const c = getComputedStyle(document.documentElement).getPropertyValue('--line').trim()
      const probe = document.createElement('i')
      probe.style.cssText = `border:1px solid ${c};position:fixed;top:0;left:0`
      document.body.appendChild(probe)
      const lineColor = getComputedStyle(probe).borderTopColor
      probe.remove()
      return { actual: getComputedStyle(btn).borderTopColor, expected: lineColor }
    })
    check(
      backDisabledBorder.actual === backDisabledBorder.expected,
      `disabled Prepare icon button has the disabled border (${backDisabledBorder.actual} vs ${backDisabledBorder.expected})`
    )
    const interactBtn2 = prep2.getByRole('button', { name: /^Interact/ })
    check(
      (await interactBtn2.getAttribute('aria-pressed')) === 'true',
      'Interact starts on for a deck that is not on air'
    )
    await interactBtn2.click()
    check(
      (await interactBtn2.getAttribute('aria-pressed')) === 'false',
      'Interact can be turned off'
    )
    await interactBtn2.click()
    check((await interactBtn2.getAttribute('aria-pressed')) === 'true', 'Interact is on')
    const zoomBtn = prep2.getByRole('button', { name: /^Preview zoom \d+%/ })
    await zoomBtn.click()
    check((await zoomBtn.innerText()).trim() === '100%', 'the zoom button shows 100%')
    const dpr = await prep2.evaluate(() => window.devicePixelRatio)
    const pw = await prep2.$eval('.prepare-page', (e) => e.getBoundingClientRect().width)
    check(Math.abs(pw - 1920 / dpr) < 1, `100% draws the page at 1920 / dpr (${pw}, dpr ${dpr})`)
    await zoomBtn.click()
    check((await zoomBtn.innerText()).trim() === '200%', 'the zoom button cycles to 200%')
    const pw2 = await prep2.$eval('.prepare-page', (e) => e.getBoundingClientRect().width)
    check(Math.abs(pw2 - 3840 / dpr) < 1, `200% draws the page at 3840 / dpr (${pw2})`)
    await prep2.locator('.prepare-interact').focus()
    await prep2.keyboard.press('Control+-')
    check((await zoomBtn.innerText()).trim() === '150%', 'Ctrl+- zooms the preview out one step')
    const sb2 = await prep2.$eval('.prepare-stage', (e) => e.getBoundingClientRect().toJSON())
    await prep2.mouse.move(sb2.left + 200, sb2.top + 150)
    await prep2.keyboard.down('Control')
    await prep2.mouse.wheel(0, -100)
    await prep2.keyboard.up('Control')
    await sleep(200)
    check(
      Number((await zoomBtn.innerText()).trim().replace('%', '')) > 150,
      'Ctrl+wheel up zooms the preview in'
    )
    await prep2.keyboard.press('Control+0')
    await prep2.getByRole('button', { name: 'Fit', exact: true }).waitFor()
    check(
      (await prep2
        .getByRole('button', { name: 'Fit', exact: true })
        .getAttribute('aria-pressed')) === 'true',
      'Ctrl+0 fits the page'
    )
    if (eng.inputs) {
      const beforeF6 = ((await engine()).inputs ?? []).filter((i) => i.deckId === deck2.id).length
      await prep2.locator('.prepare-stage').focus()
      await prep2.keyboard.press('F6')
      await sleep(200)
      const afterF6 = ((await engine()).inputs ?? []).filter((i) => i.deckId === deck2.id).length
      check(afterF6 === beforeF6, 'F6 sends nothing to the page')
    }
    await prep2.locator('.prepare-stage').focus()
    await prep2.keyboard.press('Escape')
    await sleep(200)
    check(
      await prep2.evaluate(() => document.activeElement?.classList.contains('prepare-interact')),
      'after Esc the focus is on the Interact button'
    )

    const field2 = prep2.locator('#prepare-url')
    await field2.fill(`${base}/mine`)
    await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [deck2.id, `${base}/moved`])
    await waitFor(async () => (await pageUrl(deck2)) === `${base}/moved`, 'the page moved')
    await sleep(300)
    check(
      (await field2.inputValue()) === `${base}/mine`,
      'a page that loads does not replace what the operator types'
    )
    await field2.press('Enter')
    await waitFor(async () => (await pageUrl(deck2)) === `${base}/mine`, 'the page off air moves')
    check(
      (await deckUrl(deck2)) === `${base}/mine` && !(await session()).state.webHold,
      'off air: a typed address changes the page and the deck'
    )
    await app.closeWindowOf(prep2.url())

    // On air: Interact button in Prepare toggles Interact on and off.
    const interactBtn = prep.getByRole('button', { name: /^Interact/ })
    check(!(await interactBtn.isDisabled()), 'on air: the Interact button is enabled')
    await interactBtn.click()
    await waitFor(async () => (await interactBtn.getAttribute('aria-pressed')) === 'true', 'Interact on from Prepare')
    check((await send()) === true, 'on air with Interact on: input accepted')
    await interactBtn.click()
    await waitFor(async () => (await interactBtn.getAttribute('aria-pressed')) === 'false', 'Interact off from Prepare')
    check((await send()) === false, 'on air with Interact off: input refused again')

    await prep.evaluate((d) => window.api.setWebInteract(d, true), deck.id)
    check(
      (await prep.evaluate(([d, i]) => window.api.webInput(d, i), [deck.id, click])) === true,
      'Prepare input accepted on air while Interact is on'
    )
    check(
      (await prep.evaluate(([d, i]) => window.api.webInput(d, i), [deck2.id, click])) === false,
      'Prepare window cannot send input to another web deck'
    )
    await app.closeWindowOf(prep.url())
    await waitFor(async () => (await send()) === false, 'closing Prepare drops Interact')
    check((await send()) === false, 'closing Prepare drops Interact')

    // D / Shift+D jump between ready web decks, and leaving air clears Interact.
    await app.webFrame(deck2.id)
    await waitFor(async () => (await web())[deck2.id]?.status === 'ready', 'second page ready')
    await win.evaluate((d) => window.api.setWebInteract(d, true), deck.id)
    check((await send()) === true, 'Interact on again while live: input accepted')
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('d')
    await waitFor(async () => (await session()).state.shown?.web?.deckId === deck2.id, 'D to deck2')
    check(true, 'D takes the next deck (a ready web deck)')
    await win.keyboard.press('Shift+D')
    await waitFor(async () => (await session()).state.shown?.web?.deckId === deck.id, 'Shift+D to deck')
    check(true, 'Shift+D takes the previous deck')
    check((await send()) === false, 'Interact cleared when leaving air: back on air, input is refused')

    // Sign out is refused while a web page is on air.
    const signOutErr = await win.evaluate(() =>
      window.api.signOutWeb().then(
        () => null,
        (e) => (e instanceof Error ? e.message : String(e))
      )
    )
    check(
      typeof signOutErr === 'string' &&
        signOutErr.endsWith('Take another deck first, then sign out.'),
      'Sign out refused while a web page is on air'
    )

    // Navigate while live: the helper gets the new address (no real page to render).
    await win.evaluate(([d, u]) => window.api.setWebUrl(d, u), [deck.id, `${base}/other`])

    // Kill the fake helper: main holds, restarts it and reopens the page.
    await app.killWebEngine()
    st = await waitFor(
      async () => ((await session()).state.webHold ? (await session()).state : null),
      'HOLD after the helper died'
    )
    check(st.webHold === true, 'helper killed while on air: HOLD')
    const dbg = await waitFor(async () => {
      const d = await web()
      return d && d[deck.id] ? d[deck.id] : null
    }, 'the page is reopened')
    console.log(
      'page after the helper died:',
      JSON.stringify(dbg),
      'engine:',
      JSON.stringify(await engine())
    )
    check(dbg.status === 'loading' || dbg.status === 'ready', 'the page was reopened')

    const again = await engine()
    check(again.ready === true, 'the supervisor restarted the helper')

    // Reopened after a crash: no frame seen yet, so Resume web is refused until ready.
    st = await dispatch({ type: 'resumeWeb' })
    check(st.webHold === true, 'Resume web is refused while the page is not ready')

    await app.webFrame(deck.id)
    await waitFor(async () => (await web())[deck.id]?.status === 'ready', 'page ready again')
    st = await dispatch({ type: 'resumeWeb' })
    console.log(`EV ${Date.now()} test resumeWeb answered`)
    check(st.webHold === false && st.shown?.web?.deckId === deck.id, 'Resume web ends HOLD')

    // B after HOLD ends HOLD and turns Black on; B off is refused while the page is not ready.
    console.log(`EV ${Date.now()} test second kill`)
    await app.killWebEngine()
    await waitFor(async () => (await session()).state.webHold, 'HOLD after second helper kill')
    await waitFor(async () => (await engine())?.ready === true, 'supervisor restarted again')
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('b')
    st = await waitFor(
      async () => ((await session()).state.black ? (await session()).state : null),
      'B on after HOLD'
    )
    check(st.black && !st.webHold, 'B after HOLD goes black and ends HOLD')
    console.log(`EV ${Date.now()} test presses B off`)
    await win.keyboard.press('b')
    await sleep(400)
    st = (await session()).state
    console.log(`EV ${Date.now()} test reads black=${st.black}`)
    check(st.black === true, 'B off is refused while the page is not ready')
    await app.webFrame(deck.id)
    await waitFor(async () => (await web())[deck.id]?.status === 'ready', 'page ready after black')
    await win.keyboard.press('b')
    await waitFor(async () => !(await session()).state.black, 'B off once ready')

    // Switching event keeps the live web page on air (and closes off-air pages); taking a slide
    // of the new event closes the old live web page.
    await win.click('.newbtn')
    await win.fill('[data-testid=new-event-name]', 'Other Event')
    await win.press('[data-testid=new-event-name]', 'Enter')
    await win.locator('[role=tab][aria-selected=true]', { hasText: 'Other Event' }).waitFor()
    const otherEvent = await waitFor(
      async () => {
        const id = (await session()).eventId
        return id && id !== eventId ? id : null
      },
      'second event selected'
    )
    await win.setInputFiles('[data-testid=file-input]', path.join(root, 'fixtures/sample.pdf'))
    await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })
    st = (await session()).state
    check(st.shown?.web?.deckId === deck.id, 'switching event keeps the live web page on air')
    const open = await web()
    check(
      Object.keys(open).length === 1 && Boolean(open[deck.id]),
      `only the live page stays open (${Object.keys(open)})`
    )
    const pdf = await win.evaluate((e) => window.api.listDecks(e), otherEvent)
    st = await dispatch({ type: 'selectDeck', deckId: pdf[0].id })
    check(Boolean(st.shown && !st.shown.web), 'a slide of the new event goes on air')
    await waitFor(
      async () => Object.keys(await web()).length === 0,
      'the old page closes after leaving air'
    )
    check(true, 'taking a slide of the new event closes the web page window')

    // Off air: Sign out succeeds.
    st = await dispatch({ type: 'offAir' })
    check(!st.shown, 'off air before sign out')
    await win.evaluate(() => window.api.signOutWeb())
    check(true, 'Sign out succeeds when no web page is on air')
  } finally {
    await app.close().catch(() => undefined)
  }
}

try {
  await main()
  console.log('all web bridge end-to-end checks passed')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  server.close()
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
}
