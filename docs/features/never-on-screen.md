<!-- acceptance: required -->

# Never on screen

### F-000 Never on screen

- Status: active
- Area: output / global
- Acceptance:
  - AC-000.1 Given the display holding the operator window (normally the Windows main display), when HDMI is enabled on it, then main refuses it with an error naming the fix ("The main display (operator) cannot be used for HDMI output. Choose the second display." on the primary, "This display holds the operator window. Move the operator window to another display, or choose a different HDMI display." otherwise) and no output window is created there. [auto: smoke › "main refuses the primary display"]
  - AC-000.2 Given the chosen HDMI display becomes the display holding the operator window (primary swap, or the operator window dragged onto it), when the window is showing, then it hides with "The selected HDMI display is now the Windows main display, so the output is hidden. Choose another display for HDMI output." (primary) or "This display holds the operator window. Move the operator window to another display, or choose a different HDMI display." (operator display), and shows again once the operator window moves away. [none]
  - AC-000.3 Given HDMI is showing on the second display, when that display is unplugged, then the output window hides in place and is never moved onto another display, least of all the operator's. [auto: smoke › "unplugged: window hidden and not moved"]
  - AC-000.4 Given the output display reconnects (even with a new id: the same label and size are matched), when it is back, then the same window shows again on its bounds with the slide that is live. [auto: smoke › "re-plugged with a new id: shown again on its bounds"]
  - AC-000.5 Given HDMI is enabled, when the output window is created, then it stays hidden until its first Program layer is painted (output:ready), so it never flashes white or black before the slide. [auto: smoke › "shown only after output:ready"]
  - AC-000.6 Given the HDMI window is showing, then it is never focusable and never takes focus: the operator window keeps the keyboard and the clicker. [auto: smoke › "HDMI window is not focusable and never focused"]
  - AC-000.7 Given a second display, when HDMI shows, then the output window is frameless and covers that display's bounds exactly, with no window frame or taskbar around the picture. [auto: smoke › "HDMI window covers the display bounds"]
  - AC-000.8 Given the HDMI window, then it renders the Program route #/output only, never the operator console. [auto: smoke › "HDMI window shown (visible, on top, renders #/output)"]
  - AC-000.9 Given either output window (HDMI or the offscreen network renderer), when a key, navigation or popup is sent to it, then keys are refused (nothing navigates and no window opens), and no element on the output page reacts to the mouse. [none]
  - AC-000.10 Given the HDMI window is showing, when the operator tries to close it, then it stays open; only turning HDMI off (or quitting the app) destroys it. [auto: smoke › "HDMI window cannot be closed"]
  - AC-000.11 Given any Program state, when an output renders, then it draws only Program content (slide image, video, PDF page, KV, or a capture of the slide show/page window) on black; the desktop is never captured or shown. [none]
  - AC-000.12 Given a slide is live, when Next is pressed with Cut or Fade (also on heavy slides), then neither the Program monitor nor the HDMI window ever shows a black frame: the new layer stays pending (opacity 0) until its own first frame is ready, and a fade takes 250 ms. [auto: smoke › "no black frame between slides"]
  - AC-000.13 Given a video slide, when it is taken with a Cut, then the output goes from the previous picture to the video's first presented frame, never through black: the video layer stays see-through until its first frame (waited for at most 500 ms) and the slide under it is kept until then. [auto: smoke › "video starts from its first frame, no black frame on the Cut"]
  - AC-000.14 Given a video layer that neither loads nor errors, when 3000 ms pass, then it shows its poster instead of keeping the previous slide waiting forever. [none]
  - AC-000.15 Given a slide is live and Freeze is on, when Next is pressed, then the output keeps the held slide while only the operator position and the Next preview move. [auto: smoke › "F then Space keeps the old frame"]
  - AC-000.16 Given Freeze is on with the position moved, when Freeze is turned off, then the held slide stays live on the output and the position returns to it. [auto: smoke › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3"]
  - AC-000.17 Given a slide is live, when B is pressed, then the output is fully black at every sample point (the one intentional black), with nothing of the slide or the operator UI showing through. [auto: smoke › "B makes the output fully black"]
  - AC-000.18 Given Black is on, when B is pressed again, then the same slide returns at once as its last frame, and a video does not replay (a media deck resumes on its clock). [auto: smoke › "Black then Black off shows the last frame at once"]
  - AC-000.19 Given a live web page loses its connection, when Reload, Back, Forward or a new URL is requested, then the output enters HOLD first and keeps the last good frame (the stream is paused and its still stays), never an error page. [auto: web › "HOLD pauses the stream and keeps it on the output"]
  - AC-000.20 Given the live web page has failed and the output holds, when B is pressed twice, then B off is refused while the page is not ready, so the failed page never goes back on air. [auto: web › "B off is refused while the page has failed (output stays black)"]
  - AC-000.21 Given a web page is live, when the operator opens another event tab, then the output keeps the same live page. [auto: web › "switching event keeps the live web page on air"]
  - AC-000.22 Given a native slide show is live, when the engine crashes, then the output shows the same slide's PNG (never black, never the desktop) until it recovers. [auto: native › "after the crash the output shows the same slide's PNG"]
  - AC-000.23 Given the slide show engine is back, then the output returns to the live slide show stream on the same slide. [auto: native › "the output layer is the slide show stream again"]
  - AC-000.24 Given a vector deck whose source.pdf page cannot be drawn, when that slide is shown, then the output shows the slide's PNG instead, never black. [auto: native › "a broken source.pdf shows the slide PNG (not black)"]
  - AC-000.25 Given OMT is running, when the offscreen output is ready, then the network frames carry the same Program content as the HDMI window (same deck, slide and state; no pixel equality), and Next, Black and KV change them the same way. [auto: network › "after output:ready the frames show slide 1"]
  - AC-000.26 Given the network renderer crashes, then the sender keeps sending the last content without a black frame, and recovers with a new window. [auto: network › "the crash causes no black frame (the last content repeats)"]
  - AC-000.27 Given any output window, then no mouse cursor is drawn: the output page sets cursor none for both HDMI and the network renderer, and every window/page capture requests no cursor. [manual: test-checklist › "Output HDMI"]
  - AC-000.28 (Windows) Given a web deck captured through the WebView2 helper, then the helper window is parked outside every display, so the mouse pointer can never be captured into the page. [manual: test-checklist › "Deck web di WebView2 (Windows, helper `web-bridge`)"]
  - AC-000.29 Given any output window, then only content is rendered: no slider, no video controls (each <video> is created without a controls attribute), no button or input; the hidden pre-capture box is 1×1, opacity 0 and ignores the pointer. [none]
  - AC-000.30 Given a slide is live, when the operator switches to another event tab, then the output keeps that live slide (setEvent never changes shown); the other event's decks are not taken by accident, only the operator position follows the new event. [auto: web › "switching event keeps the live web page on air"]
  - AC-000.31 Given Preview is on (F-049), nothing shown in Preview is on any output. [auto: preview › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed"]
  - AC-000.32 Given a slide is live, when the next slide image cannot be decoded, then the last good picture stays on Program, HDMI and OMT/NDI with no black frame and the operator console shows a role=alert notice (never on an output) and the output window logs a console warning; with no earlier picture after STANDBY, Program keeps the Standby card. [auto: native › "broken slide image keeps the previous picture (no black frame)"]
  - AC-000.33 Given a vector PDF page that cannot be drawn, then the previous picture stays until its fallback PNG has decoded (no black frame); if the PNG also fails, the previous picture stays and the operator console shows a role=alert notice. [auto: native › "broken PDF page waits for heavy poster PNG before revealing (no black frame)"]
  - AC-000.34 Given a broken slide is already on air when HDMI or OMT starts (no earlier picture in that output window), then the output window still reports ready so HDMI appears without exposing the desktop and OMT leaves its not-ready state, with no broken-image icon. [auto: native › "turning HDMI on while a broken slide is on air still shows the HDMI window"]
- Code: src/renderer/src/OutputView.tsx, src/renderer/src/model.ts, src/renderer/src/components/SlideLayers.tsx, src/renderer/src/components/layer-reveal.ts, src/renderer/src/components/PdfLayer.tsx, src/renderer/src/components/pdf-page.ts, src/renderer/src/components/Program.tsx, src/renderer/src/components/StreamLayer.tsx, src/renderer/src/components/layers.ts, src/renderer/src/styles/output.css, src/renderer/src/stream.ts, src/main/display-output.ts, src/main/hdmi-plan.ts, src/main/net-output.ts, src/main/web/webview2-backend.ts, src/shared/displays.ts
- Tests:
  - src/renderer/src/model.test.ts
  - src/renderer/src/components/layer-reveal.test.ts
  - src/renderer/src/components/pdf-page.test.ts
  - e2e/smoke.mjs › "empty app shows STANDBY"
  - e2e/native.mjs › "broken slide image keeps the previous picture (no black frame)"
  - e2e/native.mjs › "broken PDF page waits for heavy poster PNG before revealing (no black frame)"
  - e2e/native.mjs › "turning HDMI on while a broken slide is on air still shows the HDMI window"
  - e2e/network.mjs › "broken slide image keeps previous picture on OMT and NDI (no black frame)"
  - e2e/network.mjs › "starting OMT while a broken slide is on air still reports ready"
- Manual: docs/test-checklist.md › "Output HDMI"
- Spec: PRODUCT.md
- Changed:
  - 2026-12-18 broken slide images and unrenderable PDF pages keep the previous picture (or Standby card when none) instead of showing black, and alert the operator (issue #117)
  - 2026-12-18 (PRD update) AC-000.32 names the output console warning next to the operator alert
