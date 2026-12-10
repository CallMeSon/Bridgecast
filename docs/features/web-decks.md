# Web decks

### F-031 Web decks
- Status: active
- Area: decks / web
- Behavior:
  - A deck can be a web page (Canva in present mode, YouTube, any https page) added with Add web page. Each web deck is one hidden page whose picture and sound are captured into HDMI, OMT/NDI and the operator monitor. Chips: Loading, Ready, Error, HOLD. Only http and https addresses load.
  - A page can only go on air once it is Ready (the ready gate: a captured frame has arrived); "Web page not ready" otherwise.
  - Live, a page cannot open pop-ups or ask for camera, microphone, location or notifications; downloads are cancelled; the page blocks ads and trackers (`PPT_ADBLOCK=0` turns it off). The page is one normal browser profile for the whole machine; "Sign out of all websites" is refused while a page is on air.
  - The page zoom (50% to 200%) changes the page itself, is saved per deck, and is refused while the page is live and not frozen.
  - Switching event or opening Home leaves a live web page on air. Needs the network, so it is the only part of a show that does. Known limits: a captured page has no focus (`document.hasFocus()` is false), DRM video does not play, and on Windows a page window clamped below the canvas size shows a warning above Program.
  - A Canvas change while a page is open resizes the page and its capture follows: no reopen, and the old size is never kept. A web deck has no Fit, Fill or Stretch: the page is Canvas-sized.
- Code: src/main/web, src/shared/web.ts, src/renderer/src/web-pages.ts, src/renderer/src/stream.ts, src/renderer/src/stream-capture.ts, src/renderer/src/components/AddWebDialog.tsx, src/renderer/src/components/WebPrecapture.tsx
- Tests:
  - src/main/web/web-host.test.ts
  - src/main/web/policy.test.ts
  - src/shared/web.test.ts
  - src/renderer/src/web-pages.test.ts
  - e2e/web.mjs › "take refused while the page is loading"
  - e2e/web.mjs › "popup refused while the page is live"
  - e2e/web.mjs › "150% zoom while frozen: innerWidth 1280"
  - e2e/web.mjs › "switching event keeps the live web page on air"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2026-12-11 (owner): a live page's capture follows a Canvas change

### F-032 Web page HOLD
- Status: active
- Area: decks / web
- Behavior:
  - HOLD (chip HOLD, button "Resume web") starts on events only: a failed main-frame load, a crashed or unresponsive page, or an ended capture track. The output keeps the last good frame.
  - Reload, Back, Forward and Edit URL on the live page (not frozen) go to HOLD first and only then navigate, so the audience never sees a reload or an error page.
  - The operator decides: take another deck, K or B, or Resume web once the page is Ready again. HOLD never ends by itself, and K or B off is refused while the page is not Ready.
- Code: src/main/web/web-host.ts, src/main/web/host-rules.ts, src/main/state.ts, src/renderer/src/components/HoldWarning.tsx
- Tests:
  - src/main/web/web-host.test.ts
  - src/main/web/host-rules.test.ts
  - src/main/state.test.ts
  - e2e/web.mjs › "Edit URL while live goes to HOLD first"
  - e2e/web.mjs › "HOLD pauses the stream and keeps it on the output"
  - e2e/web.mjs › "B off is refused while the page has failed"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md

### F-033 Prepare window and Interact
- Status: active
- Area: decks / web
- Behavior:
  - Prepare window (deck menu, Prepare…): a small browser (Back, Forward, Reload or Stop, Home, address field, More menu) where the operator clicks and types in the page while it is not on air or while the output is frozen; live and not frozen it refuses clicks and typing unless Interact is on.
  - View: Fit draws the whole page, 100% draws one page pixel per screen pixel and pans by drag, wheel, arrow keys or the mini-map. The window remembers its size and position per PC.
  - Interact is on by default for a page not on air and is turned on by a press on air; it goes off when the deck goes live, leaves air or Prepare closes. On air, clicks reach the audience: the banner says so and Esc turns Interact off (F6 moves to the address field). The operator monitor has the same switch on the live page.
  - Known limit: native pop-up lists (select, date pickers, autofill) are not drawn in the preview (use keyboard focus + arrow keys); a Prepare window only works for decks of the open event.
- Code: src/main/web/prepare-window.ts, src/main/web/interact.ts, src/renderer/src/PrepareView.tsx, src/renderer/src/prepare-ui.ts, src/renderer/src/use-web-interact.ts
- Tests:
  - src/main/web/interact.test.ts
  - src/main/web/prepare-window.test.ts
  - src/renderer/src/use-web-interact.test.ts
  - src/renderer/src/prepare-ui.test.ts
  - e2e/web.mjs › "Prepare input refused while the deck is live and not frozen"
  - e2e/web.mjs › "Interact on: input accepted while live and not frozen"
  - e2e/web.mjs › "the Prepare preview shows the page stream"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md

### F-034 Web pages through WebView2 (Windows)
- Status: windows-only
- Area: decks / web
- Behavior:
  - On Windows with the WebView2 runtime the pages run in `native/web-bridge` hosting WebView2, so Google sign-in works; the window is captured with `desktopCapturer` and its sound comes through the helper's PCM pipe. Without it, or with `PPT_WEB_BACKEND=electron`, an Electron page window is used.
  - The helper window is parked outside every display so the mouse pointer is never painted into the page. A hung helper (a rejected ping in 1000 ms) is restarted and its pages reopened; after three restarts the open pages move to Electron.
  - Linux has no WebView2: Settings > "Use Chrome for web pages" (default off, applies after a restart) drives the PC's non-Snap Chrome through `native/web-bridge-linux`, and "Sign in to Google" opens Chrome on the Bridgecast profile. The personal Chrome profile is never touched.
- Code: src/main/web/webview2-backend.ts, src/main/web/web-engine-supervisor.ts, src/main/web/web-engine.ts, src/main/web/backend-choice.ts, src/main/web/linux-browser.ts, src/main/web/chrome-signin.ts, src/main/web/fake-web-engine.ts, native/web-bridge, native/web-bridge-linux, src/renderer/src/components/WebChromeSection.tsx
- Tests:
  - src/main/web/web-engine-supervisor.test.ts
  - src/main/web/backend-choice.test.ts
  - src/main/web/webview2-runtime.test.ts
  - e2e/web-bridge.mjs › "helper killed while on air: HOLD"
  - e2e/web-bridge.mjs › "the supervisor restarted the helper"
- Manual: docs/test-checklist.md › "Deck web di WebView2 (Windows, helper `web-bridge`)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2026-11-17 WebView2 backend added (plan 2026-11-17-webview2-web-bridge.md)
