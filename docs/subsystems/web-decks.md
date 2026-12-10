# Subsystem: web decks

A web deck is a deck whose content is a live web page (Canva in present mode, YouTube, any
https page). One page per deck; its picture and sound are captured into every output.

## Pieces

| Module                                                                                      | Responsibility                                                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/shared/web.ts`                                                                         | Types (`WebStatus`, `WebNavState`, `WebOutputs`, `WebChromeStatus`, `PrepareInput`), URL sanitizing, zoom constants |
| `src/main/web/web-host.ts`                                                                  | **WebHost**: one page per deck, ready gate, HOLD, status, snapshots, Interact                                       |
| `src/main/web/host-rules.ts`                                                                | Pure rules: hold-before-navigate, nav coalescing, capture warnings, sender checks                                   |
| `src/main/web/policy.ts`                                                                    | Pure policy: Prepare input validation, zoom rules                                                                   |
| `src/main/web/page-backend.ts`                                                              | The `PageBackend` interface                                                                                         |
| `src/main/web/electron-page-backend.ts`                                                     | Hidden Electron `BrowserWindow` backend                                                                             |
| `src/main/web/webview2-backend.ts`                                                          | Windows: drives `web-bridge.exe` (WebView2)                                                                         |
| `src/main/web/web-engine.ts`                                                                | JSON-lines wrapper around the helper                                                                                |
| `src/main/web/web-engine-supervisor.ts`                                                     | Ping, restart and give-up logic for the helper                                                                      |
| `src/main/web/backend-choice.ts`                                                            | Pure backend selection                                                                                              |
| `src/main/web/linux-browser.ts`                                                             | Linux Chrome detection, profile root, helper script                                                                 |
| `src/main/web/chrome-signin.ts`                                                             | Opens Chrome on the Bridgecast profile for Google sign-in                                                           |
| `src/main/web/prepare-window.ts`                                                            | The Prepare window and its IPC                                                                                      |
| `src/main/web/interact.ts`                                                                  | Interact switches and their owning window                                                                           |
| `src/main/web/adblock.ts`                                                                   | Ghostery ad/tracker blocking                                                                                        |
| `src/main/web/web-log.ts`                                                                   | `<userData>/web.log`                                                                                                |
| `src/renderer/src/web-pages.ts`, `stream.ts`, `stream-capture.ts`                           | Page/capture hooks for the outputs and monitor                                                                      |
| `src/renderer/src/use-web-interact.ts`                                                      | Interact state and keyboard hand-off in the operator window                                                         |
| `src/renderer/src/components/WebPrecapture.tsx`, `WebChromeSection.tsx`, `AddWebDialog.tsx` | UI                                                                                                                  |
| `src/renderer/src/PrepareView.tsx`, `prepare-view.ts`, `prepare-ui.ts`                      | Prepare window UI                                                                                                   |
| `native/web-bridge`                                                                         | Windows C# helper hosting WebView2 per page                                                                         |
| `native/web-bridge-linux`                                                                   | Linux helper that drives the PC's Chrome                                                                            |

## Lifecycle

1. **Add web page** (Decks panel or Home): URL is sanitized (`http`/`https` only), a deck
   with `source: 'web'` is stored, a placeholder snapshot becomes its single slide, and
   the Prepare window opens.
2. **Page opens** in the chosen backend for the deck's URL and profile.
3. **Status** starts Loading. When the main frame has loaded, the page is Ready _as a
   page_; the chip and the UI show it.
4. **Ready gate**: the deck can go on air only once an app output window has received a
   first captured frame and reported `web:frame`. `web:outputs` says which outputs count.
   Before that a take is refused with "Web page not ready".
5. **Live**: the outputs capture the page; the Program shows the stream. Next/Prev are
   forwarded to the page as arrow keys and never move the deck position.
6. **HOLD** when the live page fails (below).

## HOLD

HOLD starts only from events (no connection polling), when the live page:

- fails a main-frame load,
- crashes,
- is unresponsive (Chromium's own hang detection, then 5 s more),
- loses its capture track (ended stream).

What happens:

- The output keeps the **last good frame** (a copy of the last shown frame on top of the
  paused stream).
- The deck chip shows HOLD and the deck stays "on air" visually.
- **Reload, Back, Forward or Edit URL** on the live page go to HOLD _first_ and only then
  navigate, so the audience never sees a reload or an error page.
- The operator decides: take another deck, K or B, or **Resume web** once the page is
  Ready again. HOLD never ends by itself.
- Turning K or B off is refused while the page behind is not ready, so a failed page can
  never come back by accident. Unfreeze onto a page that is not ready is refused too.
- A page that is already loaded keeps showing when the internet drops; HOLD comes with the
  next failed load.

## Backends

| Backend    | Platform              | What it is                                                      |
| ---------- | --------------------- | --------------------------------------------------------------- |
| `webview2` | Windows               | `web-bridge.exe` hosts WebView2 per page (Google sign-in works) |
| `chrome`   | Linux, opt-in         | The PC's own non-snap Chrome, driven by the helper script       |
| `electron` | Everywhere (fallback) | Hidden Electron `BrowserWindow`, captured by tab capture        |
| `fake`     | e2e                   | `FakeWebEngine` behind the helper interface                     |

`chooseWebBackend` (`backend-choice.ts`) decides once at start:

- `PPT_WEB_BACKEND=electron` always wins;
- Windows uses WebView2 when the helper is in the build _and_ the WebView2 runtime exists;
  otherwise Electron (with a note when the helper is there but the runtime is not);
- Linux uses Chrome only when Settings → "Use Chrome for web pages" is on, a usable
  browser was detected and the helper exists; otherwise Electron (with a note);
- macOS and everything else use Electron.

The setting is read once at start, so changing it applies after a restart. On Linux Chrome
is used for Google sign-in because sites see a real browser; the Bridgecast profile
`<userData>/web-profile/default` is used, never the operator's personal profile. If
anything fails, the app falls back to Electron.

## Helper supervision

`WebEngineSupervisor` pings the Windows helper every 1000 ms; a rejected ping means a hang.
It holds the pages, restarts the helper, reopens them at their last address, and after
three restarts reports once and `WebHost.switchBackend` moves the pages to Electron. A
page crash is reported per page.

## Prepare window

`#/prepare?deck=<id>` is a small browser for one web deck:

- Back, Forward, Reload (Stop while loading), Home (the deck address), an address field and
  a More menu.
- View: **Fit** shows the whole page; **100%** is one page pixel per screen pixel and pans
  by drag, wheel, arrow keys or the mini-map.
- **Interact**: clicks and typing reach the page. It is on by default for a page that is
  not on air; on air it is turned on by a press, and it turns off when the deck goes live,
  leaves air, or the Prepare window closes. While on air, the banner says the clicks reach
  the audience; Esc turns it off.
- **Page zoom** (50–200%, More menu) changes the page itself, so every output shows it. It
  is saved per deck and refused while the page is live and not frozen.
- Status line: Not on air / Frozen / Live.
- The window remembers its size and position per machine.

The operator monitor has the same Interact switch next to the Program tally, with the
banner "INTERACTING: your clicks reach the audience. Esc to stop." Esc sends one Escape
to the page and releases the keyboard; F6 moves to the address field.

## Profiles, privacy and limits

- All web decks share one browser profile (one saved login). A deck may get its own
  profile (`DeckMeta.web.profile`).
- "Sign out of all websites" (Prepare → More) clears the profile; refused while a web
  page is on air.
- Ads and trackers are blocked with Ghostery lists, cached on disk, best effort, never
  blocking the show (`PPT_ADBLOCK=0` turns it off).
- The user agent is Chrome's, without Electron/app tokens.
- A live page cannot open pop-ups or ask for camera, microphone, location or
  notifications; downloads are cancelled.
- Known limits: a captured page has no focus (`document.hasFocus()` is false); on Windows
  the operator is warned if a page window cannot get the canvas size (it may be larger than the
  screen);
  Google sign-in may refuse an embedded browser (use the Canva email sign-in); DRM video
  does not play; native pop-up lists (`<select>`, date pickers) are not drawn in the
  preview; a Prepare window only works for decks of the open event.

## Diagnostics

`<userData>/web.log` records helper lifecycle, loads, capture and HOLD. The operator UI
shows the page status, warning and error copy.

## Tests

- Unit: `web-host.test.ts`, `host-rules.test.ts`, `policy.test.ts`, `page-backend.test.ts`,
  `web-engine.test.ts`, `web-engine-supervisor.test.ts`, `backend-choice.test.ts`,
  `chrome-signin.test.ts`, `prepare-window.test.ts`, `linux-browser.test.ts`,
  `webview2-runtime.test.ts`, plus `src/shared/web.test.ts` and
  `src/renderer/src/web-pages.test.ts`, `use-web-interact.test.ts`.
- E2E: `npm run test:e2e:web` (Electron backend), `test:e2e:web-bridge` (helper path with
  the fake engine), `test:e2e:web-bridge:real` (diagnostic with the real helper on
  Windows), `test:e2e:web-bridge:canvas` (real helper, canvas larger than the screen). Real-Canva checks are in [`test-checklist.md`](../test-checklist.md).
