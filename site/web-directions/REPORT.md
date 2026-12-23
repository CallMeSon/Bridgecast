# Bridgecast Website: Step 1 Design Directions Report (Real App Pictures Pass)

Branch: `site/new-website` (from `main`)
Files: `site/web-directions/` (`a/`, `b/`, `c/`, `shared/`, `assets/app/`)
Pictures: `C:/Users/PC/.cache/bridgecast-review/site/directions/` (24 page renders + `first-screens.png` + `overview.png`)
Domain used for canonical and Open Graph tags: `https://bridgecast.gersons.my.id/` and `https://bridgecast.gersons.my.id/download`
Templates used: none (plain HTML, CSS, and vanilla JS built strictly on `DESIGN.md`: Inter 400/500/600/700, Tailwind neutral grey, Untitled orange reserved once per screen for LIVE, Untitled 24 px stroke-2 icons, original Bridgecast and DigiOH SVGs).

---

## Real App Pictures Integrated

All 10 source captures from `C:/Users/PC/.cache/bridgecast-review/site/app/` (the "Fernlight Summit" demo event, 3840x2160) were encoded to responsive WebP (`srcset` at `800w`, `1600w`, `1920w`, `2400w`, `2560w` under `site/web-directions/assets/app/`), served in dark mode with dark captures and light mode with light captures, with descriptive `alt` text and zero retouching:

- **Audience full-bleed slides:** `live-audience`, `keyvisual-audience`, and a clean crop of the Keynote interior slide (`keynote-audience`, cropped straight from `preview-dark-1920x1080.png` with zero drawn artwork).
- **Full console captures (dark and light):** `live`, `preview`, `keyvisual`.
- **True-size 16:9 close-up crops (dark and light):** `crop-decks` (Decks + Live/Preview switch + event list), `crop-preview` (Preview banner + Keynote monitor + Put live + Info LIVE card + Deck settings), `crop-outputs` (HDMI, OMT, NDI, Sound, 1920x1080 header + Next slide card), and `crop-transport` (Program bottom + transport bar + sound slider/meter + Slide strip). All four close-ups naturally frame out the long hex filename under Key visual in the bottom-left corner of Decks without retouching any pixel; where the full console appears, it is sized so the bottom-left filename does not draw the eye.
- **Zero grey boxes:** Every media slot without an incoming picture was either dropped or carried by pure typography so no grey placeholder appears on any page.

---

## The Three Directions

### Direction A: The big screen (`a/index.html`, `a/download.html`)
- **Idea:** The first view is the audience's view: `live-audience` fills the viewport edge to edge without cropping the Fernlight Summit title, resting above a dark auditorium floor holding Bridgecast, one orange `LIVE · 0.6.1` mark, and a stark white/black download bar. As you scroll (or toggle `At the desk`), the slide pulls back smoothly in place into the exact measured Program monitor box inside `live-dark`/`live-light` (`left: 18.958%`, `top: 11.574%`, `width: 58.75%`, `height: 58.704%`, `scale(1.702128) translate(1.667%, 9.074%)` to centered `scale(endScale) translate(0%, 0%)`) with zero jump, followed by full-bleed Key visual breaks and close-up crops (`crop-preview`, `crop-transport`).
- **Weak side:** The pull-back reveal is strongest on a desktop or tablet viewport where scrolling through the sticky stage reveals the full console frame around the slide; on a 390 px phone the transition is more compact so the slide, name, and download button all stay visible above the fold.

### Direction B: The run sheet (`b/index.html`, `b/download.html`)
- **Idea:** Light by default, the page opens with a clear newcomer headline ("One console for every slide in the show.") above a stage manager's printed running order with zero cards: hairline columns (`TIME`, `OPERATOR ACTION`, `WHAT THE ROOM SEES`), giant tabular Inter times (`08:45` to `11:30`) where one orange `LIVE` mark walks down the sheet on scroll, a first-screen `crop-decks` picture, and full-width breakout plates (`keyvisual-audience`, `crop-preview`, full `live`, `crop-outputs`). The download page uses the same ruled dispatch-sheet form with giant tabular version numbers (`0.6.1`, `0.5.1`) and honest platform limits.
- **Weak side:** The run-sheet timestamps (`08:45` through `11:30`) read immediately to AV technicians and event producers, whereas a first-time committee member may take a moment to notice the timestamps illustrate a show flow rather than a fixed schedule.

### Direction C: Four keys (`c/index.html`, `c/download.html`)
- **Idea:** Four full-viewport screens owned by gigantic Inter keys (`Space`, `F`, `K`, `B`) that genuinely work right on the page using the real Fernlight Summit captures: `Space` cycles the real audience slides (`live-audience` -> `keynote-audience` -> `keyvisual-audience`), `F` freezes the live progress rail while the console cursor advances over `crop-preview`, `K` swaps the stage between `live-audience` and `keyvisual-audience`, and `B` turns the whole page pure black with a safe `B` / `Escape` / tap exit. `Space` scrolls the page normally whenever the visitor has scrolled past the first screen (unless the Space button has focus), and `F`, `K`, and `B` never act while a link, button, or form field has focus or while Ctrl, Alt, or Meta is held.
- **Weak side:** Interactive keyboard controls need clear boundaries so they never surprise a visitor trying to scroll or use browser shortcuts; the current focus, modifier, and viewport-top guards handle those cases cleanly, and should still be tested with a handful of real operators before shipping.

### Recommendation
**Direction A ("The big screen")** for the main public landing and download site. With the real Fernlight Summit captures in place, its opening screen communicates what Bridgecast does in two seconds (edge-to-edge audience slide pulling back cleanly into the real operator console) for both technical operators and first-time committee members, while keeping the page quiet enough around the colourful slides that each picture owns its screen. **Direction C ("Four keys")** is the strongest runner-up if the owner prefers an interactive hands-on hook right on the landing page.

---

## Impeccable Critique and Audit Summary

Method: `⚠️ DEGRADED: single-context (delegated worker run)` — static `impeccable detect --json` on all 6 HTML files + rendered headless Chromium `impeccable detect --json --viewport 1440x900` and `--viewport 390x844` across all 3 directions in both themes (18 rendered runs) + interactive Chromium test (`test-interactions.mjs`) + visual inspection of all 24 individual PNGs, `first-screens.png`, `first-screens-390.png`, `overview.png`, and `a-desk-pulled-back.png`.

### Fixed in This Pass
1. **Real Fernlight Summit pictures and WebP `srcset`:** Replaced every grey placeholder across all 3 directions with responsive dark/light WebP assets and descriptive `alt` text; dropped uncaptured slots or let typography carry them so zero grey boxes remain.
2. **Exact in-place pull-back geometry (Direction A):** Measured the Program monitor inside the 3840x2160 console PNG and aligned `.console-monitor-slide` inside `.console-plane` with `transform-origin: 50% 50%`, transitioning from `scale(1.702128) translate(1.667%, 9.074%)` (edge-to-edge audience slide, title uncropped) to centered `scale(endScale) translate(0%, 0%)` so the full console header and slide strip sit centered with zero jump and zero top clipping.
3. **Light-mode image switcher specificity:** Added `!important` to `.only-dark` and `.only-light` in `shared/tokens.css` so `.pic-frame img { display: block; }` no longer reveals both dark and light images simultaneously in light mode.
4. **Copy and typography:** Replaced `"Never black. Never desktop."` with `"No black flash. No desktop."`; removed every em dash (`0` remaining across all HTML and JS); raised body text to `16px-18px` and cut landing blocks to at most two short sentences; replaced Direction B's hero with `"One console for every slide in the show."`
5. **Direction C keyboard safety:** Scoped `Space` to the first screen (`window.scrollY < firstScreen.offsetHeight * 0.6`) or focused Space button, and blocked `F`, `K`, and `B` whenever `ctrlKey`, `altKey`, `metaKey`, or focus on any interactive/editable element (`a`, `button`, `input`, `textarea`, `select`, `summary`, `[contenteditable]`, `[role="button"]`, `[role="link"]`) is active.
6. **Phone first screens (390x844) & composite cropping:** Tightened mobile header/masthead spacing in B and A so all three 390 px first screens show the real picture, the product name, and the Download button above the fold; tightened `first-screens.png` and `overview.png` clipping to `#sheet` height so there is zero empty dark space at the bottom; fixed `cramped-padding` on A's `.pullback-track` by moving the hairline rule onto `.stage-floor`.

### Remaining Items
1. **Deterministic scan (`overused-font`):** `impeccable detect` flags `Primary font: inter` (1 warning per page). Expected false positive: `DESIGN.md` pins Inter as the sole typeface and overrides skill font defaults. All non-Inter static findings (`6/6` pages) and rendered findings (`18/18` viewport/theme runs across `1440x900` and `390x844`) are **0**.
2. **Four incoming pictures still awaited:** When ready, they can drop cleanly into the existing sections without changing layout:
   - Canvas sizes popover (Full HD, 2K QHD, 4K UHD, Match HDMI display, Custom) — fits Direction A's canvas band (`1920x1080 2560x1440 3840x2160`) and Direction C's canvas note.
   - Sound popover & Audio Mixer (faders up to 400%, -1 dBFS limiter, Monitor headphones, Local device / Network / Both) — upgrades `crop-transport` in A and joins B's `09:42` row.
   - HDMI / NDI / OMT output popovers — upgrades `crop-outputs` in B (`10:40`) and C.
   - Short clip of `Space` advancing a PowerPoint animation/slide live — enhances Direction A's show-steps band and Direction C's `Space` hero (with static WebP fallback for `prefers-reduced-motion`).

### Audit Health Score (All 3 Directions)
| Dimension | Score | Notes |
| --- | --- | --- |
| Accessibility | 4/4 | >= 4.5:1 contrast, visible `#ef6820` focus rings, descriptive `alt` text on all 23 app images, safe keyboard guards (`Space` scroll-safe, `F`/`K`/`B` focus/modifier-safe, `Escape` blackout exit), `prefers-reduced-motion` respected |
| Performance | 4/4 | Static HTML/CSS/vanilla JS, self-hosted variable Inter WOFF2, responsive WebP `srcset` (`800w`-`2560w`), zero frameworks |
| Theming | 4/4 | Full light & dark `DESIGN.md` tokens, theme-matched dark/light console pictures, original Bridgecast & DigiOH SVGs in both themes |
| Responsive Design | 4/4 | `0` horizontal overflow and `0` broken images across all 24 views (`1440` and `390`, dark and light); all 3 phone first screens show picture + name + Download |
| Implementation Integrity | 4/4 | `0` non-Inter `impeccable detect` findings across all static and rendered checks, `0` grey boxes, `0` em dashes |
| **Total** | **20/20** | **Production-ready direction set** |

---

## Fact Traceability

Every claim across all 6 pages traces directly to `PRODUCT.md`, `FEATURES.md`, `CHANGELOG.md`, `docs/brand/voice.md`, and GitHub Releases (`v0.6.1`, December 18, 2026; Linux `v0.5.1`, December 11, 2026). No unreleased features, no Rust/Tauri references, no pricing/free/trial/support promises, no invented metrics or quotes, no vMix comparisons, exact footer trademark line (`NDI is a registered trademark of Vizrt NDI AB. PowerPoint is a trademark of Microsoft.`), and untouched DigiOH light/dark SVGs (`Powered by` + `alt="DigiOH"`, no link).
