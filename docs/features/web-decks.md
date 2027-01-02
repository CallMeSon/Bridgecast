<!-- acceptance: required -->
# Web decks

### F-031 Web decks
- Status: active
- Area: decks / web
- Acceptance:
  - AC-031.1 Given an event, when the operator adds a web page with an address, then a deck with source `web` appears in Decks with one slide and its page URL.
    [auto: web › "web deck added with its URL"]
  - AC-031.2 Given an address whose scheme is not http or https (for example `javascript:alert(1)`), when it is submitted, then it is refused with exactly "Enter a web address that starts with https://.".
    [auto: web › "javascript: is refused with the exact message"]
  - AC-031.3 Given an address typed without a scheme, when it is submitted, then `https://` is put in front; given an `http://` address, then it is accepted with the warning "This page is not secure (http). Use https if the site supports it.".
    [none]
  - AC-031.4 Given text that is not an address (it contains spaces, or it has no dot, colon or slash), when it is submitted, then it becomes the Google search `https://www.google.com/search?q=<encoded text>`; `localhost` is still treated as a host.
    [none]
  - AC-031.5 Given a web deck added without a name, when its page first loads, then the deck is renamed after the page title (cleaned, at most `DECK_NAME_MAX` characters), else after the domain without `www.`; an address without a page title is named by its domain when it is added.
    [none]
  - AC-031.6 Given a web deck, then it has exactly one slide whose image is a snapshot of the page; the snapshot is renewed when the page finishes loading and when the deck leaves air.
    [none]
  - AC-031.7 Given a web deck, then its page is one hidden window, never visible to the operator or the audience, whose content size is the Canvas (1920×1080 by default).
    [auto: web › "host window content size equals the canvas"]
  - AC-031.8 Given the Canvas changes, then every web page window is resized to it, and a page window clamped by the screen keeps its warning instead.
    [none]
  - AC-031.9 Given a ready web deck is taken, then the HDMI output shows the captured page, not black.
    [auto: web › "HDMI output shows the live web page (not black)"]
  - AC-031.10 Given a page that asks for HTML full screen (YouTube and Canva Present do), by its button or by its own key, on air or in Prepare, then its video or presentation fills the Canvas on every output, and stays so after Interact is off; the page window stays hidden at the canvas size, never takes the focus, and the Program state does not change.
    [auto: web › "the page really is full screen"]
    [auto: web › "HTML full screen keeps the page window hidden at the canvas size"]
  - AC-031.11 Given a page in HTML full screen, when it is left by the page's button or key, then the page is as before in a window that is still hidden at the canvas size; a Canvas change is followed, and a reload or a new address ends it without a black picture.
    [auto: web › "the page really left full screen"]
    [auto: web › "leaving HTML full screen keeps the page window hidden at the canvas size"]
  - AC-031.12 Given a live web page (not frozen), when the operator presses Next or Prev, then exactly one arrow keyDown and keyUp per press reach the page; two presses move the page twice.
    [auto: web › "two presses = counter 2 (one key per press)"]
  - AC-031.13 Given the same Next/Prev presses, then the deck position and the take do not change.
    [auto: web › "position and take unchanged after Next/Prev on the live page"]
  - AC-031.14 Given a web page, then it never takes the keyboard focus from the app window.
    [auto: web › "the page did not take the focus from the app"]
  - AC-031.15 Given a web page, then its user agent is Chrome's, without an `Electron/` token and without the app name, so sites see a normal browser.
    [none]
  - AC-031.16 Given a web page that is still loading, when the operator takes it, then the take is refused and the output keeps what it showed.
    [auto: web › "take refused while the page is loading"]
  - AC-031.17 Given a web page whose main-frame load failed, when the operator takes it, then the take is refused.
    [auto: web › "take refused for a page that could not load"]
  - AC-031.18 Given a page that has loaded and delivered a captured frame from an active output (or the operator window when no output is active), when it is taken, then it goes on air.
    [auto: web › "take accepted once ready"]
  - AC-031.19 Given the next take is a web deck that is not ready, then Info says exactly "Web page not ready".
    [none]
  - AC-031.20 Given a Prepare window, then its capture never opens the ready gate (only active outputs, else the operator window, count).
    [none]
  - AC-031.21 Given a page that has delivered no capture frame for 8 s, then the operator is warned "The page is loaded but its window cannot be captured. The output shows the last snapshot." once it is loaded, or "The page is still loading. It may be blocked or unreachable; open Prepare, then Reload." while it is still loading.
    [none]
  - AC-031.22 Given a live page, when it tries to open a popup, then the popup is refused.
    [auto: web › "popup refused while the page is live"]
    [auto: web-helper › "a page on air opens no window"]
  - AC-031.23 Given a page that is not on air, when it opens a popup, then it opens as a normal window on the operator display (for sign-in); a link that wants a new tab loads in the same page instead.
    [auto: web-helper › "the same page opens its window off air"]
  - AC-031.24 Given a page, when it asks for camera, microphone, location, notifications, MIDI, USB, HID, serial or clipboard read, then it is denied; full screen and sanitized clipboard writes are allowed.
    [auto: web › "camera request denied"]
    [auto: web-helper › "a page gets no camera, microphone or location"]
    [auto: web-helper › "a page reads no clipboard"]
  - AC-031.25 Given popup and camera requests, then nothing on air changes.
    [auto: web › "nothing on air changed after the popup and camera requests"]
  - AC-031.26 Given a web page, then every download is cancelled.
    [auto: web-helper › "a page starts no download"]
  - AC-031.27 Given a web page, then ads and trackers are blocked as best effort; `PPT_ADBLOCK=0` turns it off, and a failure (no network on first run, a bad cache) leaves the page working unblocked.
    [none]
  - AC-031.28 Given a web page on air, when the operator signs out of all websites, then it is refused with exactly "Take another deck first, then sign out."; with no web page on air it asks "Sign out of all websites on this PC? Web decks will reload.", clears the profile's storage and cache, and reloads the pages.
    [manual: test-checklist › "Deck web (browser source)"]
  - AC-031.29 Given a web page, then only http and https documents load in the main frame (mail, app, file, javascript and data URLs are blocked); subframes may also hold about:, blob: and data: documents.
    [auto: web-helper › "a page cannot leave http and https"]
    [auto: web-helper › "a deck with another kind of address is refused"]
  - AC-031.30 Given two web decks, when the page zoom of one changes, then the other deck on the same origin stays at 100% (the zoom is per deck, not per origin).
    [auto: web › "a second deck on the same origin stays at 100%"]
  - AC-031.31 Given a page zoom, then it is saved on the deck and applied again after Reload and after navigation.
    [auto: web › "zoom 125% kept after Reload"]
  - AC-031.32 Given 150% page zoom, then the page itself is zoomed: on a 1920-wide canvas its `innerWidth` is 1280.
    [auto: web › "150% zoom while frozen: innerWidth 1280"]
  - AC-031.33 Given a live page that is not frozen, when the page zoom is changed, then it is refused with exactly "Freeze first or take another deck, then change the page zoom.".
    [auto: web › "page zoom refused with the exact message while live and not frozen"]
  - AC-031.34 Given that refusal, then the page keeps its old zoom (`innerWidth` stays 1920 at 100%).
    [auto: web › "refused zoom changed nothing"]
  - AC-031.35 Given a page zoom other than 100%, then the view row shows "Page zoom N%" with a warning icon; at 100% it shows nothing.
    [none]
  - AC-031.36 Given a live web page, when the operator presses D, then the first slide of the next deck with slides is taken (across sections).
    [auto: web › "D takes the next deck (a ready web deck)"]
  - AC-031.37 Given a live web page, when the operator presses Shift+D, then the first slide of the previous deck with slides is taken.
    [auto: web › "Shift+D takes the previous deck"]
  - AC-031.38 Given a live web page, when the operator switches event or opens Home, then the page stays on air and shown, canvas and take do not change.
    [auto: web › "switching event keeps the live web page on air"]
  - AC-031.39 Given the event switch, then only the live page of the old event stays open; the other pages of the old event close.
    [auto: web › "only the live page stays open"]
  - AC-031.40 Given a slide of another event is taken, then the old web page closes after it has left air (it is snapshotted first).
    [auto: web › "taking a slide of the new event closes the web page window"]
  - AC-031.41 Given Home and Delete on the on-air event tab, then shown, canvas and take stay unchanged and the on-air tab cannot be closed.
    [auto: web › "Home and Delete on the air event tab leave shown, canvas and take unchanged"]
  - AC-031.42 Given a captured page, then `document.hasFocus()` is false: the page never holds the focus (known limit).
    [none]
  - AC-031.43 Given a page window clamped below the Canvas size, then the operator sees above Program "The web page is WxH on this PC, not the canvas size WxH. The output shows it stretched. Use a smaller canvas, or check the display settings." and the output shows the page stretched.
    [none]
  - AC-031.44 Given a web page on air, then only that page is heard on this PC, and only once; Black, KV, deck Mute, Mute all or a level of 0 silences it, and every other page stays muted.
    [auto: web-sound › "route Local: the page on air is heard once"]
    [auto: web-sound › "master Mute silences a web page"]
    [auto: web-sound › "deck Mute silences a web page"]
    [auto: web-sound › "Black silences a web page"]
    [auto: web-sound › "the KV silences a web page"]
    [manual: test-checklist › "Deck web (browser source)"]
  - AC-031.45 Given no network, then a web deck is the only part of the show that fails: other decks still play, and a page already loaded keeps showing what it has until it fails.
    [manual: test-checklist › "Deck web (browser source)"]
  - AC-031.46 Given a live web page, when the Canvas changes, then the page is resized and its capture
    follows without a reopen; the old size is never kept.
    [none]
  - AC-031.47 Given a web deck, then it has no Fit, Fill or Stretch: the page is Canvas-sized.
    [none]
- Code: src/main/web, src/shared/web.ts, src/renderer/src/web-pages.ts, src/renderer/src/stream.ts, src/renderer/src/stream-capture.ts, src/renderer/src/components/AddWebDialog.tsx, src/renderer/src/components/WebPrecapture.tsx
- Tests:
  - src/main/web/web-host.test.ts
  - src/main/web/policy.test.ts
  - src/shared/web.test.ts
  - tauri/src-tauri/src/library.rs
  - tauri/src-tauri/src/protocol.rs
  - src/renderer/src/web-pages.test.ts
  - e2e/web.mjs › "take refused while the page is loading"
  - e2e/web.mjs › "popup refused while the page is live"
  - e2e/web.mjs › "150% zoom while frozen: innerWidth 1280"
  - e2e/web.mjs › "switching event keeps the live web page on air"
  - e2e/web-helper.mjs › "a page on air opens no window"
  - e2e/web-helper.mjs › "a page gets no camera, microphone or location"
  - e2e/web-helper.mjs › "a page starts no download"
  - e2e/web-helper.mjs › "a page cannot leave http and https"
  - e2e/web-sound.mjs › "route Local: the page on air is heard once"
  - e2e/web-canvas.mjs › "HDMI gets the page at its new size"
  - e2e/web-canvas.mjs › "a click on full screen fills the Canvas on every output"
  - e2e/web-canvas.mjs › "off air: a click on full screen fills the Canvas in Prepare"
  - e2e/web-canvas.mjs › "the F key of the page fills the Canvas"
  - e2e/web-canvas.mjs › "Esc stops Interact and the page stays full screen"
  - e2e/web-canvas.mjs › "full screen leaves the page windows where they are, never in front"
  - e2e/web-canvas.mjs › "the button of the page leaves full screen"
  - e2e/web-canvas.mjs › "full screen follows a Canvas change"
  - e2e/web-canvas.mjs › "a reload in full screen shows no black picture"
  - e2e/web-canvas.mjs › "HDMI shows only whole pictures on the way"
  - e2e/web-canvas.mjs › "a click with Interact lands on the button"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2026-12-11 (owner): a live page's capture follows a Canvas change
  - 2026-12-24 (owner) the page on air is heard once, and Mute and a level of 0 silence it (#62, #208)
  - 2026-12-24 (owner) deck volume and master set the page's level (AC-019.23)

### F-032 Web page HOLD
- Status: active
- Area: decks / web
- Acceptance:
  - AC-032.1 Given a live page whose main-frame load failed, then HOLD starts.
    [auto: web › "server stopped + Reload while live: webHold true"]
  - AC-032.2 Given HOLD, then the Program state has `webHold` true and the tally reads HOLD.
    [none]
  - AC-032.3 Given HOLD, then the output pauses its stream element (no poster) and keeps it on screen.
    [auto: web › "HOLD pauses the stream and keeps it on the output"]
  - AC-032.4 Given HOLD, then the output still shows the last good frame when sampled over 2 s.
    [auto: web › "the output still shows the last frame"]
  - AC-032.5 Given HOLD, then the warning on Program offers the "Resume web" button.
    [auto: web › "the HOLD warning offers Resume web"]
  - AC-032.6 Given a live page (not frozen), when Reload, Back, Forward or Edit URL is used, then HOLD starts before the page navigates.
    [auto: web › "Edit URL while live goes to HOLD first"]
  - AC-032.7 Given that HOLD, then the output holds its stream while the new page loads.
    [auto: web › "the output holds its stream"]
  - AC-032.8 Given that HOLD, then the output keeps the last frame while the new page loads.
    [auto: web › "the output keeps the last frame while the new page loads"]
  - AC-032.9 Given HOLD and a page that is not ready, when Resume web is pressed, then it is refused and HOLD stays.
    [auto: web › "Resume web is refused while the new page is not ready"]
  - AC-032.10 Given HOLD and a page that is ready, when Resume web is pressed, then HOLD ends and the page shows again.
    [auto: web › "Resume web once the page is ready"]
  - AC-032.11 Given HOLD and a page that has failed (not ready), when Resume web is pressed, then it is refused.
    [auto: web › "Resume web is refused while the page has failed"]
  - AC-032.12 Given HOLD, when the operator presses B, then the output goes black and HOLD ends.
    [auto: web › "B after HOLD goes black and ends HOLD"]
  - AC-032.13 Given Black on over a failed page, when B is pressed again, then it is refused and the output stays black (the failed page never comes back by itself).
    [auto: web › "B off is refused while the page has failed (output stays black)"]
  - AC-032.14 Given the web helper process dies while its page is on air, then HOLD starts.
    [auto: web-bridge › "helper killed while on air: HOLD"]
  - AC-032.15 Given HOLD and a take of another deck, then HOLD ends with the new take.
    [none]
  - AC-032.16 Given HOLD and the operator presses K, then the KV goes on air and HOLD ends.
    [none]
  - AC-032.17 Given HOLD, then it never ends by itself, even after the page recovers: only Resume web, another take, K or B ends it.
    [none]
  - AC-032.18 Given a live page that crashed, did not respond for more than 5 s, or whose capture track ended, then HOLD starts (the page is reloaded behind the scenes after a crash, but HOLD stays).
    [none]
  - AC-032.19 Given HOLD after a deliberate navigation, then the warning says "The output holds the last good frame while the web page changes. Resume web when the page is ready."; after a lost connection it says "Web page lost its connection. The output holds the last good frame. Press K for the key visual or take the next deck.".
    [none]
  - AC-032.20 Given HOLD, then the deck's chip reads HOLD (it wins over the load state, also while frozen).
    [none]
  - AC-032.21 Given HOLD, then Resume web stays focusable but `aria-disabled` until the page is ready, with the hint "Resume web is available when the page is ready.".
    [none]
  - AC-032.22 Given HOLD on the live page, then the capture warning of that same deck is hidden (the HOLD warning explains it).
    [none]
  - AC-032.23 Given the page recovered after a helper restart, when the operator presses Resume web, then HOLD ends.
    [auto: web-bridge › "Resume web ends HOLD"]
  - AC-032.24 Given the output is frozen on the page, when Reload, Back, Forward or Edit URL is used, then no HOLD starts and unfreezing is refused until the page is Ready (AC-004.10).
    [manual: test-checklist › "Deck web (browser source)"]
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
- Acceptance:
  - AC-033.1 Given a web deck, when Prepare… is chosen from its deck menu, then a Prepare window opens for that deck (route `#/prepare?deck=<id>`).
    [auto: web › "the Prepare window opened"]
  - AC-033.2 Given a Prepare window already open for a deck, when Prepare… is chosen again, then the same window is focused (restored if minimized), not a second one.
    [none]
  - AC-033.3 Given the Prepare window, then it opens on the operator display, never on the HDMI display, and it can be resized (minimum 800×560).
    [none]
  - AC-033.4 Given the Prepare toolbar, then Back and Forward are disabled when the page cannot go there, and Back is disabled on a fresh page.
    [auto: web › "Back is disabled on the fresh page"]
  - AC-033.5 Given the address field, then it shows the page URL unless the operator is editing it; Escape cancels the edit and returns to the page URL.
    [none]
  - AC-033.6 Given a link clicked in the preview, then the address field shows the new URL (`/prepare2`).
    [auto: web › "the address shows /prepare2"]
  - AC-033.7 Given the link navigation, then Back becomes enabled.
    [auto: web › "Back is enabled after the link"]
  - AC-033.8 Given Back is pressed, then the page returns to the previous address (`/prepare`).
    [auto: web › "Back returns to /prepare"]
  - AC-033.9 Given the Prepare window, then its preview shows the page stream.
    [auto: web › "the Prepare preview shows the page stream"]
  - AC-033.10 Given the preview opened while the page loads, then its capture track has the Canvas size 1920×1080 at 30 fps (the format shared with the operator monitor and the ready-gate pre-capture).
    [auto: web › "the Prepare preview track has the Canvas size 1920x1080"]
  - AC-033.11 Given the preview at 100%, then one page pixel is one device pixel: the drawn page is 1920 / dpr CSS pixels wide.
    [auto: web › "100% draws the page at 1920 / dpr"]
  - AC-033.12 Given a cropped page at 100%, when the operator drags it, then the page pans and the email field is inside the stage.
    [auto: web › "the email field is inside the stage after panning"]
  - AC-033.13 Given the same view, when the operator clicks the email field and types, then the text lands in the page.
    [auto: web › "a click and typing at 100% land in the email field"]
  - AC-033.14 Given the zoom button in Fit, when it is clicked once, then it shows 100%.
    [auto: web › "the zoom button shows 100%"]
  - AC-033.15 Given the zoom button is clicked again, then it cycles to 200% (then 50%, then Fit).
    [auto: web › "the zoom button cycles to 200%"]
  - AC-033.16 Given 200%, then the page is drawn 3840 / dpr CSS pixels wide.
    [auto: web › "200% draws the page at 3840 / dpr"]
  - AC-033.17 Given 200% and a panned page, then the email field is still inside the stage.
    [auto: web › "the email field is inside the stage after panning at 200%"]
  - AC-033.18 Given 200% and a panned page, when the operator clicks the email field and types, then the text lands in the page.
    [auto: web › "a click and typing at 200% land in the email field"]
  - AC-033.19 Given a zoomed preview, when the operator presses Ctrl+-, then the preview zooms out one stop.
    [auto: web › "Ctrl+- zooms the preview out one step"]
  - AC-033.20 Given a zoomed preview, when Ctrl+wheel is used, then the preview zooms in about the pointer.
    [auto: web › "Ctrl+wheel up zooms the preview in"]
  - AC-033.21 Given a zoomed preview, when Ctrl+0 is pressed, then the preview fits the page again.
    [auto: web › "Ctrl+0 fits the page"]
  - AC-033.22 Given any preview zoom or pan, then the page itself does not change (`innerWidth` stays the same).
    [auto: web › "preview zoom does not change the page"]
  - AC-033.23 Given a deck that is not on air, then Interact starts on.
    [auto: web › "Interact starts on for a deck that is not on air"]
  - AC-033.24 Given Interact on, then it can be turned off from the button.
    [auto: web › "Interact can be turned off"]
  - AC-033.25 Given Interact off, when the operator clicks the page, then the click does not reach the page.
    [auto: web › "Interact off: a click does not reach the page"]
  - AC-033.26 Given Interact on, when the pointer is over a page button, then the stage shows the page's cursor (pointer).
    [auto: web › "hovering the button gives the pointer cursor"]
  - AC-033.27 Given a live page (not frozen) with Interact off, when Prepare input is sent, then it is refused.
    [auto: web › "Prepare input refused while the deck is live and not frozen"]
  - AC-033.28 Given the same page with Interact on, then input is accepted.
    [auto: web › "Interact on: input accepted while live and not frozen"]
  - AC-033.29 Given Interact turned off again, then input is refused.
    [auto: web › "Interact off again: input refused while live"]
  - AC-033.30 Given a frozen page, then input is accepted without Interact.
    [auto: web › "Prepare input accepted while frozen"]
  - AC-033.31 Given the frozen page, then the sent key reaches the page.
    [none]
  - AC-033.32 Given a live page, when Interact is turned on again, then input is accepted.
    [auto: web › "Interact on again while live: input accepted"]
  - AC-033.33 Given a deck that was on air with Interact on, when it leaves air and comes back, then input is refused (Interact was cleared).
    [auto: web › "Interact cleared when S left air: back on air, input is refused"]
  - AC-033.34 Given a page that is not on air, when Interact is turned on from Prepare, then main refuses it with exactly "Interact works only while the web page is on air. Take the deck first, then turn Interact on.".
    [auto: web › "Interact is refused for a page that is not on air, with the exact message"]
  - AC-033.35 Given a page dialog is open in the preview, when Esc is pressed, then the dialog closes.
    [auto: web › "Esc closed the page dialog"]
  - AC-033.36 Given Esc released the keyboard, then the focus is on the Interact button and the note "Keyboard released. Click the page to type again." shows for 4 s.
    [auto: web › "after Esc the focus is on the Interact button"]
  - AC-033.37 Given the page holds the keyboard, when F6 is pressed, then nothing is sent to the page.
    [auto: web › "F6 sends nothing to the page"]
  - AC-033.38 Given the deck is live and not frozen, when the page zoom is changed from Prepare, then it is refused with exactly "Freeze first or take another deck, then change the page zoom.".
    [auto: web › "on air: page zoom is refused with the exact message"]
  - AC-033.39 Given the deck is live, then the Interact button in Prepare is enabled.
    [auto: web › "on air: the Interact button is enabled"]
  - AC-033.40 Given the deck is live and Interact is off, then `webInput` returns false.
    [auto: web › "on air: webInput returns false"]
  - AC-033.41 Given the deck is live, when Interact is pressed in Prepare, then it turns on.
    [auto: web › "on air: Interact turns on from Prepare"]
  - AC-033.42 Given the deck is live with Interact on, then input is accepted.
    [auto: web › "on air with Interact on: input accepted"]
  - AC-033.43 Given the deck is live, when Interact is pressed again, then it turns off.
    [auto: web › "on air: Interact turns off again from Prepare"]
  - AC-033.44 Given the deck is live with Interact off, then input is refused again.
    [auto: web › "on air with Interact off: input refused again"]
  - AC-033.45 Given the Prepare window is resized to 800×560, then the page window stays 1920×1080.
    [auto: web › "the page window stays 1920x1080 with Prepare at 800x560"]
  - AC-033.46 Given a saved Prepare window size and position, then it is reused, clamped into the current displays (a spot that is no longer reachable is ignored).
    [none]
  - AC-033.47 Given a web deck of another event, then Prepare shows "This web page is not part of the open event. Close this window.".
    [none]
  - AC-033.48 Given Interact on, when the Prepare window closes or navigates, then the switch is dropped in main.
    [none]
  - AC-033.49 Given the Prepare banner, then it says "Not on air. Interact to click and type in the page." (or "Not on air. Interact is on: clicks and typing go to the page."), "On air. Turn on Interact to click and type in the page." (or "On air. Interact is on: your clicks reach the audience. Press Esc to stop."), or "Frozen. The output holds the last frame. Your clicks show on air after Unfreeze.".
    [none]
  - AC-033.50 Given a native pop-up list (select, date picker, autofill), then it is not drawn in the preview; the operator uses keyboard focus and arrow keys (known limit).
    [none]
  - AC-033.51 Given a cropped page with Interact off, when the wheel is used, then the preview pans instead of scrolling the page.
    [none]
  - AC-033.52 Given Interact on and a cropped page, when Space is held and the stage does not hold the keyboard, then dragging pans instead of clicking.
    [none]
  - AC-033.53 Given a live page, then the address field is open, its title says "Web address (on air: the output goes to HOLD first)", and a typed address does nothing before Enter.
    [auto: web-bridge › "on air: the address field is open"]
    [auto: web-bridge › "on air: a typed address does nothing before Enter"]
  - AC-033.54 Given a live page (not frozen), when an address is typed in the field and Enter is pressed, then HOLD starts first, the page and the deck get the new address, and the output keeps the last picture until Resume web.
    [auto: web-bridge › "on air: a typed address goes to HOLD and loads"]
    [auto: web-bridge › "Resume web puts the typed page on air"]
    [auto: web › "the output keeps the last frame while the new page loads"]
  - AC-033.55 Given a page off air, when an address is typed and Enter is pressed, then the page and the deck change at once, without HOLD.
    [auto: web-bridge › "off air: a typed address changes the page and the deck"]
  - AC-033.56 Given an address being typed, when a page loads meanwhile, then the typed text stays.
    [auto: web-bridge › "a page that loads does not replace what the operator types"]
- Code: src/main/web/prepare-window.ts, src/main/web/interact.ts, src/renderer/src/PrepareView.tsx, src/renderer/src/prepare-ui.ts, src/renderer/src/use-web-interact.ts, tauri/src-tauri/src/web/input.rs, tauri/src-tauri/src/web/prepare.rs, tauri/crates/web-host-rules-rs
- Tests:
  - src/main/web/interact.test.ts
  - src/main/web/prepare-window.test.ts
  - tauri/src-tauri/src/web/input.rs
  - tauri/src-tauri/src/web/prepare.rs
  - e2e/web-bridge.mjs › "Interact on: input reaches the page on air"
  - e2e/web-bridge.mjs › "Prepare window opened for the web deck"
  - e2e/web-bridge.mjs › "Prepare window never opens the ready gate"
  - e2e/web-bridge.mjs › "closing Prepare drops Interact"
  - e2e/web-bridge.mjs › "Sign out refused while a web page is on air"
  - src/renderer/src/use-web-interact.test.ts
  - src/renderer/src/prepare-ui.test.ts
  - e2e/web.mjs › "Prepare input refused while the deck is live and not frozen"
  - e2e/web.mjs › "Interact on: input accepted while live and not frozen"
  - e2e/web.mjs › "the Prepare preview shows the page stream"
  - e2e/web-canvas.mjs › "HDMI keeps the page before it until Resume web"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2026-12-28 (owner) the address in Prepare can be changed on air, over HOLD

### F-034 Web pages through WebView2 (Windows)
- Status: windows-only
- Area: decks / web
- Acceptance:
  - AC-034.1 (Windows) Given the web-bridge helper is in the build and the WebView2 runtime is installed, then web pages are hosted by `web-bridge` on WebView2.
    [auto: web-bridge › "the app uses the helper backend (PPT_ENGINE_FAKE)"]
  - AC-034.2 (Windows) Given `PPT_WEB_BACKEND=electron`, then the Electron page window is used even when WebView2 is available.
    [none]
  - AC-034.3 (Windows) Given the web-bridge helper but no WebView2 runtime, then the Electron page window is used and the operator sees "WebView2 is not installed on this PC. Web pages use the built-in browser." while it lasts.
    [none]
  - AC-034.4 (Windows) Given a WebView2 page, then its window is captured with `desktopCapturer` and its sound arrives through the helper's PCM pipe, not through the capture.
    [manual: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)"]
  - AC-034.5 (Windows) Given the helper window, then it is parked outside every display, so the mouse pointer is never painted into the captured page.
    [manual: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)"]
  - AC-034.6 (Windows) Given the helper died, then its pages are reopened by a restarted helper.
    [auto: web-bridge › "the page was reopened"]
  - AC-034.7 (Windows) Given a restarted helper, then it reports ready again.
    [auto: web-bridge › "the supervisor restarted the helper"]
  - AC-034.8 (Windows) Given a helper that does not answer a ping within 3000 ms (the supervisor pings every 1000 ms), then the supervisor holds its pages, replaces it and reopens them at their last addresses.
    [auto: web-snapshot › "a web helper that hangs during a snapshot is replaced"]
  - AC-034.9 (Windows) Given a helper that fails a fourth time, after three restarts (or one that cannot start at all), then main falls back to the Electron backend once, moves the open pages there, and reports "The web page helper keeps stopping. Web pages show their last snapshot until the app is restarted.".
    [none]
  - AC-034.10 (Windows) Given a helper window that cannot be captured, then the output shows the deck's last snapshot and the operator sees "The web page window cannot be captured. Showing the last snapshot." (never a screen fallback).
    [none]
  - AC-034.11 (Windows) Given the helper backend, when a web deck is taken, then it goes on air like on the Electron backend.
    [auto: web-bridge › "the deck goes on air"]
  - AC-034.12 (Linux) Given Linux, then Settings shows "Use Chrome for web pages", off by default; turning it on or off saves the choice and shows "Applies the next time Bridgecast starts. Web pages on air are not changed.".
    [none]
  - AC-034.13 (Linux) Given Use Chrome is on and a usable non-Snap Chrome and python3 are installed, then web pages run in that Chrome through `native/web-bridge-linux`.
    [none]
  - AC-034.14 (Linux) Given the only Chrome-family browser is a Snap package, then it is refused with "Chromium from the Snap Store cannot host web pages; they use the built-in browser. Install Google Chrome to sign in to Google.".
    [none]
  - AC-034.15 (Linux) Given no Chrome-family browser, then the operator sees "Google Chrome or Chromium is not installed on this PC. Web pages use the built-in browser."; given no python3, "Chrome for web pages needs python3, which is not installed on this PC. Web pages use the built-in browser.".
    [none]
  - AC-034.16 (Linux) Given "Sign in to Google", then Chrome opens on Bridgecast's own profile `<userData>/web-profile/default` with no automation or remote debugging flags; the personal Chrome profile is never used or read.
    [none]
  - AC-034.17 (Linux) Given the Bridgecast profile is in use by running web pages, then sign-in is refused with "Chrome is already using the Bridgecast profile because web pages are open. Restart Bridgecast, then choose Sign in to Google before opening a web deck.".
    [none]
  - AC-034.18 (Linux) Given Chrome for web pages is off or unusable, then sign-in is refused with "Turn on Use Chrome for web pages first. Sign in to Google needs Google Chrome on this PC." (or the specific problem sentence).
    [none]
  - AC-034.19 (Linux) Given a saved setting that differs from this session's backend, then the status says a restart is needed, unless the PC has no usable Chrome (nothing to announce then).
    [none]
  - AC-034.20 (Windows) Given a web page on air changes several times quickly and then stops, then every output of the Rust app ends on its last picture, as for PowerPoint (AC-023.13).
    [none]
  - AC-034.21 (Windows) Given a page whose snapshot takes seconds (a large Canvas full of detail), when it leaves air, then the page on air goes on without HOLD and the helper is not replaced.
    [auto: web-snapshot › "a page full of detail leaves air: the page on air never goes to HOLD"]
    [auto: web-snapshot › "the web helper stays the same one"]
  - AC-034.22 (Windows) Given the Rust app on Windows, then Settings > Website accounts manages 0 to 10 named WebView2 profiles (none after a fresh install; web pages then use the `"default"` folder, which the first account takes over with its logins; an account has a name and is logged in or not); a cookie set in the browser window of account A is present in pages of A and not in pages of B, also after a restart. The untouched "Main account" entry of an older version is dropped, its logins stay.
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.23 (Windows) Given "Log in" (no account) or "Add account", then a pop-up with "Sign in with Google" opens the browser window (a normal helper window on the operator display, never on the output display, titled "Log in: <name>", editable full address bar, pop-ups enabled as off air, no altered user agent; one at a time, a second press brings it forward) and waits. The login is finished when the main frame arrives without error at https on `myaccount.google.com`: the account is then saved and in use, the pop-up and the window close by themselves, and the account takes the Google name read within 20 seconds (never the e-mail address; "Account N" when there is none). No script runs on a page before that, no cookie is read, and no address or e-mail address is logged or sent. A browser closed earlier, or one that could not open, is said in the pop-up and adds no account (its folder is deleted at the next start); closing the pop-up closes the browser window. A finished login reloads off-air pages of that account.
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.24 (Windows) Given more than one website account, then Add web page and Edit URL show an "Account" select (pre-selected to the account in use or the deck's account; "No account" for a page whose first account was removed); with one account or none the dialog looks as before, changing the account in use does not alter existing pages, and changing a deck's account in Edit URL reopens the page in the other account (refused while on air with "Take another deck first, then change the account.").
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.25 (Windows) Given the switcher with the account in use (initials, a green dot only while logged in) and its three-dot menu, then choosing an account counts at once; "Open browser" opens the browser window of that account, which closes by itself only when the account was logged out; "Rename" asks for a name of 1 to 40 characters; "Log out" (off when logged out) asks "Log out <name>? Its web pages reload.", clears cookies, storage and cache of that profile even when no page of it is open, keeps the name, reports failures in words, and is refused while a page of that account is on air with "Take another deck first, then log out." (another account on air does not stop it or flicker). At 10 accounts "Add account" is off and says why.
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.26 (Windows) Given Remove, then it asks "Remove <name>? Its logins are deleted from this PC." and, when web pages use the account, "Its web pages open with <name of the first account>." or "Its web pages open without an account."; the next account is then in use, the pages use the `"default"` folder, and the profile folder is deleted (at the next start if Windows still holds it, never offering it again; the `"default"` folder stays and only its logins are cleared). It is refused while a page of that account is on air with "Take another deck first, then remove the account.".
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.27 (Windows) Given a web deck whose saved account is not on this PC, then it opens without an account; in the Rust app, Prepare hides "Sign out of all websites" because Settings handles account log out.
    [manual: test-checklist › "Akun website (Windows, aplikasi Rust)"]
  - AC-034.28 (Windows) Given a page that is still loading, when the operator presses Reload, then the page goes from loading to ready and the load that was broken off shows no error; the same holds before the site has sent its first answer.
    [auto: web-helper › "a page reloaded while it loads ends on ready, without an error"]
    [auto: web-helper › "a page reloaded before its site answered ends on ready, without an error"]
  - AC-034.29 (Windows) Given Interact, when the Canvas or the zoom changes, also several times in a row, then a click lands where the operator aims as soon as the page has its new size.
    [auto: web-helper › "lands where it was aimed"]
  - AC-034.30 (Windows) Given a helper that stops answering, then `<userData>/web.log` gets one line with the name of the command that runs and since when, and no address.
    [auto: web-helper › "web.log names the command once, without an address"]
  - AC-034.31 (Windows) Given a web page or the login window, then the browser does not save passwords in its profile.
    [auto: web-helper › "neither a page nor the login window saves passwords"]
  - AC-034.32 (Windows, Rust app) Given a helper that died or was replaced, then only a picture of the page's new window opens the ready gate: until then Resume web and B off are refused, whatever an output still reports of the old picture.
    [auto: web-bridge › "B off is refused while the page is not ready"]
- Code: src/main/web/webview2-backend.ts, src/main/web/web-engine-supervisor.ts, src/main/web/web-engine.ts, src/main/web/backend-choice.ts, src/main/web/linux-browser.ts, src/main/web/chrome-signin.ts, src/main/web/fake-web-engine.ts, native/web-bridge, native/web-bridge-linux, src/renderer/src/components/WebChromeSection.tsx, src/renderer/src/components/WebAccountsSection.tsx, src/renderer/src/components/WebLoginDialog.tsx, src/renderer/src/components/GoogleLogo.tsx, tauri/src-tauri/src/web/accounts.rs
- Tests:
  - src/main/web/web-engine-supervisor.test.ts
  - src/main/web/backend-choice.test.ts
  - src/main/web/webview2-runtime.test.ts
  - tauri/src-tauri/src/slideshow/frames.rs
  - tauri/src-tauri/src/web/accounts.rs
  - e2e/web-bridge.mjs › "helper killed while on air: HOLD"
  - e2e/web-bridge.mjs › "the supervisor restarted the helper"
  - e2e/web-bridge.mjs › "B off is refused while the page is not ready"
  - e2e/web-snapshot.mjs › "a web helper that hangs during a snapshot is replaced"
  - e2e/web-helper.mjs › "a page reloaded while it loads ends on ready, without an error"
  - e2e/web-helper.mjs › "web.log names the command once, without an address"
  - e2e/web-helper.mjs › "neither a page nor the login window saves passwords"
  - e2e/web-accounts.mjs › "a cookie set in the login window of account A is there in a page of A"
  - e2e/web-accounts.mjs › "account A cookie is not in a page of account B"
  - e2e/web-accounts.mjs › "cookie of account A survives a restart"
  - e2e/web-accounts.mjs › "log out without an open page really clears cookies"
  - e2e/web-accounts.mjs › "remove leaves the account web pages without it"
  - e2e/web-accounts.mjs › "log out is refused while a page of that account is on air"
  - e2e/web-accounts.mjs › "remove is refused while a page of that account is on air"
  - e2e/web-accounts.mjs › "Edit URL account change is refused while the page is on air"
  - e2e/web-accounts.mjs › "an unknown account opens without an account"
  - e2e/web-accounts.mjs › "the default folder survives an update of the settings"
  - e2e/web-accounts.mjs › "a folder Windows held after Remove is deleted at the next start"
  - e2e/web-accounts.mjs › "the untouched Main account entry is gone and no account exists"
  - e2e/web-accounts.mjs › "a finished login adds the account in the default folder, puts it in use and names it"
  - e2e/web-accounts.mjs › "a cookie that was in the default folder before is there in the first account"
  - e2e/web-accounts.mjs › "a broken-off login adds no account"
  - e2e/web-accounts.mjs › "the folder of a broken-off login is gone after a restart"
  - e2e/web-accounts.mjs › "removing the last account leads back to the Log in button"
- Manual: docs/test-checklist.md › "Deck web di WebView2 (Windows, helper `web-bridge`)", docs/test-checklist.md › "Akun website (Windows, aplikasi Rust)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2027-01-01 (owner, #257) Website accounts: no account until a login finishes, a login pop-up that closes by itself, an account switcher with a three-dot menu; "Main account" and "Add account" by name are gone
  - 2027-01-01 (#233, #244, #227) a reload while a page loads shows no error, clicks follow a quick Canvas change, and a helper that hangs names its command in web.log
  - 2026-12-31 (owner) Settings > Website accounts in the Rust app on Windows: login window, named profiles, reliable log out, remove with deferred cleanup, and account select in Add web page / Edit URL
  - 2026-12-28 (#232) a slow page snapshot no longer reads as a helper that hangs
  - 2026-11-17 WebView2 backend added (plan 2026-11-17-webview2-web-bridge.md)
