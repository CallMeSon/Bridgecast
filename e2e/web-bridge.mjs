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
import { launchApp } from './driver/index.mjs'
import { installConsoleGuard } from './console-guard.mjs'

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

    await waitFor(async () => (await web())[deck.id]?.status === 'loading', 'page loading')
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

    let st = await dispatch({ type: 'selectDeck', deckId: deck.id })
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

    await app.webFrame(deck.id)
    await waitFor(async () => (await web())[deck.id]?.status === 'ready', 'page ready again')
    st = await dispatch({ type: 'resumeWeb' })
    check(st.webHold === false && st.shown?.web?.deckId === deck.id, 'Resume web ends HOLD')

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
